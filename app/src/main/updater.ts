import { app, net } from "electron";
import { autoUpdater, type UpdateInfo } from "electron-updater";
import type { UpdateStatus } from "../shared/ipc";
import { feedMatchesRelease, releaseManifestUrl } from "../shared/updateTrust";
import { getRoomState } from "./integration";
import { isRecording } from "./recording";
import { remoteSessionActive } from "./remote";
import { getSettings } from "./settings";
import { getMainWindow } from "./windows";
import { startHiddenNextTime } from "./windowState";

/**
 * Atualização servida pelo próprio servidor (`<servidor>/downloads/latest.yml`).
 * Com "baixar automaticamente" ligado, baixa em segundo plano; desligado, só
 * avisa e espera o botão "Baixar". NUNCA instala no meio de uma chamada: a home
 * mostra "Reiniciar e atualizar", sair do app também aplica, e com o app
 * esquecido na bandeja ele se atualiza sozinho e volta para lá.
 *
 * O servidor entrega, mas não decide: antes de baixar, os hashes do feed são
 * conferidos com a release do GitHub (ver updateTrust.ts). O electron-updater
 * confere depois se o arquivo baixado tem aquele hash.
 *
 * Sempre a versão mais nova do feed: uma versão baixada que ficou velha (saiu
 * outra enquanto o app estava aberto) é trocada pela nova, e "Reiniciar e
 * atualizar" confere o feed antes de instalar. Assim quem está várias versões
 * atrás atualiza uma vez só.
 */

const CHECK_EVERY_MS = 30 * 60 * 1000;
const TRUST_TIMEOUT_MS = 20_000;
const MAX_MANIFEST_CHARS = 64 * 1024;
/** Na bandeja, sem chamada nem controle remoto, por tanto tempo: pode atualizar sozinho. */
const IDLE_INSTALL_MS = 15 * 60 * 1000;
const IDLE_CHECK_MS = 60 * 1000;

let status: UpdateStatus = { state: "idle" };
let started = false;
/** A verificação em curso foi pedida no botão: erro e "nada novo" viram aviso. */
let manualCheck = false;
/** O usuário pediu para instalar: conferido o feed, instala o que estiver pronto. */
let installRequested = false;
/** A versão nova anunciada pelo feed. */
let pending: UpdateInfo | null = null;

function downloadingStatus(p?: { percent: number; transferred: number; total: number; bytesPerSecond: number }): UpdateStatus {
  return {
    state: "downloading",
    percent: p ? Math.max(0, Math.min(100, Math.floor(p.percent))) : 0,
    version: pending?.version ?? null,
    transferred: p?.transferred ?? 0,
    total: p?.total ?? 0,
    bytesPerSecond: p?.bytesPerSecond ?? 0,
  };
}

function publish(next: UpdateStatus): void {
  status = next;
  getMainWindow()?.webContents.send("updates:status", status);
}

export function updateStatus(): UpdateStatus {
  return status;
}

export function configureFeed(): void {
  autoUpdater.setFeedURL({ provider: "generic", url: `${getSettings().serverUrl}/downloads/` });
}

/** Segue a configuração; ligar com uma versão já encontrada começa o download. */
export function applyAutoDownload(): void {
  if (started && getSettings().autoDownloadUpdates && status.state === "available") downloadUpdate();
}

export function startUpdater(): void {
  if (!app.isPackaged) return;
  started = true;
  // Quem começa o download é sempre `startDownload`, depois da conferência.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = console;
  configureFeed();

  autoUpdater.on("checking-for-update", () => {
    if (status.state !== "ready" && status.state !== "downloading") publish({ state: "checking" });
  });
  autoUpdater.on("update-available", (info) => {
    if (status.state === "downloading" && pending?.version === info.version) return;
    if (status.state === "ready" && status.version === info.version) {
      // A pronta já é a mais nova.
      manualCheck = false;
      return finishInstallRequest();
    }
    const stale = status.state === "ready";
    pending = info;
    if (getSettings().autoDownloadUpdates || stale || installRequested) {
      // Pronta mas velha: já aceitou baixar uma versão, a mais nova entra no lugar dela sem perguntar.
      void startDownload();
    } else {
      manualCheck = false;
      publish({ state: "available", version: info.version });
    }
  });
  autoUpdater.on("download-progress", (p) => publish(downloadingStatus(p)));
  autoUpdater.on("update-downloaded", (info) => {
    manualCheck = false;
    publish({ state: "ready", version: info.version });
    finishInstallRequest();
  });
  autoUpdater.on("update-not-available", () => {
    manualCheck = false;
    if (status.state === "ready") return finishInstallRequest();
    publish({ state: "uptodate", checkedAt: Date.now() });
  });
  autoUpdater.on("error", (error) => {
    console.warn("Atualização falhou:", error);
    // Servidor fora do ar na hora de instalar: a versão pronta ainda serve.
    if (status.state === "ready") return finishInstallRequest();
    fail("Não foi possível falar com o servidor de atualizações.");
  });

  const check = () => void autoUpdater.checkForUpdates().catch(() => {});
  check();
  setInterval(check, CHECK_EVERY_MS);
  watchIdle();
}

