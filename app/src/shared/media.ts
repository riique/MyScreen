/**
 * Números da captura e do palco, iguais aos do site. Puros, para teste.
 */

import type { MobileAudioDevice } from "./ipc";

export type ScreenResolution = "720p" | "1080p" | "1440p";

/**
 * Orçamento de bits da tela por resolução, em 30 FPS. 60 FPS ganha 50% a mais
 * (o dobro de quadros disputando o mesmo orçamento). Acima do site: o app
 * publica sem simulcast, então esta é a única camada.
 */
export const SCREEN_BITRATE: Record<ScreenResolution, number> = {
  "720p": 5_000_000,
  "1080p": 8_000_000,
  "1440p": 12_000_000,
};

/** Teto da câmera (camada de 720p). */
export const CAMERA_BITRATE = 2_500_000;

/**
 * A câmera do celular e do tablet: metade dos pixels e menos quadros que no PC.
 * O codificador costuma ser a CPU, a mesma que decodifica o vídeo dos outros.
 */
export const MOBILE_CAMERA = { width: 960, height: 540, frameRate: 24 } as const;
export const MOBILE_CAMERA_BITRATE = 1_400_000;

/** Quadros por segundo que o celular pede de cada vídeo: a tela a 60 dobraria o trabalho dele. */
export const MOBILE_VIEW_FPS = 30;

export function screenBitrate(resolution: ScreenResolution, fps: number): number {
  const factor = fps >= 60 ? 1.5 : 1;
  return Math.round(SCREEN_BITRATE[resolution] * factor);
}

export const RESOLUTION: Record<ScreenResolution, { width: number; height: number }> = {
  "720p": { width: 1280, height: 720 },
  "1080p": { width: 1920, height: 1080 },
  "1440p": { width: 2560, height: 1440 },
};

/**
 * A camada leve da tela: metade do tamanho, 30 FPS. Sem ela o servidor só tinha
 * a tela inteira para mandar, e a quem não aguentava a taxa sobrava imagem
 * travando. Quem tem internet continua recebendo a inteira.
 */
export const SCREEN_LOW_LAYER: Record<ScreenResolution, { width: number; height: number; bitrate: number; fps: number }> = {
  "720p": { width: 640, height: 360, bitrate: 700_000, fps: 30 },
  "1080p": { width: 960, height: 540, bitrate: 1_500_000, fps: 30 },
  "1440p": { width: 1280, height: 720, bitrate: 2_500_000, fps: 30 },
};

export const GRID_GAP = 12;
export const ASPECT = 16 / 9;

/**
 * Grade de câmeras: o número de colunas que dá o MAIOR quadro 16:9 possível
 * dentro da caixa. Devolve o tamanho do quadro.
 */
export function bestGridTile(n: number, w: number, h: number, gap = GRID_GAP): { w: number; h: number; cols: number } {
  let best = { w: 0, h: 0, cols: 1 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const maxW = (w - gap * (cols - 1)) / cols;
    const maxH = (h - gap * (rows - 1)) / rows;
    const tw = Math.max(0, Math.min(maxW, maxH * ASPECT));
    if (tw > best.w) best = { w: tw, h: tw / ASPECT, cols };
  }
  return best;
}

/**
 * Palco dividido: colunas que dão a maior imagem 16:9 visível em cada célula
 * (a célula ocupa a fatia inteira; o vídeo cresce com `contain`).
 */
export function bestSplitColumns(n: number, w: number, h: number, gap = GRID_GAP): number {
  let bestCols = 1;
  let bestW = -1;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cellW = (w - gap * (cols - 1)) / cols;
    const cellH = (h - gap * (rows - 1)) / rows;
    const visible = Math.min(cellW, cellH * ASPECT);
    if (visible > bestW) {
      bestW = visible;
      bestCols = cols;
    }
  }
  return bestCols;
}

/** HWND de um id do desktopCapturer (`window:<HWND>:0`); null para telas. */
export function hwndFromSourceId(id: string): bigint | null {
  const m = /^window:(\d+):\d+$/.exec(id);
  if (!m) return null;
  try {
    return BigInt(m[1]);
  } catch {
    return null;
  }
}

/**
 * Últimas escolhas de mídia da pessoa (microfone/câmera ligados, aparelhos e
 * aprimoramentos do microfone). Valem para a próxima sala.
 */
