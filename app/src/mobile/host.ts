import { RemoteGate } from "../main/remoteGate";
import type {
  ClipDelivery,
  DesktopBridge,
  RemoteCapabilities,
  RemoteConsentRequest,
  RemotePeer,
  RemoteSessionEvent,
  RichClipboard,
  SharingState,
} from "@shared/ipc";
import { hmacSha256 } from "@shared/remote/hmac";
import { MAX_CLIP_BYTES, MAX_CLIP_FILES, MAX_CLIP_FILES_BYTES, parseCtl, randomId } from "@shared/remote/protocol";
import { decodeBase64Url, isProof, unattendedChallengeMessage } from "@shared/remote/unattendedAuth";
import { safeFileName } from "@shared/recording";
import { layoutFor } from "./keyLayout";
import { Emitter, call, callBytes, on, tell } from "./native";
import { RemoteInput } from "./remoteInput";
import { getSettings, getUnattended } from "./settings";

/**
 * Controle remoto neste aparelho. O lado controlado é o mesmo `RemoteGate` do
 * app de Windows (sessão, identidade, limites, pausa); o que ele aprova vira
 * toque e tecla no `ControlService.kt`, que tem as travas dele: nada entra fora
 * de uma sessão nem numa janela do próprio MyScreen.
 */

export type ControlStatus = {
  /** Ligado em Acessibilidade. */
  enabled: boolean;
  /** O Android já conectou o serviço. */
  connected: boolean;
  /** Fora da loja, o Android 13+ pede "Permitir configurações restritas" antes. */
  mayBeRestricted: boolean;
};

export const controlChanged = new Emitter<[ControlStatus]>();
let status: ControlStatus = { enabled: false, connected: false, mayBeRestricted: false };
let display = { width: 0, height: 0 };
let sharing: SharingState | null = null;
let visible = true;

const send = new Emitter<[string, unknown]>();
const consent = new Emitter<[RemoteConsentRequest]>();
const consentClosed = new Emitter<[string]>();
const session = new Emitter<[RemoteSessionEvent]>();
const hookState = new Emitter<[boolean]>();

/** O pedido chegou com o app atrás de outro: ao permitir, a pessoa volta para onde estava. */
let askedFromBehind = false;
let sessionOn = false;

const input = new RemoteInput(
  (cmd) => tell("remote.inject", cmd),
  layoutFor(navigator.language),
  () => window.devicePixelRatio || 1,
);

const gate: RemoteGate = new RemoteGate({
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  randomId,
  share: () =>
    sharing?.active && sharing.kind
      ? {
          kind: sharing.kind,
          sourceName: sharing.sourceName,
          trackSid: sharing.trackSid,
          physical: sharing.kind === "screen" && display.width > 0 ? { x: 0, y: 0, w: display.width, h: display.height } : null,
        }
      : null,
  acceptsRequests: () =>
    status.connected && !getSettings().remoteControlDisabled ? { ok: true } : { ok: false, reason: "disabled" },
  unattendedAuth: () => {
    const cred = getUnattended();
    if (!cred) return null;
    return {
      salt: cred.salt,
      verify(reqId, nonce, proof) {
        if (!isProof(proof)) return false;
        const expected = hmacSha256(decodeBase64Url(cred.key), new TextEncoder().encode(unattendedChallengeMessage(reqId, nonce)));
        const given = decodeBase64Url(proof);
        let diff = expected.length ^ given.length;
        for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ (given[i] ?? 0);
        return diff === 0;
      },
    };
  },
  send: (to, msg) => send.emit(to, msg),
  inject: (cmd) => input.apply(cmd),
  setClipboard: (text) => tell("clipboard.setText", { text }),
  askConsent: (req) => {
    askedFromBehind = !visible;
    if (!visible) {
      tell("remote.askAttention", {
        title: `${req.name} quer controlar seu aparelho`,
        body: "Toque para permitir ou recusar.",
      });
    }
    consent.emit(req);
  },
  closeConsent: (reqId) => consentClosed.emit(reqId),
  sessionChanged: (info, ended) => {
    if (info && !sessionOn) {
      sessionOn = true;
      // Sem o cursor e a barra "Parar" na tela, ninguém controla nada.
      call("remote.begin", { name: info.name }).catch(() => gate.end("error"));
      if (info.direct) {
        tell("remote.askAttention", {
          title: `${info.name} assumiu o controle do seu aparelho`,
          body: "Acesso direto com senha. Use “Parar” na barra do topo ou na notificação para encerrar na hora.",
        });
      }
    } else if (!info) {
      sessionOn = false;
      tell("remote.end");
    }
    session.emit({ session: info, ended: ended ?? null });
  },
});

