import { Keyboard, Maximize2, Mic, MicOff, Minimize2, MousePointer2, Send, Shield, SlidersHorizontal, Video, VideoOff, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MAX_TEXT_BYTES, type InputEvent } from "@shared/remote/protocol";
import { AndroidKeys } from "./TouchSurface";
import { useRemoteRtt, type ClipNotice, type RttStore, type ViewerState } from "./useRemoteControlViewer";

const CONTROL_HINT =
  "Com a tela focada, todo o teclado vai para o PC remoto (inclusive Windows, Alt+Tab e Ctrl+C/V). Clique fora da tela para voltar ao seu.";

/**
 * Por cima do quadro controlado: avisos (pausa, área de transferência) e o
 * formulário de "Enviar texto". Em tela cheia há também uma aba fina no topo
 * que abre a barra escura (microfone, câmera, latência, soltar): recolhida, ela
 * não tapa a tela remota. Fora da tela cheia isso fica na barra da sala, em
 * `CallQuickControls` e `ControllingPill`.
 */
export function ControlToolbar({
  state,
  rtt,
  clip,
  quick,
  hidden,
  bar,
  textOpen,
  setTextOpen,
  onFullscreen,
  onStop,
  onAdmin,
  send,
  android,
}: {
  state: Extract<ViewerState, { phase: "active" }>;
  rtt: RttStore;
  clip: ClipNotice | null;
  quick: CallQuick;
  hidden: boolean;
  bar: boolean;
  textOpen: boolean;
  setTextOpen: (open: boolean | ((v: boolean) => boolean)) => void;
  onFullscreen: () => void;
  onStop: () => void;
  onAdmin: () => void;
  send: (ev: InputEvent) => void;
  /** Do outro lado há um celular: Voltar, Início e Recentes ficam à mão. */
  android: boolean;
}) {
  const pausedText =
    state.adminView && state.adminView.desktop !== "normal"
      ? null
      : state.why === "elevated"
      ? `${state.targetName} está numa janela de administrador. Para você mexer nela, ${state.targetName} precisa clicar em "Liberar" no MyScreen (ao lado de "está controlando").`
      : state.why === "local-input"
        ? null // a pausa curta enquanto a pessoa do PC mexe no mouse dispensa aviso
        : state.why === "protected"
        ? `O MyScreen de ${state.targetName} está em primeiro plano, e as teclas não chegam nele. Clique em outra janela da tela de ${state.targetName}.`
        : state.paused
          ? `${state.targetName} pausou o controle.`
          : state.blocked
            ? `Esse ponto é uma janela do MyScreen de ${state.targetName}, mesmo que não apareça na transmissão. Ela não aceita seus cliques.`
            : null;

  const faded = hidden && !textOpen;

  // Aberta por um instante ao entrar, para mostrar onde fica; depois só com o
  // mouse na aba. O atraso ao sair perdoa um deslize fora dela.
  const [open, setOpen] = useState(true);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closeIn = (ms: number) => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), ms);
  };
  useEffect(() => {
    if (!bar) return;
    setOpen(true);
    closeIn(BAR_INTRO_MS);
    return () => clearTimeout(closeTimer.current);
  }, [bar]);
  const barOpen = open || textOpen;

  return (
    <div
      // A faixa ocupa a largura do quadro: só a barra e o formulário pegam o
      // mouse, o resto deixa passar para a tela controlada.
      className={`pointer-events-none absolute inset-x-2 top-2 z-10 flex flex-col items-center gap-1.5 transition-opacity duration-300 ${faded ? "opacity-0" : ""}`}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      {bar && !barOpen ? (
        <button
          type="button"
          aria-label="Mostrar a barra do controle"
          title="Barra do controle"
          onPointerEnter={() => {
            clearTimeout(closeTimer.current);
            setOpen(true);
          }}
          onClick={() => setOpen(true)}
          className="pointer-events-auto -mt-2 flex h-2.5 w-20 items-center justify-center rounded-b-md bg-black/60"
        >
          <span aria-hidden className="h-0.5 w-8 rounded-full bg-white/70" />
        </button>
      ) : null}
      {bar && barOpen ? <div
        data-call-dock=""
        onPointerEnter={() => {
          clearTimeout(closeTimer.current);
          setOpen(true);
        }}
        onPointerLeave={() => closeIn(BAR_LEAVE_MS)}
        className="pointer-events-auto -mt-2 flex max-w-full items-center gap-1 rounded-b-md bg-black/80 py-1 pr-1 pl-2.5 text-[0.75rem] text-white backdrop-blur-sm"
      >
        <MousePointer2 size={13} strokeWidth={2} aria-hidden className="shrink-0 text-[#7dd3a8]" />
        <span
          className="truncate font-medium"
          title={CONTROL_HINT}
        >
          Controlando a tela de {state.targetName}
        </span>
        <span aria-hidden className="mx-1 h-3 w-px bg-white/25" />
        <RttValue rtt={rtt} className="shrink-0 font-mono text-white/75 [font-variant-numeric:tabular-nums]" />
        <span aria-hidden className="mx-1 h-3 w-px bg-white/25" />
        <CallQuickControls {...quick} dark />
        <span aria-hidden className="mx-1 h-3 w-px bg-white/25" />
        <ToolbarButton label="Enviar texto" pressed={textOpen} onClick={() => setTextOpen((v) => !v)}>
          <Keyboard size={14} strokeWidth={1.75} aria-hidden />
        </ToolbarButton>
        <ToolbarButton label="Sair da tela cheia" onClick={onFullscreen}>
          <Minimize2 size={14} strokeWidth={1.75} aria-hidden />
        </ToolbarButton>
        {android ? <AndroidKeys send={send} small /> : null}
        <AdminButton state={state} onAdmin={onAdmin} />
        <button
          type="button"
          onClick={onStop}
          className="ml-0.5 flex h-7 items-center gap-1 rounded bg-white/15 px-2 font-semibold transition-colors hover:bg-[#d92d20]"
        >
          <X size={13} strokeWidth={2} aria-hidden />
          Soltar
        </button>
      </div> : null}
      {pausedText ? (
        <p role="status" className="rounded-md bg-[#b54708]/90 px-2.5 py-1 text-[0.75rem] font-medium text-white">
          {pausedText}
        </p>
      ) : null}
      {clip ? (
        <p
          role="status"
          className={`rounded-md px-2.5 py-1 text-[0.75rem] font-medium text-white ${
            clip.tone === "error" ? "bg-[#b42318]/90" : clip.tone === "ok" ? "bg-[#067647]/90" : "bg-black/75"
          }`}
        >
          {clip.text}
        </p>
      ) : null}
      {textOpen ? <SendText send={send} onClose={() => setTextOpen(false)} /> : null}
    </div>
  );
}