export type MediaPrefs = {
  audioEnabled: boolean;
  videoEnabled: boolean;
  /** "" = o padrão do sistema. */
  audioInputId: string;
  videoInputId: string;
  audioOutputId: string;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
};

export const DEFAULT_MEDIA_PREFS: MediaPrefs = {
  audioEnabled: true,
  videoEnabled: true,
  audioInputId: "",
  videoInputId: "",
  audioOutputId: "",
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

export type AudioOutputDevice = {
  deviceId: string;
  label: string;
  groupId?: string;
};

/** Entradas virtuais do Chromium no Windows ("default" e "communications"). */
export function isVirtualAudioDevice(deviceId: string): boolean {
  return deviceId === "default" || deviceId === "communications";
}

/** Normaliza a preferência salva: "" e "default" significam "Padrão do sistema". */
export function normalizeAudioOutputPref(id: string | undefined | null): string {
  const trimmed = id?.trim() ?? "";
  return trimmed === "" || trimmed === "default" ? "" : trimmed;
}

/** Lista de alto-falantes físicos (sem vazios, virtuais nem duplicados). */
export function selectableAudioOutputs<T extends AudioOutputDevice>(devices: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const d of devices) {
    const id = d.deviceId?.trim() ?? "";
    if (!id || isVirtualAudioDevice(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(d);
  }
  return out;
}

/** Remove o sufixo USB "(xxxx:yyyy)" que o Chromium acrescenta aos rótulos no Windows. */
function stripUsbId(label: string): string {
  return label.trim().replace(/\s+\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, "").trim();
}

function matchConcreteByName<T extends AudioOutputDevice>(concrete: readonly T[], name: string): T | null {
  const needle = stripUsbId(name).toLowerCase();
  if (!needle) return null;
  const exact = concrete.find((d) => {
    const raw = d.label.trim().toLowerCase();
    return raw === needle || stripUsbId(raw) === needle;
  });
  if (exact) return exact;
  let best: T | null = null;
  let bestLen = 0;
  for (const d of concrete) {
    const label = stripUsbId(d.label).toLowerCase();
    if (label.length < 3) continue;
    if (needle.endsWith(label) || label.endsWith(needle) || label.startsWith(needle) || needle.startsWith(label)) {
      if (label.length > bestLen) {
        best = d;
        bestLen = label.length;
      }
    }
  }
  return best;
}

/**
 * Descobre qual dispositivo físico corresponde ao padrão atual do sistema.
 * Quando `preferredName` vem direto do Windows (`IMMNotificationClient`), ele
 * tem prioridade porque o cache do `enumerateDevices()` pode levar alguns
 * milissegundos para atualizar o rótulo de `"default"`.
 */
export function resolveDefaultAudioOutput<T extends AudioOutputDevice>(
  devices: readonly T[],
  preferredName?: string,
): T | null {
  const concrete = selectableAudioOutputs(devices);
  if (concrete.length === 0) return null;

  if (preferredName?.trim()) {
    const matched = matchConcreteByName(concrete, preferredName);
    if (matched) return matched;
  }

  const defaultEntry = devices.find((d) => d.deviceId === "default");
  if (!defaultEntry) return null;

  const defLabel = defaultEntry.label.trim().toLowerCase();
  if (defLabel) {
    // No Chromium/Windows o rótulo é "<Padrão/Default> - <Nome do dispositivo>".
    // Preferimos o casamento mais longo que também bata o groupId.
    let bestSameGroup: T | null = null;
    let bestSameGroupLen = 0;
    let bestAnyGroup: T | null = null;
    let bestAnyGroupLen = 0;
    for (const d of concrete) {
      const label = d.label.trim().toLowerCase();
      if (!label) continue;
      if (defLabel === label || defLabel.endsWith(label)) {
        const sameGroup = Boolean(defaultEntry.groupId && d.groupId === defaultEntry.groupId);
        if (sameGroup && label.length > bestSameGroupLen) {
          bestSameGroup = d;
          bestSameGroupLen = label.length;
        } else if (label.length > bestAnyGroupLen) {
          bestAnyGroup = d;
          bestAnyGroupLen = label.length;
        }
      }
    }
    if (bestSameGroup) return bestSameGroup;
    if (bestAnyGroup) return bestAnyGroup;
  }

  if (defaultEntry.groupId) {
    const sameGroup = concrete.find((d) => d.groupId === defaultEntry.groupId);
    if (sameGroup) return sameGroup;
  }

  return null;
}

/** Nome amigável da saída padrão atual do sistema (para mostrar na interface). */
export function defaultAudioOutputLabel(
  devices: readonly AudioOutputDevice[],
  preferredName?: string,
): string | null {
  const resolved = resolveDefaultAudioOutput(devices, preferredName);
  if (resolved?.label.trim()) return resolved.label.trim();
  const hint = preferredName?.trim();
  if (hint) return hint;
  const def = devices.find((d) => d.deviceId === "default")?.label.trim() ?? "";
  if (!def) return null;
  const dash = def.indexOf(" - ");
  return dash >= 0 ? def.slice(dash + 3).trim() || def : def;
}

/**
 * Qual `sinkId` concreto aplicar na saída de áudio:
 * - Se a pessoa escolheu um dispositivo e ele está conectado, usa esse `deviceId`.
 * - Se está em "Padrão do sistema" (ou o escolhido saiu do PC), resolve para o
 *   `deviceId` físico do padrão atual do Windows (ou `""` se não der para resolver).
 * Resolver para o `deviceId` físico força o `AudioContext.setSinkId` a trocar
 * o endpoint WASAPI na hora quando o padrão do Windows muda de X para Y.
 */
export function resolveAudioOutputTarget(
  wanted: string | undefined,
  devices: readonly AudioOutputDevice[],
  preferredDefaultName?: string,
): string {
  const pref = normalizeAudioOutputPref(wanted);
  const concrete = selectableAudioOutputs(devices);
  if (pref && concrete.some((d) => d.deviceId === pref)) return pref;
  return resolveDefaultAudioOutput(devices, preferredDefaultName)?.deviceId ?? "";
}

/**
 * O que fazer com a saída de áudio da chamada: ir para a escolhida, voltar ao
 * padrão do sistema (a escolhida saiu do PC com a chamada nela) ou nada.
 * `current` é o `sinkId` em uso; "" é o padrão do sistema.
 */
export function nextAudioOutput(
  wanted: string | undefined,
  available: readonly string[],
  current: string,
): "wanted" | "default" | null {
  const pref = normalizeAudioOutputPref(wanted);
  if (!pref) return current ? "default" : null;
  if (available.includes(pref)) return current === pref ? null : "wanted";
  return current === pref ? "default" : null;
}

/**
 * No Android o microfone escolhido leva a saída junto, e os nomes da lista são
 * fixos do WebView ("Speakerphone", "Bluetooth headset"...). Nome desconhecido
 * vale como automático.
 */
export function mobileAudioDevice(label: string | undefined): MobileAudioDevice {
  const kinds = ["bluetooth", "wired", "usb", "earpiece", "speaker"] as const;
  const name = label?.toLowerCase() ?? "";
  return kinds.find((kind) => name.includes(kind)) ?? "";
}

const MOBILE_AUDIO_NAMES: Record<Exclude<MobileAudioDevice, "">, string> = {
  bluetooth: "Fone Bluetooth",
  wired: "Fone com fio",
  usb: "Áudio USB",
  speaker: "Alto-falante",
  earpiece: "Fone de ouvido do aparelho",
};

/** Os microfones do Android com nome em português, sem o "default" que repete o padrão do sistema. */
export function mobileAudioInputs(devices: readonly MediaDeviceInfo[]): { deviceId: string; label: string }[] {
  return devices
    .filter((d) => d.deviceId !== "default")
    .map(({ deviceId, label }) => {
      const kind = mobileAudioDevice(label);
      return { deviceId, label: kind ? MOBILE_AUDIO_NAMES[kind] : label };
    });
}

const BOOL_KEYS = ["audioEnabled", "videoEnabled", "echoCancellation", "noiseSuppression", "autoGainControl"] as const;
const ID_KEYS = ["audioInputId", "videoInputId", "audioOutputId"] as const;

/** Aplica sobre `base` só os campos válidos de `raw`; o resto é ignorado. */
export function parseMediaPrefs(raw: unknown, base: MediaPrefs = DEFAULT_MEDIA_PREFS): MediaPrefs {
  const out = { ...base };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return out;
  const v = raw as Record<string, unknown>;
  for (const k of BOOL_KEYS) if (typeof v[k] === "boolean") out[k] = v[k];
  for (const k of ID_KEYS) if (typeof v[k] === "string" && v[k].length <= 256) out[k] = v[k];
  return out;
}
