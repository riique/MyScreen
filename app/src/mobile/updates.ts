import type { UpdateStatus } from "@shared/ipc";
import { compareVersions } from "@shared/room";
import { Emitter, call, callBytes, on } from "./native";
import { getSettings } from "./settings";

/**
 * Atualização pelo próprio app: a versão nova sai como release `android-vX.Y.Z`
 * no GitHub, e o hash conferido é o que o GitHub calculou do arquivo. Quem
 * instala é o Android, que pergunta à pessoa e recusa um APK de outra chave.
 */

const RELEASES_API = "https://api.github.com/repos/riique/MyScreen/releases?per_page=30";
const TAG = /^android-v(\d+\.\d+\.\d+)$/;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

export type Release = { version: string; url: string; sha256: string; size: number };

/** A release de Android mais nova da lista, com o APK e o hash dele. */
export function newestRelease(raw: unknown): Release | null {
  let best: Release | null = null;
  for (const item of Array.isArray(raw) ? raw : []) {
    const r = (item ?? {}) as { tag_name?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown };
    const version = TAG.exec(String(r.tag_name))?.[1];
    if (!version || r.draft || r.prerelease || (best && compareVersions(version, best.version) <= 0)) continue;
    for (const a of Array.isArray(r.assets) ? r.assets : []) {
      const sha256 = /^sha256:([0-9a-f]{64})$/.exec(String(a?.digest))?.[1];
      if (a?.name !== `MyScreen-${version}.apk` || !sha256 || typeof a.browser_download_url !== "string") continue;
      best = { version, url: a.browser_download_url, sha256, size: Number(a.size) || 0 };
    }
  }
  return best;
}

export const statusChanged = new Emitter<[UpdateStatus]>();
let status: UpdateStatus = { state: "idle" };
let release: Release | null = null;
let version = "0.0.0";
let inRoom: () => boolean = () => false;

export const updateStatus = () => status;

function publish(next: UpdateStatus): void {
  status = next;
  statusChanged.emit(next);
}

export async function check(asked: boolean): Promise<void> {
  if (status.state === "checking" || status.state === "downloading" || status.state === "ready") return;
  publish({ state: "checking" });
  try {
    const { value, bytes } = await callBytes<{ status: number }>("http", {
      url: RELEASES_API,
      headers: { Accept: "application/vnd.github+json", "User-Agent": "MyScreenMobile" },
    });
    if (value.status !== 200) throw new Error(`HTTP ${value.status}`);
    release = newestRelease(JSON.parse(new TextDecoder().decode(bytes)));
  } catch (error) {
    console.warn("Atualização: o GitHub não respondeu:", error);
    // A checagem de fundo falhar é rotina: só o que a pessoa pediu vira aviso.
    return publish(asked ? { state: "error", message: "Não foi possível falar com o GitHub para procurar versão nova." } : { state: "idle" });
  }
  if (!release || compareVersions(release.version, version) <= 0) return publish({ state: "uptodate", checkedAt: Date.now() });
  publish({ state: "available", version: release.version });
  if (getSettings().autoDownloadUpdates) await download();
}

export async function download(): Promise<void> {
  const r = release;
  if (!r || status.state !== "available") return;
  publish({ state: "downloading", percent: 0, version: r.version, transferred: 0, total: r.size, bytesPerSecond: 0 });
  try {
    await call("update.download", { url: r.url, sha256: r.sha256 });
    publish({ state: "ready", version: r.version });
  } catch (error) {
    console.warn("Atualização não baixada:", error);
    publish({ state: "error", message: `A atualização não baixou: ${error instanceof Error ? error.message : String(error)}.` });
  }
}

/** Nunca no meio de uma chamada: instalar fecha o app. */
export function install(): void {
  if (status.state === "ready" && !inRoom()) {
    call("update.install").catch((error: unknown) =>
      publish({ state: "error", message: error instanceof Error ? error.message : String(error) }),
    );
  }
}

export function bootUpdates(current: string, debug: boolean, room: () => boolean): void {
  version = current;
  inRoom = room;
  on<{ transferred: number; total: number; bytesPerSecond: number }>("update.progress", (p) => {
    if (status.state !== "downloading") return;
    const total = p.total || status.total;
    publish({ ...status, ...p, total, percent: total > 0 ? Math.min(100, Math.floor((p.transferred / total) * 100)) : 0 });
  });
  if (debug) return;
  void check(false);
  setInterval(() => void check(false), CHECK_EVERY_MS);
}

/** Ligou "baixar automaticamente" com uma versão já encontrada. */
export function applyAutoDownload(): void {
  if (getSettings().autoDownloadUpdates) void download();
}
