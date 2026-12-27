import {
  ChevronLeft,
  ChevronRight,
  Circle,
  ClipboardPaste,
  Hand,
  Keyboard,
  Maximize2,
  Minimize2,
  MousePointer2,
  Phone,
  Shield,
  Square,
  Triangle,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RichClipboard } from "@shared/ipc";
import { contentRect } from "@shared/remote/geometry";
import { KEYMAP, scancodeFor } from "@shared/remote/keymap";
import { COORD_MAX, MAX_CLIP_BYTES, clipChunks, type InputEvent } from "@shared/remote/protocol";
import { cn } from "@/lib/utils";
import { PEER_COLOR, SELF_COLOR, ripple } from "./ControlOverlay";
import { TouchControl, diffTyped, type TouchMode } from "./touchControl";
import { useRemoteRtt, type PeerPointer, type RttStore, type ViewerState } from "./useRemoteControlViewer";

const MODE_KEY = "myscreen:touch-mode";
/** Parado este tempo, o cursor da outra pessoa some. */
const PEER_IDLE_MS = 4000;
/** O campo invisível nunca fica vazio: num campo vazio o Backspace não avisa. */
const FILLER = " ".repeat(24);

type Modifier = "ControlLeft" | "AltLeft" | "ShiftLeft" | "MetaLeft";

const KEYS_PC: { label: string; code: string; name?: string }[] = [
  { label: "Esc", code: "Escape" },
  { label: "Tab", code: "Tab" },
  { label: "←", code: "ArrowLeft", name: "Seta para a esquerda" },
  { label: "↑", code: "ArrowUp", name: "Seta para cima" },
  { label: "↓", code: "ArrowDown", name: "Seta para baixo" },
  { label: "→", code: "ArrowRight", name: "Seta para a direita" },
  { label: "Del", code: "Delete" },
  { label: "Home", code: "Home" },
  { label: "End", code: "End" },
  { label: "PgUp", code: "PageUp" },
  { label: "PgDn", code: "PageDown" },
  { label: "Ins", code: "Insert" },
  { label: "PrtSc", code: "PrintScreen" },
  ...Array.from({ length: 12 }, (_, i) => ({ label: `F${i + 1}`, code: `F${i + 1}` })),
];
const KEYS_ANDROID = KEYS_PC.slice(1, 11);

const MODIFIERS: { label: string; code: Modifier }[] = [
  { label: "Ctrl", code: "ControlLeft" },
  { label: "Alt", code: "AltLeft" },
  { label: "Shift", code: "ShiftLeft" },
  { label: "Win", code: "MetaLeft" },
];

function readMode(android: boolean): TouchMode {
  try {
    const saved = localStorage.getItem(`${MODE_KEY}:${android ? "android" : "pc"}`);
    if (saved === "touch" || saved === "trackpad") return saved;
  } catch {
    // Sem armazenamento: o padrão.
  }
  // Tela de PC num celular pede precisão; num tablet, ou de celular para celular, o dedo basta.
  return android || Math.min(window.innerWidth, window.innerHeight) >= 600 ? "touch" : "trackpad";
}

/**
 * A tela controlada, para quem controla com os dedos: gestos sobre o vídeo
 * (`touchControl.ts`), o teclado do aparelho e uma barra com o que um mouse e um
 * teclado de verdade teriam. Com teclado físico ligado ao tablet, as teclas vão
 * direto, sem abrir nada.
 */
