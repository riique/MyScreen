/** Guarda os usados por último até um teto de tamanho; o mais antigo sai primeiro. */
export class SizedCache<K, V> {
  private readonly items = new Map<K, { value: V; size: number }>();
  private total = 0;

  constructor(private readonly max: number) {}

  get(key: K): V | undefined {
    const item = this.items.get(key);
    if (!item) return undefined;
    // Map guarda a ordem de inserção: reinserir marca como recém-usado.
    this.items.delete(key);
    this.items.set(key, item);
    return item.value;
  }

  set(key: K, value: V, size: number): void {
    this.delete(key);
    this.items.set(key, { value, size });
    this.total += size;
    for (const old of this.items.keys()) {
      if (this.total <= this.max || old === key) break;
      this.delete(old);
    }
  }

  delete(key: K): void {
    const item = this.items.get(key);
    if (!item) return;
    this.items.delete(key);
    this.total -= item.size;
  }

  /** O mesmo item com outra chave (arquivo renomeado). */
  rename(from: K, to: K): void {
    const item = this.items.get(from);
    if (!item || from === to) return;
    this.delete(from);
    this.set(to, item.value, item.size);
  }
}
