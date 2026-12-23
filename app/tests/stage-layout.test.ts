import { describe, expect, it } from "vitest";
import {
  NO_ZOOM,
  ZOOM_MAX,
  clampZoom,
  dropTarget,
  miniCapacity,
  miniDockWidth,
  miniWidth,
  panBy,
  parseCorner,
  wheelFactor,
  zoomAt,
} from "@/lib/stageLayout";

const W = 1600;
const H = 900;

describe("zoom do quadro", () => {
  it("mantém parado o ponto sob o mouse", () => {
    const z = zoomAt(NO_ZOOM, 2, 400, 300, W, H);
    expect(z.s).toBe(2);
    // O ponto (400, 300) da imagem continua em (400, 300) na tela.
    expect(400 * z.s + z.x).toBeCloseTo(400);
    expect(300 * z.s + z.y).toBeCloseTo(300);
  });

  it("não passa de 8× nem fica abaixo de 1×", () => {
    expect(zoomAt({ s: 6, x: 0, y: 0 }, 4, 0, 0, W, H).s).toBe(ZOOM_MAX);
    expect(zoomAt({ s: 2, x: -100, y: -100 }, 0.1, 0, 0, W, H)).toEqual(NO_ZOOM);
  });

  it("não deixa a imagem descolar da borda", () => {
    const z = panBy({ s: 2, x: -800, y: -450 }, 5000, -5000, W, H);
    expect(z.x).toBe(0);
    expect(z.y).toBe(H * (1 - 2));
  });

  it("de volta a 1× zera o deslocamento", () => {
    expect(clampZoom({ s: 1, x: -50, y: -20 }, W, H)).toEqual(NO_ZOOM);
  });

  it("roda para cima aproxima, para baixo afasta", () => {
    expect(wheelFactor(-100, 0, false)).toBeGreaterThan(1);
    expect(wheelFactor(100, 0, false)).toBeLessThan(1);
    // Linhas valem mais que pixels.
    expect(wheelFactor(-3, 1, false)).toBeGreaterThan(wheelFactor(-3, 0, false));
  });
});

describe("soltar um quadro no palco", () => {
  it("no miolo, vai para o destaque", () => {
    expect(dropTarget(W / 2, H / 2, W, H, true)).toBe("center");
  });

  it("sem destaque possível, o miolo vale o canto mais perto", () => {
    expect(dropTarget(W / 2 + 1, H / 2 + 1, W, H, false)).toBe("bottom-right");
  });

  it("fora do miolo, vale o quadrante", () => {
    expect(dropTarget(10, 10, W, H, true)).toBe("top-left");
    expect(dropTarget(W - 10, 10, W, H, true)).toBe("top-right");
    expect(dropTarget(10, H - 10, W, H, true)).toBe("bottom-left");
    expect(dropTarget(W - 10, H - 10, W, H, true)).toBe("bottom-right");
  });
});

describe("miniaturas", () => {
  it("largura acompanha o palco dentro de um limite", () => {
    expect(miniWidth(400)).toBe(132);
    expect(miniWidth(1200)).toBe(192);
    expect(miniWidth(4000)).toBe(260);
  });

  it("reserva coluna lateral em palcos largos e volta a flutuar em telas estreitas", () => {
    expect(miniDockWidth(400)).toBe(0);
    expect(miniDockWidth(639)).toBe(0);
    expect(miniDockWidth(640)).toBe(miniWidth(640) + 20);
    expect(miniDockWidth(1920)).toBe(280);
  });

  it("empilha só o que cabe, e sempre ao menos uma", () => {
    expect(miniCapacity(900, 108)).toBe(7);
    expect(miniCapacity(240, 108)).toBe(1);
    expect(miniCapacity(100, 108)).toBe(1);
  });

  it("canto desconhecido volta ao padrão", () => {
    expect(parseCorner("top-left")).toBe("top-left");
    expect(parseCorner("meio")).toBe("bottom-right");
    expect(parseCorner(null)).toBe("bottom-right");
  });
});
