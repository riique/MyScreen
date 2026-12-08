import { describe, expect, it } from "vitest";
import {
  canSwitchTo,
  encodeShareScreens,
  encodeSwitchRequest,
  parseShareScreens,
  parseSwitchRequest,
  screenKey,
  type ShareScreensInfo,
} from "@shared/shareScreens";

const info: ShareScreensInfo = {
  current: "2528732444",
  screens: [
    { key: "2528732444", name: "Tela 1 (principal)", detail: "2560 × 1440", locked: false },
    { key: "2779098405", name: "Tela 2", detail: "1920 × 1080", locked: false },
    { key: "screen:2:0", name: "Tela 3", detail: null, locked: true },
  ],
};

describe("atributo das telas", () => {
  it("vai e volta igual", () => {
    expect(parseShareScreens(encodeShareScreens(info))).toEqual(info);
  });

  it("recusa o que não está no formato", () => {
    expect(parseShareScreens(undefined)).toBeNull();
    expect(parseShareScreens("")).toBeNull();
    expect(parseShareScreens("{")).toBeNull();
    expect(parseShareScreens(JSON.stringify({ c: "x", s: [] }))).toBeNull(); // o atual não está na lista
    expect(parseShareScreens(JSON.stringify({ c: "a", s: [{ k: "a", n: "A" }, { k: "a", n: "B" }] }))).toBeNull();
    expect(parseShareScreens(JSON.stringify({ c: "a b", s: [{ k: "a b", n: "A" }] }))).toBeNull();
    expect(
      parseShareScreens(JSON.stringify({ c: "a", s: Array.from({ length: 17 }, (_, i) => ({ k: i ? `k${i}` : "a", n: "x" })) })),
    ).toBeNull();
  });

  it("a chave prefere o id do monitor", () => {
    expect(screenKey({ id: "screen:1:0", displayId: "2779098405" })).toBe("2779098405");
    expect(screenKey({ id: "screen:1:0", displayId: null })).toBe("screen:1:0");
  });
});

describe("pedido de troca", () => {
  it("vai e volta, e recusa lixo", () => {
    expect(parseSwitchRequest(encodeSwitchRequest("2779098405"))).toBe("2779098405");
    expect(parseSwitchRequest(new TextEncoder().encode("nada"))).toBeNull();
    expect(parseSwitchRequest(new TextEncoder().encode(JSON.stringify({ k: "../x y" })))).toBeNull();
    expect(parseSwitchRequest(new Uint8Array(300))).toBeNull();
  });

  it("só atende monitor existente, destravado e diferente do atual", () => {
    expect(canSwitchTo(info, "2779098405")).toBe(true);
    expect(canSwitchTo(info, "2528732444")).toBe(false);
    expect(canSwitchTo(info, "screen:2:0")).toBe(false);
    expect(canSwitchTo(info, "outro")).toBe(false);
    expect(canSwitchTo(null, "2779098405")).toBe(false);
  });
});
