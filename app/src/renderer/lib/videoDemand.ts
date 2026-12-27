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
/** "off": o servidor para de mandar o vídeo, sem cancelar a assinatura. */
export type Asked = Want | "off";

const RANK: Record<Asked, number> = { off: 0, low: 1, high: 2 };

export const DOWNGRADE_DELAY_MS = 2000;

export class VideoDemand {
  private readonly wants = new Map<string, Map<string, Want>>();
  private readonly applied = new Map<string, Asked>();
  private background = false;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly apply: (key: string, want: Asked) => void) {}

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

  /**
   * O app inteiro saiu da vista (celular): só segue chegando o que alguém ainda
   * usa na alta, que é janela flutuante e gravação.
   */
  setBackground(on: boolean): void {
    if (this.background === on) return;
    this.background = on;
    for (const key of new Set([...this.wants.keys(), ...this.applied.keys()])) this.settle(key);
  }

  current(key: string): Asked {
    if ([...(this.wants.get(key)?.values() ?? [])].includes("high")) return "high";
    return this.background ? "off" : "low";
  }

  /** Publicação nova (ou assinada de novo) nasce sem pedido nenhum: reaplica. */
  refresh(key: string): void {
    const want = this.applied.get(key) === "high" ? "high" : this.current(key);
    if (!this.wants.has(key) && want === "low") this.applied.delete(key);
    else this.applied.set(key, want);
    this.apply(key, want);
  }

  /** A publicação foi embora (ou a pessoa saiu): limpa estado e timer pendente. */
  forget(key: string): void {
    clearTimeout(this.timers.get(key));
    this.timers.delete(key);
    this.wants.delete(key);
    this.applied.delete(key);
  }

  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.wants.clear();
    this.applied.clear();
  }

  private settle(key: string): void {
    const want = this.current(key);
    clearTimeout(this.timers.get(key));
    this.timers.delete(key);
    const hasConsumers = this.wants.has(key);
    const before = this.applied.get(key);
    if (before === undefined && !hasConsumers) return;
    if (before === want) {
      if (!hasConsumers && want === "low") this.applied.delete(key);
      return;
    }
    const commit = () => {
      this.timers.delete(key);
      if (!this.wants.has(key) && want === "low") this.applied.delete(key);
      else this.applied.set(key, want);
      this.apply(key, want);
    };
    if (before === undefined || RANK[want] > RANK[before]) commit();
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
