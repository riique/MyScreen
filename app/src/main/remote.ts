import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import {
  app,
  clipboard,
  globalShortcut,
  ipcMain,
  Notification,
  powerMonitor,
  screen,
  utilityProcess,
  type BrowserWindow,
  type UtilityProcess,
} from "electron";
import type { RemoteCapabilities, RemoteSessionEvent } from "../shared/ipc";
import type { Rect } from "../shared/remote/geometry";
import { MAX_CLIP_FILES, MAX_CLIP_FILES_BYTES, isId, parseCtl, randomId, type Ctl } from "../shared/remote/protocol";
import { isProof, unattendedChallengeMessage } from "../shared/remote/unattendedAuth";
import { nativeModulePath } from "./audio";
import { appImage } from "./icons";
import { AUTH_FLAG, HELPER_FLAG, PARENT_FLAG } from "./inputHelper";
import { movePeerCursor, startPeerCursor, stopPeerCursor } from "./peerCursor";
import { RemoteAdmin } from "./remoteAdmin";
import { readRichClipboard, writeClipboardFiles, writeClipboardImage } from "./remoteClipboard";
import { RemoteGate, type HostShare, type InjectCommand, type SessionInfo, type UnattendedVerifier } from "./remoteGate";
import { asBoolean, asObject, asString, assertAppSender } from "./security";
import { getSettings, getUnattendedCredential } from "./settings";
import { hwndOf } from "./topmost";
import { uacSetupArgs } from "./uacSetup";
import { getMainWindow, getSharing, onSharingChanged, showMainWindow } from "./windows";

/**
 * Controle remoto do lado controlado, no processo principal: o utility
 * "input" (SendInput), o portão (`RemoteGate`), o auxiliar elevado, o atalho
 * de pânico e todas as revogações automáticas.
 */

/** Encerra o controle na hora, de qualquer lugar. Não conflita com os atalhos da sala. */
export const PANIC_SHORTCUT = "Control+Alt+Shift+S";

type WorkerMessage =
  | { type: "probe"; ok: boolean; error: string | null; uacPath: string | null; powershellPath: string | null }
  | { type: "elevated"; on: boolean }
  | { type: "error"; message: string }
  | { type: "blocked" }
  | { type: "forward"; cmd: InjectCommand }
  | { type: "hookKey"; scancode: number; down: boolean }
  /** Mouse físico daqui; `x`/`y` em pixels físicos (módulo nativo antigo não manda). */
  | { type: "localMouse"; x?: number; y?: number; down?: boolean }
  | { type: "hook-error"; message: string }
  | { type: "dryrun"; cmd: InjectCommand }
  | { type: "elevate"; id: number; ok: boolean; error: string | null };

let child: UtilityProcess | null = null;
let probe: Promise<RemoteCapabilities> | null = null;
let panicRegistered = false;
const sessionListeners = new Set<(active: boolean) => void>();
/** Auxiliar elevado conectado: o input vai por ele, e janelas de administrador recebem. */
let elevatedLink: net.Socket | null = null;
let elevating = false;
let elevateSeq = 0;
const elevatePending = new Map<number, (msg: WorkerMessage & { type: "elevate" }) => void>();

/** Fila serializada de escritas na área de transferência do SO (texto, imagem e arquivos). */
let osClipQueue: Promise<void> = Promise.resolve();
/** Promessa em voo de escrita de texto da área de transferência: `inject` espera por ela (Ctrl+V). */
let textClipQueue: Promise<void> | null = null;
/** Fila de comandos `inject` atrasados atrás de `textClipQueue` (nula no caminho rápido). */
let injectChain: Promise<void> | null = null;

function enqueueOsClip(work: () => Promise<void>): Promise<void> {
  const next = osClipQueue.then(work, work);
  osClipQueue = next.catch(() => {});
  return next;
}

function dispatchInject(cmd: InjectCommand): void {
  if (elevatedLink && !elevatedLink.destroyed) {
    elevatedLink.write(`${JSON.stringify(cmd)}\n`);
  } else {
    child?.postMessage({ type: "inject", cmd });
  }
}