/** Quanto a barra fica aberta ao entrar em tela cheia, e depois que o mouse sai dela. */
const BAR_INTRO_MS = 2500;
const BAR_LEAVE_MS = 500;

/** O que da chamada continua à mão enquanto você controla uma tela. */
export type CallQuick = {
  isMicOn: boolean;
  isCamOn: boolean;
  onToggleMic: () => void;
  onToggleCam: () => void;
  dockOpen: boolean;
  /** Abre a doca completa por cima da tela; ausente onde ela não cabe. */
  onToggleDock?: () => void;
};

/**
 * Microfone, câmera e a doca completa, fora da tela controlada: na barra da
 * sala ou, em tela cheia, na barra do topo (`dark`).
 */
export function CallQuickControls({
  isMicOn,
  isCamOn,
  onToggleMic,
  onToggleCam,
  dockOpen,
  onToggleDock,
  dark = false,
}: CallQuick & { dark?: boolean }) {
  const size = dark ? 14 : 16;
  const button = (label: string, pressed: boolean, off: boolean, onClick: () => void, icon: React.ReactNode) => (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      // O teclado continua no PC remoto: silenciar não pode exigir clicar na tela de novo.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={
        dark
          ? `flex size-7 items-center justify-center rounded transition-colors hover:bg-white/15 ${off ? "text-[#ff8a90]" : ""}`
          : `flex size-8 items-center justify-center transition-colors hover:bg-band [border-radius:var(--radius-cell)] ${off ? "text-alert" : "text-ink"}`
      }
    >
      {icon}
    </button>
  );
  const Mike = isMicOn ? Mic : MicOff;
  const Cam = isCamOn ? Video : VideoOff;
  return (
    <div data-call-dock="" className="flex shrink-0 items-center gap-0.5">
      {button(isMicOn ? "Silenciar microfone" : "Ativar microfone", isMicOn, !isMicOn, onToggleMic, <Mike size={size} strokeWidth={1.75} aria-hidden />)}
      {button(isCamOn ? "Desligar câmera" : "Ligar câmera", isCamOn, !isCamOn, onToggleCam, <Cam size={size} strokeWidth={1.75} aria-hidden />)}
      {onToggleDock
        ? button(
            dockOpen ? "Esconder os controles da chamada" : "Mostrar os controles da chamada",
            dockOpen,
            false,
            onToggleDock,
            <SlidersHorizontal size={size} strokeWidth={1.75} aria-hidden />,
          )
        : null}
    </div>
  );
}

