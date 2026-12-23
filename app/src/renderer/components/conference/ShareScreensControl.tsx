import { LoaderCircle, Lock, LockOpen, Monitor, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CaptureSource } from "@shared/ipc";
import { screenKey } from "@shared/shareScreens";
import { MOBILE } from "@/lib/device";
import { cn } from "@/lib/utils";

/**
 * Na doca, com a tela no ar: troca de monitor num clique, sem parar a
 * transmissão, e as travas — todo monitor começa travado; quem assiste só
 * escolhe os que forem liberados aqui. "Fonte ou qualidade" abre o seletor completo (janelas, resolução,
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
        className="flex h-10 items-center gap-1.5 rounded-lg px-2.5 text-[0.8125rem] font-semibold text-[#dbdee1] transition-colors hover:bg-[#2e3035] hover:text-white"
      >
        {busy ? (
          <LoaderCircle size={18} strokeWidth={1.75} aria-hidden className="animate-spin" />
        ) : (
          <Monitor size={18} strokeWidth={1.75} aria-hidden />
        )}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Telas"
          className="dock-pop absolute bottom-full left-1/2 z-30 mb-4 w-[22rem] -translate-x-1/2 bg-sheet shadow-overlay [border-radius:var(--radius-cell)]"
        >
          <div className="border-b border-rule px-4 py-3">
            <p className="text-[0.875rem] font-semibold text-ink">Trocar a tela no ar</p>
            <p className="mt-0.5 text-[0.75rem] leading-[1.45] text-ink-3">
              A transmissão continua. Quem assiste só pode escolher as telas que você liberar no cadeado.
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
                        live ? "bg-signal-wash text-ink" : "text-ink hover:bg-band disabled:opacity-60",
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
                      aria-label={isLocked ? `Liberar ${s.name} para quem assiste` : `Travar ${s.name}`}
                      title={
                        isLocked
                          ? "Travada: só você pode pôr esta tela no ar. Clique para liberar a quem assiste."
                          : "Liberada: quem assiste pode pôr esta tela no ar. Clique para travar."
                      }
                      className={cn(
                        "flex size-9 shrink-0 items-center justify-center transition-colors [border-radius:var(--radius-cell)]",
                        isLocked ? "text-ink-3 hover:bg-band hover:text-ink" : "text-warn hover:bg-band",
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
              {MOBILE ? "Mudar a fonte ou a qualidade…" : "Mudar fonte, janela ou qualidade…"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
