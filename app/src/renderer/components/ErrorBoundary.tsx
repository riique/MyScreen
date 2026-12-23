import { THIS_DEVICE } from "@/lib/device";
import { Component, type ErrorInfo, type ReactNode } from "react";

/** Um erro na interface vira uma tela com saída, nunca uma janela em branco. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Erro na interface:", error, info.componentStack);
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="flex h-full flex-col bg-paper text-ink">
        {/* A janela não tem moldura: sem esta faixa não daria para arrastar. */}
        <div className="app-drag h-12 shrink-0 bg-band-2" />
        <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
          <h1 className="text-[1.25rem] font-bold">Algo deu errado no MyScreen</h1>
          <p className="max-w-[44ch] text-[0.875rem] leading-[1.5] text-ink-2">
            Se você estava numa sala, saiu dela. Recarregue para voltar. O erro ficou registrado neste {THIS_DEVICE}.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="h-10 bg-signal px-4 text-[0.875rem] font-semibold text-on-signal transition-colors hover:bg-signal-2 [border-radius:var(--radius-cell)]"
            >
              Recarregar
            </button>
            <button
              type="button"
              onClick={() => window.myscreen.app.openLogs()}
              className="h-10 bg-rule-2 px-4 text-[0.875rem] font-semibold text-ink transition-colors hover:bg-rule-3 [border-radius:var(--radius-cell)]"
            >
              Abrir registros
            </button>
          </div>
        </div>
      </div>
    );
  }
}
