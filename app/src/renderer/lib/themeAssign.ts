/**
 * Tema travado para outra pessoa.
 *
 * Quem escolhe guarda a escolha no próprio app ("o tema de Fulano é Omori"),
 * por nome, como os volumes. A pessoa recebe pela sala, grava no app dela e
 * anuncia num atributo do LiveKit o que está valendo e quem travou. Sempre
 * que as duas estão na mesma sala, o app de quem travou compara as duas
 * coisas e corrige o que faltar: reenvia se a pessoa perdeu o tema, tira se
 * você tirou enquanto ela estava fora. Só a chave do aparelho de quem travou
 * destrava.
 */

import { isThemeId, type ThemeId } from "./themes";

export const THEME_TOPIC = "myscreen.theme";
/** `<chave de quem travou>|<tema>`, ou vazio. */
export const ATTR_THEME_LOCK = "theme.lock";

const DEVICE_KEY = "myscreen:device-key";
const ASSIGNMENTS_KEY = "myscreen:theme-assignments";
const MAX_ASSIGNMENTS = 64;

export type ThemeMessage = { t: "assign"; theme: ThemeId; by: string } | { t: "clear"; by: string };

export function encodeThemeMessage(msg: ThemeMessage): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify(msg));
}

export function decodeThemeMessage(payload: Uint8Array): ThemeMessage | null {
  try {
    if (payload.byteLength > 512) return null;
    const v = JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown>;
    if (typeof v.by !== "string" || !/^[a-z0-9-]{8,64}$/i.test(v.by)) return null;
    if (v.t === "assign" && isThemeId(v.theme)) return { t: "assign", theme: v.theme, by: v.by };
    if (v.t === "clear") return { t: "clear", by: v.by };
    return null;
  } catch {
    return null;
  }
}

export function encodeLockAttr(lock: { byKey: string; theme: ThemeId } | null): string {
  return lock ? `${lock.byKey}|${lock.theme}` : "";
}

export function parseLockAttr(raw: string | undefined): { byKey: string; theme: ThemeId } | null {
  if (!raw) return null;
  const [byKey, theme] = raw.split("|");
  return byKey && isThemeId(theme) ? { byKey, theme } : null;
}

/** De quem é a escolha: o nome sobrevive entre reuniões; a identidade, não. */
export function personKey(p: { name?: string; identity: string }): string {
  const name = p.name?.trim().toLowerCase();
  return name ? `name:${name}` : `id:${p.identity}`;
}

/**
 * O que o app de quem travou deve mandar para a pessoa, comparando o que
 * ele quer com o que ela anuncia.
 *
 * - quer um tema e ela está sem trava, ou com a sua trava em outro tema → envia;
 * - quer um tema e outra pessoa travou depois → respeita (sem cabo de guerra);
 * - não quer mais e ela ainda anuncia a sua trava → tira.
 */
export function reconcile(
  wanted: ThemeId | null,
  announced: { byKey: string; theme: ThemeId } | null,
  myKey: string,
): ThemeMessage | null {
  if (wanted) {
    if (!announced) return { t: "assign", theme: wanted, by: myKey };
    if (announced.byKey === myKey && announced.theme !== wanted) return { t: "assign", theme: wanted, by: myKey };
    return null;
  }
  if (announced?.byKey === myKey) return { t: "clear", by: myKey };
  return null;
}

// ---------------------------------------------------------------- armazenamento

export function readDeviceKey(): string {
  try {
    const saved = localStorage.getItem(DEVICE_KEY);
    if (saved && /^[a-z0-9-]{8,64}$/i.test(saved)) return saved;
    const fresh = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, fresh);
    return fresh;
  } catch {
    return "sem-storage-" + Math.random().toString(36).slice(2, 12);
  }
}

export type Assignment = { theme: ThemeId; name: string; at: number };

export function parseAssignments(raw: string | null): Record<string, Assignment> {
  try {
    const v: unknown = JSON.parse(raw ?? "{}");
    if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
    const out: Record<string, Assignment> = {};
    for (const [k, a] of Object.entries(v as Record<string, Partial<Assignment>>)) {
      if (typeof a !== "object" || a === null || !isThemeId(a.theme)) continue;
      out[k] = {
        theme: a.theme,
        name: typeof a.name === "string" ? a.name.slice(0, 80) : "",
        at: typeof a.at === "number" ? a.at : 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function readAssignments(): Record<string, Assignment> {
  try {
    return parseAssignments(localStorage.getItem(ASSIGNMENTS_KEY));
  } catch {
    return {};
  }
}

export function writeAssignment(key: string, value: Assignment | null): Record<string, Assignment> {
  const all = readAssignments();
  delete all[key];
  if (value) all[key] = value;
  const trimmed = Object.fromEntries(Object.entries(all).slice(-MAX_ASSIGNMENTS));
  try {
    localStorage.setItem(ASSIGNMENTS_KEY, JSON.stringify(trimmed));
  } catch {
    // Sem storage, vale só enquanto o app estiver aberto.
  }
  window.dispatchEvent(new CustomEvent("myscreen:theme-assignments"));
  return trimmed;
}
