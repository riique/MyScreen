import {
  Activity,
  Circle,
  Maximize,
  Mic,
  MicOff,
  Minimize,
  MonitorUp,
  MoreHorizontal,
  PhoneOff,
  SwitchCamera,
  Settings,
  Video,
  VideoOff,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Os controles da chamada, no jeito do Discord: grupos chapados sobre o vídeo
 * (sempre escuros, porque a chamada é sempre preta), e o sair em vermelho
 * separado. Microfone e câmera desligados ficam em vermelho; compartilhar a
 * tela vira "No ar". Tela cheia, estatísticas e as configurações de voz e
 * vídeo moram no "···".
 *
 * O estado nunca é só cor: o ícone troca (mic riscado, câmera riscada) e o
 * rótulo acessível diz o que o clique faz.
 */
export interface MediaControlsProps {
  isMicOn: boolean;
  isCamOn: boolean;
  isScreenSharing: boolean;
  isFullscreen: boolean;
  canFullscreen: boolean;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onToggleScreenShare: () => void;
  /** Quantas fontes estão gravando agora (0 = nenhuma). */
  recordingCount: number;
  onRecord: () => void;
  onToggleFullscreen: () => void;
  onOpenSettings: () => void;
  /** Troca entre a câmera frontal e a traseira (celular com a câmera ligada). */
  onFlipCamera?: () => void;
  /** Abre o painel de estatísticas do que está em destaque. */
  onStats?: () => void;
  onLeave: () => void;
  /** Controles extras depois do gravar (áudios, som do PC quando no ar). */
  extra?: ReactNode;
  /** Logo depois do botão de compartilhar, com a tela no ar (trocar de tela). */
  shareExtra?: ReactNode;
  /** Seletor rápido de alto-falante no grupo de voz e vídeo. */
  outputControl?: ReactNode;
}

export function MediaControls({
  isMicOn,
  isCamOn,
  isScreenSharing,
  isFullscreen,
  canFullscreen,
  onToggleMic,
  onToggleCam,
  onToggleScreenShare,
  recordingCount,
  onRecord,
  onToggleFullscreen,
  onOpenSettings,
  onStats,
  onFlipCamera,
  onLeave,
  extra,
  shareExtra,
  outputControl,
}: MediaControlsProps) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-2.5 max-sm:gap-1.5">
      <Group>
        <DockButton
          tone={isMicOn ? "idle" : "off"}
          onClick={onToggleMic}
          pressed={isMicOn}
          label={isMicOn ? "Silenciar microfone" : "Ativar microfone"}
        >
          {isMicOn ? <Mic {...ICON} /> : <MicOff {...ICON} />}
        </DockButton>
        <DockButton
          tone={isCamOn ? "idle" : "off"}
          onClick={onToggleCam}
          pressed={isCamOn}
          label={isCamOn ? "Desligar câmera" : "Ligar câmera"}
        >
          {isCamOn ? <Video {...ICON} /> : <VideoOff {...ICON} />}
        </DockButton>
        {outputControl}
      </Group>

      <Group>
        <DockButton
          tone={isScreenSharing ? "live" : "idle"}
          onClick={onToggleScreenShare}
          pressed={isScreenSharing}
          label={isScreenSharing ? "Sua tela está no ar. Parar de compartilhar" : "Compartilhar tela"}
          wide
        >
          <MonitorUp {...ICON} />
          {isScreenSharing ? <span className="max-sm:sr-only">No ar</span> : null}
        </DockButton>
        {shareExtra}
        {extra}
        <DockButton
          tone={recordingCount > 0 ? "rec" : "idle"}
          onClick={onRecord}
          pressed={recordingCount > 0}
          label={recordingCount > 0 ? "Gravações em andamento" : "Gravar câmera e tela"}
          wide={recordingCount > 0}
        >
          <Circle
            {...ICON}
            size={16}
            strokeWidth={2}
            fill={recordingCount > 0 ? "currentColor" : "none"}
            style={recordingCount > 0 ? { animation: "live-breathe 1.8s ease-in-out infinite" } : undefined}
          />
          {recordingCount > 0 ? <span>Gravando{recordingCount > 1 ? ` ${recordingCount}` : ""}</span> : null}
        </DockButton>
        <MoreMenu
          canFullscreen={canFullscreen}
          isFullscreen={isFullscreen}
          onToggleFullscreen={onToggleFullscreen}
          onOpenSettings={onOpenSettings}
          onStats={onStats}
          onFlipCamera={onFlipCamera}
        />
      </Group>

      <button
        type="button"
        onClick={onLeave}
        aria-label="Sair da reunião"
        title="Sair da reunião"
        className="flex h-12 w-14 max-sm:w-12 items-center justify-center rounded-[10px] bg-[#da373c] text-white transition-colors duration-150 hover:bg-[#a12828]"
      >
        <PhoneOff size={22} strokeWidth={1.75} aria-hidden />
      </button>
    </div>
  );
}

