import { contentRect, toNormalized } from "@shared/remote/geometry";
import { COORD_MAX, WheelAccumulator, type InputEvent } from "@shared/remote/protocol";
import { NO_ZOOM, panBy, zoomAt, type Zoom } from "@/lib/stageLayout";

/**
 * Dedos na tela viram o mouse do outro lado. Dois jeitos, à escolha:
 *
 * - "touch": o dedo é o ponteiro. Tocar clica ali; arrastar arrasta.
 * - "trackpad": a tela é um touchpad. O dedo empurra o cursor, tocar clica onde
 *   ele está, segurar e arrastar arrasta. É o preciso, para tela de PC num
 *   celular.
 *
 * Nos dois: dois dedos rolam, pinça aproxima a imagem (só aqui), toque de dois
 * dedos é o botão direito. Controlando outro Android no "touch", o dedo vai ao
 * vivo: segurar lá é segurar aqui.
 *
 * Sem DOM nem React, para teste.
 */

export type TouchMode = "touch" | "trackpad";

export interface TouchDeps {
  send(ev: InputEvent): void;
  /** Tamanho do quadro na tela e do vídeo dentro dele. */
  size(): { w: number; h: number; videoW: number; videoH: number } | null;
  /** A imagem mudou de lugar ou o cursor andou: hora de redesenhar. */
  changed(): void;
  /** Um clique saiu dali (pixels do quadro). */
  clicked(x: number, y: number): void;
  /** Confirmação tátil: pegou para arrastar, ou clicou com o direito. */
  buzz(): void;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

type Finger = { x: number; y: number };
type Gesture =
  | { t: "idle" }
  /** Um dedo encostou; ainda não se sabe se é toque, arrasto ou o primeiro de dois. */
  | { t: "pending"; x: number; y: number }
  /** O botão esquerdo está apertado do outro lado. */
  | { t: "drag" }
  /** Trackpad: o dedo só empurra o cursor. */
  | { t: "cursor" }
  | { t: "two"; x: number; y: number; dist: number; kind: "?" | "scroll" | "pinch"; x0: number; y0: number; dist0: number }
  /** Já resolvido: espera todos os dedos saírem. */
  | { t: "done" };

const SLOP = 9;
const HOLD_MS = 420;
/** Num Android, o dedo só vai ao vivo depois disto: dá tempo de o segundo chegar. */
const LIVE_MS = 70;
const PINCH_SLOP = 22;
const SCROLL_GAIN = 2;
/** Trackpad: devagar é preciso, rápido atravessa a tela. */
const CURSOR_GAIN = 1.1;
const CURSOR_FAST = 0.05;
const CURSOR_MAX = 2.6;
/** Com zoom, a imagem acompanha o cursor antes de ele encostar na borda. */
const FOLLOW = 0.18;

export class TouchControl {
  mode: TouchMode = "trackpad";
  /** Do outro lado há um Android: toque ao vivo. */
  live = false;
  zoom: Zoom = NO_ZOOM;
  /** Posição do cursor no quadro remoto, 0..1. */
  cursor = { x: 0.5, y: 0.5 };

  private readonly fingers = new Map<number, Finger>();
  private g: Gesture = { t: "idle" };
  private timer: unknown = null;
  private readonly wheel = new WheelAccumulator();

  constructor(private readonly deps: TouchDeps) {}

  down(id: number, x: number, y: number): void {
    this.fingers.set(id, { x, y });
    if (this.fingers.size === 1) {
      this.g = { t: "pending", x, y };
      const live = this.live && this.mode === "touch";
      this.arm(live ? LIVE_MS : HOLD_MS, () => this.held(live));
    } else if (this.fingers.size === 2) {
      this.disarm();
      if (this.g.t === "drag") this.release();
      if (this.g.t === "done") return;
      const c = this.center();
      this.g = { t: "two", ...c, kind: "?", x0: c.x, y0: c.y, dist0: c.dist };
      this.wheel.reset();
    } else {
      this.g = { t: "done" };
    }
  }

