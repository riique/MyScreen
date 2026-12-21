import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_ACTIONS,
  duplicateShortcut,
  normalizeShortcut,
  parseShortcuts,
  shortcutFromKey,
} from "@shared/shortcuts";

const key = (code: string, mods: Partial<Record<"ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("atalhos globais", () => {
  it("o padrão não rouba colar nem salvar dos outros programas", () => {
    const taken = ["Ctrl+Shift+V", "Ctrl+Shift+S", "Ctrl+V", "Ctrl+C", "Ctrl+S"];
    for (const a of SHORTCUT_ACTIONS) {
      expect(taken).not.toContain(DEFAULT_SHORTCUTS[a]);
      expect(normalizeShortcut(DEFAULT_SHORTCUTS[a])).toBe(DEFAULT_SHORTCUTS[a]);
    }
    expect(duplicateShortcut(DEFAULT_SHORTCUTS)).toBeNull();
  });
  it("põe em ordem e recusa o que não serve", () => {
    expect(normalizeShortcut("Shift+Ctrl+M")).toBe("Ctrl+Shift+M");
    expect(normalizeShortcut("")).toBe("");
    for (const bad of ["M", "Shift+M", "Ctrl+", "Ctrl+Ctrl+M", "Super+M", "Ctrl+Enter", "Ctrl+F25", 3, null]) {
      expect(normalizeShortcut(bad)).toBeNull();
    }
  });
  it("não deixa tomar o atalho de emergência do controle remoto", () => {
    expect(normalizeShortcut("Ctrl+Alt+Shift+S")).toBeNull();
  });
  it("lê a tecla física", () => {
    expect(shortcutFromKey(key("KeyM", { ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+M");
    expect(shortcutFromKey(key("F9", { altKey: true }))).toBe("Alt+F9");
    expect(shortcutFromKey(key("ControlLeft", { ctrlKey: true }))).toBeNull();
    expect(shortcutFromKey(key("KeyM"))).toBeNull();
  });
  it("mescla só o que é válido e acha repetidos", () => {
    const s = parseShortcuts({ cam: "Alt+C", mic: "lixo", outro: "Ctrl+X" });
    expect(s).toEqual({ ...DEFAULT_SHORTCUTS, cam: "Alt+C" });
    expect(duplicateShortcut({ mic: "Alt+C", cam: "Alt+C", "stop-share": "" })).toBe("Alt+C");
    expect(duplicateShortcut({ mic: "", cam: "", "stop-share": "" })).toBeNull();
  });
});
