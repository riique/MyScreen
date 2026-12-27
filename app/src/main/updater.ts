import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { app, net } from "electron";
import { autoUpdater, type UpdateDownloadedEvent, type UpdateInfo } from "electron-updater";
import type { UpdateStatus } from "../shared/ipc";
import { releaseManifestUrl, sameFeedPayload, verifiedReleaseHashes } from "../shared/updateTrust";
import { getRoomState } from "./integration";
import { isRecording } from "./recording";
import { remoteSessionActive } from "./remote";
import { getSettings } from "./settings";
import { getMainWindow } from "./windows";
import { startHiddenNextTime } from "./windowState";

/**
 * Atualização servida pelo próprio servidor (`<servidor>/downloads/latest.yml`).
 * Com "baixar automaticamente" ligado, baixa em segundo plano; desligado, só
 * avisa e espera o botão "Baixar". NUNCA instala no meio de uma chamada ou
 * gravação: a home mostra "Reiniciar e atualizar", sair do app também aplica,
 * e com o app esquecido na bandeja ele se atualiza sozinho e volta para lá.
 *
 * O servidor entrega, mas não decide: antes de baixar, os hashes do feed são
 * conferidos com a release do GitHub (ver updateTrust.ts), e depois do download
 * o SHA-512 do arquivo em disco é reconferido antes de aceitar a instalação.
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
/** Uma checagem de feed já está em andamento. */
let inFlightCheck = false;
/** Verificação contra o GitHub ou hash em disco em andamento (impede checagem concorrente). */
let verifying = false;
/** A versão nova anunciada pelo feed. */
let pending: UpdateInfo | null = null;
/** Hashes SHA-512 oficiais verificados no GitHub para o download em curso. */
let verifiedTarget: { version: string; hashes: Set<string> } | null = null;
/** Versão já baixada e verificada em disco, pronta para instalar. */
let readyVersion: string | null = null;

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

function runCheck(): void {
  if (!started || inFlightCheck || verifying || status.state === "downloading") return;
  inFlightCheck = true;
  void autoUpdater
    .checkForUpdates()
    .catch(() => {})
    .finally(() => {
      inFlightCheck = false;
    });
}

function restoreReadyOrFail(message: string, asked = manualCheck || installRequested): void {
  if (readyVersion) {
    if (status.state !== "ready") publish({ state: "ready", version: readyVersion });
    finishInstallRequest();
    return;
  }
  fail(message, asked);
}

async function sha512FileBase64(filePath: string): Promise<string> {
  const hash = createHash("sha512");
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest("base64");
}

async function verifyDownloaded(info: UpdateDownloadedEvent): Promise<void> {
  const target = verifiedTarget;
  const downloadedFile = info.downloadedFile;
  verifying = true;
  try {
    if (!target || target.version !== info.version || !downloadedFile) {
      throw new Error("sem hash oficial verificado para o instalador baixado");
    }
    const actual = await sha512FileBase64(downloadedFile);
    if (!target.hashes.has(actual)) {
      throw new Error(`hash SHA-512 divergente em ${downloadedFile}`);
    }
    // Se outro anúncio chegou enquanto calculávamos o hash, não promove um download velho.
    if (verifiedTarget !== target) return;
    readyVersion = info.version;
    autoUpdater.autoInstallOnAppQuit = true;
    manualCheck = false;
    publish({ state: "ready", version: info.version });
    finishInstallRequest();
  } catch (error) {
    console.warn(`Atualização ${info.version} recusada após o download:`, error);
    verifiedTarget = null;
    pending = null;
    // O electron-updater já pode ter trocado o arquivo pendente interno pelo baixado agora:
    // nunca permite instalar em seguida nem ao sair do app.
    readyVersion = null;
    autoUpdater.autoInstallOnAppQuit = false;
    fail("A atualização baixada não corresponde à versão oficial do GitHub e foi recusada.", true);
  } finally {
    verifying = false;
  }
}