  move(id: number, x: number, y: number): void {
    const f = this.fingers.get(id);
    if (!f) return;
    const dx = x - f.x;
    const dy = y - f.y;
    f.x = x;
    f.y = y;
    const g = this.g;
    if (g.t === "pending") {
      if (Math.hypot(x - g.x, y - g.y) < SLOP) return;
      this.disarm();
      if (this.mode === "trackpad") {
        this.g = { t: "cursor" };
        this.push(x - g.x, y - g.y);
      } else {
        // O arrasto começa onde o dedo encostou, não onde ele passou da folga.
        this.g = this.press(g.x, g.y) ? { t: "drag" } : { t: "done" };
        this.point(x, y);
      }
    } else if (g.t === "cursor") {
      this.push(dx, dy);
    } else if (g.t === "drag") {
      if (this.mode === "trackpad") this.push(dx, dy);
      else this.point(x, y);
    } else if (g.t === "two") {
      this.twoFingers(g);
    }
  }

  up(id: number): void {
    const f = this.fingers.get(id);
    if (!f) return;
    this.fingers.delete(id);
    const g = this.g;
    if (g.t === "pending") {
      this.disarm();
      this.tap(0, g.x, g.y);
      this.g = { t: "idle" };
    } else if (g.t === "drag") {
      this.release();
    } else if (g.t === "two") {
      if (g.kind === "?") this.tap(2, g.x0, g.y0);
      this.g = { t: "done" };
    }
    if (this.fingers.size === 0) this.g = { t: "idle" };
  }

  /** O sistema tomou o gesto, a sessão acabou: nada fica apertado. */
  cancel(): void {
    this.disarm();
    if (this.g.t === "drag") this.release();
    this.fingers.clear();
    this.g = { t: "idle" };
  }

  resetZoom(): void {
    this.zoom = NO_ZOOM;
    this.deps.changed();
  }

  /** Clique no lugar do cursor (ou no meio do que se vê, no modo toque). */
  click(button: number): void {
    const s = this.deps.size();
    if (!s) return;
    const [x, y] = this.mode === "trackpad" ? this.cursorAt(s) : [s.w / 2, s.h / 2];
    this.tapAt(button, x, y);
  }

  /** Onde o cursor aparece no quadro, em pixels. */
  cursorAt(s: { w: number; h: number; videoW: number; videoH: number }): [number, number] {
    const r = contentRect(s.w, s.h, s.videoW, s.videoH);
    const z = this.zoom;
    return [(r.x + this.cursor.x * r.w) * z.s + z.x * s.w, (r.y + this.cursor.y * r.h) * z.s + z.y * s.h];
  }

  // ------------------------------------------------------------ gestos

  private held(live: boolean): void {
    this.timer = null;
    if (this.g.t !== "pending") return;
    const { x, y } = this.g;
    if (live) {
      this.g = this.press(x, y) ? { t: "drag" } : { t: "done" };
    } else if (this.mode === "trackpad") {
      const [x, y] = this.norm(this.cursor.x, this.cursor.y);
      this.deps.buzz();
      this.deps.send({ t: "button", button: 0, down: true, x, y });
      this.g = { t: "drag" };
    } else {
      this.deps.buzz();
      this.tapAt(2, x, y);
      this.g = { t: "done" };
    }
  }

  private twoFingers(g: Extract<Gesture, { t: "two" }>): void {
    const c = this.center();
    const s = this.deps.size();
    if (!s) return;
    if (g.kind === "?") {
      if (Math.abs(c.dist - g.dist0) > PINCH_SLOP) g.kind = "pinch";
      else if (Math.hypot(c.x - g.x0, c.y - g.y0) > SLOP) g.kind = "scroll";
      else return;
    }
    const dx = c.x - g.x;
    const dy = c.y - g.y;
    if (g.kind === "pinch") {
      const factor = g.dist > 0 ? c.dist / g.dist : 1;
      this.zoom = panBy(zoomAt(this.zoom, factor, g.x / s.w, g.y / s.h, 1, 1), dx / s.w, dy / s.h, 1, 1);
      this.deps.changed();
    } else {
      const at = this.mode === "trackpad" ? this.norm(this.cursor.x, this.cursor.y) : this.remote(g.x0, g.y0, true);
      // O conteúdo segue os dedos: dedo para cima mostra o que está embaixo.
      const w = this.wheel.add(-dx * SCROLL_GAIN, -dy * SCROLL_GAIN, 0);
      if (at && (w.dx !== 0 || w.dy !== 0)) this.deps.send({ t: "wheel", ...w, x: at[0], y: at[1] });
    }
    g.x = c.x;
    g.y = c.y;
    g.dist = c.dist;
  }

