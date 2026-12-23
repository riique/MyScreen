import { describe, expect, it } from "vitest";
import { COORD_MAX, type InputEvent } from "../src/shared/remote/protocol";
import { TouchControl, diffTyped, type TouchMode } from "../src/renderer/components/conference/remote/touchControl";

function setup(mode: TouchMode, { live = false, w = 400, h = 225 } = {}) {
  const sent: InputEvent[] = [];
  let timer: (() => void) | null = null;
  const c = new TouchControl({
    send: (ev) => sent.push(ev),
    size: () => ({ w, h, videoW: 1920, videoH: 1080 }),
    changed: () => {},
    clicked: () => {},
    buzz: () => {},
    setTimer: (fn) => (timer = fn),
    clearTimer: () => (timer = null),
  });
  c.mode = mode;
  c.live = live;
  const hold = () => {
    const fn = timer;
    timer = null;
    fn?.();
  };
  return { c, sent, hold };
}
const buttons = (sent: InputEvent[]) => sent.flatMap((e) => (e.t === "button" ? [`${e.button}${e.down ? "+" : "-"}`] : []));
const mid = Math.round(COORD_MAX / 2);

describe("toque direto", () => {
  it("tocar clica onde o dedo está", () => {
    const { c, sent } = setup("touch");
    c.down(1, 200, 112.5);
    expect(sent).toEqual([]);
    c.up(1);
    expect(sent).toEqual([
      { t: "button", button: 0, x: mid, y: mid, down: true },
      { t: "button", button: 0, x: mid, y: mid, down: false },
    ]);
  });

  it("arrastar aperta onde encostou e solta onde parou", () => {
    const { c, sent } = setup("touch");
    c.down(1, 0, 0);
    c.move(1, 5, 0);
    expect(sent).toEqual([]);
    c.move(1, 100, 0);
    c.move(1, 400, 225);
    c.up(1);
    expect(buttons(sent)).toEqual(["0+", "0-"]);
    expect(sent[0]).toMatchObject({ x: 0, y: 0 });
    expect(sent.at(-1)).toMatchObject({ x: COORD_MAX, y: COORD_MAX, down: false });
  });

  it("segurar parado é o botão direito, uma vez só", () => {
    const { c, sent, hold } = setup("touch");
    c.down(1, 200, 100);
    hold();
    c.move(1, 300, 100);
    c.up(1);
    expect(buttons(sent)).toEqual(["2+", "2-"]);
  });

  it("num Android, segurar aqui é segurar lá", () => {
    const { c, sent, hold } = setup("touch", { live: true });
    c.down(1, 200, 100);
    hold();
    expect(buttons(sent)).toEqual(["0+"]);
    c.up(1);
    expect(buttons(sent)).toEqual(["0+", "0-"]);
  });

  it("toque na tarja preta não sai", () => {
    const { c, sent } = setup("touch", { h: 800 });
    c.down(1, 200, 20);
    c.up(1);
    c.down(1, 200, 20);
    c.move(1, 200, 400);
    c.up(1);
    expect(sent.filter((e) => e.t === "button")).toEqual([]);
  });

  it("com zoom, o ponto é o que se vê", () => {
    const { c, sent } = setup("touch");
    c.zoom = { s: 2, x: -1, y: -1 }; // canto de baixo à direita
    c.down(1, 0, 0);
    c.up(1);
    expect(sent[0]).toMatchObject({ x: mid, y: mid });
  });
});

describe("touchpad", () => {
  it("o dedo empurra o cursor sem clicar, e o toque clica nele", () => {
    const { c, sent } = setup("trackpad");
    c.down(1, 50, 50);
    c.move(1, 90, 50);
    c.up(1);
    expect(buttons(sent)).toEqual([]);
    expect(c.cursor.x).toBeGreaterThan(0.5);
    expect(c.cursor.y).toBe(0.5);
    const x = Math.round(c.cursor.x * COORD_MAX);
    c.down(1, 10, 200);
    c.up(1);
    expect(buttons(sent)).toEqual(["0+", "0-"]);
    const click = sent.at(-1) as Extract<InputEvent, { t: "button" }>;
    expect(Math.abs(click.x - x)).toBeLessThanOrEqual(1);
  });

  it("segurar e arrastar arrasta de verdade", () => {
    const { c, sent, hold } = setup("trackpad");
    c.down(1, 50, 50);
    hold();
    c.move(1, 80, 50);
    c.up(1);
    expect(sent.map((e) => e.t)).toEqual(["button", "move", "button"]);
    expect(buttons(sent)).toEqual(["0+", "0-"]);
  });

  it("o cursor não sai da tela", () => {
    const { c } = setup("trackpad");
    c.down(1, 0, 0);
    for (let i = 1; i < 60; i++) c.move(1, i * -50, i * -50);
    expect(c.cursor).toEqual({ x: 0, y: 0 });
  });
});

describe("dois dedos", () => {
  it("juntos rolam: dedo para cima mostra o que está embaixo", () => {
    const { c, sent } = setup("touch");
    c.down(1, 180, 200);
    c.down(2, 220, 200);
    for (let y = 195; y >= 100; y -= 5) {
      c.move(1, 180, y);
      c.move(2, 220, y);
    }
    c.up(1);
    c.up(2);
    const wheel = sent.filter((e) => e.t === "wheel");
    expect(wheel.length).toBeGreaterThan(0);
    expect(wheel.every((e) => e.dy < 0 && e.dx === 0)).toBe(true);
    expect(buttons(sent)).toEqual([]);
  });

  it("abrindo aproximam a imagem, sem mandar nada", () => {
    const { c, sent } = setup("touch");
    c.down(1, 190, 100);
    c.down(2, 210, 100);
    c.move(1, 140, 100);
    c.move(2, 260, 100);
    c.up(1);
    c.up(2);
    expect(c.zoom.s).toBeGreaterThan(1.5);
    expect(sent).toEqual([]);
  });

  it("um toque dos dois é o botão direito", () => {
    const { c, sent } = setup("trackpad");
    c.down(1, 180, 100);
    c.down(2, 220, 100);
    c.up(2);
    c.up(1);
    expect(buttons(sent)).toEqual(["2+", "2-"]);
  });

  it("o segundo dedo no meio de um arrasto solta o botão", () => {
    const { c, sent } = setup("touch");
    c.down(1, 100, 100);
    c.move(1, 150, 100);
    c.down(2, 200, 100);
    expect(buttons(sent)).toEqual(["0+", "0-"]);
  });

  it("cancelar nunca deixa nada apertado", () => {
    const { c, sent } = setup("touch");
    c.down(1, 100, 100);
    c.move(1, 150, 100);
    c.cancel();
    expect(buttons(sent)).toEqual(["0+", "0-"]);
    c.up(1);
    expect(buttons(sent)).toEqual(["0+", "0-"]);
  });
});

describe("o que o teclado na tela mudou", () => {
  it.each([
    ["   ", "   o", 0, "o"],
    ["   casa", "   cas", 1, ""],
    ["   voce", "   você", 1, "ê"],
    ["   oi 😀", "   oi ", 1, ""],
    ["   ", "   ", 0, ""],
  ])("%j → %j", (before, after, erase, insert) => {
    expect(diffTyped(before, after)).toEqual({ erase, insert });
  });
});