export function startUpdater(): void {
  if (!app.isPackaged) return;
  started = true;
  // Quem começa o download é sempre `startDownload`, depois da conferência.
  autoUpdater.autoDownload = false;
  // Só liga depois que o arquivo em disco passa pela conferência SHA-512.
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = console;
  configureFeed();

  autoUpdater.on("checking-for-update", () => {
    if (status.state !== "ready" && status.state !== "downloading") publish({ state: "checking" });
  });
  autoUpdater.on("update-available", (info) => {
    if (status.state === "downloading" && sameFeedPayload(pending, info)) return;
    if (status.state === "ready" && readyVersion === info.version) {
      // A pronta já é a mais nova.
      manualCheck = false;
      return finishInstallRequest();
    }
    pending = info;
    verifiedTarget = null;
    // Atualização obrigatória: baixa imediatamente assim que encontrar versão nova.
    void startDownload();
  });
  autoUpdater.on("download-progress", (p) => {
    if (status.state === "downloading") publish(downloadingStatus(p));
  });
  autoUpdater.on("update-downloaded", (info) => {
    // O electron-updater só registra o "instalar ao sair" logo depois deste
    // evento, e só com a opção ligada: ligada agora para ele registrar, e
    // desligada em seguida, até a conferência aprovar este arquivo (na saída ele
    // olha a opção de novo).
    autoUpdater.autoInstallOnAppQuit = true;
    queueMicrotask(() => {
      autoUpdater.autoInstallOnAppQuit = false;
    });
    void verifyDownloaded(info);
  });
  autoUpdater.on("update-not-available", () => {
    manualCheck = false;
    if (readyVersion) {
      if (status.state !== "ready") publish({ state: "ready", version: readyVersion });
      return finishInstallRequest();
    }
    if (status.state === "ready") return finishInstallRequest();
    publish({ state: "uptodate", checkedAt: Date.now() });
  });
  autoUpdater.on("error", (error) => {
    console.warn("Atualização falhou:", error);
    verifiedTarget = null;
    // Servidor fora do ar ou download da versão nova falhou: a versão pronta ainda serve.
    restoreReadyOrFail("Não foi possível falar com o servidor de atualizações.");
  });

  const check = () => {
    if (inFlightCheck || verifying || status.state === "downloading") return;
    runCheck();
  };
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
  if (
    inFlightCheck ||
    verifying ||
    status.state === "checking" ||
    status.state === "downloading" ||
    status.state === "ready"
  ) {
    return;
  }
  manualCheck = true;
  runCheck();
}

export function downloadUpdate(): void {
  if (!started || status.state !== "available" || verifying) return;
  manualCheck = true;
  void startDownload();
}

/** Confere com o GitHub e devolve os hashes oficiais esperados, ou o motivo da recusa. */
async function distrust(info: UpdateInfo): Promise<{ ok: true; hashes: Set<string> } | { ok: false; reason: string }> {
  const url = releaseManifestUrl(info.version);
  const mismatch = "A atualização oferecida pelo servidor não é a oficial, e foi recusada.";
  if (!url) return { ok: false, reason: mismatch };
  try {
    const res = await net.fetch(url, { cache: "no-store", signal: AbortSignal.timeout(TRUST_TIMEOUT_MS) });
    if (res.status === 404) return { ok: false, reason: mismatch };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const manifest = (await res.text()).slice(0, MAX_MANIFEST_CHARS);
    const hashes = verifiedReleaseHashes(info, manifest);
    return hashes ? { ok: true, hashes } : { ok: false, reason: mismatch };
  } catch (error) {
    console.warn("Atualização: não deu para conferir com o GitHub:", error);
    return { ok: false, reason: "Não foi possível conferir a atualização com o GitHub. O app tenta de novo mais tarde." };
  }
}

async function startDownload(): Promise<void> {
  const info = pending;
  if (!info) return;
  const before = status;
  publish(downloadingStatus());
  verifying = true;
  let result: { ok: true; hashes: Set<string> } | { ok: false; reason: string };
  try {
    result = await distrust(info);
  } finally {
    verifying = false;
  }
  // Uma checagem no meio trouxe outra versão: quem manda é ela.
  if (pending !== info) return;
  if (!result.ok) {
    console.warn(`Atualização ${info.version} não baixada: ${result.reason}`);
    // A que já estava pronta (e conferida) continua valendo.
    if (readyVersion) {
      publish({ state: "ready", version: readyVersion });
      return finishInstallRequest();
    }
    if (before.state === "ready") {
      publish(before);
      return finishInstallRequest();
    }
    return fail(result.reason);
  }
  verifiedTarget = { version: info.version, hashes: result.hashes };
  await autoUpdater.downloadUpdate().catch((error) => {
    console.warn("Download da atualização falhou:", error);
    verifiedTarget = null;
    if (readyVersion) {
      if (status.state !== "ready") publish({ state: "ready", version: readyVersion });
      finishInstallRequest();
    } else if (before.state === "ready") {
      publish(before);
      finishInstallRequest();
    } else if (status.state === "downloading") {
      fail("Não foi possível baixar a atualização.");
    }
  });
}

/** "Reiniciar e atualizar": confere o feed antes, para não instalar uma versão que já ficou velha. */
export function installUpdate(): void {
  if (
    status.state !== "ready" ||
    !readyVersion ||
    getRoomState().inRoom ||
    isRecording() ||
    installRequested ||
    verifying ||
    inFlightCheck
  ) {
    return;
  }
  installRequested = true;
  runCheck();
}

function finishInstallRequest(): void {
  if (!installRequested) return;
  installRequested = false;
  if (status.state !== "ready" || !readyVersion || getRoomState().inRoom || isRecording()) return;
  // Estava na bandeja: volta para a bandeja, sem saltar na frente de ninguém.
  if (!getMainWindow()?.isVisible()) startHiddenNextTime();
  // Silencioso (/S): sem o assistente do NSIS; o instalador reabre o app sozinho.
  autoUpdater.quitAndInstall(true, true);
}

/** Quem fechou no X durante uma chamada fica na bandeja: sem isto, ficava semanas numa versão velha. */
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
