import { useEffect, useState } from "react";
import { THEMES, isThemeChoice, isThemeId, themeSwatch, type ThemeChoice, type ThemeId, type ThemeTokens } from "./themes";

export const THEME_STORAGE_KEY = "myscreen-theme";
const LOCK_KEY = "myscreen:theme-lock";
const FX_KEY = "myscreen:theme-fx";

/**
 * Tema travado por outra pessoa da sala: vale acima da escolha própria e só
 * sai quando quem travou tira (ver themeAssign.ts).
 */
export interface ThemeLock {
  theme: ThemeId;
  /** Chave do aparelho de quem travou. */
  byKey: string;
  byName: string;
  at: number;
}

export interface ThemeState {
  choice: ThemeChoice;
  lock: ThemeLock | null;
  /** O tema que está na tela agora. */
  active: ThemeId;
  /** Fundo animado ligado. */
  fx: boolean;
}

export function readThemeChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY);
    // Padrão escuro (o visual de sala do Discord).
    return isThemeChoice(v) ? v : "dark";
  } catch {
    return "dark";
  }
}

export function parseThemeLock(raw: string | null): ThemeLock | null {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<ThemeLock> | null;
    if (!v || !isThemeId(v.theme) || typeof v.byKey !== "string" || !v.byKey || v.byKey.length > 128) return null;
    return {
      theme: v.theme,
      byKey: v.byKey,
      byName: typeof v.byName === "string" ? v.byName.slice(0, 80) : "",
      at: typeof v.at === "number" ? v.at : 0,
    };
  } catch {
    return null;
  }
}

export function readThemeLock(): ThemeLock | null {
  try {
    return parseThemeLock(localStorage.getItem(LOCK_KEY));
  } catch {
    return null;
  }
}

export function readThemeFx(): boolean {
  try {
    return localStorage.getItem(FX_KEY) !== "0";
  } catch {
    return true;
  }
}

function systemDark(): boolean {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function resolveTheme(choice: ThemeChoice, lock: ThemeLock | null): ThemeId {
  if (lock) return lock.theme;
  return choice === "system" ? (systemDark() ? "dark" : "light") : choice;
}

export function readThemeState(): ThemeState {
  const choice = readThemeChoice();
  const lock = readThemeLock();
  return { choice, lock, active: resolveTheme(choice, lock), fx: readThemeFx() };
}

const TOKEN_KEYS: (keyof ThemeTokens)[] = [
  "paper", "sheet", "band", "band-2", "ink", "ink-2", "ink-3", "ink-4", "rule", "rule-2", "rule-3",
  "brand", "signal", "signal-2", "signal-wash", "signal-wash-2", "signal-line", "on-signal", "link", "ok", "warn", "warn-dot",
];

/**
 * Aplica o tema no documento e avisa o processo principal (a barra de título
 * nativa acompanha as cores do tema).
 */
function applyTheme(state: ThemeState, animate = false): void {
  const root = document.documentElement;
  const def = THEMES[state.active];
  if (animate) {
    root.classList.add("theme-switching");
    window.setTimeout(() => root.classList.remove("theme-switching"), 420);
  }
  if (def.base === "dark") root.dataset.theme = "dark";
  else delete root.dataset.theme;

  if (def.tokens) {
    root.dataset.skin = def.id;
    // O chão das telas (`.app-floor`) fica levemente translúcido pelo CSS, a
    // partir de --skin-floor: o fundo animado aparece por trás dele, nunca
    // por trás de cartões, menus e diálogos.
    for (const k of TOKEN_KEYS) root.style.setProperty(`--color-${k}`, def.tokens[k]);
    root.style.setProperty("--skin-floor", def.tokens.paper);
    root.style.setProperty("--skin-backdrop", def.backdrop ?? def.tokens.paper);
    if (def.font) root.style.setProperty("--font-sans", def.font);
    else root.style.removeProperty("--font-sans");
    if (def.display) root.style.setProperty("--font-display", def.display);
    else root.style.removeProperty("--font-display");
  } else {
    delete root.dataset.skin;
    for (const k of TOKEN_KEYS) root.style.removeProperty(`--color-${k}`);
    for (const k of ["--skin-floor", "--skin-backdrop", "--font-sans", "--font-display"]) root.style.removeProperty(k);
  }
  root.dataset.fx = state.fx ? "on" : "off";

  const s = themeSwatch(def.id);
  window.myscreen?.app.setTheme(def.base, state.choice === "system" && !state.lock ? "system" : def.base, {
    bar: s.bar,
    ink: s.ink,
    paper: s.paper,
  });
}

function publish(animate: boolean): void {
  const state = readThemeState();
  applyTheme(state, animate);
  window.dispatchEvent(new CustomEvent<ThemeState>("myscreen:theme", { detail: state }));
}

export function setThemeChoice(choice: ThemeChoice): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    // Vale só para esta sessão.
  }
  publish(true);
}

export function setThemeLock(lock: ThemeLock | null): void {
  try {
    if (lock) localStorage.setItem(LOCK_KEY, JSON.stringify(lock));
    else localStorage.removeItem(LOCK_KEY);
  } catch {
    // idem
  }
  publish(true);
}

export function setThemeFx(on: boolean): void {
  try {
    localStorage.setItem(FX_KEY, on ? "1" : "0");
  } catch {
    // idem
  }
  publish(false);
}

/** O estado do tema, acompanhando trocas feitas em qualquer lugar do app. */
export function useThemeState(): ThemeState {
  const [state, setState] = useState<ThemeState>(readThemeState);
  useEffect(() => {
    const onChange = (e: Event) => setState((e as CustomEvent<ThemeState>).detail);
    window.addEventListener("myscreen:theme", onChange);
    return () => window.removeEventListener("myscreen:theme", onChange);
  }, []);
  return state;
}

/** Liga o tema na carga e acompanha o Windows quando não há escolha. */
export function bootTheme(): void {
  applyTheme(readThemeState());
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (readThemeChoice() === "system") publish(true);
  });
  // Outra janela do app (pop-out) trocou o tema.
  window.addEventListener("storage", (e) => {
    if (e.key === THEME_STORAGE_KEY || e.key === LOCK_KEY || e.key === FX_KEY) publish(false);
  });
}