function scheduleInject(cmd: InjectCommand): void {
  if (!textClipQueue && !injectChain) {
    dispatchInject(cmd);
    return;
  }
  const barrier = injectChain ?? textClipQueue ?? Promise.resolve();
  const next = barrier
    .catch(() => {})
    .then(() => {
      dispatchInject(cmd);
    })
    .finally(() => {
      if (injectChain === next) injectChain = null;
    });
  injectChain = next;
}

const DRY_RUN = process.env.MYSCREEN_INPUT_DRYRUN === "1";
let uacPath: string | null = null;
let powershellPath: string | null = null;
declare const __MYSCREEN_UAC_SHA256__: string | null;
declare const __MYSCREEN_UAC_SCRIPT__: string;

function sendToMain(channel: string, ...args: unknown[]): void {
  const win = getMainWindow();
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

// ---------------------------------------------------------------- utility "input"

function ensureChild(): UtilityProcess {
  if (child) return child;
  const proc = utilityProcess.fork(path.join(__dirname, "../input/worker.js"), [], {
    serviceName: "MyScreen Controle remoto",
  });
  proc.on("message", (msg: WorkerMessage) => {
    switch (msg.type) {
      case "probe":
        uacPath = msg.uacPath;
        powershellPath = msg.powershellPath;
        onProbe?.(msg);
        onProbe = null;
        break;
      case "elevated":
        if (!elevatedLink) gate.setElevated(msg.on);
        break;
      case "elevate": {
        const resolve = elevatePending.get(msg.id);
        if (resolve) {
          elevatePending.delete(msg.id);
          resolve(msg);
        }
        break;
      }
      case "error":
        console.warn("Controle remoto:", msg.message);
        break;
      case "dryrun":
        console.info("[input dry-run]", JSON.stringify(msg.cmd));
        break;
      case "blocked":
        // Clique sobre o MyScreen da pessoa controlada: descartado de propósito.
        gate.blocked();
        break;
      case "localMouse":
        gate.localMouse(msg.x, msg.y, msg.down === true);
        break;
      case "forward":
        elevatedLink?.write(`${JSON.stringify(msg.cmd)}\n`);
        break;
      case "hookKey":
        if (hookOwner && !hookOwner.isDestroyed()) hookOwner.send("remote:hookKey", msg.scancode, msg.down);
        break;
      case "hook-error": {
        console.warn("Hook de teclado indisponível:", msg.message);
        const prev = hookOwner;
        hookOwner = null;
        if (wantedHookOwner === prev) wantedHookOwner = null;
        if (prev && !prev.isDestroyed()) prev.send("remote:hookState", false);
        break;
      }
    }
  });
  proc.on("exit", (code) => {
    console.warn("Processo de controle remoto saiu com código", code);
    if (child === proc) child = null;
    probe = null;
    if (onProbe) {
      const resolveProbe = onProbe;
      onProbe = null;
      resolveProbe(null);
    }
    for (const [id, resolve] of elevatePending) {
      resolve({ type: "elevate", id, ok: false, error: "o processo de controle remoto saiu" });
    }
    elevatePending.clear();
    const prevHook = hookOwner ?? wantedHookOwner;
    hookOwner = null;
    wantedHookOwner = null;
    if (prevHook && !prevHook.isDestroyed()) prevHook.send("remote:hookState", false);
    // Não reinicia no meio de uma sessão: sem injetor, sem controle.
    gate.end("error");
  });
  child = proc;
  return proc;
}

let onProbe: ((msg: (WorkerMessage & { type: "probe" }) | null) => void) | null = null;

export function remoteCapabilities(): Promise<RemoteCapabilities> {
  if (probe) return probe;
  probe = (async (): Promise<RemoteCapabilities> => {
    if (process.platform !== "win32") return { available: false, reason: "O controle remoto só existe no Windows." };
    const file = nativeModulePath();
    if (!DRY_RUN && !existsSync(file)) {
      return { available: false, reason: "O módulo nativo não foi encontrado nesta instalação." };
    }
    const proc = ensureChild();
    const reply = new Promise<(WorkerMessage & { type: "probe" }) | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 8000);
      onProbe = (msg) => {
        clearTimeout(timer);
        resolve(msg);
      };
    });
    proc.postMessage({ type: "probe", nativePath: file, dryRun: DRY_RUN, ownPid: process.pid });
    const msg = await reply;
    if (!msg) {
      onProbe = null;
      probe = null; // a próxima pergunta tenta de novo
      return { available: false, reason: "O processo de controle remoto não respondeu." };
    }
    return msg.ok
      ? { available: true, reason: null }
      : { available: false, reason: `Falha ao carregar o controle remoto: ${msg.error}` };
  })();
  return probe;
}

