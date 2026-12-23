import type { ApiResult, AppSettings, AppSettingsPatch } from "@shared/ipc";
import { createUnattendedCredential, type UnattendedCredential } from "@shared/remote/unattendedAuth";
import {
  DEFAULT_SERVER,
  checkSettingsPatch,
  defaultSettings,
  parseSettings,
  unattendedPasswordProblem,
  type StoredSettings,
} from "@shared/settings";
import { tell } from "./native";

/**
 * As configurações deste aparelho, guardadas pelo Android no espaço privado do
 * app (fora do backup). As regras são as mesmas do app de Windows.
 */

const DEFAULTS = defaultSettings(import.meta.env.VITE_MYSCREEN_SERVER_URL || DEFAULT_SERVER);
let current: StoredSettings = { public: DEFAULTS, unattended: null };

export function bootSettings(json: string | null): void {
  if (!json) return;
  try {
    current = parseSettings(JSON.parse(json), DEFAULTS);
  } catch (error) {
    console.warn("Configurações ilegíveis; voltando ao padrão:", error);
  }
}

function save(next: StoredSettings): AppSettings {
  current = next;
  tell("settings.save", { json: JSON.stringify({ ...next.public, unattendedAccess: next.unattended }) });
  return next.public;
}

export const getSettings = (): AppSettings => current.public;
export const getUnattended = (): UnattendedCredential | null => current.unattended;

export function updateSettings(patch: AppSettingsPatch): ApiResult<AppSettings> {
  const checked = checkSettingsPatch(patch, current.public);
  if (!checked.ok) return checked;
  return { ok: true, data: save(parseSettings({ ...current.public, ...checked.next }, DEFAULTS, current.unattended)) };
}

export async function setUnattendedPassword(password: string | null): Promise<ApiResult<AppSettings>> {
  const problem = password === null ? null : unattendedPasswordProblem(password);
  if (problem) return { ok: false, error: problem, field: "unattendedPassword", status: 400, retryAfter: null };
  const unattended = password === null ? null : await createUnattendedCredential(password);
  return { ok: true, data: save({ public: { ...current.public, unattendedAccessEnabled: unattended !== null }, unattended }) };
}
