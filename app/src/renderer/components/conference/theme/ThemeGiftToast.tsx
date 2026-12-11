import { Lock, Unlock, X } from "lucide-react";
import { useEffect } from "react";
import { ThemePreview } from "@/components/ThemeGallery";
import { THEMES } from "@/lib/themes";
import type { ThemeGift } from "./useThemeAssignments";

/** "Fulano escolheu o tema Omori para você." Some sozinho em 9 s. */
export function ThemeGiftToast({ gift, onDismiss }: { gift: ThemeGift; onDismiss: () => void }) {
  useEffect(() => {
    const id = setTimeout(onDismiss, 9000);
    return () => clearTimeout(id);
  }, [gift, onDismiss]);

  const name = gift.byName.slice(0, 48);
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-28 z-[110] flex justify-center px-4">
      <div className="theme-gift pointer-events-auto flex w-full max-w-[26rem] items-center gap-3 bg-sheet p-2.5 pr-3 shadow-overlay [border-radius:var(--radius-sheet)]">
        {gift.kind === "assign" ? (
          <ThemePreview id={gift.theme} className="w-24 shrink-0 [border-radius:var(--radius-cell)]" />
        ) : (
          <span className="flex size-11 shrink-0 items-center justify-center bg-band text-ink-2 [border-radius:var(--radius-cell)]">
            <Unlock aria-hidden size={18} strokeWidth={2} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          {gift.kind === "assign" ? (
            <>
              <p className="flex items-center gap-1.5 text-[0.875rem] font-semibold text-ink">
                <Lock aria-hidden size={13} strokeWidth={2.25} className="shrink-0" />
                Tema {THEMES[gift.theme].name}
              </p>
              <p className="mt-0.5 text-[0.8125rem] leading-[1.4] text-ink-2">
                {name} escolheu este tema para você. Só {name} pode tirar.
              </p>
            </>
          ) : (
            <>
              <p className="text-[0.875rem] font-semibold text-ink">Tema destravado</p>
              <p className="mt-0.5 text-[0.8125rem] leading-[1.4] text-ink-2">
                {name} tirou o tema. Seu tema de antes voltou.
              </p>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Fechar aviso"
          className="flex size-7 shrink-0 items-center justify-center text-ink-3 transition-colors hover:bg-band hover:text-ink [border-radius:var(--radius-cell)]"
        >
          <X aria-hidden size={15} strokeWidth={2} />
        </button>
      </div>
    </div>
  );
}
