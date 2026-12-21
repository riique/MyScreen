/** Tamanho e posição da janela entre uma abertura e outra. Puro, para teste. */

export type Bounds = { x: number; y: number; width: number; height: number };
export type SavedWindow = { bounds: Bounds; maximized: boolean };

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 100_000;

export function parseSavedWindow(raw: unknown): SavedWindow | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { bounds, maximized } = raw as { bounds?: Partial<Bounds>; maximized?: unknown };
  if (!bounds || !num(bounds.x) || !num(bounds.y) || !num(bounds.width) || !num(bounds.height)) return null;
  return {
    bounds: { x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.round(bounds.width), height: Math.round(bounds.height) },
    maximized: maximized === true,
  };
}

/** O que precisa aparecer da barra de título para dar para pegar a janela. */
const GRAB_W = 160;
const GRAB_H = 32;

/**
 * Encaixa a janela guardada nos monitores de agora. null quando ela cairia
 * fora de todos (monitor desligado): quem chama centraliza no padrão.
 */
export function fitWindow(saved: Bounds, areas: readonly Bounds[], min: { width: number; height: number }): Bounds | null {
  for (const a of areas) {
    const width = Math.max(min.width, Math.min(saved.width, a.width));
    const height = Math.max(min.height, Math.min(saved.height, a.height));
    const visibleW = Math.min(saved.x + width, a.x + a.width) - Math.max(saved.x, a.x);
    const top = saved.y >= a.y - 8 && saved.y + GRAB_H <= a.y + a.height;
    if (visibleW >= GRAB_W && top) return { x: saved.x, y: Math.max(saved.y, a.y), width, height };
  }
  return null;
}
