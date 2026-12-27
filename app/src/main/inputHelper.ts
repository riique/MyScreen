import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { app } from "electron";
import type { InjectCommand } from "./remoteGate";
import { inject, type Native } from "../input/inject";
import { nativeModulePath } from "./audio";

/**
 * Auxiliar elevado do controle remoto: o próprio MyScreen.exe, aberto como
 * administrador depois que a pessoa controlada clica em "Liberar" e aceita o
 * UAC. Sem janela, sem sala, sem nada além do `SendInput` — o UIPI só deixa
 * um processo elevado mandar input para janelas de administrador (jogos,
 * Gerenciador de Tarefas, instaladores).
 *
 * Primeiro autentica com o processo principal no pipe de handshake enviando o
 * nonce aleatório de 32 bytes e recebe o caminho do pipe de comandos. Depois
 * abre o pipe de comandos pelo addon nativo, que só aceita se o servidor for o
 * PID recebido aqui. Quando o pipe fecha (o MyScreen saiu ou desligou o acesso),
 * sai também.
 */

export const HELPER_FLAG = "--myscreen-input-helper=";
export const PARENT_FLAG = "--myscreen-parent=";
export const AUTH_FLAG = "--myscreen-auth=";

const AUTH_PIPE_RE = /^\\\\\.\\pipe\\myscreen-input-auth-[0-9a-f]{32}$/;
const CMD_PIPE_RE = /^\\\\\.\\pipe\\myscreen-input-[0-9a-f]{32}$/;
const NONCE_RE = /^[0-9a-f]{64}$/;

export function inputHelperArgs(argv: readonly string[]): { pipe: string; parentPid: number; nonce: string } | null {
  const pipe = argv.find((a) => a.startsWith(HELPER_FLAG))?.slice(HELPER_FLAG.length);
  const parentPid = Number(argv.find((a) => a.startsWith(PARENT_FLAG))?.slice(PARENT_FLAG.length));
  const nonce = argv.find((a) => a.startsWith(AUTH_FLAG))?.slice(AUTH_FLAG.length);
  if (!pipe || !AUTH_PIPE_RE.test(pipe)) return null;
  if (!Number.isInteger(parentPid) || parentPid <= 0) return null;
  if (!nonce || !NONCE_RE.test(nonce)) return null;
  return { pipe, parentPid, nonce };
}

function handshakeCmdPipe(authPipe: string, nonce: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(authPipe);
    let buf = "";
    let settled = false;
    const finish = (err: Error | null, cmdPipe?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err);
      else resolve(cmdPipe!);
    };
    const timer = setTimeout(() => finish(new Error("handshake do auxiliar expirou")), 10_000);
    socket.on("error", (error) => finish(error));
    socket.on("connect", () => {
      socket.write(nonce, "utf8");
    });
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      buf += chunk;
      if (buf.length > 128) {
        finish(new Error("resposta de handshake longa demais"));
        return;
      }
      const nl = buf.indexOf("\n");
      if (nl === -1) return;
      const cmdPipe = buf.slice(0, nl).trim();
      if (!CMD_PIPE_RE.test(cmdPipe)) {
        finish(new Error("pipe de comandos inválido"));
        return;
      }
      finish(null, cmdPipe);
    });
    socket.on("close", () => finish(new Error("pipe de handshake fechou antes da resposta")));
  });
}

export function runInputHelper(authPipe: string, parentPid: number, nonce: string): void {
  // Nada de GPU nem de perfil previsível/compartilhado com o app de verdade.
  app.disableHardwareAcceleration();
  let userDataDir: string | null = null;
  try {
    userDataDir = fs.mkdtempSync(path.join(app.getPath("temp"), "MyScreen-input-helper-"));
    app.setPath("userData", userDataDir);
  } catch (error) {
    console.error("Auxiliar elevado: não foi possível criar pasta isolada:", error);
    app.exit(1);
    return;
  }

  const exitClean = (code: number) => {
    if (userDataDir) {
      try {
        fs.rmSync(userDataDir, { recursive: true, force: true });
      } catch {
        // arquivos ainda em uso pelo Chromium são limpos pelo sistema depois
      }
    }
    app.exit(code);
  };

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const native = require(nativeModulePath()) as Native;
    const injector = new native.InputInjector();
    if (!injector.selfElevated()) throw new Error("o auxiliar não está elevado");

    void handshakeCmdPipe(authPipe, nonce).then(
      (cmdPipe) => {
        try {
          native.connectParentPipe(cmdPipe, parentPid, (line) => {
            if (!line) {
              try {
                injector.releaseAll();
              } catch {
                // saindo de qualquer jeito
              }
              exitClean(0);
              return;
            }
            let cmd: InjectCommand;
            try {
              cmd = JSON.parse(line) as InjectCommand;
            } catch {
              return;
            }
            if (cmd && typeof cmd === "object" && typeof cmd.t === "string") inject(injector, 0, cmd);
          });
        } catch (error) {
          console.error("Auxiliar elevado do controle remoto:", error);
          exitClean(1);
        }
      },
      (error: unknown) => {
        console.error("Auxiliar elevado do controle remoto (handshake):", error);
        exitClean(1);
      },
    );
  } catch (error) {
    console.error("Auxiliar elevado do controle remoto:", error);
    exitClean(1);
  }
}
