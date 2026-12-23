import { Check, MousePointer2, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { ControlPermission } from "@shared/ipc";
import { Button } from "@/components/sheet";

const OFF: ControlPermission = { enabled: false, connected: false, mayBeRestricted: false };

/** A permissão de ser controlado, viva: a pessoa liga nas configurações do Android e volta. */
export function useControlPermission(): ControlPermission {
  const mobile = window.myscreen.mobile;
  const [status, setStatus] = useState<ControlPermission>(() => mobile?.controlPermission() ?? OFF);
  useEffect(() => {
    if (!mobile) return;
    setStatus(mobile.controlPermission());
    return mobile.onControlPermission(setStatus);
  }, [mobile]);
  return status;
}

/**
 * Ligar o controle deste aparelho. O Android só deixa um app tocar na tela pelo
 * serviço de acessibilidade, e só a pessoa pode ligar, à mão, nas configurações.
 */
export function ControlPermissionSteps() {
  const status = useControlPermission();
  const open = (page: "accessibility" | "app") => window.myscreen.mobile?.openSettings(page);

  if (status.connected) {
    return (
      <p className="flex items-start gap-2 text-[0.875rem] leading-[1.5] text-ink">
        <Check size={17} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0 text-ok" />
        Este aparelho pode ser controlado. Com a tela inteira no ar, quem está na sala pode pedir, e nada acontece sem o seu
        “Permitir”.
      </p>
    );
  }
  return (
    <div className="text-[0.875rem] leading-[1.5] text-ink-2">
      <p>
        Para alguém mexer na sua tela, o Android exige que você ligue o MyScreen em Acessibilidade. Ele só age
        durante um controle que você permitiu, e só olha a tela para não tocar no próprio MyScreen e acertar o campo onde
        digita. Nada disso sai do aparelho.
      </p>
      <ol className="mt-3 list-decimal space-y-3 pl-5">
        <li>
          Toque em <strong className="font-semibold text-ink">Abrir Acessibilidade</strong>, escolha{" "}
          <strong className="font-semibold text-ink">MyScreen</strong> (em “Apps instalados”) e ligue.
        </li>
        {status.mayBeRestricted ? (
          <li>
            Se aparecer “Configuração restrita”, abra os dados do app, toque em{" "}
            <strong className="font-semibold text-ink">⋮ → Permitir configurações restritas</strong> e volte ao passo 1.
          </li>
        ) : null}
      </ol>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button tone="primary" onClick={() => open("accessibility")}>
          Abrir Acessibilidade
        </Button>
        {status.mayBeRestricted ? (
          <Button tone="secondary" onClick={() => open("app")}>
            Dados do app
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function ControlPermissionDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-scrim p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="rc-perm-title"
        className="max-h-full w-full max-w-[30rem] overflow-y-auto bg-paper p-5 shadow-overlay [border-radius:var(--radius-sheet)]"
      >
        <div className="mb-3 flex items-start justify-between gap-4">
          <h2 id="rc-perm-title" className="flex items-center gap-2 text-[1.0625rem] font-semibold text-ink">
            <MousePointer2 size={18} strokeWidth={1.75} aria-hidden />
            Deixar que controlem este aparelho
          </h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="-mt-1 -mr-1 shrink-0 p-2 text-ink-3">
            <X size={18} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
        <ControlPermissionSteps />
      </div>
    </div>
  );
}