let available = false;

// ---------------------------------------------------------------- mundo → portão

function sharedDisplayPhysical(displayId: string | null): Rect | null {
  if (!displayId) return null;
  const display = screen.getAllDisplays().find((d) => String(d.id) === displayId);
  if (!display) return null;
  const r = screen.dipToScreenRect(null, display.bounds);
  return { x: r.x, y: r.y, w: r.width, h: r.height };
}

function currentShare(): HostShare | null {
  const s = getSharing();
  if (!s.active || !s.kind) return null;
  return {
    kind: s.kind,
    sourceName: s.sourceName,
    trackSid: s.trackSid,
    physical: s.kind === "screen" ? sharedDisplayPhysical(s.displayId) : null,
  };
}

function consentNotification(name: string): void {
  const win = getMainWindow();
  win?.flashFrame(true);
  if (!Notification.isSupported()) return;
  const n = new Notification({
    title: `${name} quer controlar seu computador`,
    body: "Abra o MyScreen para permitir ou recusar.",
    icon: appImage(64),
    urgency: "critical",
  });
  n.on("click", () => showMainWindow());
  n.show();
}

function unattendedAuth(): UnattendedVerifier | null {
  const cred = getUnattendedCredential();
  if (!cred) return null;
  return {
    salt: cred.salt,
    verify(reqId, nonce, proof) {
      if (!isProof(proof)) return false;
      const expected = createHmac("sha256", Buffer.from(cred.key, "base64url"))
        .update(unattendedChallengeMessage(reqId, nonce))
        .digest();
      const given = Buffer.from(proof, "base64url");
      return given.length === expected.length && timingSafeEqual(given, expected);
    },
  };
}

function directControlNotification(name: string): void {
  if (!Notification.isSupported()) return;
  const n = new Notification({
    title: `${name} assumiu o controle do seu computador`,
    body: "Acesso direto com senha. Pressione Ctrl+Alt+Shift+S para encerrar na hora.",
    icon: appImage(64),
    urgency: "critical",
  });
  n.on("click", () => showMainWindow());
  n.show();
}

const gate: RemoteGate = new RemoteGate({
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  randomId,
  share: currentShare,
  acceptsRequests: () => (available && !getSettings().remoteControlDisabled ? { ok: true } : { ok: false, reason: "disabled" }),
  unattendedAuth,
  supportsAdmin: () => adminAuthorization() !== null,
  send: (to: string, msg: Ctl) => sendToMain("remote:send", to, msg),
  // Com auxiliar elevado escreve direto no pipe; se houver escrita de texto na área de transferência em voo, espera ela terminar.
  inject: (cmd) => scheduleInject(cmd),
  // No Electron 44 `clipboard.writeText` é assíncrono: serializa na fila para o Ctrl+V seguinte só rodar depois.
  setClipboard: (text) => {
    const p = enqueueOsClip(async () => {
      try {
        await clipboard.writeText(text);
      } catch (error) {
        console.warn("Área de transferência remota (texto) não gravou:", error);
      }
    }).finally(() => {
      if (textClipQueue === p) textClipQueue = null;
    });
    textClipQueue = p;
  },
  askConsent: (req) => {
    showMainWindow();
    consentNotification(req.name);
    sendToMain("remote:consent", req);
  },
  closeConsent: (reqId) => sendToMain("remote:consentClosed", reqId),
  sessionChanged: (info, ended) => onSessionChanged(info, ended ?? null),
  peerPointer: (px, py, click) => movePeerCursor(px, py, click),
});

const admin = new RemoteAdmin({
  authorization: adminAuthorization,
  window: getMainWindow,
  showWindow: showMainWindow,
  allowed: (peer, sessionId) => gate.canUseAdmin(peer, sessionId),
  releaseInput: () => gate.releaseForDesktopSwitch(),
  send: (to, msg) => sendToMain("remote:send", to, msg),
  emit: (event) => sendToMain("remote:admin", event),
});

