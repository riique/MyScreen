import {
  AUDIO_PORT_MESSAGE,
  type AudioLevel,
  type CaptureSource,
  type DesktopBridge,
  type RoomState,
  type ShortcutAction,
  type UpdateStatus,
} from "@shared/ipc";
import { recordingBaseName } from "@shared/recording";
import { normalizeRoomId, parseDeepLink, parseRoomInput } from "@shared/room";
import { createServerApi } from "@shared/serverApi";
import { shortcutFromKey } from "@shared/shortcuts";
import * as host from "./host";
import { Emitter, call, callBytes, connect, on, tell } from "./native";
import { bootScreen, chooseSource } from "./screen";
import { bootSettings, getSettings, setUnattendedPassword, updateSettings } from "./settings";
import * as updates from "./updates";

/**
 * `window.myscreen` no Android: o mesmo contrato que o preload cumpre no
 * Windows, com o Android (`MainActivity.kt`) do outro lado.
 */

type Boot = {
  version: string;
  debug: boolean;
  sdk: number;
  model: string;
  pending: string | null;
  settings: string | null;
  remote: host.ControlStatus;
  display: { width: number; height: number };
};

let boot: Boot;
let room: RoomState = { inRoom: false, micOn: false, camOn: false, sharing: false };
let visible = true;
let pendingRoom: string | null = null;

/** `myscreen://room/x` ou o link do convite. */
function roomFrom(uri: string): string | null {
  return parseDeepLink(uri) ?? (uri.includes("/room/") ? parseRoomInput(uri) : null);
}

// ---------------------------------------------------------------- servidor

/** O HTTP sai pelo Android (sem CORS); a resposta volta como um `Response` comum. */
async function nativeFetch(url: string, init: RequestInit): Promise<Response> {
  const body =
    typeof init.body === "string" ? new TextEncoder().encode(init.body) : ((init.body as Uint8Array | null | undefined) ?? undefined);
  const aborted = new Promise<never>((_, reject) =>
    init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true }),
  );
  const run = callBytes<{ status: number; headers: Record<string, string> }>(
    "http",
    { url, method: init.method ?? "GET", headers: init.headers, timeout: 180_000 },
    body,
  );
  const { value, bytes } = await Promise.race([run, aborted]);
  // 204 e 304 não podem ter corpo, nem vazio.
  return new Response(bytes.byteLength > 0 ? bytes : null, { status: value.status, headers: value.headers });
}

const server = createServerApi({
  fetch: nativeFetch,
  serverUrl: () => getSettings().serverUrl,
  userAgent: () => `MyScreenMobile/${boot.version}`,
});

// ---------------------------------------------------------------- som do aparelho

const audioLevel = new Emitter<[AudioLevel]>();
const audioLost = new Emitter<[string]>();
let audioPort: MessagePort | null = null;

function closeAudio(): void {
  audioPort?.close();
  audioPort = null;
}

const audio: DesktopBridge["audio"] = {
  capabilities: async () => ({ native: true, reason: null }),
  async start(id, mode, options) {
    closeAudio();
    const channel = new MessageChannel();
    try {
      await call("audio.start", { ...options, excludeDiscord: mode.kind === "system-except-self" && mode.alsoExcludeDiscord === true });
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error), field: null, status: 0, retryAfter: null };
    }
    audioPort = channel.port1;
    window.postMessage({ type: AUDIO_PORT_MESSAGE, id }, window.location.origin, [channel.port2]);
    return { ok: true, data: null };
  },
  update: (patch) => tell("audio.update", patch),
  stop() {
    tell("audio.stop");
    closeAudio();
  },
  onLevel: audioLevel.on,
  onLost: audioLost.on,
  onError: () => () => {},
  defaultOutputName: async () => "",
  onDefaultOutputChanged: () => () => {},
};

// ---------------------------------------------------------------- tela

