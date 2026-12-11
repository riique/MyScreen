import { describe, expect, it } from "vitest";
import { parseThemeLock } from "../src/renderer/lib/theme";
import {
  decodeThemeMessage,
  encodeLockAttr,
  encodeThemeMessage,
  parseAssignments,
  parseLockAttr,
  personKey,
  reconcile,
} from "../src/renderer/lib/themeAssign";
import { THEME_LIST, isThemeChoice } from "../src/renderer/lib/themes";

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

describe("paletas dos temas", () => {
  for (const t of THEME_LIST.filter((t) => t.tokens)) {
    const k = t.tokens!;
    it(`${t.name}: texto legível (AA) no chão, na superfície e no recuo`, () => {
      for (const bg of [k.paper, k.sheet, k.band]) {
        expect(contrast(k.ink, bg)).toBeGreaterThanOrEqual(7);
        expect(contrast(k["ink-2"], bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(k["ink-3"], bg)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(k.ink, k["signal-wash"])).toBeGreaterThanOrEqual(4.5);
    });
    it(`${t.name}: texto do botão principal legível`, () => {
      expect(contrast(k["on-signal"], k.signal)).toBeGreaterThanOrEqual(4.5);
    });
    it(`${t.name}: cores em hex de 6 dígitos (a barra nativa só aceita isso)`, () => {
      for (const v of Object.values(k)) expect(v).toMatch(/^#[0-9a-f]{6}$/i);
    });
  }

  it("valida a escolha guardada", () => {
    expect(isThemeChoice("omori")).toBe(true);
    expect(isThemeChoice("system")).toBe(true);
    expect(isThemeChoice("pico")).toBe(false);
    expect(isThemeChoice(null)).toBe(false);
  });
});

describe("tema travado por outra pessoa", () => {
  const me = "11111111-aaaa";
  const other = "22222222-bbbb";

  it("envia quando a pessoa está sem trava", () => {
    expect(reconcile("doki", null, me)).toEqual({ t: "assign", theme: "doki", by: me });
  });

  it("não reenvia o que já vale", () => {
    expect(reconcile("doki", { byKey: me, theme: "doki" }, me)).toBeNull();
  });

  it("corrige quando a sua trava está com outro tema", () => {
    expect(reconcile("shadow", { byKey: me, theme: "doki" }, me)).toEqual({ t: "assign", theme: "shadow", by: me });
  });

  it("respeita a trava de outra pessoa (sem cabo de guerra)", () => {
    expect(reconcile("shadow", { byKey: other, theme: "doki" }, me)).toBeNull();
  });

  it("tira a trava que você desfez enquanto a pessoa estava fora", () => {
    expect(reconcile(null, { byKey: me, theme: "omori" }, me)).toEqual({ t: "clear", by: me });
    expect(reconcile(null, { byKey: other, theme: "omori" }, me)).toBeNull();
    expect(reconcile(null, null, me)).toBeNull();
  });

  it("mensagem vai e volta; lixo é recusado", () => {
    const msg = { t: "assign", theme: "matrix", by: me } as const;
    expect(decodeThemeMessage(encodeThemeMessage(msg))).toEqual(msg);
    expect(decodeThemeMessage(encodeThemeMessage({ t: "clear", by: me }))).toEqual({ t: "clear", by: me });
    const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
    expect(decodeThemeMessage(enc({ t: "assign", theme: "nao-existe", by: me }))).toBeNull();
    expect(decodeThemeMessage(enc({ t: "assign", theme: "doki", by: "x" }))).toBeNull();
    expect(decodeThemeMessage(new TextEncoder().encode("{"))).toBeNull();
    expect(decodeThemeMessage(new Uint8Array(600))).toBeNull();
  });

  it("atributo de trava", () => {
    expect(parseLockAttr(encodeLockAttr({ byKey: me, theme: "vaporwave" }))).toEqual({ byKey: me, theme: "vaporwave" });
    expect(encodeLockAttr(null)).toBe("");
    expect(parseLockAttr("")).toBeNull();
    expect(parseLockAttr(`${me}|nada`)).toBeNull();
  });

  it("a pessoa é reconhecida pelo nome entre reuniões", () => {
    expect(personKey({ name: " Ana ", identity: "x1" })).toBe("name:ana");
    expect(personKey({ name: "", identity: "x1" })).toBe("id:x1");
  });

  it("lê trava e lista guardadas com tolerância", () => {
    expect(parseThemeLock(JSON.stringify({ theme: "omori", byKey: me, byName: "Ana", at: 1 }))).toEqual({
      theme: "omori",
      byKey: me,
      byName: "Ana",
      at: 1,
    });
    expect(parseThemeLock(JSON.stringify({ theme: "omori" }))).toBeNull();
    expect(parseThemeLock("lixo")).toBeNull();
    expect(parseAssignments(JSON.stringify({ "name:ana": { theme: "doki", name: "Ana", at: 2 }, ruim: { theme: "x" } }))).toEqual({
      "name:ana": { theme: "doki", name: "Ana", at: 2 },
    });
  });
});
