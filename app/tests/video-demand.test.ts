import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SizedCache } from "@/lib/sizedCache";
import { DOWNGRADE_DELAY_MS, VideoDemand, wantForWidth } from "@/lib/videoDemand";
import { SCREEN_BITRATE, SCREEN_LOW_LAYER, type ScreenResolution } from "@shared/media";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup() {
  const calls: string[] = [];
  return { calls, demand: new VideoDemand((key, want) => calls.push(`${key}=${want}`)) };
}

describe("qualidade pedida ao servidor", () => {
  it("miniatura pede a leve; destaque pede a alta na hora", () => {
    const { calls, demand } = setup();
    demand.set("ana", "mini", "low");
    demand.set("ana", "stage", "high");
    expect(calls).toEqual(["ana=low", "ana=high"]);
  });
  it("vale quem mais exige: a janela separada segura a alta", () => {
    const { calls, demand } = setup();
    demand.set("ana", "stage", "high");
    demand.set("ana", "popout", "high");
    demand.set("ana", "stage", null);
    vi.advanceTimersByTime(DOWNGRADE_DELAY_MS * 2);
    expect(calls).toEqual(["ana=high"]);
    demand.set("ana", "popout", null);
    vi.advanceTimersByTime(DOWNGRADE_DELAY_MS * 2);
    expect(calls).toEqual(["ana=high", "ana=low"]);
  });
  it("passear entre destaque e grade não fica trocando de camada", () => {
    const { calls, demand } = setup();
    demand.set("ana", "a", "high");
    demand.set("ana", "a", null);
    vi.advanceTimersByTime(DOWNGRADE_DELAY_MS / 2);
    demand.set("ana", "b", "high");
    vi.advanceTimersByTime(DOWNGRADE_DELAY_MS * 2);
    expect(calls).toEqual(["ana=high"]);
  });
  it("vídeo publicado de novo recebe o pedido outra vez", () => {
    const { calls, demand } = setup();
    demand.set("ana", "stage", "high");
    demand.refresh("ana");
    demand.refresh("bia");
    expect(calls).toEqual(["ana=high", "ana=high", "bia=low"]);
  });
  it("quadro no limite não fica piscando", () => {
    expect(wantForWidth(1000, "low")).toBe("high");
    expect(wantForWidth(700, "high")).toBe("high");
    expect(wantForWidth(700, "low")).toBe("low");
    expect(wantForWidth(300, "high")).toBe("low");
  });
  it("a camada leve custa uma fração da inteira", () => {
    for (const r of Object.keys(SCREEN_LOW_LAYER) as ScreenResolution[]) {
      expect(SCREEN_LOW_LAYER[r].bitrate).toBeLessThanOrEqual(SCREEN_BITRATE[r] / 4);
    }
  });
});

describe("SizedCache", () => {
  it("tira o usado há mais tempo ao passar do teto", () => {
    const c = new SizedCache<string, number>(100);
    c.set("a", 1, 40);
    c.set("b", 2, 40);
    c.get("a");
    c.set("c", 3, 40);
    expect([c.get("a"), c.get("b"), c.get("c")]).toEqual([1, undefined, 3]);
  });
  it("guarda um item maior que o teto sozinho, e renomeia", () => {
    const c = new SizedCache<string, number>(100);
    c.set("a", 1, 10);
    c.set("grande", 2, 500);
    expect([c.get("a"), c.get("grande")]).toEqual([undefined, 2]);
    c.rename("grande", "novo");
    expect([c.get("grande"), c.get("novo")]).toEqual([undefined, 2]);
  });
});
