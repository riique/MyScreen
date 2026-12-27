import { useEffect, useRef } from "react";
import { COORD_MAX } from "@shared/remote/protocol";
import { contentRect, toNormalized } from "@shared/remote/geometry";
import { scancodeFor } from "@shared/remote/keymap";
import type { RichClipboard } from "@shared/ipc";
import { WheelAccumulator, clipChunks, type InputEvent } from "@shared/remote/protocol";
import type { PeerPointer } from "./useRemoteControlViewer";

/** Você (quem controla) em verde; a pessoa do outro lado em rosa — nos dois PCs. */
export const SELF_COLOR = "#3ddc97";
export const PEER_COLOR = "#f47fb0";
/** Parado este tempo, o cursor da outra pessoa some (ela largou o mouse). */
const PEER_IDLE_MS = 4000;

/** Ler arquivos grandes do disco leva um tempo; mais que isso, desiste desta vez. */
const CLIP_READ_TIMEOUT_MS = 3000;
/** Quanto tempo o input espera a imagem/arquivos chegarem do outro lado. */
const CLIP_HOLD_MS = 8000;

/**
 * Camada transparente sobre o vídeo da tela controlada. Mouse sempre; teclado
 * quando focada (clicar no quadro foca). O cursor local continua visível — o
 * de verdade vem no vídeo, como no AnyDesk.
 *
 * Coordenadas relativas ao QUADRO DE VÍDEO, recalculadas a cada evento (a
 * resolução pode mudar no meio). Clique na tarja preta não sai.
 *
 * Área de transferência: ao focar a tela remota (voltando de copiar algo
 * aqui), o que foi copiado — texto, imagem ou arquivos — vai para o PC
 * controlado, se mudou desde o último envio. Até ele chegar lá, os eventos
 * esperam: um Ctrl+V logo em seguida cola o conteúdo novo, não o antigo.
 */
