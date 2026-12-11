/**
 * Os temas do MyScreen. Claro e escuro são a marca (tokens.css); os outros
 * são "peles": cada uma troca todas as cores da casa, a fonte e o fundo
 * animado, por cima da base clara ou escura.
 *
 * As cores moram aqui (e não num CSS por tema) porque três lugares precisam
 * delas: o documento (variáveis no :root), a barra de título nativa (o
 * processo principal pinta a faixa) e a prévia de cada tema na galeria.
 */

export const THEME_IDS = [
  "dark",
  "light",
  "cyberpunk",
  "doki",
  "omori",
  "shadow",
  "matrix",
  "vaporwave",
] as const;

export type ThemeId = (typeof THEME_IDS)[number];
/** O que a pessoa escolheu: um tema, ou seguir o Windows (claro/escuro). */
export type ThemeChoice = ThemeId | "system";

/** O fundo animado de cada pele (desenhado em <ThemeBackdrop>). */
export type ThemeEffect = "none" | "neon" | "hearts" | "doodles" | "embers" | "rain" | "sunset";

/** As variáveis de cor que uma pele sobrescreve (sem o prefixo `--color-`). */
export type ThemeTokens = {
  paper: string;
  sheet: string;
  band: string;
  "band-2": string;
  ink: string;
  "ink-2": string;
  "ink-3": string;
  "ink-4": string;
  rule: string;
  "rule-2": string;
  "rule-3": string;
  brand: string;
  signal: string;
  "signal-2": string;
  "signal-wash": string;
  "signal-wash-2": string;
  "signal-line": string;
  "on-signal": string;
  link: string;
  ok: string;
  warn: string;
  "warn-dot": string;
};

export interface ThemeDef {
  id: ThemeId;
  name: string;
  /** Uma linha na galeria. */
  tagline: string;
  base: "light" | "dark";
  /** Sem tokens: a marca pura (tokens.css). */
  tokens?: ThemeTokens;
  /** Fonte do texto corrido e dos títulos (fontes do Windows, sem rede). */
  font?: string;
  display?: string;
  effect: ThemeEffect;
  /** Fundo da janela atrás do chão translúcido (gradientes). */
  backdrop?: string;
}

const MONO = 'var(--font-geist-mono, "Geist Mono Variable"), ui-monospace, "Cascadia Mono", monospace';
const GEIST = 'var(--font-geist, "Geist Variable"), ui-sans-serif, system-ui, "Segoe UI", sans-serif';

