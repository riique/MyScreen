import { Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { SystemAudioPrefs } from "@/components/capture/capturePrefs";
import { CheckCell } from "@/components/sheet";
import { SYSTEM_SOUND } from "@/lib/device";
import { cn } from "@/lib/utils";
import { isWindowVisible } from "@/lib/windowVisible";

const SOUND = SYSTEM_SOUND[0].toUpperCase() + SYSTEM_SOUND.slice(1);

/**
 * O som do PC enquanto a tela está no ar: medidor, pausar, normalizar e o
 * volume enviado (0–400%), como no MyScreen Áudio. Mudanças valem na hora,
 * sem reiniciar a captura.
 */
export function SystemAudioControl({
  prefs,
  paused,
  onChange,
  onPausedChange,
}: {
  prefs: SystemAudioPrefs;
  paused: boolean;
  onChange: (patch: Partial<SystemAudioPrefs>) => void;
  onPausedChange: (paused: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [agcDb, setAgcDb] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const dockBarRef = useRef<HTMLSpanElement>(null);
  const popBarRef = useRef<HTMLDivElement>(null);
  const popMeterRef = useRef<HTMLDivElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const lastPctRef = useRef(0);

  useEffect(
    () =>
      window.myscreen.audio.onLevel((l) => {
        const pct = Math.round(Math.sqrt(Math.min(1, Math.max(0, l.level))) * 100);
        lastPctRef.current = pct;
        if (pausedRef.current || !isWindowVisible()) return;
        const w = `${pct}%`;
        if (dockBarRef.current) dockBarRef.current.style.width = w;
        if (openRef.current) {
          if (popBarRef.current) popBarRef.current.style.width = w;
          popMeterRef.current?.setAttribute("aria-valuenow", String(pct));
          const roundedDb = Math.round(l.agcDb) || 0;
          setAgcDb((prev) => (prev === roundedDb ? prev : roundedDb));
        }
      }),
    [],
  );

  useEffect(() => {
    const pct = paused ? 0 : lastPctRef.current;
    const w = `${pct}%`;
    if (dockBarRef.current) dockBarRef.current.style.width = w;
    if (open) {
      if (popBarRef.current) popBarRef.current.style.width = w;
      popMeterRef.current?.setAttribute("aria-valuenow", String(pct));
    }
  }, [paused, open]);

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

  const label = paused ? `${SOUND} pausado` : SOUND;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`${label}: ajustes`}
        title={label}
        className={cn(
          "flex h-10 items-center gap-1.5 rounded-lg px-2.5 transition-colors",
          paused ? "bg-[#3a1d22] text-[#f23f43] hover:bg-[#4a2229]" : "text-[#4ade95] hover:bg-[#2e3035]",
        )}
      >
        {paused ? <VolumeX size={18} strokeWidth={1.75} aria-hidden /> : <Volume2 size={18} strokeWidth={1.75} aria-hidden />}
        <span aria-hidden className="h-1.5 w-8 overflow-hidden rounded-full bg-[#2e3035]">
          <span ref={dockBarRef} className="block h-full bg-[#4ade95] transition-[width] duration-100" style={{ width: "0%" }} />
        </span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label={SOUND}
          className="dock-pop absolute bottom-full left-1/2 z-30 mb-4 w-[20rem] -translate-x-1/2 bg-sheet shadow-overlay [border-radius:var(--radius-cell)]"
        >
          <div className="flex items-center justify-between gap-3 border-b border-rule px-4 py-3">
            <span className="text-[0.875rem] font-semibold text-ink">{SOUND}</span>
            <button
              type="button"
              onClick={() => onPausedChange(!paused)}
              aria-pressed={paused}
              className="border border-rule-2 px-2.5 py-1 text-[0.75rem] font-semibold text-ink transition-colors hover:bg-band [border-radius:var(--radius-cell)]"
            >
              {paused ? "Retomar" : "Pausar"}
            </button>
          </div>
          <div className="px-4 py-3">
            <div className="flex items-baseline justify-between">
              <span className="label-col">Nível enviado</span>
              <span className="font-mono text-[0.6875rem] text-ink-3">
                {prefs.normalize ? `normalização ${agcDb >= 0 ? "+" : ""}${agcDb.toFixed(0)} dB` : "sem normalização"}
              </span>
            </div>
            <div
              ref={popMeterRef}
              className="mt-2 h-2 w-full border border-rule bg-band"
              role="meter"
              aria-label={`Nível do ${SYSTEM_SOUND}`}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div ref={popBarRef} className="h-full bg-signal transition-[width] duration-100" style={{ width: "0%" }} />
            </div>
          </div>
          <div className="border-t border-rule">
            <CheckCell
              name="sa-normalize"
              checked={prefs.normalize}
              onChange={(v) => onChange({ normalize: v })}
              label="Normalizar volume (recomendado)"
              note="Leva o som a um nível constante, sem estourar nos picos."
            />
          </div>
          <div className="border-t border-rule px-4 py-3">
            <label htmlFor="sa-gain" className="flex items-baseline justify-between">
              <span className="label-col">Volume enviado</span>
              <span className="font-mono text-[0.75rem] text-ink">{prefs.gainPct}%</span>
            </label>
            <input
              id="sa-gain"
              type="range"
              min={0}
              max={400}
              step={25}
              value={prefs.gainPct}
              onChange={(e) => onChange({ gainPct: Number(e.target.value) })}
              className="mt-2 w-full accent-[var(--color-signal)]"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