function sources(): CaptureSource[] {
  const { width, height } = host.displaySize();
  const list: CaptureSource[] = [
    {
      id: "screen:0:0",
      kind: "screen",
      name: "Tela inteira",
      thumbnail: "",
      appIcon: null,
      displayId: "0",
      detail: width > 0 ? `${width} × ${height}` : null,
    },
  ];
  // Escolher um app só existe do Android 14 em diante.
  if (boot.sdk >= 34) {
    list.push({ id: "window:1:0", kind: "window", name: "Um app só", thumbnail: "", appIcon: null, displayId: null, detail: null });
  }
  return list;
}

// ---------------------------------------------------------------- sala

const shortcut = new Emitter<[ShortcutAction]>();
const leave = new Emitter<[]>();
const navigate = new Emitter<[string]>();
const visibility = new Emitter<[boolean]>();
const recordingFailed = new Emitter<[string, string]>();

/** Um botão da notificação da chamada. */
function onCallAction(action: string): void {
  if (action === "leave") leave.emit();
  else if (action === "mic" || action === "cam" || action === "stop-share") shortcut.emit(action);
}

/** Teclado conectado no tablet: os atalhos valem com o app na frente. */
function onKey(event: KeyboardEvent): void {
  const { shortcutsEnabled, shortcuts } = getSettings();
  if (!room.inRoom || !shortcutsEnabled || event.repeat) return;
  const pressed = shortcutFromKey(event);
  const action = (Object.keys(shortcuts) as ShortcutAction[]).find((a) => shortcuts[a] !== "" && shortcuts[a] === pressed);
  if (!action) return;
  event.preventDefault();
  event.stopPropagation();
  shortcut.emit(action);
}

// ---------------------------------------------------------------- voltar

const backs: (() => boolean)[] = [];

/** Fecha o que está por cima; sem nada aberto, quem decide é a tela; no fim, sai do app. */
function onBack(): void {
  if (document.querySelector("[role=dialog], [role=alertdialog], [role=menu]")) {
    // Todo menu e diálogo do app já fecha com Esc.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
    return;
  }
  if (document.fullscreenElement) return void document.exitFullscreen();
  if ([...backs].reverse().some((fn) => fn())) return;
  tell("app.leave");
}

const bridge: DesktopBridge = {
  app: {
    info: async () => ({ version: boot.version, platform: "android", isPackaged: !boot.debug }),
    async consumePendingRoom() {
      const id = pendingRoom;
      pendingRoom = null;
      return id;
    },
    onNavigate: navigate.on,
    setTheme: (effective, _preference, colors) => tell("app.theme", { dark: effective === "dark", bar: colors?.bar ?? "" }),
    openPrivacySettings: () => tell("app.openSettings", { page: "app" }),
    openExternal: (url) => tell("app.openUrl", { url }),
    openLink: (url) => tell("app.openUrl", { url }),
    openLogs: () => tell("app.shareLogs"),
    onVisible: visibility.on,
  },
  settings: {
    get: async () => getSettings(),
    async set(patch) {
      const saved = updateSettings(patch);
      if (saved.ok && saved.data.remoteControlDisabled) host.stopControl();
      if (saved.ok && patch.autoDownloadUpdates) updates.applyAutoDownload();
      return saved;
    },
    setUnattendedPassword,
  },
  api: {
    ...server,
    getRoom: (id) => server.getRoom(normalizeRoomId(id)),
    // A versão mínima do servidor fala do app de Windows; a deste conta à parte.
    desktopInfo: async () => ({ ok: true, data: { minVersion: null } }),
  },
  capture: {
    list: async () => sources(),
    screens: async () => sources().filter((s) => s.kind === "screen"),
    select: async (id) => chooseSource(id),
  },
  audio,
  room: {
    setState(state) {
      room = state;
      tell("call.state", state);
    },
    setSharing: host.setSharing,
    notify(title, body) {
      if (!visible) tell("call.notify", { title, body });
    },
    onShortcut: shortcut.on,
    onLeaveRequest: leave.on,
    onStopShareRequest: () => () => {},
    onAudioPauseChanged: () => () => {},
  },
  remote: host.remote,
  recording: {
    open: (label, ext) => call("recording.open", { name: recordingBaseName(label, new Date()), ext }),
    write: (id, bytes) => tell("recording.write", { id }, bytes),
    close: (id) => call("recording.close", { id }),
    reveal: (file) => tell("recording.reveal", { file }),
    onFailed: recordingFailed.on,
  },
  updates: {
    status: async (): Promise<UpdateStatus> => updates.updateStatus(),
    onStatus: updates.statusChanged.on,
    check: () => void updates.check(true),
    download: () => void updates.download(),
    install: () => updates.install(),
  },
  mobile: {
    controlPermission: host.controlStatus,
    onControlPermission: host.controlChanged.on,
    openSettings: (page) => tell("app.openSettings", { page }),
    share: (text) => tell("app.share", { text }),
    setAudioDevice: (kind) => tell("call.audioDevice", { kind }),
    onBack(cb) {
      backs.push(cb);
      return () => {
        backs.splice(backs.indexOf(cb), 1);
      };
    },
  },
};