/** Na barra da sala, ao lado de "Convidar", enquanto você controla uma tela. */
export function ControllingPill({
  state,
  rtt,
  textOpen,
  onToggleText,
  onFullscreen,
  onStop,
  onAdmin,
  send,
  android,
}: {
  state: Extract<ViewerState, { phase: "active" }>;
  rtt: RttStore;
  send: (ev: InputEvent) => void;
  android: boolean;
  textOpen: boolean;
  onToggleText: () => void;
  onFullscreen: () => void;
  onStop: () => void;
  onAdmin: () => void;
}) {
  const btn = "flex size-7 items-center justify-center transition-colors hover:bg-band [border-radius:var(--radius-cell)]";
  return (
    <div
      role="status"
      className="mr-1 flex h-9 min-w-0 items-center gap-1 border border-rule-2 bg-sheet pr-1 pl-2.5 text-[0.8125rem] text-ink [border-radius:var(--radius-cell)]"
    >
      <MousePointer2 size={14} strokeWidth={2} aria-hidden className="shrink-0 text-ink" />
      <span className="max-w-[14rem] truncate font-medium" title={CONTROL_HINT}>
        Controlando a tela de {state.targetName}
      </span>
      <span aria-hidden className="mx-1 h-3 w-px bg-rule-2" />
      <RttValue rtt={rtt} className="shrink-0 font-mono text-[0.75rem] text-ink-2 [font-variant-numeric:tabular-nums]" />
      <span aria-hidden className="mx-1 h-3 w-px bg-rule-2" />
      <button
        type="button"
        aria-label="Enviar texto"
        aria-pressed={textOpen}
        title="Enviar texto"
        onClick={onToggleText}
        className={`${btn} ${textOpen ? "bg-band" : ""}`}
      >
        <Keyboard size={15} strokeWidth={1.75} aria-hidden />
      </button>
      <button type="button" aria-label="Tela cheia" title="Tela cheia" onClick={onFullscreen} className={btn}>
        <Maximize2 size={15} strokeWidth={1.75} aria-hidden />
      </button>
      {android ? <AndroidKeys send={send} small /> : null}
      <AdminButton state={state} onAdmin={onAdmin} />
      <button
        type="button"
        onClick={onStop}
        className="ml-0.5 flex h-7 items-center gap-1 bg-[#b42318] px-2.5 text-[0.75rem] font-semibold text-white transition-colors hover:bg-[#a12828] [border-radius:var(--radius-cell)]"
      >
        <X size={13} strokeWidth={2} aria-hidden />
        Soltar
      </button>
    </div>
  );
}

