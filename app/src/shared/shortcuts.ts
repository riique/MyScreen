/**
 * Atalhos globais da chamada: a forma guardada ("Ctrl+Shift+M"), a leitura de
 * uma tecla apertada e as regras do que vale. Puro, para teste.
 *
 * Um atalho global tira a combinação de TODOS os programas enquanto a chamada
 * dura. Por isso o padrão evita as que outros usam: Ctrl+Shift+V é "colar sem
 * formatação" em meio mundo, e ligava a câmera de quem só queria colar.
 */

import type { ShortcutAction } from "./ipc";

export type Shortcuts = Record<ShortcutAction, string>;

export const SHORTCUT_ACTIONS: readonly ShortcutAction[] = ["mic", "cam", "stop-share"];

export const SHORTCUT_LABEL: Record<ShortcutAction, string> = {
  mic: "Ligar ou silenciar o microfone",
  cam: "Ligar ou desligar a câmera",
  "stop-share": "Parar de compartilhar a tela",
};

export const DEFAULT_SHORTCUTS: Shortcuts = {
  mic: "Ctrl+Shift+M",
  cam: "Ctrl+Shift+F8",
  "stop-share": "Ctrl+Shift+F9",
};

/** O atalho de pânico do controle remoto: ninguém pode tomar o lugar dele. */
const RESERVED = "Ctrl+Alt+Shift+S";

const MODS = ["Ctrl", "Alt", "Shift"] as const;
const KEY = /^(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4]))$/;

/** Forma canônica, ou null se não serve. "" é um atalho desligado, e serve. */
export function normalizeShortcut(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 40) return null;
  if (raw === "") return "";
  const parts = raw.split("+");
  const key = parts.pop() ?? "";
  if (!KEY.test(key)) return null;
  if (parts.some((p) => !MODS.includes(p as (typeof MODS)[number])) || new Set(parts).size !== parts.length) return null;
  // Só Shift ainda é digitação normal: precisa de Ctrl ou Alt.
  if (!parts.includes("Ctrl") && !parts.includes("Alt")) return null;
  const out = [...MODS.filter((m) => parts.includes(m)), key].join("+");
  return out === RESERVED ? null : out;
}

export function parseShortcuts(raw: unknown, base: Shortcuts = DEFAULT_SHORTCUTS): Shortcuts {
  const out = { ...base };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return out;
  const v = raw as Record<string, unknown>;
  for (const action of SHORTCUT_ACTIONS) {
    if (!(action in v)) continue;
    const s = normalizeShortcut(v[action]);
    if (s !== null) out[action] = s;
  }
  return out;
}

/** Duas ações na mesma combinação: devolve a combinação repetida. */
export function duplicateShortcut(s: Shortcuts): string | null {
  const used = SHORTCUT_ACTIONS.map((a) => s[a]).filter(Boolean);
  return used.find((x, i) => used.indexOf(x) !== i) ?? null;
}

/** A combinação de um keydown; null enquanto só há modificadores (ou a tecla não serve). */
export function shortcutFromKey(e: {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): string | null {
  const key = /^Key([A-Z])$/.exec(e.code)?.[1] ?? /^Digit(\d)$/.exec(e.code)?.[1] ?? (/^F\d{1,2}$/.test(e.code) ? e.code : null);
  if (!key) return null;
  return normalizeShortcut(
    [e.ctrlKey ? "Ctrl" : "", e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : "", key].filter(Boolean).join("+"),
  );
}
