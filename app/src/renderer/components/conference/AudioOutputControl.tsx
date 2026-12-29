import { Check, Headphones, SlidersHorizontal, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  defaultAudioOutputLabel,
  normalizeAudioOutputPref,
  selectableAudioOutputs,
} from "@shared/media";
import { cn } from "@/lib/utils";
import { playCallCue } from "./callSounds";

/**
 * Seletor rápido de alto-falante na doca da chamada: permite trocar a saída
 * de som em dois cliques ou deixar em "Padrão do sistema" (que acompanha
 * automaticamente quando você troca a saída no Windows).
 */
export function AudioOutputControl({
  devices,
  selectedId,
  defaultHint,
  onOpen,
  onSelect,
  onOpenSettings,
}: {
  devices: MediaDeviceInfo[];
  selectedId?: string;
  defaultHint?: string;
  /** Atualiza a lista de dispositivos ao abrir o menu. */
  onOpen: () => void;
  onSelect: (deviceId: string | undefined) => void;
  onOpenSettings: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const pref = normalizeAudioOutputPref(selectedId);
  const outputs = selectableAudioOutputs(devices);
  const systemDefaultName = defaultAudioOutputLabel(devices, defaultHint);
  const activeDevice = pref ? outputs.find((d) => d.deviceId === pref) : undefined;
  const activeName = activeDevice?.label || (systemDefaultName ? `Padrão (${systemDefaultName})` : "Padrão do sistema");

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => {
          if (!open) onOpen();
          setOpen((o) => !o);
        }}
        aria-expanded={open}
        aria-label={`Saída de áudio: ${activeName}`}
        title={`Alto-falante: ${activeName}`}
        className={cn(
          "flex h-10 w-10 max-sm:w-9 items-center justify-center rounded-lg transition-colors duration-150",
          open ? "bg-[#2e3035] text-white" : "text-[#dbdee1] hover:bg-[#2e3035] hover:text-white",
        )}
      >
        <Headphones size={20} strokeWidth={1.75} aria-hidden />
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Saída de áudio"
          className="dock-pop absolute bottom-full left-1/2 z-30 mb-4 w-[21rem] -translate-x-1/2 bg-sheet shadow-overlay [border-radius:var(--radius-cell)]"
        >
          <div className="border-b border-rule px-4 py-3">
            <p className="text-[0.875rem] font-semibold text-ink">Saída de áudio</p>
            <p className="mt-0.5 text-[0.75rem] leading-[1.45] text-ink-3">
              Em “Padrão do sistema”, o MyScreen acompanha o alto-falante do Windows automaticamente.
            </p>
          </div>

          <div role="radiogroup" aria-label="Alto-falantes disponíveis" className="max-h-64 overflow-y-auto py-1">
            <button
              type="button"
              role="radio"
              aria-checked={pref === ""}
              onClick={() => {
                onSelect(undefined);
                setOpen(false);
              }}
              className={cn(
                "flex w-full items-center gap-2.5 px-3 py-2 text-left text-[0.8125rem] transition-colors",
                pref === "" ? "bg-signal-wash text-ink" : "text-ink hover:bg-band",
              )}
            >
              <span className="flex size-4 shrink-0 items-center justify-center text-signal">
                {pref === "" ? <Check size={15} strokeWidth={2.25} aria-hidden /> : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">Padrão do sistema</span>
                {systemDefaultName ? (
                  <span className="block truncate text-[0.75rem] text-ink-3">{systemDefaultName}</span>
                ) : null}
              </span>
            </button>

            {outputs.map((d) => {
              const selected = pref === d.deviceId;
              return (
                <button
                  key={d.deviceId}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => {
                    onSelect(d.deviceId);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2.5 px-3 py-2 text-left text-[0.8125rem] transition-colors",
                    selected ? "bg-signal-wash text-ink" : "text-ink hover:bg-band",
                  )}
                >
                  <span className="flex size-4 shrink-0 items-center justify-center text-signal">
                    {selected ? <Check size={15} strokeWidth={2.25} aria-hidden /> : null}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {d.label || `Alto-falante (${d.deviceId.slice(0, 5)})`}
                  </span>
                </button>
              );
            })}

            {outputs.length === 0 ? (
              <p className="px-4 py-2 text-[0.75rem] text-ink-3">Nenhum alto-falante listado no momento.</p>
            ) : null}
          </div>

          <div className="flex items-center gap-1 border-t border-rule p-2">
            <button
              type="button"
              onClick={() => void playCallCue("join", pref || undefined, defaultHint)}
              className="flex h-8 flex-1 items-center justify-center gap-1.5 px-2 text-[0.8125rem] font-medium text-ink transition-colors hover:bg-band [border-radius:var(--radius-cell)]"
            >
              <Volume2 size={14} strokeWidth={1.75} aria-hidden className="text-ink-2" />
              Testar som
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenSettings();
              }}
              className="flex h-8 flex-1 items-center justify-center gap-1.5 px-2 text-[0.8125rem] font-medium text-ink transition-colors hover:bg-band [border-radius:var(--radius-cell)]"
            >
              <SlidersHorizontal size={14} strokeWidth={1.75} aria-hidden className="text-ink-2" />
              Mais ajustes…
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
