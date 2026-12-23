import type { InjectCommand } from "../main/remoteGate";
import { WHEEL_DELTA } from "@shared/remote/protocol";
import { KeyTyper, type KeyOut, type Layout } from "./keyLayout";

/** O que o `ControlService.kt` entende. Coordenadas em pixels da tela. */
export type NativeInput =
  | { t: "down" | "move" | "up"; x: number; y: number }
  | { t: "scroll"; x: number; y: number; dx: number; dy: number }
  | { t: "release" }
  | KeyOut;

/** Quanto um dente da roda rola, em dp: o mesmo passo de uma página web. */
const NOTCH_DP = 100;

/**
 * O mouse de quem controla num aparelho de toque: o botão esquerdo é o dedo; o
 * direito é Voltar e o do meio, Início (como no scrcpy). Os botões laterais são
 * Voltar e Recentes.
 */
const BUTTON_ACTION: Record<number, string> = { 1: "home", 2: "back", 3: "back", 4: "recents" };

export class RemoteInput {
  private readonly typer: KeyTyper;

  constructor(
    private readonly send: (cmd: NativeInput) => void,
    layout: Layout,
    private readonly density: () => number,
  ) {
    this.typer = new KeyTyper(layout);
  }

  apply(cmd: InjectCommand): void {
    switch (cmd.t) {
      case "move":
        return this.send({ t: "move", x: cmd.px, y: cmd.py });
      case "button": {
        if (cmd.button === 0) return this.send({ t: cmd.down ? "down" : "up", x: cmd.px, y: cmd.py });
        const action = BUTTON_ACTION[cmd.button];
        if (cmd.down && action) this.send({ t: "global", action });
        return;
      }
      case "wheel": {
        // Windows: positivo = para cima. No aparelho: positivo mostra o que está embaixo.
        const px = (NOTCH_DP * this.density()) / WHEEL_DELTA;
        return this.send({ t: "scroll", x: cmd.px, y: cmd.py, dx: cmd.dx * px, dy: -cmd.dy * px });
      }
      case "key": {
        const out = this.typer.key(cmd.scancode, cmd.down);
        if (out) this.send(out);
        return;
      }
      case "text":
        return this.send({ t: "text", text: cmd.text });
      case "release":
        this.typer.release();
        return this.send({ t: "release" });
    }
  }
}