export function ControlOverlay({
  send,
  sendClip,
  label,
  peerName,
  onPeerPointer,
}: {
  send: (ev: InputEvent) => void;
  sendClip: (clip: RichClipboard) => Promise<boolean>;
  label: string;
  /** Nome de quem é controlado, na etiqueta do cursor dela. */
  peerName: string;
  onPeerPointer: (fn: (p: PeerPointer) => void) => () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const peerRef = useRef<HTMLDivElement>(null);
  const ripplesRef = useRef<HTMLDivElement>(null);

  /* Dois cursores: o seu é o do Windows, aqui; o da outra pessoa chega pela
     rede e é desenhado em rosa, com o nome. Todo clique — o seu e o dela —
     vira uma bola que abre e some, como no AnyDesk, para cada um ver onde o
     outro clicou. Tudo por DOM direto: movimento chega a ~30 por segundo. */
  useEffect(() => {
    const el = ref.current;
    const peer = peerRef.current;
    const layer = ripplesRef.current;
    if (!el || !peer || !layer) return;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const toElement = (x: number, y: number): [number, number] | null => {
      const video = el.parentElement?.querySelector("video");
      if (!video || !video.videoWidth) return null;
      const box = el.getBoundingClientRect();
      const r = contentRect(box.width, box.height, video.videoWidth, video.videoHeight);
      return [r.x + (x / COORD_MAX) * r.w, r.y + (y / COORD_MAX) * r.h];
    };
    const off = onPeerPointer((p) => {
      const at = toElement(p.x, p.y);
      if (!at) return;
      peer.style.transform = `translate(${at[0]}px, ${at[1]}px)`;
      peer.dataset.on = "1";
      clearTimeout(idle);
      idle = setTimeout(() => delete peer.dataset.on, PEER_IDLE_MS);
      if (p.click) ripple(layer, at[0], at[1], PEER_COLOR);
    });
    const onDown = (e: PointerEvent) => {
      const box = el.getBoundingClientRect();
      ripple(layer, e.clientX - box.left, e.clientY - box.top, SELF_COLOR);
    };
    el.addEventListener("pointerdown", onDown);
    return () => {
      off();
      clearTimeout(idle);
      el.removeEventListener("pointerdown", onDown);
    };
  }, [onPeerPointer]);
  const sendRef = useRef(send);
  sendRef.current = send;
  const sendClipRef = useRef(sendClip);
  sendClipRef.current = sendClip;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let syncing = false;
    let held: InputEvent[] = [];
    const out = (ev: InputEvent) => {
      if (!syncing) {
        sendRef.current(ev);
        return;
      }
      if (ev.t === "move") {
        // Coalesce movimentos enfileirados em no máximo a última posição.
        const last = held[held.length - 1];
        if (last?.t === "move") {
          held[held.length - 1] = ev;
        } else {
          for (let i = held.length - 1; i >= 0; i--) {
            if (held[i].t === "move") held.splice(i, 1);
          }
          held.push(ev);
        }
        return;
      }
      held.push(ev);
    };
    /** Chave do último conteúdo mandado: não reenvia nem pisa no que foi copiado lá. */
    let lastKey: string | null = null;
    let disposed = false;
    const buttons = new Set<number>();
    const keys = new Set<string>();
    /** Teclas vindas do hook (scancode): Windows, Alt+Tab, Ctrl+C... */
    const hookKeys = new Set<number>();
    const remote = window.myscreen.remote;
    const wheel = new WheelAccumulator();
    let pendingMove: [number, number] | null = null;
    let raf = 0;

    const point = (e: { clientX: number; clientY: number }, clamp: boolean) => {
      const video = el.parentElement?.querySelector("video");
      if (!video || !video.videoWidth) return null;
      const box = el.getBoundingClientRect();
      const r = contentRect(box.width, box.height, video.videoWidth, video.videoHeight);
      return toNormalized(e.clientX - box.left, e.clientY - box.top, r, clamp);
    };

    const flushMove = () => {
      raf = 0;
      if (!pendingMove) return;
      const [x, y] = pendingMove;
      pendingMove = null;
      out({ t: "move", x, y });
    };

    // Um MOVE por quadro de tela, no máximo: só a última posição importa.
    const onMove = (e: PointerEvent) => {
      const p = point(e, buttons.size > 0);
      if (!p) return;
      pendingMove = p;
      if (!raf) raf = requestAnimationFrame(flushMove);
    };

    const onDown = (e: PointerEvent) => {
      if (e.button < 0 || e.button > 4) return;
      e.preventDefault();
      e.stopPropagation();
      el.focus({ preventScroll: true });
      const p = point(e, false);
      if (!p) return;
      el.setPointerCapture(e.pointerId);
      pendingMove = null;
      buttons.add(e.button);
      out({ t: "button", button: e.button, down: true, x: p[0], y: p[1] });
    };

    const onUp = (e: PointerEvent) => {
      if (!buttons.has(e.button)) return;
      e.preventDefault();
      e.stopPropagation();
      const p = point(e, true) ?? [0, 0];
      buttons.delete(e.button);
      out({ t: "button", button: e.button, down: false, x: p[0], y: p[1] });
      if (buttons.size === 0 && el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const p = point(e, false);
      if (!p) return;
      const { dx, dy } = wheel.add(e.deltaX, e.deltaY, e.deltaMode);
      if (dx === 0 && dy === 0) return;
      out({ t: "wheel", dx, dy, x: p[0], y: p[1] });
    };

    const onKey = (e: KeyboardEvent) => {
      const scancode = scancodeFor(e.code);
      if (scancode === null) return;
      e.preventDefault();
      e.stopPropagation();
      const down = e.type === "keydown";
      if (down) {
        keys.add(e.code);
      } else if (!keys.delete(e.code)) {
        return;
      }
      // A repetição vai junto: o Windows não repete tecla injetada sozinho.
      out({ t: "key", scancode, down });
    };

    // Perdeu o foco ou o ponteiro: nada pode ficar apertado do outro lado.
    const releaseAll = () => {
      const hadHeld = held.length > 0;
      held = [];
      pendingMove = null;
      if (buttons.size === 0 && keys.size === 0 && hookKeys.size === 0) {
        if (hadHeld) sendRef.current({ t: "release" });
        return;
      }
      buttons.clear();
      keys.clear();
      hookKeys.clear();
      // Ignora `out()` para não ficar retido na fila durante `syncing`.
      sendRef.current({ t: "release" });
    };

    // Focada, a tela remota pega o teclado inteiro: o hook de baixo nível engole
    // as teclas antes do Windows e dos atalhos deste PC. Sem hook (módulo
    // indisponível), sobra o teclado do navegador (sem tecla Windows/Alt+Tab).
    const offHookKey = remote.onHookKey((scancode, down) => {
      if (down) {
        hookKeys.add(scancode);
      } else if (!hookKeys.delete(scancode)) {
        return;
      }
      out({ t: "key", scancode, down });
    });
    const syncClipboard = async () => {
      if (syncing) return;
      syncing = true;
      let readTimer: ReturnType<typeof setTimeout> | undefined;
      let holdTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        const clip = await Promise.race([
          remote.readClipboardRich(lastKey),
          new Promise<null>((resolve) => {
            readTimer = setTimeout(() => resolve(null), CLIP_READ_TIMEOUT_MS);
          }),
        ]);
        clearTimeout(readTimer);
        readTimer = undefined;
        if (disposed || !clip || clip.kind === "same" || clip.kind === "empty") return;
        lastKey = clip.key;
        if (clip.kind === "text") {
          const chunks = clipChunks(clip.text);
          if (chunks) for (const chunk of chunks) sendRef.current(chunk);
        } else {
          // Imagem e arquivos vão por fora e podem demorar: os eventos esperam a
          // confirmação, mas não para sempre — a tela não pode parecer travada.
          await Promise.race([
            sendClipRef.current(clip),
            new Promise<void>((resolve) => {
              holdTimer = setTimeout(resolve, CLIP_HOLD_MS);
            }),
          ]);
          clearTimeout(holdTimer);
          holdTimer = undefined;
        }
      } catch (error) {
        console.warn("Área de transferência indisponível:", error);
      } finally {
        clearTimeout(readTimer);
        clearTimeout(holdTimer);
        syncing = false;
        const queued = held;
        held = [];
        if (!disposed) for (const ev of queued) sendRef.current(ev);
      }
    };

    const onFocusIn = () => {
      remote.captureKeys(true);
      void syncClipboard();
    };
    const onFocusOut = () => {
      remote.captureKeys(false);
      releaseAll();
    };
    // Captura perdida com botão apertado (janela trocou, alerta do sistema): solta.
    const onLostCapture = () => {
      if (buttons.size > 0) releaseAll();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") releaseAll();
    };
    const stop = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };

    // Tela cheia com Keyboard Lock: Alt+Tab, Windows e Esc vão para o PC
    // remoto. Segurar Esc sai da tela cheia (padrão do Chromium).
    type KeyboardLock = { lock?: (codes?: string[]) => Promise<void>; unlock?: () => void };
    const keyboard = (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard;
    const onFullscreen = () => {
      const fs = document.fullscreenElement;
      if (fs && fs.contains(el)) {
        el.focus({ preventScroll: true });
        void keyboard?.lock?.().catch(() => {});
      } else {
        keyboard?.unlock?.();
      }
    };

    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", releaseAll);
    el.addEventListener("lostpointercapture", onLostCapture);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("keydown", onKey);
    el.addEventListener("keyup", onKey);
    el.addEventListener("focus", onFocusIn);
    el.addEventListener("blur", onFocusOut);
    el.addEventListener("contextmenu", stop);
    el.addEventListener("dblclick", stop);
    el.addEventListener("auxclick", stop);
    window.addEventListener("blur", releaseAll);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("fullscreenchange", onFullscreen);
    onFullscreen();
    el.focus({ preventScroll: true });

    return () => {
      if (raf) cancelAnimationFrame(raf);
      // Antes do disposed: o "release" não pode ficar preso na fila.
      syncing = false;
      held = [];
      releaseAll();
      disposed = true;
      keyboard?.unlock?.();
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", releaseAll);
      el.removeEventListener("lostpointercapture", onLostCapture);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("keydown", onKey);
      el.removeEventListener("keyup", onKey);
      el.removeEventListener("focus", onFocusIn);
      el.removeEventListener("blur", onFocusOut);
      offHookKey();
      remote.captureKeys(false);
      el.removeEventListener("contextmenu", stop);
      el.removeEventListener("dblclick", stop);
      el.removeEventListener("auxclick", stop);
      window.removeEventListener("blur", releaseAll);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("fullscreenchange", onFullscreen);
    };
  }, []);

  return (
    <div
      ref={ref}
      tabIndex={0}
      role="application"
      aria-label={label}
      className="absolute inset-0 z-[5] cursor-default touch-none overflow-hidden outline-none"
    >
      <div ref={ripplesRef} aria-hidden className="pointer-events-none absolute inset-0" />
      <div
        ref={peerRef}
        aria-hidden
        className="pointer-events-none absolute top-0 left-0 opacity-0 transition-opacity duration-200 data-[on]:opacity-100"
      >
        <svg width="22" height="26" viewBox="0 0 22 26" className="drop-shadow-[0_1px_2px_rgb(0_0_0/0.5)]">
          <path
            d="M2 2v19l5-4.6 3.4 7.4 3.6-1.7-3.4-7.3H17Z"
            fill={PEER_COLOR}
            stroke="#1a0f14"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
        </svg>
        <span
          className="absolute top-5 left-4 rounded-[5px] px-1.5 py-px text-[0.75rem] font-semibold whitespace-nowrap text-[#1a0f14] shadow-[0_2px_6px_rgb(0_0_0/0.35)]"
          style={{ background: PEER_COLOR }}
        >
          {peerName}
        </span>
      </div>
    </div>
  );
}

/** A bola do clique: abre, encolhe um pouco e some. */
export function ripple(layer: HTMLElement, x: number, y: number, color: string): void {
  const r = document.createElement("span");
  r.className = "rc-ripple";
  r.style.left = `${x}px`;
  r.style.top = `${y}px`;
  r.style.setProperty("--rc-color", color);
  layer.appendChild(r);
  r.addEventListener("animationend", () => r.remove(), { once: true });
  setTimeout(() => r.remove(), 1000);
}