function adminAuthorization() {
  if (DRY_RUN) return null;
  const sha256 = __MYSCREEN_UAC_SHA256__;
  const powershell = powershellPath;
  if (app.isPackaged && powershell && sha256) {
    const source = path.join(process.resourcesPath, "myscreen-uac.exe");
    if (existsSync(source)) {
      return {
        setup: true,
        run: (pid: number, nonce: string, hwnd: number) =>
          launchElevated(powershell, uacSetupArgs(__MYSCREEN_UAC_SCRIPT__, source, sha256, pid, nonce), hwnd, true),
      };
    }
  }
  const installed = uacPath;
  return installed && existsSync(installed) ? {
    setup: false,
    run: (pid: number, nonce: string, hwnd: number) => launchElevated(installed, "--authorize " + pid + " " + nonce, hwnd),
  } : null;
}

// ---------------------------------------------------------------- janelas de administrador

/**
 * A pessoa controlada clicou em "Liberar" na sala: sobe o auxiliar elevado
 * (UAC) e passa o input por ele. Vale até o MyScreen fechar — o UAC é uma vez
 * por execução, e quem decide se um evento entra continua sendo o portão.
 * Devolve se o acesso ficou liberado.
 */
async function elevateInput(): Promise<boolean> {
  const proc = child;
  if (elevatedLink) return true;
  if (elevating || !proc || DRY_RUN || admin.blocksInput) return false;
  elevating = true;

  const authNonce = randomBytes(32).toString("hex");
  const expectedNonce = Buffer.from(authNonce, "utf8");
  const authPipe = `\\\\.\\pipe\\myscreen-input-auth-${randomBytes(16).toString("hex")}`;
  const cmdPipe = `\\\\.\\pipe\\myscreen-input-${randomBytes(16).toString("hex")}`;
  const pendingAuth = new Set<net.Socket>();
  let authAccepted = false;
  // `as`: quem atribui é o callback do handshake, e o TypeScript não vê isso no `finally`.
  let cmdServer = null as net.Server | null;
  let socket: net.Socket | null = null;

  let resolveConnected!: () => void;
  const connected = new Promise<void>((resolve) => {
    resolveConnected = resolve;
  });

  const authServer = net.createServer((authSocket) => {
    if (authAccepted || pendingAuth.size >= 4) {
      authSocket.destroy();
      return;
    }
    pendingAuth.add(authSocket);
    authSocket.setTimeout(5_000, () => authSocket.destroy());
    authSocket.on("error", () => authSocket.destroy());
    authSocket.on("close", () => pendingAuth.delete(authSocket));

    let received = Buffer.alloc(0);
    authSocket.on("data", (chunk: Buffer) => {
      if (authAccepted) {
        authSocket.destroy();
        return;
      }
      received = Buffer.concat([received, chunk]);
      if (received.length > expectedNonce.length) {
        authSocket.destroy();
        return;
      }
      if (received.length < expectedNonce.length) return;
      if (!timingSafeEqual(received, expectedNonce)) {
        authSocket.destroy();
        return;
      }
      authAccepted = true;
      authSocket.setTimeout(0);
      authServer.close();
      for (const other of pendingAuth) {
        if (other !== authSocket) other.destroy();
      }
      // Só abre o pipe de comandos depois que o auxiliar provou o nonce.
      const server = net.createServer((s) => {
        s.on("error", (error) => console.warn("Auxiliar elevado:", error.message));
        if (socket) {
          s.destroy();
          return;
        }
        socket = s;
        server.close();
        resolveConnected();
      });
      cmdServer = server;
      server.once("error", (error) => {
        console.warn("Auxiliar elevado (pipe de comandos):", error);
        authSocket.destroy();
        resolveConnected();
      });
      server.listen(cmdPipe, () => {
        authSocket.end(`${cmdPipe}\n`, "utf8");
      });
    });
  });

  // O UAC só aparece na frente se uma janela nossa estiver na frente.
  const win = getMainWindow();
  const wasHidden = win !== null && !win.isVisible();
  const wasMinimized = win !== null && win.isMinimized();
  try {
    await new Promise<void>((resolve, reject) => {
      authServer.once("error", reject);
      authServer.listen(authPipe, resolve);
    });
    showMainWindow();
    const main = getMainWindow();
    const hwnd = main ? hwndOf(main) : 0;
    const args = [
      ...(process.defaultApp ? [`"${app.getAppPath()}"`] : []),
      `${HELPER_FLAG}${authPipe}`,
      `${PARENT_FLAG}${process.pid}`,
      `${AUTH_FLAG}${authNonce}`,
    ].join(" ");
    if (!(await launchElevated(process.execPath, args, hwnd))) return false;
    await Promise.race([connected, new Promise((resolve) => setTimeout(resolve, 15000))]);
    if (!socket) {
      console.warn("Auxiliar elevado: não conectou ao pipe.");
      return false;
    }
    attachElevated(socket);
    return true;
  } catch (error) {
    console.warn("Auxiliar elevado:", error);
    return false;
  } finally {
    authServer.close();
    cmdServer?.close();
    for (const s of pendingAuth) s.destroy();
    elevating = false;
    // A janela volta para onde estava: quem controla segue no que estava fazendo.
    if (win && !win.isDestroyed()) {
      if (wasHidden) win.hide();
      else if (wasMinimized) win.minimize();
    }
  }
}