export const THEMES: Record<ThemeId, ThemeDef> = {
  dark: {
    id: "dark",
    name: "Escuro",
    tagline: "O grafite de sempre.",
    base: "dark",
    effect: "none",
  },
  light: {
    id: "light",
    name: "Claro",
    tagline: "Branco, limpo, de dia.",
    base: "light",
    effect: "none",
  },
  cyberpunk: {
    id: "cyberpunk",
    name: "Cyberpunk",
    tagline: "Neon amarelo, ciano e chuva de dados.",
    base: "dark",
    effect: "neon",
    font: `"Bahnschrift", ${GEIST}`,
    display: `"Bahnschrift", ${GEIST}`,
    backdrop:
      "radial-gradient(120% 80% at 100% 0%, rgb(255 0 140 / 0.16), transparent 55%), radial-gradient(90% 70% at 0% 100%, rgb(0 240 255 / 0.14), transparent 60%), #06070f",
    tokens: {
      paper: "#0b0d1a",
      sheet: "#11142a",
      band: "#1a1e3a",
      "band-2": "#07080f",
      ink: "#f4f6ff",
      "ink-2": "#b9c1ea",
      "ink-3": "#8d96c8",
      "ink-4": "#2b315c",
      rule: "#1f2446",
      "rule-2": "#2d3466",
      "rule-3": "#4a5394",
      brand: "#00f0ff",
      signal: "#fcee0a",
      "signal-2": "#e3d500",
      "signal-wash": "#242b52",
      "signal-wash-2": "#2f3768",
      "signal-line": "#00f0ff",
      "on-signal": "#0a0b14",
      link: "#00f0ff",
      ok: "#39ff88",
      warn: "#fcee0a",
      "warn-dot": "#fcee0a",
    },
  },
  doki: {
    id: "doki",
    name: "Doki Doki",
    tagline: "Clube de literatura em rosa. Está tudo bem. Está?",
    base: "light",
    effect: "hearts",
    font: `"Segoe UI Rounded", "Nunito", ${GEIST}`,
    display: `"Segoe Print", "Segoe UI Rounded", ${GEIST}`,
    backdrop:
      "radial-gradient(circle at 1px 1px, rgb(255 140 190 / 0.35) 1.5px, transparent 2px) 0 0 / 22px 22px, linear-gradient(180deg, #fff6fb, #ffe9f3)",
    tokens: {
      paper: "#fff7fb",
      sheet: "#ffeef6",
      band: "#ffdced",
      "band-2": "#ffe4f0",
      ink: "#3a1730",
      "ink-2": "#6b3459",
      "ink-3": "#87456f",
      "ink-4": "#f3bfd8",
      rule: "#fbd3e6",
      "rule-2": "#f5bcd7",
      "rule-3": "#e48fb8",
      brand: "#ff8cc6",
      signal: "#c92a72",
      "signal-2": "#b0215f",
      "signal-wash": "#ffd3e7",
      "signal-wash-2": "#ffc2dd",
      "signal-line": "#e8488c",
      "on-signal": "#ffffff",
      link: "#c22d6f",
      ok: "#1f8a4e",
      warn: "#9a4f12",
      "warn-dot": "#ff9f43",
    },
  },
  omori: {
    id: "omori",
    name: "Omori",
    tagline: "Espaço branco, traço preto, giz de cera.",
    base: "light",
    effect: "doodles",
    display: `"Ink Free", "Segoe Print", ${GEIST}`,
    backdrop:
      "radial-gradient(60% 45% at 0% 0%, rgb(186 168 255 / 0.22), transparent 70%), radial-gradient(55% 45% at 100% 100%, rgb(255 179 214 / 0.2), transparent 70%), radial-gradient(40% 35% at 100% 0%, rgb(160 220 255 / 0.18), transparent 70%), #ffffff",
    tokens: {
      paper: "#ffffff",
      sheet: "#f6f6f6",
      band: "#e9e9e9",
      "band-2": "#fafafa",
      ink: "#000000",
      "ink-2": "#2a2a2a",
      "ink-3": "#565656",
      "ink-4": "#bdbdbd",
      rule: "#d6d6d6",
      "rule-2": "#a8a8a8",
      "rule-3": "#111111",
      brand: "#000000",
      signal: "#111111",
      "signal-2": "#333333",
      "signal-wash": "#e8e2ff",
      "signal-wash-2": "#dad1ff",
      "signal-line": "#000000",
      "on-signal": "#ffffff",
      link: "#4b33c9",
      ok: "#1f7a42",
      warn: "#7a4f00",
      "warn-dot": "#f0b232",
    },
  },
  shadow: {
    id: "shadow",
    name: "Shadow",
    tagline: "Preto absoluto, vermelho carmim, faíscas de caos.",
    base: "dark",
    effect: "embers",
    font: `"Bahnschrift", ${GEIST}`,
    display: `"Bahnschrift", ${GEIST}`,
    backdrop:
      "repeating-linear-gradient(115deg, transparent 0 140px, rgb(224 24 43 / 0.05) 140px 150px, transparent 150px 300px), radial-gradient(80% 60% at 50% 120%, rgb(224 24 43 / 0.22), transparent 70%), #070606",
    tokens: {
      paper: "#0e0b0c",
      sheet: "#161112",
      band: "#221a1c",
      "band-2": "#080606",
      ink: "#f7eeee",
      "ink-2": "#cdb9bc",
      "ink-3": "#a68f93",
      "ink-4": "#3c2c2f",
      rule: "#271e20",
      "rule-2": "#3c2c2f",
      "rule-3": "#5e464a",
      brand: "#ff3b4e",
      signal: "#e0182b",
      "signal-2": "#b80f1f",
      "signal-wash": "#2e1c1f",
      "signal-wash-2": "#3f2428",
      "signal-line": "#e0182b",
      "on-signal": "#ffffff",
      link: "#ff7380",
      ok: "#3ccf7a",
      warn: "#f2c14e",
      "warn-dot": "#f2c14e",
    },
  },
  matrix: {
    id: "matrix",
    name: "Matrix",
    tagline: "Fósforo verde e código caindo.",
    base: "dark",
    effect: "rain",
    font: MONO,
    display: MONO,
    backdrop: "radial-gradient(90% 70% at 50% 0%, rgb(0 255 102 / 0.08), transparent 70%), #010502",
    tokens: {
      paper: "#030b05",
      sheet: "#06140b",
      band: "#0a2414",
      "band-2": "#010603",
      ink: "#d6ffe2",
      "ink-2": "#86e3a6",
      "ink-3": "#55bd7c",
      "ink-4": "#0f3b20",
      rule: "#0c2918",
      "rule-2": "#134a29",
      "rule-3": "#1e7a43",
      brand: "#00ff66",
      signal: "#00e65c",
      "signal-2": "#00c24e",
      "signal-wash": "#0d2f1b",
      "signal-wash-2": "#144427",
      "signal-line": "#00ff66",
      "on-signal": "#001a0a",
      link: "#6dffa8",
      ok: "#00ff66",
      warn: "#d9ff66",
      "warn-dot": "#d9ff66",
    },
  },
  vaporwave: {
    id: "vaporwave",
    name: "Vaporwave",
    tagline: "Pôr do sol de 1986 numa grade infinita.",
    base: "dark",
    effect: "sunset",
    backdrop:
      "linear-gradient(180deg, #120824 0%, #2a0f45 55%, #4a145a 100%)",
    tokens: {
      paper: "#1b1030",
      sheet: "#22153f",
      band: "#2f1e56",
      "band-2": "#140a26",
      ink: "#fff0fb",
      "ink-2": "#e3c8f1",
      "ink-3": "#bb9fd4",
      "ink-4": "#4a3470",
      rule: "#34235d",
      "rule-2": "#47317b",
      "rule-3": "#6b4ca4",
      brand: "#01cdfe",
      signal: "#ff71ce",
      "signal-2": "#ff4fbf",
      "signal-wash": "#3c2769",
      "signal-wash-2": "#4b3282",
      "signal-line": "#01cdfe",
      "on-signal": "#1b1030",
      link: "#5fe0ff",
      ok: "#05ffa1",
      warn: "#fffb96",
      "warn-dot": "#fffb96",
    },
  },
};

