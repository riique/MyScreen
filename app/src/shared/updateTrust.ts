/**
 * A atualização só entra se for a mesma que o GitHub publicou. O instalador
 * não tem assinatura digital e o feed vem do servidor das Configurações: sem
 * esta conferência, quem controlasse o servidor (ou convencesse alguém a
 * trocar o endereço) instalaria o que quisesse. Puro, para teste.
 */

export const RELEASES_URL = "https://github.com/riique/MyScreen/releases/download";

export type FeedInfo = {
  version: string;
  files?: readonly { url: string; sha512?: string }[];
  /** Instalador "web", que baixa pacotes à parte: nunca é o nosso. */
  packages?: unknown;
};

export function releaseManifestUrl(version: string): string | null {
  return /^\d+\.\d+\.\d+$/.test(version) ? `${RELEASES_URL}/v${version}/latest.yml` : null;
}

/** Versão e hashes iguais nos dois lados, e todo arquivo do feed coberto. */
export function feedMatchesRelease(info: FeedInfo, manifest: string): boolean {
  if (info.packages || !info.files?.length) return false;
  if (/^version:\s*(\S+)\s*$/m.exec(manifest)?.[1] !== info.version) return false;
  const official = new Set([...manifest.matchAll(/^\s*(?:-\s*)?sha512:\s*([A-Za-z0-9+/]{86}==)\s*$/gm)].map((m) => m[1]));
  return info.files.every((f) => typeof f.sha512 === "string" && official.has(f.sha512));
}