async function launchElevated(exe: string, args: string, hwnd: number, wait = false): Promise<boolean> {
  if (!child || DRY_RUN) return false;
  const id = ++elevateSeq;
  const reply = new Promise<WorkerMessage & { type: "elevate" }>((resolve) => {
    elevatePending.set(id, resolve);
  });
  child.postMessage({ type: "elevate", id, exe, args, hwnd, wait });
  const result = await reply;
  if (result.error) throw new Error(result.error);
  return result.ok;
}

function attachElevated(socket: net.Socket): void {
  // O que o injetor comum segurava não fica preso.
  child?.postMessage({ type: "inject", cmd: { t: "release" } });
  elevatedLink = socket;
  socket.on("close", () => {
    if (elevatedLink !== socket) return;
    elevatedLink = null;
    syncWatch(gate.active !== null);
  });
  gate.setElevated(false);
  syncWatch(gate.active !== null);
}

// ---------------------------------------------------------------- sessão

let sessionWasActive = false;

function onSessionChanged(info: SessionInfo | null, ended: RemoteSessionEvent["ended"]): void {
  const startedDirect = info !== null && info.direct && !sessionWasActive;
  sessionWasActive = info !== null;
  if (!info || info.paused) admin.stop();
  const event: RemoteSessionEvent = { session: info, ended };
  sendToMain("remote:session", event);
  if (info) startPeerCursor(info.name);
  else stopPeerCursor();
  syncWatch(info !== null);
  child?.postMessage({ type: "localWatch", on: info !== null });
  syncPanic(info !== null);
  if (startedDirect) directControlNotification(info.name);
  notifyElevated(info);
  for (const fn of sessionListeners) fn(info !== null);
}

let elevatedNotified = false;

/**
 * Janela de administrador na frente e sem o auxiliar: quem controla não
 * consegue mexer nela. Sem barra na tela, avisa a pessoa controlada uma vez
 * por vez que acontece, e o clique leva ao "Liberar" da sala.
 */
function notifyElevated(info: SessionInfo | null): void {
  const blocked = info !== null && info.elevated && !info.paused && !elevatedLink;
  if (!blocked) {
    elevatedNotified = false;
    return;
  }
  if (elevatedNotified || !Notification.isSupported()) return;
  elevatedNotified = true;
  const n = new Notification({
    title: `${info.name} não consegue mexer nesta janela`,
    body: "É uma janela de administrador. Abra o MyScreen e clique em Liberar.",
    icon: appImage(64),
  });
  n.on("click", () => showMainWindow());
  n.show();
}

/** Com o auxiliar elevado não há o que vigiar: toda janela recebe. */
function syncWatch(active: boolean): void {
  child?.postMessage({ type: "watch", on: active && !elevatedLink });
}

