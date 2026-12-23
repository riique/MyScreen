import { readFileSync, renameSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { app } from "electron";
import type { AppSettings } from "../shared/ipc";
import type { UnattendedCredential } from "../shared/remote/unattendedAuth";
import { normalizeServerUrl } from "../shared/serverUrl";
import { DEFAULT_SERVER, defaultSettings, parseSettings, type StoredSettings } from "../shared/settings";

/**
 * Configurações do app, num JSON em `userData`. O apelido mora aqui, e não
 * só no localStorage, porque o Chromium grava o localStorage com atraso e
 * perde a escrita quando o app é fechado à força. Nunca guarda senha de sala:
 * ela vive só na memória da sessão, para o refresh do token.
 *
 * A credencial de acesso direto (`unattendedAccess`: salt + chave PBKDF2) fica
 * só no processo principal; `AppSettings` expõe apenas `unattendedAccessEnabled`.
 */

declare const __MYSCREEN_SERVER_URL__: string;

export const DEFAULT_SERVER_URL =
  normalizeServerUrl(process.env.MYSCREEN_SERVER_URL || __MYSCREEN_SERVER_URL__) ?? DEFAULT_SERVER;

const DEFAULTS = defaultSettings(DEFAULT_SERVER_URL);

let current: StoredSettings | null = null;

function file(): string {
  return path.join(app.getPath("userData"), "settings.json");
}

function load(): StoredSettings {
  if (current) return current;
  try {
    current = parseSettings(JSON.parse(readFileSync(file(), "utf8")), DEFAULTS);
  } catch {
    current = { public: { ...DEFAULTS }, unattended: null };
  }
  return current;
}

function persist(state: StoredSettings): void {
  try {
    mkdirSync(path.dirname(file()), { recursive: true });
    // Grava num temporário e renomeia: um crash no meio não deixa JSON pela metade.
    const tmp = `${file()}.tmp`;
    const payload = {
      ...state.public,
      unattendedAccess: state.unattended,
    };
    writeFileSync(tmp, JSON.stringify(payload, null, 2));
    renameSync(tmp, file());
  } catch (error) {
    console.error("Não foi possível salvar as configurações:", error);
  }
}

export function getSettings(): AppSettings {
  return load().public;
}

export function getUnattendedCredential(): UnattendedCredential | null {
  return load().unattended;
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const prev = load();
  const next = parseSettings({ ...prev.public, ...patch }, DEFAULTS, prev.unattended);
  current = next;
  persist(next);
  return next.public;
}

export function setUnattendedCredential(cred: UnattendedCredential | null): AppSettings {
  const prev = load();
  const next: StoredSettings = {
    public: { ...prev.public, unattendedAccessEnabled: cred !== null },
    unattended: cred,
  };
  current = next;
  persist(next);
  return next.public;
}
