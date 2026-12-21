import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { format } from "node:util";
import { app, crashReporter, type WebContents } from "electron";
import { redact } from "../shared/redact";

/**
 * Log em arquivo (`%APPDATA%\MyScreen\logs`): no app instalado o console não
 * vai a lugar nenhum, e uma queda não deixava rastro. Fica só neste PC — nada
 * é enviado — e sem tokens nem senhas (ver redact.ts).
 */

const MAX_BYTES = 2 * 1024 * 1024;
/** Um erro em laço no renderer não pode encher o disco. */
const MAX_LINES_PER_MINUTE = 300;

let file: string | null = null;
let windowStart = 0;
let lines = 0;

export function logsDir(): string {
  return path.join(app.getPath("userData"), "logs");
}

function write(level: string, args: unknown[]): void {
  if (!file) return;
  const now = Date.now();
  if (now - windowStart > 60_000) {
    windowStart = now;
    lines = 0;
  }
  if (++lines > MAX_LINES_PER_MINUTE) return;
  try {
    appendFileSync(file, `${new Date(now).toISOString()} ${level} ${redact(format(...args)).slice(0, 4000)}\n`);
  } catch {
    // Sem disco para o log, o app segue.
  }
}

export function startLog(): void {
  try {
    mkdirSync(logsDir(), { recursive: true });
    const target = path.join(logsDir(), "main.log");
    if ((statSync(target, { throwIfNoEntry: false })?.size ?? 0) > MAX_BYTES) {
      renameSync(target, path.join(logsDir(), "main.old.log"));
    }
    file = target;
  } catch {
    return;
  }
  for (const level of ["info", "warn", "error"] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      write(level.toUpperCase(), args);
    };
  }
  // Um erro solto não derruba a chamada; fica registrado.
  process.on("uncaughtException", (error) => console.error("Exceção não tratada:", error));
  process.on("unhandledRejection", (reason) => console.error("Promessa rejeitada:", reason));
  // Despejo local de quedas nativas (GPU, renderer); não sai do PC.
  crashReporter.start({ uploadToServer: false });
  console.info(`MyScreen ${app.getVersion()} iniciado (Electron ${process.versions.electron})`);
}

/** Avisos e erros da interface vão para o mesmo arquivo. */
export function logRenderer(contents: WebContents): void {
  contents.on("console-message", (event) => {
    if (event.level === "warning" || event.level === "error") {
      write(event.level === "error" ? "ERROR" : "WARN", [`[interface] ${event.message}`]);
    }
  });
}
