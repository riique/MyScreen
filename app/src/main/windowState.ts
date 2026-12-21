import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { app, screen, type BrowserWindow } from "electron";
import { fitWindow, parseSavedWindow, type Bounds } from "../shared/windowBounds";

/** Onde a janela estava da última vez, e se o app deve voltar escondido. */

const file = () => path.join(app.getPath("userData"), "window.json");
const hiddenFlag = () => path.join(app.getPath("userData"), "start-hidden");
const SAVE_DELAY_MS = 500;
/** Depois disto o aviso é velho: a atualização falhou e quem abriu foi a pessoa. */
const HIDDEN_MAX_AGE_MS = 10 * 60 * 1000;

export function readWindowState(min: { width: number; height: number }): { bounds: Bounds | null; maximized: boolean } {
  try {
    const saved = parseSavedWindow(JSON.parse(readFileSync(file(), "utf8")));
    if (!saved) return { bounds: null, maximized: false };
    const areas = screen.getAllDisplays().map((d) => d.workArea);
    return { bounds: fitWindow(saved.bounds, areas, min), maximized: saved.maximized };
  } catch {
    return { bounds: null, maximized: false };
  }
}

export function rememberWindow(win: BrowserWindow): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(timer);
    if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    try {
      writeFileSync(file(), JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized() }));
    } catch (error) {
      console.warn("Não foi possível guardar a posição da janela:", error);
    }
  };
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(save, SAVE_DELAY_MS);
  };
  win.on("resize", soon);
  win.on("move", soon);
  win.on("maximize", soon);
  win.on("unmaximize", soon);
  win.on("close", save);
  win.on("closed", () => clearTimeout(timer));
}

/** O app vai se atualizar sozinho na bandeja: ao voltar, não salta na tela. */
export function startHiddenNextTime(): void {
  try {
    writeFileSync(hiddenFlag(), "");
  } catch {
    // Volta visível: incômodo, não defeito.
  }
}

export function consumeHiddenStart(): boolean {
  try {
    if (!existsSync(hiddenFlag())) return false;
    const fresh = Date.now() - statSync(hiddenFlag()).mtimeMs < HIDDEN_MAX_AGE_MS;
    rmSync(hiddenFlag(), { force: true });
    return fresh;
  } catch {
    return false;
  }
}