const ICON = { size: 20, strokeWidth: 1.75, "aria-hidden": true } as const;

/** Um grupo de botões: a pílula escura onde eles moram. */
function Group({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-0.5 rounded-[10px] bg-[#1e1f22] p-1">{children}</div>;
}

function DockButton({
  children,
  tone,
  onClick,
  label,
  pressed,
  wide = false,
}: {
  children: ReactNode;
  tone: "idle" | "off" | "live" | "rec";
  onClick: () => void;
  label: string;
  pressed?: boolean;
  wide?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={cn(
        "flex h-10 items-center justify-center gap-1.5 rounded-lg text-[0.8125rem] font-semibold transition-colors duration-150",
        wide ? "px-2.5" : "w-10 max-sm:w-9",
        tone === "idle" && "text-[#dbdee1] hover:bg-[#2e3035] hover:text-white",
        tone === "off" && "bg-[#3a1d22] text-[#f23f43] hover:bg-[#4a2229]",
        tone === "live" && "bg-[#3a1d22] text-[#ff8a90] hover:bg-[#4a2229]",
        tone === "rec" && "bg-[#3a1d22] text-[#f23f43]",
      )}
    >
      {children}
    </button>
  );
}

/** "···": tela cheia, estatísticas e as configurações de voz e vídeo. */
function MoreMenu({
  canFullscreen,
  isFullscreen,
  onToggleFullscreen,
  onOpenSettings,
  onStats,
  onFlipCamera,
}: {
  onFlipCamera?: () => void;
  canFullscreen: boolean;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onOpenSettings: () => void;
  onStats?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    ref.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  type MoreItem = { label: string; icon: ReactNode; run: () => void };
  const items = ([
    onFlipCamera
      ? { label: "Virar a câmera", icon: <SwitchCamera size={16} strokeWidth={1.75} aria-hidden />, run: onFlipCamera }
      : null,
    onStats ? { label: "Estatísticas do destaque", icon: <Activity size={16} strokeWidth={1.75} aria-hidden />, run: onStats } : null,
    canFullscreen
      ? {
          label: isFullscreen ? "Sair da tela cheia" : "Chamada em tela cheia",
          icon: isFullscreen ? <Minimize size={16} strokeWidth={1.75} aria-hidden /> : <Maximize size={16} strokeWidth={1.75} aria-hidden />,
          run: onToggleFullscreen,
        }
      : null,
    { label: "Configurações de voz e vídeo", icon: <Settings size={16} strokeWidth={1.75} aria-hidden />, run: onOpenSettings },
  ] as (MoreItem | null)[]).filter((i): i is MoreItem => i !== null);

  return (
    <div ref={ref} className="relative">
      <DockButton tone="idle" onClick={() => setOpen((o) => !o)} pressed={open} label="Mais opções">
        <MoreHorizontal {...ICON} />
      </DockButton>
      {open ? (
        <div
          role="menu"
          aria-label="Mais opções"
          className="dock-pop absolute right-0 bottom-[calc(100%+0.75rem)] z-30 flex w-60 flex-col rounded-lg bg-[#111214] p-1.5 shadow-[0_12px_32px_rgb(0_0_0/0.6)]"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                item.run();
              }}
              className="flex h-8 items-center gap-2.5 rounded px-2 text-left text-[0.8125rem] font-medium text-[#dbdee1] transition-colors hover:bg-[#5b4bea] hover:text-white focus-visible:bg-[#5b4bea] focus-visible:text-white focus:outline-none"
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
