/**
 * Troca de monitor por quem assiste.
 *
 * Quem compartilha uma tela inteira anuncia, num atributo do participante,
 * os monitores do PC e qual está no ar. Quem assiste pede outro monitor por
 * uma mensagem de dados; quem compartilha confere (o monitor existe, não está
 * travado) e troca a fonte no ar, sem parar a transmissão. A transmissão é
 * uma só: trocar vale para todos que assistem.
 *
 * Puro, para teste: nada aqui fala com o LiveKit.
 */

export const ATTR_SHARE_SCREENS = "share.screens";
export const TOPIC_SHARE_SWITCH = "myscreen.share.switch";

export const MAX_SHARED_SCREENS = 16;
const MAX_KEY = 64;
const MAX_NAME = 80;
const MAX_DETAIL = 32;

export type SharedScreen = {
  /** Identifica o monitor: o id do monitor no Windows, ou o id da fonte. */
  key: string;
  name: string;
  /** "2560 × 1440", quando conhecido. */
  detail: string | null;
  /** Travado por quem compartilha: quem assiste não pode escolher. */
  locked: boolean;
};

export type ShareScreensInfo = {
  /** O monitor no ar agora. */
  current: string;
  screens: SharedScreen[];
};

/** A chave estável de um monitor: o id do Windows sobrevive a religar cabos melhor que o índice da fonte. */
export function screenKey(source: { id: string; displayId: string | null }): string {
  return (source.displayId || source.id).slice(0, MAX_KEY);
}

function isKey(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= MAX_KEY && /^[\w:.-]+$/.test(v);
}

export function encodeShareScreens(info: ShareScreensInfo): string {
  return JSON.stringify({
    c: info.current,
    s: info.screens.slice(0, MAX_SHARED_SCREENS).map((s) => ({
      k: s.key,
      n: s.name.slice(0, MAX_NAME),
      ...(s.detail ? { d: s.detail.slice(0, MAX_DETAIL) } : {}),
      ...(s.locked ? { l: 1 } : {}),
    })),
  });
}

/** Lê o atributo de outra pessoa; qualquer coisa fora do formato vira `null`. */
export function parseShareScreens(raw: string | undefined | null): ShareScreensInfo | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null) return null;
    const o = v as Record<string, unknown>;
    if (!isKey(o.c) || !Array.isArray(o.s) || o.s.length > MAX_SHARED_SCREENS) return null;
    const screens: SharedScreen[] = [];
    const seen = new Set<string>();
    for (const item of o.s) {
      if (typeof item !== "object" || item === null) return null;
      const e = item as Record<string, unknown>;
      if (!isKey(e.k) || seen.has(e.k) || typeof e.n !== "string") return null;
      seen.add(e.k);
      screens.push({
        key: e.k,
        name: e.n.slice(0, MAX_NAME),
        detail: typeof e.d === "string" ? e.d.slice(0, MAX_DETAIL) : null,
        locked: e.l === 1,
      });
    }
    if (!seen.has(o.c)) return null;
    return { current: o.c, screens };
  } catch {
    return null;
  }
}

export function encodeSwitchRequest(key: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify({ k: key }));
}

export function parseSwitchRequest(bytes: Uint8Array): string | null {
  if (bytes.byteLength > 256) return null;
  try {
    const v: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof v !== "object" || v === null) return null;
    const k = (v as Record<string, unknown>).k;
    return isKey(k) ? k : null;
  } catch {
    return null;
  }
}

/**
 * Quem compartilha decide se atende um pedido: o monitor precisa existir, não
 * estar travado e não ser o que já está no ar.
 */
export function canSwitchTo(info: ShareScreensInfo | null, key: string): boolean {
  if (!info || key === info.current) return false;
  const target = info.screens.find((s) => s.key === key);
  return target !== undefined && !target.locked;
}
