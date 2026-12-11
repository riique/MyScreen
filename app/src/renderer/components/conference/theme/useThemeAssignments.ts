import { useRoomContext } from "@livekit/components-react";
import { ConnectionState, RoomEvent, type Participant, type RemoteParticipant } from "livekit-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readThemeLock, setThemeLock, useThemeState } from "@/lib/theme";
import {
  ATTR_THEME_LOCK,
  THEME_TOPIC,
  decodeThemeMessage,
  encodeLockAttr,
  encodeThemeMessage,
  parseLockAttr,
  personKey,
  readAssignments,
  readDeviceKey,
  reconcile,
  writeAssignment,
  type Assignment,
  type ThemeMessage,
} from "@/lib/themeAssign";
import type { ThemeId } from "@/lib/themes";

/** O aviso que aparece para quem recebeu (ou perdeu) um tema. */
export type ThemeGift = { kind: "assign"; theme: ThemeId; byName: string } | { kind: "clear"; byName: string };

export interface ThemeAssignments {
  /** O tema que você travou para essa pessoa, se travou. */
  assignedTo(p: Participant): ThemeId | null;
  assign(p: RemoteParticipant, theme: ThemeId): void;
  clear(p: RemoteParticipant): void;
  gift: ThemeGift | null;
  dismissGift(): void;
}

/**
 * Travar tema para outra pessoa (ver lib/themeAssign.ts): anuncia a sua trava
 * atual, recebe pedidos e mantém em dia, sempre que se encontram na sala, o
 * tema que você escolheu para cada pessoa.
 */
export function useThemeAssignments(): ThemeAssignments {
  const room = useRoomContext();
  const { lock } = useThemeState();
  const myKey = useMemo(readDeviceKey, []);
  const [assignments, setAssignments] = useState<Record<string, Assignment>>(readAssignments);
  const [gift, setGift] = useState<ThemeGift | null>(null);
  const lastSent = useRef(new Map<string, { body: string; at: number }>());

  useEffect(() => {
    const onChange = () => setAssignments(readAssignments());
    window.addEventListener("myscreen:theme-assignments", onChange);
    return () => window.removeEventListener("myscreen:theme-assignments", onChange);
  }, []);

  const send = useCallback(
    (to: string, msg: ThemeMessage, force = false) => {
      const body = JSON.stringify(msg);
      const prev = lastSent.current.get(to);
      // O mesmo pedido em menos de 4 s é eco de evento, não intenção nova.
      if (!force && prev && prev.body === body && Date.now() - prev.at < 4000) return;
      lastSent.current.set(to, { body, at: Date.now() });
      room.localParticipant
        .publishData(encodeThemeMessage(msg), { reliable: true, topic: THEME_TOPIC, destinationIdentities: [to] })
        .catch((error: unknown) => console.warn("Tema: envio falhou:", error));
    },
    [room],
  );

  // Anuncia o que vale aqui (e quem travou), para quem travou poder conferir.
  useEffect(() => {
    const publish = () => {
      if (room.state !== ConnectionState.Connected) return;
      room.localParticipant
        .setAttributes({ [ATTR_THEME_LOCK]: encodeLockAttr(lock) })
        .catch((error: unknown) => console.warn("Tema: atributo falhou:", error));
    };
    publish();
    room.on(RoomEvent.Connected, publish);
    room.on(RoomEvent.Reconnected, publish);
    return () => {
      room.off(RoomEvent.Connected, publish);
      room.off(RoomEvent.Reconnected, publish);
    };
  }, [room, lock]);

  // Pedidos que chegam.
  useEffect(() => {
    const onData = (payload: Uint8Array, participant?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      if (topic !== THEME_TOPIC || !participant) return;
      const msg = decodeThemeMessage(payload);
      if (!msg) return;
      const byName = (participant.name || participant.identity).slice(0, 80);
      const current = readThemeLock();
      if (msg.t === "assign") {
        // Reenvio do que já vale (a pessoa reentrou na sala): nada muda.
        if (current && current.byKey === msg.by && current.theme === msg.theme) return;
        setThemeLock({ theme: msg.theme, byKey: msg.by, byName, at: Date.now() });
        setGift({ kind: "assign", theme: msg.theme, byName });
      } else if (current && current.byKey === msg.by) {
        setThemeLock(null);
        setGift({ kind: "clear", byName });
      }
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
    };
  }, [room]);

  // Confere cada pessoa da sala contra o que você travou para ela.
  useEffect(() => {
    const sync = () => {
      if (room.state !== ConnectionState.Connected) return;
      for (const p of room.remoteParticipants.values()) {
        const wanted = assignments[personKey(p)]?.theme ?? null;
        const msg = reconcile(wanted, parseLockAttr(p.attributes[ATTR_THEME_LOCK]), myKey);
        if (msg) send(p.identity, msg);
      }
    };
    // Quem acabou de entrar ainda não anunciou nada: espera um pouco.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(sync, 1500);
    };
    sync();
    room.on(RoomEvent.Connected, soon);
    room.on(RoomEvent.ParticipantConnected, soon);
    room.on(RoomEvent.ParticipantAttributesChanged, sync);
    room.on(RoomEvent.ParticipantNameChanged, sync);
    return () => {
      clearTimeout(timer);
      room.off(RoomEvent.Connected, soon);
      room.off(RoomEvent.ParticipantConnected, soon);
      room.off(RoomEvent.ParticipantAttributesChanged, sync);
      room.off(RoomEvent.ParticipantNameChanged, sync);
    };
  }, [room, assignments, myKey, send]);

  const assignedTo = useCallback((p: Participant) => assignments[personKey(p)]?.theme ?? null, [assignments]);

  const assign = useCallback(
    (p: RemoteParticipant, theme: ThemeId) => {
      setAssignments(writeAssignment(personKey(p), { theme, name: p.name || p.identity, at: Date.now() }));
      send(p.identity, { t: "assign", theme, by: myKey }, true);
    },
    [myKey, send],
  );

  const clear = useCallback(
    (p: RemoteParticipant) => {
      setAssignments(writeAssignment(personKey(p), null));
      send(p.identity, { t: "clear", by: myKey }, true);
    },
    [myKey, send],
  );

  const dismissGift = useCallback(() => setGift(null), []);

  return { assignedTo, assign, clear, gift, dismissGift };
}