export function TouchSurface({
  state,
  rtt,
  android,
  fullscreen,
  send,
  sendClip,
  onPeerPointer,
  onFullscreen,
  onShowCall,
  onStop,
  onAdmin,
}: {
  state: Extract<ViewerState, { phase: "active" }>;
  rtt: RttStore;
  /** Do outro lado há um celular ou tablet Android. */
  android: boolean;
  fullscreen: boolean;
  send: (ev: InputEvent) => void;
  sendClip: (clip: RichClipboard) => Promise<boolean>;
  onPeerPointer: (fn: (p: PeerPointer) => void) => () => void;
  onFullscreen: () => void;
  /** Mostra os controles da chamada por um instante. */
  onShowCall: () => void;
  onStop: () => void;
  onAdmin: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const peerRef = useRef<HTMLDivElement>(null);
  const ripplesRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [mode, setMode] = useState<TouchMode>(() => readMode(android));
  const [zoom, setZoom] = useState(1);
  const [barOpen, setBarOpen] = useState(true);
  const [typing, setTyping] = useState(false);
  const [held, setHeld] = useState<Modifier[]>([]);
  const heldRef = useRef(held);
  heldRef.current = held;
  const sendRef = useRef(send);
  sendRef.current = send;

  const control = useRef<TouchControl | null>(null);

  // ---------------------------------------------------------------- gestos
  useEffect(() => {
    const el = ref.current;
    const layer = ripplesRef.current;
    const peer = peerRef.current;
    if (!el || !layer || !peer) return;
    const video = () => el.parentElement?.querySelector("video") ?? null;
    const size = () => {
      const v = video();
      if (!v?.videoWidth || el.clientWidth === 0) return null;
      return { w: el.clientWidth, h: el.clientHeight, videoW: v.videoWidth, videoH: v.videoHeight };
    };
    // Movimento sai uma vez por quadro de tela; qualquer outro evento já leva a posição.
    let pending: InputEvent | null = null;
    let raf = 0;
    const flush = () => {
      raf = 0;
      if (pending) sendRef.current(pending);
      pending = null;
    };
    // Guardado: na saída o React já tirou esta camada da página, e o vídeo fica.
    let zoomed: HTMLElement | null = null;
    const draw = () => {
      const c = control.current;
      const s = size();
      if (!c || !s) return;
      zoomed = video()?.closest<HTMLElement>("[data-zoom-layer]") ?? zoomed;
      if (zoomed) {
        const z = c.zoom;
        zoomed.style.transform = z.s > 1 ? `translate(${z.x * 100}%, ${z.y * 100}%) scale(${z.s})` : "";
      }
      const [x, y] = c.cursorAt(s);
      if (cursorRef.current) cursorRef.current.style.transform = `translate(${x}px, ${y}px)`;
      setZoom(c.zoom.s);
    };
    const c = new TouchControl({
      send(ev) {
        if (ev.t === "move") {
          pending = ev;
          if (!raf) raf = requestAnimationFrame(flush);
          return;
        }
        pending = null;
        sendRef.current(ev);
      },
      size,
      changed: draw,
      clicked: (x, y) => ripple(layer, x, y, SELF_COLOR),
      buzz: () => navigator.vibrate?.(12),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    });
    control.current = c;

    const at = (e: PointerEvent): [number, number] => {
      const box = el.getBoundingClientRect();
      return [e.clientX - box.left, e.clientY - box.top];
    };
    const onDown = (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      el.setPointerCapture(e.pointerId);
      c.down(e.pointerId, ...at(e));
    };
    const onMove = (e: PointerEvent) => c.move(e.pointerId, ...at(e));
    const onUp = (e: PointerEvent) => c.up(e.pointerId);
    const onCancel = () => c.cancel();
    const stop = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onCancel);
    el.addEventListener("contextmenu", stop);
    el.addEventListener("click", stop);
    el.addEventListener("dblclick", stop);
    const observer = new ResizeObserver(draw);
    observer.observe(el);

    let idle: ReturnType<typeof setTimeout> | undefined;
    const offPeer = onPeerPointer((p) => {
      const s = size();
      if (!s) return;
      const r = contentRect(s.w, s.h, s.videoW, s.videoH);
      const x = (r.x + (p.x / COORD_MAX) * r.w) * c.zoom.s + c.zoom.x * s.w;
      const y = (r.y + (p.y / COORD_MAX) * r.h) * c.zoom.s + c.zoom.y * s.h;
      peer.style.transform = `translate(${x}px, ${y}px)`;
      peer.dataset.on = "1";
      clearTimeout(idle);
      idle = setTimeout(() => delete peer.dataset.on, PEER_IDLE_MS);
      if (p.click) ripple(layer, x, y, PEER_COLOR);
    });

    return () => {
      if (raf) cancelAnimationFrame(raf);
      c.cancel();
      control.current = null;
      if (zoomed) zoomed.style.transform = "";
      observer.disconnect();
      offPeer();
      clearTimeout(idle);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onCancel);
      el.removeEventListener("contextmenu", stop);
      el.removeEventListener("click", stop);
      el.removeEventListener("dblclick", stop);
    };
  }, [onPeerPointer]);

  useEffect(() => {
    if (!control.current) return;
    control.current.mode = mode;
    control.current.live = android;
  }, [mode, android]);

  // ---------------------------------------------------------------- teclas

  const key = useCallback((code: string, down: boolean) => {
    const scancode = scancodeFor(code);
    if (scancode !== null) sendRef.current({ t: "key", scancode, down });
  }, []);

  /** Uma tecla com os modificadores presos na barra, que valem para ela só. */
  const press = useCallback(
    (code: string) => {
      const mods = heldRef.current;
      for (const m of mods) key(m, true);
      key(code, true);
      key(code, false);
      for (const m of [...mods].reverse()) key(m, false);
      if (mods.length === 0) return;
      heldRef.current = [];
      setHeld([]);
    },
    [key],
  );

  const type = useCallback(
    (text: string) => {
      // Quebra de linha é a tecla Enter; com Ctrl preso, a letra vira a tecla dela.
      for (const part of text.split(/(\n)/)) {
        if (part === "") continue;
        if (part === "\n") press("Enter");
        else if (heldRef.current.length > 0) {
          for (const ch of part) {
            const code = /[a-z]/i.test(ch) ? `Key${ch.toUpperCase()}` : /\d/.test(ch) ? `Digit${ch}` : ch === " " ? "Space" : "";
            if (code in KEYMAP) press(code);
            else sendRef.current({ t: "text", text: ch });
          }
        } else {
          sendRef.current({ t: "text", text: part });
        }
      }
    },
    [press],
  );

  // Teclado de verdade ligado ao aparelho: a tecla física vai direto.
  useEffect(() => {
    const down = new Set<string>();
    const mine = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const other = target !== fieldRef.current && target?.closest?.("input, textarea, select, [role=dialog]");
      return !other && scancodeFor(e.code) !== null && !e.isComposing;
    };
    const onDown = (e: KeyboardEvent) => {
      if (!mine(e)) return;
      e.preventDefault();
      down.add(e.code);
      key(e.code, true);
    };
    const onUp = (e: KeyboardEvent) => {
      if (!down.delete(e.code)) return;
      e.preventDefault();
      key(e.code, false);
    };
    const release = () => {
      if (down.size === 0) return;
      down.clear();
      sendRef.current({ t: "release" });
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", release);
    return () => {
      release();
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", release);
    };
  }, [key]);

  const before = useRef(FILLER);
  const onField = (event: React.FormEvent<HTMLTextAreaElement>) => {
    const field = event.currentTarget;
    const { erase, insert } = diffTyped(before.current, field.value);
    before.current = field.value;
    for (let i = 0; i < erase; i++) press("Backspace");
    if (insert) type(insert);
  };
  /** Entre uma palavra e outra o campo volta ao começo, sem o teclado perceber. */
  const settle = () => {
    const field = fieldRef.current;
    if (!field) return;
    if (field.value.length < 8 || field.value.length > 400) {
      field.value = FILLER;
      before.current = FILLER;
    }
    field.setSelectionRange(field.value.length, field.value.length);
  };

  const toggleKeyboard = () => {
    const field = fieldRef.current;
    if (!field) return;
    if (typing) return field.blur();
    field.value = FILLER;
    before.current = FILLER;
    field.focus({ preventScroll: true });
    field.setSelectionRange(FILLER.length, FILLER.length);
  };

  const sessionIdRef = useRef(state.sessionId);
  sessionIdRef.current = state.sessionId;
  const activeRef = useRef(true);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  /** O que está copiado aqui vai para lá, e já é colado. */
  const [pasting, setPasting] = useState(false);
  const paste = async () => {
    if (pasting) return;
    const sessionId = sessionIdRef.current;
    setPasting(true);
    try {
      const clip = await window.myscreen.remote.readClipboardRich(null);
      if (!activeRef.current || sessionIdRef.current !== sessionId) return;
      if (clip.kind === "empty" || clip.kind === "same") return;
      if (clip.kind === "text") {
        const chunks = clipChunks(clip.text);
        if (chunks === null) {
          if (clip.text.length > 0) {
            void sendClip({
              kind: "unsupported",
              key: clip.key,
              message: `Texto grande demais para colar (limite de ${Math.round(MAX_CLIP_BYTES / 1024)} KB).`,
            });
          }
          return;
        }
        for (const chunk of chunks) sendRef.current(chunk);
      } else {
        const delivered = await sendClip(clip);
        if (!delivered) return;
      }
      if (!activeRef.current || sessionIdRef.current !== sessionId) return;
      key("ControlLeft", true);
      key("KeyV", true);
      key("KeyV", false);
      key("ControlLeft", false);
    } catch (error) {
      console.warn("Área de transferência indisponível:", error);
    } finally {
      setPasting(false);
    }
  };

  const chooseMode = () => {
    const next: TouchMode = mode === "touch" ? "trackpad" : "touch";
    setMode(next);
    try {
      localStorage.setItem(`${MODE_KEY}:${android ? "android" : "pc"}`, next);
    } catch {
      // Vale só desta vez.
    }
  };

  const keep = (e: React.PointerEvent) => e.preventDefault(); // tocar na barra não fecha o teclado

  return (
    <>
      <div
        ref={ref}
        role="application"
        aria-label={`Tela de ${state.targetName}, controlada por você`}
        className="absolute inset-0 z-[5] touch-none overflow-hidden outline-none select-none"
      >
        <div ref={ripplesRef} aria-hidden className="pointer-events-none absolute inset-0" />
        <div
          ref={cursorRef}
          aria-hidden
          className={cn("pointer-events-none absolute top-0 left-0", mode === "touch" && "opacity-0")}
        >
          <Arrow color={SELF_COLOR} />
        </div>
        <div
          ref={peerRef}
          aria-hidden
          className="pointer-events-none absolute top-0 left-0 opacity-0 transition-opacity duration-200 data-[on]:opacity-100"
        >
          <Arrow color={PEER_COLOR} />
          <span
            className="absolute top-5 left-4 rounded-[5px] px-1.5 py-px text-[0.75rem] font-semibold whitespace-nowrap text-[#1a0f14]"
            style={{ background: PEER_COLOR }}
          >
            {state.targetName}
          </span>
        </div>
      </div>

      <textarea
        ref={fieldRef}
        aria-label={`Digitar na tela de ${state.targetName}`}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="enter"
        tabIndex={-1}
        onInput={onField}
        onSelect={() => {
          // O cursor do campo fica sempre no fim: é de lá que sai a diferença.
          const f = fieldRef.current;
          if (f && f.selectionStart === f.selectionEnd && f.selectionEnd !== f.value.length) settle();
        }}
        onCompositionEnd={settle}
        onFocus={() => setTyping(true)}
        onBlur={() => {
          setTyping(false);
          setHeld([]);
        }}
        className="pointer-events-none absolute bottom-0 left-0 z-0 h-px w-px resize-none opacity-0"
      />

      <div
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        className="pointer-events-none absolute inset-x-0 bottom-2 z-10 flex flex-col items-center gap-1.5 px-2"
      >
        {typing && barOpen ? (
          <div
            role="toolbar"
            aria-label="Teclas"
            className="pointer-events-auto flex max-w-full gap-1 overflow-x-auto rounded-xl bg-[#111214]/90 p-1 no-scrollbar"
          >
            {(android ? [] : MODIFIERS).map((m) => (
              <button
                key={m.code}
                type="button"
                aria-pressed={held.includes(m.code)}
                onPointerDown={keep}
                onClick={() => setHeld((h) => (h.includes(m.code) ? h.filter((c) => c !== m.code) : [...h, m.code]))}
                className={cn(KEY, held.includes(m.code) && "bg-white text-black")}
              >
                {m.label}
              </button>
            ))}
            {held.includes("MetaLeft") ? (
              <button type="button" onPointerDown={keep} onClick={() => press("KeyD")} className={KEY}>
                Win+D
              </button>
            ) : null}
            {(android ? KEYS_ANDROID : KEYS_PC).map((k) => (
              <button key={k.code} type="button" aria-label={k.name} onPointerDown={keep} onClick={() => press(k.code)} className={KEY}>
                {k.label}
              </button>
            ))}
          </div>
        ) : null}

        <div
          role="toolbar"
          aria-label="Controle remoto"
          className="pointer-events-auto flex max-w-full items-center gap-0.5 overflow-x-auto rounded-xl bg-[#111214]/90 p-1 text-white no-scrollbar"
        >
          {barOpen ? (
            <>
              {fullscreen ? <RoundTrip rtt={rtt} className="px-2 text-white/70" /> : null}
              <BarButton label={mode === "touch" ? "Usar como touchpad" : "Usar o toque direto"} onClick={chooseMode}>
                {mode === "touch" ? <Hand {...ICON} /> : <MousePointer2 {...ICON} />}
              </BarButton>
              <BarButton label="Teclado" pressed={typing} onClick={toggleKeyboard} keep>
                <Keyboard {...ICON} />
              </BarButton>
              <BarButton label="Colar o que copiei aqui" disabled={pasting} onClick={() => void paste()} keep>
                <ClipboardPaste {...ICON} />
              </BarButton>
              {zoom > 1 ? (
                <BarButton label="Voltar o zoom a 100%" onClick={() => control.current?.resetZoom()}>
                  <span className="text-[0.75rem] font-semibold tabular-nums">{zoom.toFixed(1).replace(".", ",")}×</span>
                </BarButton>
              ) : null}
              {android ? (
                <AndroidKeys send={send} />
              ) : (
                <BarButton label="Tecla Windows" onClick={() => press("MetaLeft")} keep>
                  <WindowsKey />
                </BarButton>
              )}
              {state.adminAvailable ? (
                <BarButton
                  label={state.adminStatus === "enabled" ? "Encerrar acesso administrativo" : "Pedir acesso administrativo"}
                  pressed={state.adminStatus === "enabled"}
                  disabled={state.paused || state.adminStatus === "waiting"}
                  onClick={onAdmin}
                >
                  <Shield {...ICON} />
                </BarButton>
              ) : null}
              <BarButton label={fullscreen ? "Sair da tela cheia" : "Tela cheia"} onClick={onFullscreen}>
                {fullscreen ? <Minimize2 {...ICON} /> : <Maximize2 {...ICON} />}
              </BarButton>
              {fullscreen ? null : (
                <BarButton label="Controles da chamada" onClick={onShowCall}>
                  <Phone {...ICON} />
                </BarButton>
              )}
              <button
                type="button"
                onClick={onStop}
                className="ml-0.5 flex h-10 shrink-0 items-center gap-1 rounded-lg bg-[#b42318] px-3 text-[0.8125rem] font-semibold"
              >
                <X size={15} strokeWidth={2} aria-hidden />
                Soltar
              </button>
            </>
          ) : null}
          <BarButton label={barOpen ? "Recolher a barra" : "Abrir a barra de controle"} onClick={() => setBarOpen((o) => !o)}>
            {barOpen ? <ChevronRight {...ICON} /> : <ChevronLeft {...ICON} />}
          </BarButton>
        </div>
      </div>
    </>
  );
}

