import { app, dialog, type BrowserWindow } from "electron";
import { shutdownAudio, stopAudio, watchDefaultAudioOutput } from "./audio";
import { installDisplayMediaHandler } from "./capture";
import {
  createTray,
  destroyTray,
  getRoomState,
  handleArgv,
  hintTray,
  registerProtocolClient,
  setRoomState,
} from "./integration";
import { installPermissionHandlers, registerIpc } from "./ipc";
import { inputHelperArgs, runInputHelper } from "./inputHelper";
import { logRenderer, logsDir, startLog } from "./log";
import { handleAppProtocol, registerSchemePrivileges } from "./protocol";
import { closeAllRecordings, closeOwnedBy } from "./recording";
import { shutdownRemote, watchMainWindow } from "./remote";
import { DEV_SERVER_URL } from "./security";
import { startUpdater } from "./updater";
import { createMainWindow, getMainWindow, installWindowPolicies, pageUrl, setSharing, showMainWindow } from "./windows";
import { consumeHiddenStart } from "./windowState";

/**
 * MyScreen para Windows — processo principal.
 *
 * Uma instância só: abrir um `myscreen://room/<id>` com o app aberto foca a
 * janela existente e leva a ela o link.
 *
 * Fora de uma chamada, o X fecha o app de verdade. Numa chamada ele só esconde a
 * janela, e o MyScreen segue nos ícones ocultos da bandeja: fechar sem querer
 * não pode derrubar ninguém. Para sair dali, o "Sair" do menu da bandeja.
 */

/** Saída de verdade em curso (o X fora da chamada, menu da bandeja, atualização, desligar o PC). */
let quitting = false;

/** Quedas da interface neste intervalo: acima do limite, para de recarregar sozinho. */
const CRASH_WINDOW_MS = 60_000;
const CRASH_LIMIT = 3;

/**
 * A página da sala deixou de existir (queda ou recarga) sem se despedir: o que
 * ela tinha ligado aqui não pode continuar — som do PC, "no ar", atalhos,
 * gravação aberta.
 */
function forgetRoom(win: BrowserWindow): void {
  setRoomState({ inRoom: false, micOn: false, camOn: false, sharing: false });
  setSharing({
    active: false,
    kind: null,
    sourceName: "",
    displayId: null,
    trackSid: null,
    hideSelf: false,
    hasSystemAudio: false,
  });
  stopAudio();
  closeOwnedBy(win.webContents);
}

/** A interface caiu: recarrega em vez de deixar uma janela em branco. */
function recoverFromCrashes(win: BrowserWindow): void {
  let crashes: number[] = [];
  win.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) forgetRoom(win);
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    if (quitting || details.reason === "clean-exit") return;
    console.error("A interface caiu:", details.reason, details.exitCode);
    forgetRoom(win);
    const now = Date.now();
    crashes = [...crashes.filter((t) => now - t < CRASH_WINDOW_MS), now];
    if (crashes.length < CRASH_LIMIT) {
      setTimeout(() => {
        if (!win.isDestroyed()) void win.loadURL(pageUrl());
      }, 300);
      return;
    }
    crashes = [];
    void dialog
      .showMessageBox({
        type: "error",
        title: "MyScreen",
        message: "O MyScreen parou várias vezes seguidas.",
        detail: `Os detalhes ficaram em ${logsDir()}.`,
        buttons: ["Tentar de novo", "Sair"],
        defaultId: 0,
        cancelId: 0,
      })
      .then(({ response }) => {
        if (response === 1) app.quit();
        else if (!win.isDestroyed()) void win.loadURL(pageUrl());
      });
  });
  win.on("unresponsive", () => console.warn("A interface parou de responder."));
}

const inputHelper = inputHelperArgs(process.argv);

if (inputHelper) {
  // Auxiliar elevado do controle remoto (ver inputHelper.ts): não é o app.
  runInputHelper(inputHelper.pipe, inputHelper.parentPid, inputHelper.nonce);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  startLog();
  app.setAppUserModelId("com.myscreen.desktop");
  registerSchemePrivileges();
  // O Chromium usa o Windows Graphics Capture quando disponível (60 FPS
  // estáveis, janela por trás de outras). Pedir explicitamente não custa nada.
  app.commandLine.appendSwitch("enable-features", "AllowWgcScreenCapturer,AllowWgcWindowCapturer");
  // A captura da webcam pelo Media Foundation com texturas D3D11 derrubou o
  // driver AMD (timeout/TDR) ao ligar a câmera; a cópia em memória de sistema
  // custa pouco e evita o caminho que trava.
  app.commandLine.appendSwitch("disable-features", "MediaFoundationD3D11VideoCapture");

  app.on("second-instance", (_event, argv) => {
    void app.whenReady().then(() => {
      showMainWindow();
      handleArgv(argv);
    });
  });
  app.on("child-process-gone", (_event, details) => {
    if (details.reason !== "clean-exit") console.error("Processo auxiliar caiu:", details.type, details.reason, details.exitCode);
  });

  app.whenReady().then(() => {
    if (!DEV_SERVER_URL) handleAppProtocol();
    installPermissionHandlers();
    installDisplayMediaHandler();
    installWindowPolicies();
    registerIpc();
    registerProtocolClient();

    const win = createMainWindow({ hidden: consumeHiddenStart() });
    logRenderer(win.webContents);
    recoverFromCrashes(win);
    watchMainWindow(win);
    watchDefaultAudioOutput(win.webContents);
    win.on("close", (event) => {
      if (quitting) return;
      event.preventDefault();
      if (!getRoomState().inRoom) {
        app.quit();
        return;
      }
      win.hide();
      hintTray();
    });
    // Desligar ou sair da conta no Windows: não segura o sistema esperando a janela.
    win.on("session-end", () => {
      quitting = true;
    });

    createTray();
    handleArgv(process.argv);
    startUpdater();
  });

  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (!quitting && getRoomState().inRoom) {
      const win = getMainWindow();
      const options = {
        type: "question" as const,
        buttons: ["Sair", "Cancelar"],
        defaultId: 1,
        cancelId: 1,
        title: "MyScreen",
        message: "Você está numa sala.",
        detail: "Sair do MyScreen tira você da chamada.",
      };
      const choice = win ? dialog.showMessageBoxSync(win, options) : dialog.showMessageBoxSync(options);
      if (choice !== 0) {
        event.preventDefault();
        return;
      }
    }
    quitting = true;
    shutdownRemote();
    shutdownAudio();
    closeAllRecordings();
    destroyTray();
  });
  app.on("activate", () => {
    if (!getMainWindow()) createMainWindow();
  });
}