// ---------------------------------------------------------------- o que o WebView não faz

/** Salva um arquivo do chat em Downloads: o WebView ignora `<a download>` de um blob. */
async function saveLink(link: HTMLAnchorElement): Promise<void> {
  const blob = await (await fetch(link.href)).blob();
  await call("files.save", { name: link.download || "arquivo", type: blob.type }, new Uint8Array(await blob.arrayBuffer()));
}

function patchWebView(): void {
  const isBlobDownload = (a: HTMLAnchorElement) => a.hasAttribute("download") && a.href.startsWith("blob:");
  const save = (a: HTMLAnchorElement) => void saveLink(a).catch((error: unknown) => console.error("O arquivo não foi salvo:", error));
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (isBlobDownload(this)) save(this);
    else click.call(this);
  };
  document.addEventListener("click", (event) => {
    const a = event.target instanceof Element ? event.target.closest("a") : null;
    if (!a || !isBlobDownload(a)) return;
    event.preventDefault();
    save(a);
  });
  // A área de transferência do WebView recusa imagem e exige foco: a do Android, não.
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: (text: string) => call("clipboard.setText", { text }),
      readText: () => call<string>("clipboard.getText"),
      async write(items: ClipboardItem[]) {
        const png = await items[0].getType("image/png");
        await call("clipboard.setImage", {}, new Uint8Array(await png.arrayBuffer()));
      },
    },
  });
  // Vídeo deitado em tela cheia deita o aparelho; sair devolve o giro à pessoa.
  document.addEventListener("fullscreenchange", () => {
    const video = document.fullscreenElement?.querySelector("video");
    const wide = video && video.videoWidth > video.videoHeight;
    tell("app.orientation", { lock: wide ? "landscape" : "" });
  });
}

export async function install(): Promise<void> {
  connect();
  boot = await call<Boot>("app.ready");
  bootSettings(boot.settings);
  if (boot.pending) pendingRoom = roomFrom(boot.pending);
  host.bootHost(boot);
  bootScreen();
  patchWebView();
  on<string>("app.navigate", (uri) => {
    const id = roomFrom(uri);
    if (id) navigate.emit(id);
  });
  on<boolean>("app.visible", (next) => {
    visible = next;
    visibility.emit(next);
  });
  on("app.back", onBack);
  on<string>("call.action", onCallAction);
  on("audio.pcm", (_data, bytes) => audioPort?.postMessage(bytes.slice().buffer));
  on<AudioLevel>("audio.level", (level) => audioLevel.emit(level));
  on<string>("audio.lost", (message) => {
    closeAudio();
    audioLost.emit(message);
  });
  on<{ id: string; message: string }>("recording.failed", (f) => recordingFailed.emit(f.id, f.message));
  window.addEventListener("keydown", onKey, true);
  updates.bootUpdates(boot.version, boot.debug, () => room.inRoom);
  window.myscreen = bridge;
}