/** Ordem da galeria. */
export const THEME_LIST: ThemeDef[] = THEME_IDS.map((id) => THEMES[id]);

export function isThemeId(v: unknown): v is ThemeId {
  return typeof v === "string" && (THEME_IDS as readonly string[]).includes(v);
}

export function isThemeChoice(v: unknown): v is ThemeChoice {
  return v === "system" || isThemeId(v);
}

/** As quatro cores que a prévia e a barra de título precisam, pele ou não. */
export function themeSwatch(id: ThemeId): { paper: string; sheet: string; bar: string; ink: string; ink3: string; signal: string; onSignal: string; brand: string; rule: string } {
  const t = THEMES[id];
  if (t.tokens) {
    return {
      paper: t.tokens.paper,
      sheet: t.tokens.sheet,
      bar: t.tokens["band-2"],
      ink: t.tokens.ink,
      ink3: t.tokens["ink-3"],
      signal: t.tokens.signal,
      onSignal: t.tokens["on-signal"],
      brand: t.tokens.brand,
      rule: t.tokens["rule-2"],
    };
  }
  return t.base === "dark"
    ? { paper: "#313338", sheet: "#2b2d31", bar: "#1e1f22", ink: "#f2f3f5", ink3: "#949ba4", signal: "#6a5af9", onSignal: "#ffffff", brand: "#6a5af9", rule: "#4e5058" }
    : { paper: "#ffffff", sheet: "#f2f3f5", bar: "#ebedef", ink: "#060607", ink3: "#5c5e66", signal: "#5b4bea", onSignal: "#ffffff", brand: "#6a5af9", rule: "#d4d7dc" };
}
