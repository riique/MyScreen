import { LoaderCircle, Lock, LockOpen, Monitor, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CaptureSource } from "@shared/ipc";
import { screenKey } from "@shared/shareScreens";
import { cn } from "@/lib/utils";

/**
 * Na doca, com a tela no ar: troca de monitor num clique, sem parar a
 * transmissão, e as travas — monitor travado é um que quem assiste não pode
 * escolher. "Fonte ou qualidade" abre o seletor completo (janelas, resolução,
 * FPS), também sem parar.
 */
export function ShareScreensControl({
  screens,
  currentKey,
  locked,
  busy,
  onOpen,
  onSwitch,
  onToggleLock,
  onOpenDialog,
}: {
  screens: CaptureSource[];
  /** O monitor no ar; null quando o que está no ar é uma janela. */
  currentKey: string | null;
  locked: string[];
  busy: boolean;
  /** Ao abrir: atualiza a lista de monitores. */
  onOpen: () => void;
  onSwitch: (key: string) => void;
  onToggleLock: (key: string) => void;
  onOpenDialog: () => void;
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

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => {
          if (!open) onOpen();
          setOpen((o) => !o);
        }}
        aria-expanded={open}
        aria-label="Trocar a tela no ar"
        title="Trocar a tela no ar"
        className="flex h-11 items-center gap-2 rounded-full border border-rule-2 bg-sheet px-3.5 text-[0.8125rem] font-medium text-ink transition-colors hover:border-rule-3 hover:bg-band"
      >
        {busy ? (
          <LoaderCircle size={18} strokeWidth={1.75} aria-hidden className="animate-spin" />
        ) : (
          <Monitor size={18} strokeWidth={1.75} aria-hidden />
        )}
        <span className="hidden sm:inline">Telas</span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Telas"
          className="absolute bottom-full left-1/2 z-30 mb-3 w-[22rem] -translate-x-1/2 border border-rule-2 bg-sheet shadow-overlay [border-radius:var(--radius-sheet)]"
        >
          <div className="border-b border-rule px-4 py-3">
            <p className="text-[0.875rem] font-semibold text-ink">Trocar a tela no ar</p>
            <p className="mt-0.5 text-[0.75rem] leading-[1.45] text-ink-3">
              A transmissão continua. Quem assiste também pode trocar entre as telas destravadas.
            </p>
          </div>
          {screens.length === 0 ? (
            <p className="px-4 py-3 text-[0.8125rem] text-ink-3">Procurando monitores…</p>
          ) : (
            <ul className="py-1">
              {screens.map((s) => {
                const key = screenKey(s);
                const live = key === currentKey;
                const isLocked = locked.includes(key);
                return (
                  <li key={s.id} className="flex items-center gap-1 px-2">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={live}
                      disabled={busy || live}
                      onClick={() => onSwitch(key)}
                      className={cn(
                        "flex h-9 min-w-0 flex-1 items-center gap-2 px-2 text-left text-[0.8125rem] transition-colors [border-radius:var(--radius-cell)]",
                        live ? "bg-signal-wash text-signal" : "text-ink hover:bg-band disabled:opacity-60",
                      )}
                    >
                      <Monitor size={15} strokeWidth={1.75} aria-hidden className="shrink-0" />
                      <span className="truncate font-medium">{s.name}</span>
                      {s.detail ? <span className="shrink-0 font-mono text-[0.6875rem] text-ink-3">{s.detail}</span> : null}
                      {live ? (
                        <span className="ml-auto shrink-0 text-[0.6875rem] font-semibold tracking-[0.04em] text-live">
                          NO AR
                        </span>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleLock(key)}
                      aria-pressed={isLocked}
                      aria-label={isLocked ? `Destravar ${s.name}` : `Travar ${s.name}`}
                      title={
                        isLocked
                          ? "Travada: quem assiste não pode trocar para esta tela. Clique para destravar."
                          : "Travar: quem assiste não poderá trocar para esta tela."
                      }
                      className={cn(
                        "flex size-9 shrink-0 items-center justify-center transition-colors [border-radius:var(--radius-cell)]",
                        isLocked ? "text-alert hover:bg-alert-wash" : "text-ink-3 hover:bg-band hover:text-ink",
                      )}
                    >
                      {isLocked ? (
                        <Lock size={15} strokeWidth={1.75} aria-hidden />
                      ) : (
                        <LockOpen size={15} strokeWidth={1.75} aria-hidden />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="border-t border-rule p-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenDialog();
              }}
              className="flex h-9 w-full items-center gap-2 px-2 text-left text-[0.8125rem] font-medium text-ink transition-colors hover:bg-band [border-radius:var(--radius-cell)]"
            >
              <SlidersHorizontal size={15} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-2" />
              Mudar fonte, janela ou qualidade…
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