function syncPanic(on: boolean): void {
  if (on && !panicRegistered) {
    panicRegistered = globalShortcut.register(PANIC_SHORTCUT, () => gate.end("panic"));
    if (!panicRegistered) console.warn(`Atalho de pânico ocupado por outro programa: ${PANIC_SHORTCUT}`);
  } else if (!on && panicRegistered) {
    globalShortcut.unregister(PANIC_SHORTCUT);
    panicRegistered = false;
  }
}

/** Há alguém controlando este PC agora? (bandeja) */
export function remoteSessionActive(): boolean {
  return gate.active !== null;
}

export function onRemoteSession(fn: (active: boolean) => void): () => void {
  sessionListeners.add(fn);
  return () => sessionListeners.delete(fn);
}

export function stopRemoteControl(reason: "user" | "left" = "user"): void {
  gate.end(reason);
}

export function shutdownRemote(): void {
  gate.end("left");
  elevatedLink?.destroy();
  elevatedLink = null;
  const proc = child;
  child = null;
  if (!proc) return;
  try {
    proc.postMessage({ type: "shutdown" });
  } catch {
    proc.kill();
    return;
  }
  const timer = setTimeout(() => {
    try {
      proc.kill();
    } catch {
      // processo já saiu
    }
  }, 400);
  timer.unref();
  proc.once("exit", () => clearTimeout(timer));
}

// ---------------------------------------------------------------- IPC e gatilhos

function asPeer(raw: unknown) {
  const v = asObject(raw, "peer");
  return {
    identity: asString(v.identity, "identity", 128),
    sid: asString(v.sid, "sid", 64),
    name: asString(v.name ?? "", "name", 128).trim().slice(0, 64) || "Participante",
  };
}

export function registerRemote(): void {
  const on = (channel: string, fn: (event: Electron.IpcMainEvent, ...args: unknown[]) => void) =>
    ipcMain.on(channel, (event, ...args) => {
      try {
        assertAppSender(event);
        fn(event, ...args);
      } catch (error) {
        console.warn(`IPC ${channel} recusado:`, error);
      }
    });

  ipcMain.handle("remote:capabilities", async (event) => {
    assertAppSender(event);
    const caps = await remoteCapabilities();
    available = caps.available;
    return caps;
  });

  on("remote:control", (_e, peer, raw) => {
    const msg = parseCtl(raw);
    if (!msg) return;
    const from = asPeer(peer);
    if (msg.t === "admin-request" || msg.t === "admin-stop" || msg.t === "admin-click") admin.handle(from, msg);
    else gate.handleCtl(from, msg);
  });
  on("remote:input", (_e, peer, bytes) => {
    if (admin.blocksInput || !(bytes instanceof Uint8Array)) return;
    gate.handleInput(asPeer(peer), bytes);
  });
  on("remote:decide", (_e, reqId, allow) => gate.decide(asString(reqId, "reqId", 64), asBoolean(allow, "allow")));
  on("remote:peerSeen", (_e, identity, sid) =>
    gate.peerSeen(asString(identity, "identity", 128), asString(sid, "sid", 64)),
  );
  on("remote:peerGone", (_e, identity) => gate.peerGone(asString(identity, "identity", 128), "left"));
  on("remote:roomLost", () => gate.end("left"));
  on("remote:stop", () => gate.end("user"));
  on("remote:stopAdmin", () => admin.stop());
  on("remote:pause", (_e, paused) => gate.setPaused(asBoolean(paused, "paused")));
  ipcMain.handle("remote:elevate", async (event) => {
    assertAppSender(event);
    return elevateInput();
  });

  // Lado de quem controla: o texto copiado aqui, para colar no PC remoto.
  ipcMain.handle("remote:readClipboard", (event) => {
    assertAppSender(event);
    return clipboard.readText();
  });

  ipcMain.handle("remote:readClipboardRich", (event, lastKey) => {
    assertAppSender(event);
    return readRichClipboard(typeof lastKey === "string" ? lastKey.slice(0, 64) : null);
  });

  // Lado controlado: imagem/arquivos que quem controla copiou. Só entram da
  // sessão ativa, sem pausa; a resposta volta a quem controla pelo rc.ctl.
  on("remote:deliverClip", (_e, peer, raw) => {
    const from = asPeer(peer);
    const v = asObject(raw, "clip");
    const sessionId = v.sessionId;
    const clipId = v.clipId;
    if (!isId(sessionId) || !isId(clipId)) return;
    if (admin.blocksInput) return gate.clipResult(sessionId, clipId, false);
    const kind = v.kind === "image" ? "image" : v.kind === "files" ? "files" : null;
    const files = Array.isArray(v.files) ? v.files : [];
    if (!kind || files.length === 0 || files.length > MAX_CLIP_FILES) return gate.clipResult(sessionId, clipId, false);
    let total = 0;
    const parsed: { name: string; bytes: Uint8Array }[] = [];
    for (const f of files) {
      const o = asObject(f, "file");
      if (!(o.bytes instanceof Uint8Array)) return gate.clipResult(sessionId, clipId, false);
      total += o.bytes.byteLength;
      parsed.push({ name: asString(o.name ?? "", "name", 260), bytes: o.bytes });
    }
    if (total > MAX_CLIP_FILES_BYTES || !gate.acceptsClip(from, sessionId)) return gate.clipResult(sessionId, clipId, false);
    void enqueueOsClip(async () => {
      if (admin.blocksInput || !gate.acceptsClip(from, sessionId)) {
        gate.clipResult(sessionId, clipId, false);
        return;
      }
      try {
        if (kind === "image") await writeClipboardImage(parsed[0].bytes);
        else await writeClipboardFiles(parsed, powershellPath);
        gate.clipResult(sessionId, clipId, true);
      } catch (error) {
        console.warn("Área de transferência remota não gravou:", error);
        gate.clipResult(sessionId, clipId, false);
      }
    });
  });

  // Hook de teclado de quem controla: ligado enquanto a tela remota está focada.
  on("remote:captureKeys", (event, on) => void captureKeys(event.sender, asBoolean(on, "on")));

  onSharingChanged(() => gate.shareChanged());
  screen.on("display-removed", () => gate.shareChanged());
  screen.on("display-metrics-changed", () => gate.shareChanged());
  screen.on("display-added", () => gate.shareChanged());
  powerMonitor.on("lock-screen", () => gate.end("locked"));
  powerMonitor.on("suspend", () => gate.end("locked"));
}