/** A checagem de fundo falhar é rotina: só o que a pessoa pediu vira aviso. */
function fail(message: string, asked = manualCheck || installRequested): void {
  installRequested = false;
  manualCheck = false;
  publish(asked ? { state: "error", message } : { state: "idle" });
}

/** O botão "Verificar atualizações". */
export function checkForUpdates(): void {
  if (!started) {
    publish({ state: "error", message: "Atualizações só funcionam no app instalado." });
    return;
  }
  if (status.state === "checking" || status.state === "downloading" || status.state === "ready") return;
  manualCheck = true;
  void autoUpdater.checkForUpdates().catch(() => {});
}

export function downloadUpdate(): void {
  if (!started || status.state !== "available") return;
  manualCheck = true;
  void startDownload();
}

/** null: é a versão oficial. Senão, o motivo da recusa. */
async function distrust(info: UpdateInfo): Promise<string | null> {
  const url = releaseManifestUrl(info.version);
  const mismatch = "A atualização oferecida pelo servidor não é a oficial, e foi recusada.";
  if (!url) return mismatch;
  try {
    const res = await net.fetch(url, { cache: "no-store", signal: AbortSignal.timeout(TRUST_TIMEOUT_MS) });
    if (res.status === 404) return mismatch;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const manifest = (await res.text()).slice(0, MAX_MANIFEST_CHARS);
    return feedMatchesRelease(info, manifest) ? null : mismatch;
  } catch (error) {
    console.warn("Atualização: não deu para conferir com o GitHub:", error);
    return "Não foi possível conferir a atualização com o GitHub. O app tenta de novo mais tarde.";
  }
}

async function startDownload(): Promise<void> {
  const info = pending;
  if (!info) return;
  const before = status;
  publish(downloadingStatus());
  const reason = await distrust(info);
  // Uma checagem no meio trouxe outra versão: quem manda é ela.
  if (pending !== info) return;
  if (reason) {
    console.warn(`Atualização ${info.version} não baixada: ${reason}`);
    // A que já estava pronta (e conferida) continua valendo.
    if (before.state === "ready") {
      publish(before);
      return finishInstallRequest();
    }
    return fail(reason);
  }
  await autoUpdater.downloadUpdate().catch(() => {});
}

/** "Reiniciar e atualizar": confere o feed antes, para não instalar uma versão que já ficou velha. */
export function installUpdate(): void {
  if (status.state !== "ready" || getRoomState().inRoom || installRequested) return;
  installRequested = true;
  void autoUpdater.checkForUpdates().catch(() => {});
}

function finishInstallRequest(): void {
  if (!installRequested) return;
  installRequested = false;
  if (status.state !== "ready" || getRoomState().inRoom) return;
  // Estava na bandeja: volta para a bandeja, sem saltar na frente de ninguém.
  if (!getMainWindow()?.isVisible()) startHiddenNextTime();
  // Silencioso (/S): sem o assistente do NSIS; o instalador reabre o app sozinho.
  autoUpdater.quitAndInstall(true, true);
}

/** Quem fecha no X nunca sai de verdade: sem isto, ficava semanas numa versão velha. */
function watchIdle(): void {
  let since = Date.now();
  setInterval(() => {
    const busy = getMainWindow()?.isVisible() || getRoomState().inRoom || remoteSessionActive() || isRecording();
    if (busy) since = Date.now();
    else if (status.state === "ready" && Date.now() - since >= IDLE_INSTALL_MS) {
      since = Date.now();
      installUpdate();
    }
  }, IDLE_CHECK_MS);
}
