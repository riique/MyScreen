import { supportsAudioOutputSelection, type Room } from "livekit-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  defaultAudioOutputLabel,
  resolveAudioOutputTarget,
  selectableAudioOutputs,
} from "@shared/media";
import { MOBILE } from "@/lib/device";

export type SinkAudioContext = AudioContext & {
  sinkId?: string;
  setSinkId?: (id: string) => Promise<void>;
};

export function supportsAudioOutputChange(): boolean {
  if (MOBILE) return false;
  return (
    supportsAudioOutputSelection() ||
    (typeof window !== "undefined" &&
      typeof window.AudioContext !== "undefined" &&
      "setSinkId" in window.AudioContext.prototype)
  );
}

export function getRoomAudioContext(room: Room): SinkAudioContext | undefined {
  return (room as unknown as { audioContext?: SinkAudioContext }).audioContext;
}

export async function enumerateAudioOutputs(): Promise<MediaDeviceInfo[]> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    return list.filter((d) => d.kind === "audiooutput");
  } catch {
    return [];
  }
}

export async function applyAudioContextSink(ctx: SinkAudioContext | undefined, sinkId: string): Promise<void> {
  if (!ctx || typeof ctx.setSinkId !== "function") return;
  const target = sinkId === "default" ? "" : sinkId;
  const current = typeof ctx.sinkId === "string" ? ctx.sinkId : "";
  if (current === target) return;
  const wasRunning = ctx.state === "running";
  await ctx.setSinkId(target);
  const stateAfter: AudioContextState = ctx.state;
  if (wasRunning && stateAfter === "suspended") {
    await ctx.resume().catch(() => {});
  }
}

/**
 * Aplica a saída de áudio na sala inteira:
 * - Chama `room.switchActiveDevice("audiooutput", target)` com um `deviceId`
 *   concreto (ou `""`), contornando o `normalizeDeviceId("default")` do SDK
 *   que travava o AudioContext no alto-falante inicial.
 * - Aguarda `audioContext.setSinkId(target)` diretamente (o SDK dispara sem
 *   aguardar, engolindo rejeições e correndo com trocas seguintes).
 */
export async function applyRoomAudioOutput(room: Room, sinkId: string): Promise<void> {
  if (!supportsAudioOutputChange()) return;
  const target = sinkId === "default" ? "" : sinkId;
  const ctx = getRoomAudioContext(room);
  await room.switchActiveDevice("audiooutput", target);
  await applyAudioContextSink(ctx, target);
}

/**
 * Resolve e aplica o `sinkId` atual de um `AudioContext` avulso (sons da
 * chamada, soundboard, teste de alto-falante).
 */
export async function resolveSinkForContext(wanted?: string, preferredDefaultName?: string): Promise<string> {
  const trimmed = wanted?.trim() ?? "";
  if (trimmed && trimmed !== "default") return trimmed;
  const [outputs, nativeName] = await Promise.all([
    enumerateAudioOutputs(),
    preferredDefaultName !== undefined
      ? Promise.resolve(preferredDefaultName)
      : window.myscreen?.audio?.defaultOutputName?.().catch(() => "") ?? Promise.resolve(""),
  ]);
  return resolveAudioOutputTarget("", outputs, nativeName || undefined);
}

/**
 * Lista viva de alto-falantes e nome do padrão atual do sistema.
 * Atualiza tanto no `devicechange` do Chromium quanto no evento nativo do
 * Windows (`IMMNotificationClient`), inclusive quando a pessoa muda o padrão
 * na barra de tarefas sem plugar/desplugar nenhum aparelho.
 */
export function useAudioOutputList() {
  const [rawOutputs, setRawOutputs] = useState<MediaDeviceInfo[]>([]);
  const [nativeHint, setNativeHint] = useState<string | undefined>(undefined);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearTimers = useCallback(() => {
    for (const t of timersRef.current) clearTimeout(t);
    timersRef.current = [];
  }, []);

  const refresh = useCallback(async () => {
    const list = await enumerateAudioOutputs();
    setRawOutputs(list);
  }, []);

  useEffect(() => {
    if (MOBILE) return;
    let alive = true;
    void refresh();
    void window.myscreen?.audio?.defaultOutputName?.().then((name) => {
      if (alive && name) setNativeHint(name);
    }).catch(() => {});

    const onDeviceChange = () => {
      void refresh();
    };
    navigator.mediaDevices?.addEventListener?.("devicechange", onDeviceChange);

    const offNative = window.myscreen?.audio?.onDefaultOutputChanged?.((name) => {
      setNativeHint(name || undefined);
      void refresh();
      clearTimers();
      timersRef.current.push(
        setTimeout(() => void refresh(), 180),
        setTimeout(() => void refresh(), 550),
      );
    });

    return () => {
      alive = false;
      clearTimers();
      navigator.mediaDevices?.removeEventListener?.("devicechange", onDeviceChange);
      offNative?.();
    };
  }, [refresh, clearTimers]);

  const outputs = useMemo(() => selectableAudioOutputs(rawOutputs), [rawOutputs]);
  const defaultLabel = useMemo(() => defaultAudioOutputLabel(rawOutputs, nativeHint), [rawOutputs, nativeHint]);

  return { rawOutputs, outputs, defaultLabel, nativeHint, refresh };
}