let hookOwner: Electron.WebContents | null = null;
let wantedHookOwner: Electron.WebContents | null = null;
/** Janelas que já têm o "destroyed" ligado: um listener por janela, não por foco. */
const hookWatched = new WeakSet<Electron.WebContents>();

async function captureKeys(sender: Electron.WebContents, on: boolean): Promise<void> {
  if (on) {
    wantedHookOwner = sender;
    if (!hookWatched.has(sender)) {
      hookWatched.add(sender);
      sender.once("destroyed", () => {
        if (wantedHookOwner === sender) wantedHookOwner = null;
        if (hookOwner === sender) {
          hookOwner = null;
          child?.postMessage({ type: "hook", on: false });
        }
      });
    }
    const caps = await remoteCapabilities();
    if (wantedHookOwner !== sender || sender.isDestroyed()) return;
    if (!caps.available || !child) {
      wantedHookOwner = null;
      sender.send("remote:hookState", false);
      return;
    }
    hookOwner = sender;
    child.postMessage({ type: "hook", on: true });
    sender.send("remote:hookState", true);
    return;
  }
  const wasWanted = wantedHookOwner === sender;
  const wasOwner = hookOwner === sender;
  if (wasWanted) wantedHookOwner = null;
  if (wasOwner) {
    hookOwner = null;
    child?.postMessage({ type: "hook", on: false });
  }
  if ((wasOwner || wasWanted) && !sender.isDestroyed()) sender.send("remote:hookState", false);
}

/** A janela principal recarregou ou caiu: quem mandava o input sumiu. */
export function watchMainWindow(win: BrowserWindow): void {
  const reset = () => {
    gate.end("left");
    if (hookOwner === win.webContents || wantedHookOwner === win.webContents) {
      hookOwner = null;
      wantedHookOwner = null;
      child?.postMessage({ type: "hook", on: false });
    }
  };
  win.webContents.on("render-process-gone", reset);
  win.webContents.on("did-start-loading", reset);
}
