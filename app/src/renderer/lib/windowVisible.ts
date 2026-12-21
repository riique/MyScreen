import { useSyncExternalStore } from "react";

/**
 * A janela do app está à vista? O `document.hidden` não serve: com o
 * `backgroundThrottling` desligado (a transmissão precisa dele assim) ele
 * responde "visível" até na bandeja. Quem sabe é o processo principal.
 */
let visible = true;
const listeners = new Set<() => void>();

export function watchWindowVisible(): void {
  window.myscreen.app.onVisible((next) => {
    if (next === visible) return;
    visible = next;
    for (const fn of listeners) fn();
  });
}

export function isWindowVisible(): boolean {
  return visible;
}

export function onWindowVisible(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useWindowVisible(): boolean {
  return useSyncExternalStore(onWindowVisible, isWindowVisible);
}
