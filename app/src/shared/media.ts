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
  if (!wanted || wanted === "default") return null;
  if (available.includes(wanted)) return current === wanted ? null : "wanted";
  return current === wanted ? "default" : null;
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
