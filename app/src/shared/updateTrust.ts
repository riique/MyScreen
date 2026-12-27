/**
 * A atualização só entra se for a mesma que o GitHub publicou. O instalador
 * não tem assinatura digital e o feed vem do servidor das Configurações: sem
 * esta conferência, quem controlasse o servidor (ou convencesse alguém a
 * trocar o endereço) instalaria o que quisesse. Puro, para teste.
 */

export const RELEASES_URL = "https://github.com/riique/MyScreen/releases/download";

export type FeedFile = { url: string; sha512?: string; size?: number };

export type FeedInfo = {
  version: string;
  files?: readonly FeedFile[];
  /** Instalador "web", que baixa pacotes à parte: nunca é o nosso. */
  packages?: unknown;
};

export function releaseManifestUrl(version: string): string | null {
  return /^\d+\.\d+\.\d+$/.test(version) ? `${RELEASES_URL}/v${version}/latest.yml` : null;
}

/** Devolve os hashes SHA-512 oficiais cobertos pelo feed, ou null se não bater com o GitHub. */
export function verifiedReleaseHashes(info: FeedInfo, manifest: string): Set<string> | null {
  if (info.packages || !info.files?.length) return null;
  if (/^version:\s*(\S+)\s*$/m.exec(manifest)?.[1] !== info.version) return null;
  const official = new Set([...manifest.matchAll(/^\s*(?:-\s*)?sha512:\s*([A-Za-z0-9+/]{86}==)\s*$/gm)].map((m) => m[1]));
  if (official.size === 0) return null;
  const matched = new Set<string>();
  for (const f of info.files) {
    if (typeof f.sha512 !== "string" || !official.has(f.sha512)) return null;
    matched.add(f.sha512);
  }
  return matched;
}

/** Versão e hashes iguais nos dois lados, e todo arquivo do feed coberto. */
export function feedMatchesRelease(info: FeedInfo, manifest: string): boolean {
  return verifiedReleaseHashes(info, manifest) !== null;
}

/** Dois anúncios do feed só são o mesmo se versão, pacotes e lista exata de arquivos coincidirem. */
export function sameFeedPayload(a: FeedInfo | null, b: FeedInfo): boolean {
  if (!a || a.version !== b.version || Boolean(a.packages) !== Boolean(b.packages)) return false;
  const af = a.files ?? [];
  const bf = b.files ?? [];
  if (af.length !== bf.length) return false;
  return af.every((f, i) => f.url === bf[i].url && f.sha512 === bf[i].sha512 && f.size === bf[i].size);
}