const ICON = { size: 19, strokeWidth: 1.75, "aria-hidden": true } as const;
const KEY =
  "flex h-9 min-w-10 shrink-0 items-center justify-center rounded-lg bg-white/12 px-2.5 text-[0.8125rem] font-medium text-white active:bg-white/30";

function BarButton({
  label,
  pressed,
  disabled,
  keep = false,
  small = false,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  /** Não tira o foco do campo: o teclado continua aberto. */
  keep?: boolean;
  /** Na barra da sala do Windows, onde há mouse. */
  small?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      disabled={disabled}
      onPointerDown={keep ? (e) => e.preventDefault() : undefined}
      onClick={onClick}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-lg transition-colors active:bg-current/20 disabled:opacity-40 [@media(hover:hover)]:hover:bg-current/10",
        small ? "size-7" : "size-10",
        pressed && "bg-white/20",
      )}
    >
      {children}
    </button>
  );
}

/**
 * Voltar, Início e Recentes de um Android controlado. Viajam como os botões
 * direito, do meio e lateral do mouse, que o lado controlado traduz: o mesmo
 * protocolo serve para quem controla do Windows.
 */
export function AndroidKeys({ send, small = false }: { send: (ev: InputEvent) => void; small?: boolean }) {
  const tap = (button: number) => {
    const ev = { t: "button" as const, button, x: COORD_MAX >> 1, y: COORD_MAX >> 1 };
    send({ ...ev, down: true });
    send({ ...ev, down: false });
  };
  return (
    <>
      <BarButton label="Voltar" onClick={() => tap(2)} small={small} keep>
        <Triangle size={15} strokeWidth={2} aria-hidden className="-rotate-90" />
      </BarButton>
      <BarButton label="Início" onClick={() => tap(1)} small={small} keep>
        <Circle size={15} strokeWidth={2} aria-hidden />
      </BarButton>
      <BarButton label="Recentes" onClick={() => tap(4)} small={small} keep>
        <Square size={14} strokeWidth={2} aria-hidden />
      </BarButton>
    </>
  );
}