function RttValue({ rtt, className }: { rtt: RttStore; className: string }) {
  const ms = useRemoteRtt(rtt);
  return (
    <span className={className} title="Ida e volta da rede, medida">
      {ms === null ? "--" : `${ms} ms`}
    </span>
  );
}

function AdminButton({ state, onAdmin }: { state: Extract<ViewerState, { phase: "active" }>; onAdmin: () => void }) {
  if (!state.adminAvailable) return null;
  const labels = {
    waiting: "Aguardando a confirmação no PC remoto",
    enabled: "Encerrar acesso administrativo",
    refused: "Acesso recusado. Solicitar acesso administrativo",
    unavailable: "Acesso indisponível. Solicitar acesso administrativo",
    revoked: "Solicitar acesso administrativo",
  };
  const label = state.adminStatus ? labels[state.adminStatus] : "Solicitar acesso administrativo";
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={state.adminStatus === "enabled"}
      disabled={state.paused || state.adminStatus === "waiting"}
      onClick={onAdmin}
      className="flex h-7 shrink-0 items-center gap-1 rounded px-1.5 hover:bg-current/10 disabled:opacity-50"
    >
      <Shield size={14} aria-hidden />
      {state.adminStatus === "waiting" ? "Aguardando…" : state.adminStatus === "enabled" ? "UAC ativo" : null}
    </button>
  );
}

function ToolbarButton({
  children,
  label,
  pressed,
  onClick,
}: {
  children: React.ReactNode;
  label: string;
  pressed?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onClick={onClick}
      className={`flex size-7 items-center justify-center rounded transition-colors hover:bg-white/15 ${pressed ? "bg-white/20" : ""}`}
    >
      {children}
    </button>
  );
}

/** Corta em pedaços de até 1 KiB de UTF-8 sem partir um caractere no meio. */
export function chunkText(text: string, max = MAX_TEXT_BYTES): string[] {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of text) {
    const n = enc.encode(ch).byteLength;
    if (bytes + n > max && cur) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * "Enviar texto": digitado no PC remoto caractere a caractere. Serve quando
 * os teclados têm layouts diferentes, ou para colar um comando longo.
 */
function SendText({ send, onClose }: { send: (ev: InputEvent) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text) return;
    for (const chunk of chunkText(text.slice(0, 20_000))) send({ t: "text", text: chunk });
    setText("");
    onClose();
  };
  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
        e.stopPropagation();
      }}
      className="pointer-events-auto flex w-[min(28rem,100%)] flex-col gap-2 rounded-md bg-black/80 p-2.5 text-white backdrop-blur-sm"
    >
      <label htmlFor="rc-send-text" className="text-[0.75rem] text-white/80">
        Texto para digitar do outro lado (onde estiver o cursor de lá)
      </label>
      <textarea
        id="rc-send-text"
        autoFocus
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit(e);
        }}
        className="resize-none rounded border border-white/20 bg-black/40 px-2 py-1.5 font-mono text-[0.8125rem] text-white outline-none focus:border-white/50"
      />
      <div className="flex justify-end gap-1.5">
        <button type="button" onClick={onClose} className="rounded px-2.5 py-1 text-[0.75rem] text-white/80 hover:text-white">
          Cancelar
        </button>
        <button
          type="submit"
          disabled={!text}
          className="flex items-center gap-1.5 rounded bg-white px-2.5 py-1 text-[0.75rem] font-semibold text-black disabled:opacity-40"
        >
          <Send size={12} strokeWidth={2} aria-hidden />
          Digitar (Ctrl+Enter)
        </button>
      </div>
    </form>
  );
}
