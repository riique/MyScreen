import { Palette, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ThemeGallery } from "@/components/ThemeGallery";
import { THEMES, type ThemeId } from "@/lib/themes";

/**
 * Escolher o tema do MyScreen de outra pessoa. Fica travado no app dela até
 * você tirar: ela não consegue trocar, e o seu app reaplica sempre que vocês
 * se encontram numa sala.
 */
export function ThemeAssignDialog({
  name,
  current,
  onAssign,
  onClear,
  onClose,
}: {
  name: string;
  current: ThemeId | null;
  onAssign: (theme: ThemeId) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const [pick, setPick] = useState<ThemeId | null>(current);
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const shortName = name.slice(0, 48);
  const changed = pick !== null && pick !== current;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-scrim p-6"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="theme-assign-title"
        className="theme-gift flex max-h-[calc(100vh-3rem)] w-full max-w-[46rem] flex-col bg-paper shadow-overlay outline-none [border-radius:var(--radius-sheet)]"
      >
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-3">
          <div className="min-w-0">
            <h2 id="theme-assign-title" className="flex items-center gap-2 text-[1.125rem] font-bold tracking-[-0.01em] text-ink">
              <Palette aria-hidden size={18} strokeWidth={2} className="shrink-0 text-ink-2" />
              <span className="truncate">Tema de {shortName}</span>
            </h2>
            <p className="mt-1 text-[0.8125rem] leading-[1.5] text-ink-2">
              O MyScreen de {shortName} fica com este tema até você tirar. Só você destrava: nem {shortName} consegue
              trocar.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex size-8 shrink-0 items-center justify-center text-ink-3 transition-colors hover:bg-band hover:text-ink [border-radius:var(--radius-cell)]"
          >
            <X aria-hidden size={18} strokeWidth={2} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-2">
          <ThemeGallery value={pick} onChange={(v) => v !== "system" && setPick(v)} lockedTheme={current ?? undefined} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule px-6 py-4">
          <p className="min-w-0 text-[0.8125rem] text-ink-3">
            {current ? (
              <>
                Agora: <strong className="font-semibold text-ink">{THEMES[current].name}</strong>, travado por você.
              </>
            ) : (
              "Sem tema travado por você."
            )}
          </p>
          <div className="flex gap-2">
            {current ? (
              <button
                type="button"
                onClick={() => {
                  onClear();
                  onClose();
                }}
                className="h-9 border border-rule-2 px-3.5 text-[0.875rem] font-semibold text-ink transition-colors hover:bg-band [border-radius:var(--radius-cell)]"
              >
                Tirar o tema
              </button>
            ) : null}
            <button
              type="button"
              disabled={!changed}
              onClick={() => {
                if (!pick) return;
                onAssign(pick);
                onClose();
              }}
              className="h-9 bg-signal px-4 text-[0.875rem] font-semibold text-on-signal transition-colors hover:bg-signal-2 disabled:opacity-40 [border-radius:var(--radius-cell)]"
            >
              {pick ? `Travar ${THEMES[pick].name}` : "Escolha um tema"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
