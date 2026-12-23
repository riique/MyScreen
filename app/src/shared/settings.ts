import type { ApiResult, AppSettings } from "./ipc";
import { DEFAULT_MEDIA_PREFS, parseMediaPrefs } from "./media";
import {
  UNATTENDED_PASSWORD_MAX,
  UNATTENDED_PASSWORD_MIN,
  isUnattendedCredential,
  type UnattendedCredential,
} from "./remote/unattendedAuth";
import { normalizeServerUrl } from "./serverUrl";
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, duplicateShortcut, normalizeShortcut, parseShortcuts, type Shortcuts } from "./shortcuts";

/**
 * As configurações do app: os padrões, a leitura do que está guardado e a
 * conferência do que a pessoa mudou. Onde elas ficam (disco do PC, aparelho) é
 * com cada app.
 */

export const DEFAULT_SERVER = "https://myscreen.haumea.fun";

export function defaultSettings(serverUrl: string): AppSettings {
  return {
    serverUrl,
    shortcutsEnabled: true,
    shortcuts: DEFAULT_SHORTCUTS,
    nickname: "",
    autoDownloadUpdates: true,
    remoteControlDisabled: false,
    unattendedAccessEnabled: false,
    soundboardEnabled: false,
    media: DEFAULT_MEDIA_PREFS,
  };
}

/** O que a interface vê e, à parte, a credencial de acesso direto, que ela nunca vê. */
export interface StoredSettings {
  public: AppSettings;
  unattended: UnattendedCredential | null;
}

export function parseSettings(
  raw: unknown,
  defaults: AppSettings,
  keepUnattended: UnattendedCredential | null = null,
): StoredSettings {
  const out = { ...defaults };
  let unattended = keepUnattended;
  if (typeof raw === "object" && raw !== null) {
    const v = raw as Record<string, unknown>;
    if (typeof v.serverUrl === "string") out.serverUrl = normalizeServerUrl(v.serverUrl) ?? defaults.serverUrl;
    if (typeof v.shortcutsEnabled === "boolean") out.shortcutsEnabled = v.shortcutsEnabled;
    if (typeof v.autoDownloadUpdates === "boolean") out.autoDownloadUpdates = v.autoDownloadUpdates;
    if (typeof v.remoteControlDisabled === "boolean") out.remoteControlDisabled = v.remoteControlDisabled;
    if (typeof v.soundboardEnabled === "boolean") out.soundboardEnabled = v.soundboardEnabled;
    if (typeof v.nickname === "string") out.nickname = v.nickname.trim().slice(0, 64);
    if ("unattendedAccess" in v) {
      unattended = isUnattendedCredential(v.unattendedAccess) ? v.unattendedAccess : null;
    }
    out.media = parseMediaPrefs(v.media);
    out.shortcuts = parseShortcuts(v.shortcuts);
  }
  out.unattendedAccessEnabled = unattended !== null;
  return { public: out, unattended };
}

type Checked = { ok: true; next: Partial<AppSettings> } | Extract<ApiResult<never>, { ok: false }>;

const refuse = (error: string, field: string): Checked => ({ ok: false, error, field, status: 400, retryAfter: null });

/**
 * Confere uma mudança antes de guardar. `busyShortcut` diz se outro programa já
 * tem a combinação (só quem registra atalhos no sistema sabe responder).
 */
export function checkSettingsPatch(
  raw: Record<string, unknown>,
  current: AppSettings,
  busyShortcut: (next: Shortcuts, current: Shortcuts) => string | null = () => null,
): Checked {
  const next: Partial<AppSettings> = {};
  if (raw.serverUrl !== undefined) {
    const url = typeof raw.serverUrl === "string" && raw.serverUrl.length <= 512 ? normalizeServerUrl(raw.serverUrl) : null;
    if (!url) return refuse("Endereço inválido. Use https://seu-dominio (http só para localhost).", "serverUrl");
    next.serverUrl = url;
  }
  if (raw.nickname !== undefined) {
    if (typeof raw.nickname !== "string") throw new TypeError("nickname: esperado texto");
    next.nickname = raw.nickname.slice(0, 64);
  }
  for (const key of ["shortcutsEnabled", "autoDownloadUpdates", "remoteControlDisabled", "soundboardEnabled"] as const) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== "boolean") throw new TypeError(`${key}: esperado booleano`);
    next[key] = raw[key];
  }
  if (raw.shortcuts !== undefined) {
    const wanted = (typeof raw.shortcuts === "object" && raw.shortcuts !== null ? raw.shortcuts : {}) as Record<string, unknown>;
    if (SHORTCUT_ACTIONS.some((a) => a in wanted && normalizeShortcut(wanted[a]) === null)) {
      return refuse("Use Ctrl ou Alt com uma letra, um número ou uma tecla F1 a F24.", "shortcuts");
    }
    const shortcuts = parseShortcuts(wanted, current.shortcuts);
    const twice = duplicateShortcut(shortcuts);
    if (twice) return refuse(`${twice} já está em outro atalho.`, "shortcuts");
    const busy = busyShortcut(shortcuts, current.shortcuts);
    if (busy) return refuse(`${busy} já é usado por outro programa.`, "shortcuts");
    next.shortcuts = shortcuts;
  }
  // Patch parcial: mescla com o que já está salvo.
  if (raw.media !== undefined) next.media = parseMediaPrefs(raw.media, current.media);
  return { ok: true, next };
}

/** null: a senha de acesso direto serve. Senão, o motivo. */
export function unattendedPasswordProblem(password: string): string | null {
  if (password.length < UNATTENDED_PASSWORD_MIN || password.trim().length === 0) {
    return `Use pelo menos ${UNATTENDED_PASSWORD_MIN} caracteres para a senha de acesso direto.`;
  }
  return password.length > UNATTENDED_PASSWORD_MAX ? `A senha pode ter no máximo ${UNATTENDED_PASSWORD_MAX} caracteres.` : null;
}
