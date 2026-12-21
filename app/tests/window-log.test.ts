import { describe, expect, it } from "vitest";
import { redact } from "@shared/redact";
import { fitWindow, parseSavedWindow } from "@shared/windowBounds";

const min = { width: 900, height: 600 };
const main = { x: 0, y: 0, width: 1920, height: 1040 };
const left = { x: -1920, y: 0, width: 1920, height: 1080 };

describe("posição da janela", () => {
  it("volta para onde estava, inclusive no segundo monitor", () => {
    const b = { x: -1800, y: 40, width: 1200, height: 800 };
    expect(fitWindow(b, [main, left], min)).toEqual(b);
  });
  it("monitor desligado: não abre fora da tela", () => {
    expect(fitWindow({ x: -1800, y: 40, width: 1200, height: 800 }, [main], min)).toBeNull();
    expect(fitWindow({ x: 200, y: 5000, width: 1200, height: 800 }, [main], min)).toBeNull();
  });
  it("não passa do tamanho do monitor nem do mínimo", () => {
    expect(fitWindow({ x: 0, y: 0, width: 4000, height: 3000 }, [main], min)).toEqual({ x: 0, y: 0, width: 1920, height: 1040 });
    expect(fitWindow({ x: 0, y: 0, width: 10, height: 10 }, [main], min)).toEqual({ x: 0, y: 0, ...min });
  });
  it("recusa arquivo estragado", () => {
    expect(parseSavedWindow(null)).toBeNull();
    expect(parseSavedWindow({ bounds: { x: 1, y: 2, width: "a", height: 3 } })).toBeNull();
    expect(parseSavedWindow({ bounds: { x: 1.4, y: 2, width: 900, height: 600 }, maximized: true })).toEqual({
      bounds: { x: 1, y: 2, width: 900, height: 600 },
      maximized: true,
    });
  });
});

describe("registro sem segredos", () => {
  it("esconde tokens e senhas", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbmEifQ.c2lnbmF0dXJh";
    for (const line of [
      `falhou wss://x/rtc?access_token=${jwt}&auto=1`,
      `Authorization: Bearer ${jwt}`,
      `{"token":"${jwt}"}`,
      `{"password":"segredo123"}`,
      "senha errada em ?password=segredo123",
    ]) {
      expect(redact(line)).not.toMatch(/c2lnbmF0dXJh|segredo123/);
    }
    expect(redact("Erro ao abrir o som do PC: 0x88890008")).toBe("Erro ao abrir o som do PC: 0x88890008");
  });
});