  private center() {
    const [a, b] = [...this.fingers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  private tap(button: number, x: number, y: number): void {
    const s = this.deps.size();
    if (!s) return;
    if (this.mode === "trackpad") [x, y] = this.cursorAt(s);
    this.tapAt(button, x, y);
  }

  private tapAt(button: number, x: number, y: number): void {
    const at = this.remote(x, y);
    if (!at) return;
    const ev = { t: "button" as const, button, x: at[0], y: at[1] };
    this.deps.send({ ...ev, down: true });
    this.deps.send({ ...ev, down: false });
    this.deps.clicked(x, y);
  }

  private press(x: number, y: number): boolean {
    const at = this.remote(x, y);
    if (!at) return false;
    this.deps.send({ t: "button", button: 0, down: true, x: at[0], y: at[1] });
    this.deps.clicked(x, y);
    this.remember(at);
    return true;
  }

  private release(): void {
    const [x, y] = this.norm(this.cursor.x, this.cursor.y);
    this.deps.send({ t: "button", button: 0, down: false, x, y });
    this.g = { t: "done" };
  }

  private point(x: number, y: number): void {
    const at = this.remote(x, y, true);
    if (!at) return;
    this.remember(at);
    this.deps.send({ t: "move", x: at[0], y: at[1] });
  }

  private push(dx: number, dy: number): void {
    const s = this.deps.size();
    if (!s) return;
    const r = contentRect(s.w, s.h, s.videoW, s.videoH);
    if (r.w <= 0 || r.h <= 0) return;
    const gain = Math.min(CURSOR_MAX, CURSOR_GAIN + Math.hypot(dx, dy) * CURSOR_FAST);
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    this.cursor = {
      x: clamp(this.cursor.x + (dx * gain) / (r.w * this.zoom.s)),
      y: clamp(this.cursor.y + (dy * gain) / (r.h * this.zoom.s)),
    };
    this.follow(s);
    const [x, y] = this.norm(this.cursor.x, this.cursor.y);
    this.deps.send({ t: "move", x, y });
    this.deps.changed();
  }

  private follow(s: { w: number; h: number; videoW: number; videoH: number }): void {
    if (this.zoom.s <= 1) return;
    const [cx, cy] = this.cursorAt(s);
    const over = (at: number, size: number) => {
      const edge = size * FOLLOW;
      return at < edge ? edge - at : at > size - edge ? size - edge - at : 0;
    };
    this.zoom = panBy(this.zoom, over(cx, s.w) / s.w, over(cy, s.h) / s.h, 1, 1);
  }

  // ------------------------------------------------------------ coordenadas

  /** Ponto do quadro (com o zoom que estiver) → 0..65535 do vídeo; null na tarja. */
  private remote(px: number, py: number, clamp = false): [number, number] | null {
    const s = this.deps.size();
    if (!s) return null;
    const z = this.zoom;
    return toNormalized(
      (px - z.x * s.w) / z.s,
      (py - z.y * s.h) / z.s,
      contentRect(s.w, s.h, s.videoW, s.videoH),
      clamp,
    );
  }

  private norm(x: number, y: number): [number, number] {
    return [Math.round(x * COORD_MAX), Math.round(y * COORD_MAX)];
  }

  private remember(at: [number, number]): void {
    this.cursor = { x: at[0] / COORD_MAX, y: at[1] / COORD_MAX };
  }

  private arm(ms: number, fn: () => void): void {
    this.disarm();
    this.timer = this.deps.setTimer(fn, ms);
  }

  private disarm(): void {
    if (this.timer !== null) this.deps.clearTimer(this.timer);
    this.timer = null;
  }
}

/**
 * O teclado na tela não manda teclas, manda o campo já mudado (corretor,
 * deslizar, sugestão). O que saiu do fim vira Backspace; o que entrou, texto.
 */
export function diffTyped(before: string, after: string): { erase: number; insert: string } {
  const a = [...before];
  const b = [...after];
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  return { erase: a.length - same, insert: b.slice(same).join("") };
}