export function bootHost(initial: { remote: ControlStatus; display: typeof display }): void {
  status = initial.remote;
  display = initial.display;
  on<ControlStatus>("remote.status", (next) => {
    const same = next.connected === status.connected && next.enabled === status.enabled;
    status = next;
    if (!next.connected) gate.end("error");
    if (!same) controlChanged.emit(next);
  });
  on<typeof display>("device.display", (next) => {
    display = next;
    gate.shareChanged();
  });
  on("remote.localTouch", () => gate.localMouse());
  on("remote.blocked", () => gate.blocked());
  on("remote.stop", () => gate.end("user"));
  on("device.locked", () => gate.end("locked"));
  on<boolean>("app.visible", (next) => (visible = next));
}

export const controlStatus = () => status;
export const displaySize = () => display;
export const sharingNow = () => sharing;

export function setSharing(next: SharingState): void {
  sharing = next;
  gate.shareChanged();
}

/** Desligou o recurso com alguém controlando: vale na hora. */
export function stopControl(): void {
  gate.end("user");
}

function capabilities(): RemoteCapabilities {
  return status.connected
    ? { available: true, reason: null }
    : { available: false, reason: "Ligue o MyScreen em Acessibilidade para poder ser controlado." };
}

// ---------------------------------------------------------------- área de transferência

async function readRich(lastKey: string | null): Promise<RichClipboard> {
  type Meta = { kind: RichClipboard["kind"]; key: string; text?: string; message?: string; files?: { name: string; size: number }[] };
  const { value, bytes } = await callBytes<Meta>("clipboard.readRich", { lastKey: lastKey ?? "" });
  if (value.kind === "text") {
    const text = value.text ?? "";
    return new TextEncoder().encode(text).byteLength > MAX_CLIP_BYTES
      ? { kind: "unsupported", key: value.key, message: "O texto copiado é longo demais para colar do outro lado (até 128 KB)." }
      : { kind: "text", key: value.key, text };
  }
  if (value.kind === "unsupported") return { kind: "unsupported", key: value.key, message: value.message ?? "" };
  if (value.kind !== "image" && value.kind !== "files") return { kind: value.kind };
  let at = 0;
  const files = (value.files ?? []).map((f) => ({ name: f.name, bytes: bytes.slice(at, (at += f.size)) }));
  return value.kind === "image"
    ? { kind: "image", key: value.key, name: files[0].name, bytes: files[0].bytes }
    : { kind: "files", key: value.key, files, skippedFolders: 0 };
}

function deliverClip(from: RemotePeer, clip: ClipDelivery): void {
  const { sessionId, clipId, files } = clip;
  const total = files.reduce((n, f) => n + f.bytes.byteLength, 0);
  const fits = files.length > 0 && files.length <= MAX_CLIP_FILES && total <= MAX_CLIP_FILES_BYTES;
  if (!fits || !gate.acceptsClip(from, sessionId)) return gate.clipResult(sessionId, clipId, false);
  let written: Promise<void>;
  if (clip.kind === "image") {
    written = call("clipboard.setImage", {}, files[0].bytes);
  } else {
    const body = new Uint8Array(total);
    let at = 0;
    for (const f of files) {
      body.set(f.bytes, at);
      at += f.bytes.byteLength;
    }
    written = call("clipboard.setFiles", { files: files.map((f) => ({ name: safeFileName(f.name), size: f.bytes.byteLength })) }, body);
  }
  written.then(
    () => gate.clipResult(sessionId, clipId, true),
    () => gate.clipResult(sessionId, clipId, false),
  );
}

export const remote: DesktopBridge["remote"] = {
  capabilities: async () => capabilities(),
  control: (from, raw) => {
    const msg = parseCtl(raw);
    if (msg) gate.handleCtl(from, msg);
  },
  input: (from, bytes) => void gate.handleInput(from, bytes),
  decide: (reqId, allow) => {
    gate.decide(reqId, allow);
    if (allow && askedFromBehind) tell("app.background");
    askedFromBehind = false;
  },
  peerSeen: (identity, sid) => gate.peerSeen(identity, sid),
  peerGone: (identity) => gate.peerGone(identity, "left"),
  roomLost: () => gate.end("left"),
  stop: () => gate.end("user"),
  pause: (paused) => gate.setPaused(paused),
  // Janelas de administrador e UAC só existem no Windows.
  elevate: async () => false,
  stopAdmin: () => {},
  onAdmin: () => () => {},
  // Sem gancho no Android: sobra o teclado que chega à própria tela.
  captureKeys: () => hookState.emit(false),
  readClipboard: () => call<string>("clipboard.getText"),
  readClipboardRich: readRich,
  deliverClip,
  onHookKey: () => () => {},
  onHookState: hookState.on,
  onSend: send.on,
  onConsent: consent.on,
  onConsentClosed: consentClosed.on,
  onSession: session.on,
};
