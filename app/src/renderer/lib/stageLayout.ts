/**
 * Geometria do palco da chamada: o zoom de um quadro e os cantos onde ficam
 * as miniaturas. Sem React nem DOM, para dar para testar.
 */

export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export const CORNERS: readonly Corner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];

/* --- Zoom ----------------------------------------------------------------
   O vídeo ocupa o quadro inteiro e recebe `translate(x, y) scale(s)` com a
   origem no canto de cima à esquerda. Com `s` > 1, o deslocamento fica entre
   `tamanho × (1 − s)` e 0: a imagem nunca deixa um buraco na borda. */

export type Zoom = { s: number; x: number; y: number };
export const NO_ZOOM: Zoom = { s: 1, x: 0, y: 0 };
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 8;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** Mantém a imagem cobrindo o quadro; de volta a 1×, zera o deslocamento. */
export function clampZoom(z: Zoom, w: number, h: number): Zoom {
  const s = clamp(z.s, ZOOM_MIN, ZOOM_MAX);
  if (s <= ZOOM_MIN + 0.001) return NO_ZOOM;
  return { s, x: clamp(z.x, w * (1 - s), 0), y: clamp(z.y, h * (1 - s), 0) };
}

/** Multiplica o zoom por `factor` mantendo parado o ponto (px, py) do quadro. */
export function zoomAt(z: Zoom, factor: number, px: number, py: number, w: number, h: number): Zoom {
  const s = clamp(z.s * factor, ZOOM_MIN, ZOOM_MAX);
  const k = s / z.s;
  return clampZoom({ s, x: px - (px - z.x) * k, y: py - (py - z.y) * k }, w, h);
}

/** Arrasta a imagem ampliada. */
export function panBy(z: Zoom, dx: number, dy: number, w: number, h: number): Zoom {
  return clampZoom({ s: z.s, x: z.x + dx, y: z.y + dy }, w, h);
}

/** Quanto um giro da roda multiplica o zoom. A pinça do touchpad chega como roda com Ctrl, em passos miúdos. */
export function wheelFactor(deltaY: number, deltaMode: number, pinch: boolean): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-px * (pinch ? 0.01 : 0.0015));
}

/* --- Arrastar quadros ------------------------------------------------------
   Soltando sobre o palco: no miolo, o quadro vai para o destaque; fora dele,
   vale o canto do quadrante onde caiu. */

export type DropTarget = Corner | "center";

export function dropTarget(px: number, py: number, w: number, h: number, allowCenter: boolean): DropTarget {
  if (allowCenter && Math.abs(px - w / 2) <= w * 0.2 && Math.abs(py - h / 2) <= h * 0.25) return "center";
  return `${py < h / 2 ? "top" : "bottom"}-${px < w / 2 ? "left" : "right"}` as Corner;
}

/* --- Miniaturas ----------------------------------------------------------- */

export const MINI_GAP = 8;
export const MINI_MARGIN = 12;
/** Largura mínima do palco para reservar uma coluna lateral sem esmagar o vídeo. */
export const MINI_DOCK_MIN_STAGE_W = 640;

/** Largura de cada miniatura: acompanha o palco, dentro de um limite. */
export function miniWidth(stageW: number): number {
  return Math.round(clamp(stageW * 0.16, 132, 260));
}

/** Espaço horizontal reservado na lateral quando as miniaturas ficam ao lado do destaque. */
export function miniDockWidth(stageW: number): number {
  if (stageW < MINI_DOCK_MIN_STAGE_W) return 0;
  return miniWidth(stageW) + MINI_MARGIN + MINI_GAP;
}

/** Quantas miniaturas 16:9 cabem empilhadas na altura do palco (ao menos uma). */
export function miniCapacity(stageH: number, miniH: number, reserved = 0): number {
  const room = stageH - MINI_MARGIN * 2 - reserved;
  return Math.max(1, Math.floor((room + MINI_GAP) / (miniH + MINI_GAP)));
}

const CORNER_KEY = "myscreen:mini-corner";
const HIDDEN_KEY = "myscreen:mini-hidden";

export function parseCorner(raw: string | null): Corner {
  return CORNERS.includes(raw as Corner) ? (raw as Corner) : "bottom-right";
}

export function readMiniCorner(): Corner {
  try {
    return parseCorner(localStorage.getItem(CORNER_KEY));
  } catch {
    return "bottom-right";
  }
}

export function writeMiniCorner(corner: Corner): void {
  try {
    localStorage.setItem(CORNER_KEY, corner);
  } catch {
    // Sem armazenamento: vale só nesta sala.
  }
}

export function readMiniHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeMiniHidden(hidden: boolean): void {
  try {
    localStorage.setItem(HIDDEN_KEY, hidden ? "1" : "0");
  } catch {
    // Sem armazenamento: vale só nesta sala.
  }
}
