/**
 * Qual qualidade pedir de cada vídeo recebido. Um mesmo vídeo pode estar em
 * mais de um lugar (destaque, janela separada, gravação): vale o que mais
 * exige. Ninguém pedindo a alta, o servidor manda a camada leve — é o que
 * impede uma sala cheia de miniaturas de comer a internet de quem assiste.
 *
 * Subir é na hora. Descer espera um pouco: trocar de camada custa um quadro
 * inteiro novo, e quem passeia entre destaque e grade voltaria logo.
 */
export type Want = "high" | "low";

export const DOWNGRADE_DELAY_MS = 2000;

export class VideoDemand {
  private readonly wants = new Map<string, Map<string, Want>>();
  private readonly applied = new Map<string, Want>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly apply: (key: string, want: Want) => void) {}

  /** `consumer` pede uma qualidade do vídeo `key`; null: não usa mais. */
  set(key: string, consumer: string, want: Want | null): void {
    let users = this.wants.get(key);
    if (want) {
      if (!users) this.wants.set(key, (users = new Map()));
      users.set(consumer, want);
    } else {
      users?.delete(consumer);
      if (users?.size === 0) this.wants.delete(key);
    }
    this.settle(key);
  }

  current(key: string): Want {
    return [...(this.wants.get(key)?.values() ?? [])].includes("high") ? "high" : "low";
  }

  /** Publicação nova (ou assinada de novo) nasce sem pedido nenhum: reaplica. */
  refresh(key: string): void {
    const want = this.applied.get(key) === "high" ? "high" : this.current(key);
    this.applied.set(key, want);
    this.apply(key, want);
  }

  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  private settle(key: string): void {
    const want = this.current(key);
    clearTimeout(this.timers.get(key));
    this.timers.delete(key);
    if (this.applied.get(key) === want) return;
    const commit = () => {
      this.timers.delete(key);
      this.applied.set(key, want);
      this.apply(key, want);
    };
    if (want === "high" || !this.applied.has(key)) commit();
    else this.timers.set(key, setTimeout(commit, DOWNGRADE_DELAY_MS));
  }
}

/** Acima desta largura em pixels de tela, a camada leve (640×360) já aparece borrada. */
const HIGH_FROM_PX = 760;
const LOW_UNDER_PX = 660;

/** Qualidade para um quadro da grade com `px` de largura; a folga evita ficar trocando. */
export function wantForWidth(px: number, before: Want): Want {
  if (px >= HIGH_FROM_PX) return "high";
  if (px < LOW_UNDER_PX) return "low";
  return before;
}
