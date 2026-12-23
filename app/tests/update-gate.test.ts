import { describe, expect, it } from "vitest";
import { isUpdateRequired } from "@shared/updateGate";

describe("atualização obrigatória", () => {
  it("libera o app quando está atualizado e sem mínimo maior no servidor", () => {
    expect(isUpdateRequired({ state: "idle" }, "1.10.1", null)).toBe(false);
    expect(isUpdateRequired({ state: "checking" }, "1.10.1", "1.10.0")).toBe(false);
    expect(isUpdateRequired({ state: "uptodate", checkedAt: 1 }, "1.10.1", "1.10.1")).toBe(false);
    expect(isUpdateRequired({ state: "error", message: "offline" }, "1.10.1", null)).toBe(false);
  });

  it("bloqueia assim que uma versão nova é encontrada, baixada ou pronta", () => {
    expect(isUpdateRequired({ state: "available", version: "1.10.2" }, "1.10.1", null)).toBe(true);
    expect(
      isUpdateRequired(
        { state: "downloading", percent: 42, version: "1.10.2", transferred: 42, total: 100, bytesPerSecond: 10 },
        "1.10.1",
        null,
      ),
    ).toBe(true);
    expect(isUpdateRequired({ state: "ready", version: "1.10.2" }, "1.10.1", null)).toBe(true);
  });

  it("bloqueia quando o servidor exige versão mínima acima da instalada", () => {
    expect(isUpdateRequired({ state: "idle" }, "1.10.0", "1.10.1")).toBe(true);
    expect(isUpdateRequired({ state: "error", message: "offline" }, "1.10.0", "1.10.1")).toBe(true);
  });
});