/** Ida e volta da rede, medida. */
function RoundTrip({ rtt, className }: { rtt: RttStore; className: string }) {
  const ms = useRemoteRtt(rtt);
  return (
    <span
      className={cn("shrink-0 text-[0.75rem] whitespace-nowrap tabular-nums", className)}
      aria-label={`Ida e volta da rede: ${ms ?? "medindo"} milissegundos`}
    >
      {ms ?? "--"} ms
    </span>
  );
}

/** No cabeçalho da sala: de quem é a tela que você está mexendo. */
export function ControllingLabel({
  state,
  rtt,
}: {
  state: Extract<ViewerState, { phase: "active" }>;
  rtt: RttStore;
}) {
  return (
    <div role="status" className="flex min-w-0 items-center gap-2 pr-1 text-[0.8125rem] text-ink">
      <MousePointer2 size={14} strokeWidth={2} aria-hidden className="shrink-0 text-ink-2" />
      <span className="truncate font-medium">Tela de {state.targetName}</span>
      <RoundTrip rtt={rtt} className="text-ink-3" />
    </div>
  );
}

function WindowsKey() {
  return (
    <svg width="17" height="17" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
      <path d="M1 1h6.5v6.5H1zM8.5 1H15v6.5H8.5zM1 8.5h6.5V15H1zM8.5 8.5H15V15H8.5z" />
    </svg>
  );
}

function Arrow({ color }: { color: string }) {
  return (
    <svg width="22" height="26" viewBox="0 0 22 26" className="drop-shadow-[0_1px_2px_rgb(0_0_0/0.5)]">
      <path d="M2 2v19l5-4.6 3.4 7.4 3.6-1.7-3.4-7.3H17Z" fill={color} stroke="#1a0f14" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}
