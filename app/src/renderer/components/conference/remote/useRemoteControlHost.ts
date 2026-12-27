import { ConnectionState, RoomEvent, type RemoteParticipant, type Room } from "livekit-client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RemoteCapabilities, RemoteConsentRequest, RemoteSessionInfo } from "@shared/ipc";
import {
  ATTR_BY,
  ATTR_DISPLAY,
  ATTR_OS,
  ATTR_UNATTENDED,
  ATTR_VERSION,
  CLIP_ATTR,
  MAX_CLIP_FILES,
  MAX_CLIP_FILES_BYTES,
  RC_VERSION,
  TOPIC_CLIP,
  TOPIC_CTL,
  TOPIC_IN,
  encodeCtl,
  parseCtl,
  type Ctl,
} from "@shared/remote/protocol";
import { MOBILE, THIS_DEVICE } from "@/lib/device";

/**
 * Lado de quem é controlado, no renderer. Anuncia que o PC pode ser controlado
 * (atributos `rc.*`), repassa o que chega da rede ao processo principal SEM
 * interpretar o input, e mostra o diálogo quando o processo principal pede.
 * Não existe "permitir" que funcione daqui: a sessão nasce lá.
 */

export type HostShare = {
  kind: "screen" | "window";
  /** "2560x1440": tamanho físico do monitor, só informativo. */
  display: string | null;
};

export interface RemoteHost {
  capabilities: RemoteCapabilities | null;
  consent: RemoteConsentRequest | null;
  session: RemoteSessionInfo | null;
  decide(allow: boolean): void;
  stop(): void;
  pause(paused: boolean): void;
  /** Pedindo o UAC do "Liberar" agora. */
  elevating: boolean;
  /** Libera janelas de administrador para quem controla. */
  elevate(): void;
}

const END_TEXT: Record<string, string> = {
  user: "parou de controlar",
  "share-ended": "parou de controlar (a tela saiu do ar)",
  left: "parou de controlar (saiu da sala)",
  reconnected: "parou de controlar (a conexão caiu)",
  locked: `parou de controlar (o ${THIS_DEVICE} foi bloqueado)`,
  panic: "parou de controlar (atalho de emergência)",
  error: "parou de controlar (erro)",
};

export function useRemoteControlHost({
  room,
  share,
  disabled,
  unattendedEnabled,
  myName,
  sendChat,
}: {
  room: Room;
  share: HostShare | null;
  /** "Nunca aceitar pedidos de controle". */
  disabled: boolean;
  /** Há senha de acesso direto (admin) configurada neste PC. */
  unattendedEnabled: boolean;
  myName: string;
  sendChat: (text: string) => Promise<unknown>;
}): RemoteHost {
  const bridge = window.myscreen.remote;
  const [capabilities, setCapabilities] = useState<RemoteCapabilities | null>(null);
  const [consent, setConsent] = useState<RemoteConsentRequest | null>(null);
  const [session, setSession] = useState<RemoteSessionInfo | null>(null);
  const consentRef = useRef(consent);
  consentRef.current = consent;
  const sessionRef = useRef(session);
  const activeSessionSidRef = useRef<string | null>(null);
  const activeSessionIdRef = useRef<string | null>(null);
  const clearPendingRef = useRef<() => void>(() => {});
  const [elevating, setElevating] = useState(false);

  useEffect(() => {
    let alive = true;
    const read = () =>
      void bridge.capabilities().then((caps) => {
        if (alive) setCapabilities(caps);
      });
    read();
    // No Android, a pessoa pode ligar (ou desligar) a permissão no meio da chamada.
    const off = window.myscreen.mobile?.onControlPermission(read);
    return () => {
      alive = false;
      off?.();
    };
  }, [bridge]);

  // --- Anúncio: só com tela inteira no ar, injetor disponível e recurso ligado.
  const advertise = capabilities?.available === true && !disabled && share?.kind === "screen";
  const advertised = useRef(false);
  const display = share?.display ?? "";
  useEffect(() => {
    const publishAttrs = (force = false) => {
      if (room.state !== ConnectionState.Connected) return;
      if (!advertise && !advertised.current && !force) return;
      const attrs: Record<string, string> = advertise
        ? {
            [ATTR_VERSION]: String(RC_VERSION),
            [ATTR_DISPLAY]: display,
            [ATTR_UNATTENDED]: unattendedEnabled ? "1" : "",
            ...(MOBILE ? { [ATTR_OS]: "android" } : {}),
          }
        : { [ATTR_VERSION]: "", [ATTR_DISPLAY]: "", [ATTR_UNATTENDED]: "", [ATTR_BY]: "" };
      advertised.current = advertise;
      room.localParticipant.setAttributes(attrs).catch((error: unknown) => {
        // Servidor sem `canUpdateOwnMetadata` no token: o recurso só não aparece.
        console.warn("Não foi possível anunciar o controle remoto:", error);
      });
    };
    publishAttrs();
    const onConnected = () => {
      if (advertise || advertised.current) publishAttrs(true);
    };
    room.on(RoomEvent.Connected, onConnected).on(RoomEvent.Reconnected, onConnected);
    return () => {
      room.off(RoomEvent.Connected, onConnected).off(RoomEvent.Reconnected, onConnected);
    };
  }, [room, advertise, display, unattendedEnabled]);

  // --- Rede → processo principal.
  useEffect(() => {
    const onData = (payload: Uint8Array, participant?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      if (!participant || (topic !== TOPIC_CTL && topic !== TOPIC_IN)) return;
      const from = { identity: participant.identity, sid: participant.sid, name: participant.name || participant.identity };
      if (topic === TOPIC_IN) {
        bridge.input(from, payload);
        return;
      }
      const msg = parseCtl(payload);
      if (msg) bridge.control(from, msg);
    };
    const onConnected = (p: RemoteParticipant) => bridge.peerSeen(p.identity, p.sid);
    const onDisconnected = (p: RemoteParticipant) => bridge.peerGone(p.identity);
    const onLost = () => {
      activeSessionSidRef.current = null;
      activeSessionIdRef.current = null;
      clearPendingRef.current();
      bridge.roomLost();
    };
    room
      .on(RoomEvent.DataReceived, onData)
      .on(RoomEvent.ParticipantConnected, onConnected)
      .on(RoomEvent.ParticipantDisconnected, onDisconnected)
      .on(RoomEvent.Reconnecting, onLost)
      .on(RoomEvent.Disconnected, onLost);
    return () => {
      room
        .off(RoomEvent.DataReceived, onData)
        .off(RoomEvent.ParticipantConnected, onConnected)
        .off(RoomEvent.ParticipantDisconnected, onDisconnected)
        .off(RoomEvent.Reconnecting, onLost)
        .off(RoomEvent.Disconnected, onLost);
      onLost();
    };
  }, [room, bridge]);

  // --- Imagem/arquivos de quem controla: junta os pedaços e entrega ao main,
  // que confere a sessão. Aqui só se limita o tamanho; quem decide é lá.
  useEffect(() => {
    type Pending = {
      from: { identity: string; sid: string; name: string };
      sessionId: string;
      kind: "image" | "files";
      count: number;
      files: ({ name: string; bytes: Uint8Array } | undefined)[];
      size: number;
      timer: ReturnType<typeof setTimeout>;
    };
    const pending = new Map<string, Pending>();
    let totalBytes = 0;

    const dropEntry = (id: string) => {
      const entry = pending.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      totalBytes = Math.max(0, totalBytes - entry.size);
      pending.delete(id);
    };

    const clearPending = () => {
      for (const p of pending.values()) clearTimeout(p.timer);
      pending.clear();
      totalBytes = 0;
    };
    clearPendingRef.current = clearPending;

    room.registerByteStreamHandler(TOPIC_CLIP, (reader, info) => {
      void (async () => {
        let drained = false;
        try {
          const active = sessionRef.current;
          const participant = room.remoteParticipants.get(info.identity);
          if (!active || active.identity !== info.identity || !participant) return;
          if (activeSessionSidRef.current && participant.sid !== activeSessionSidRef.current) return;

          const a = reader.info.attributes ?? {};
          const clipId = a[CLIP_ATTR.clip];
          const sessionId = a[CLIP_ATTR.session];
          const kind = a[CLIP_ATTR.kind] === "image" ? "image" : a[CLIP_ATTR.kind] === "files" ? "files" : null;
          const index = Number(a[CLIP_ATTR.index]);
          const count = Number(a[CLIP_ATTR.count]);
          if (!clipId || !sessionId || !kind) return;
          if (activeSessionIdRef.current && sessionId !== activeSessionIdRef.current) return;
          if (!Number.isInteger(count) || count < 1 || count > MAX_CLIP_FILES) return;
          if (!Number.isInteger(index) || index < 0 || index >= count) return;

          let entry = pending.get(clipId);
          if (!entry) {
            // No máximo 1 envio pendente ativo por vez, impedindo exaustão de RAM.
            if (pending.size >= 1) clearPending();
            entry = {
              from: { identity: participant.identity, sid: participant.sid, name: participant.name || participant.identity },
              sessionId,
              kind,
              count,
              files: [],
              size: 0,
              timer: setTimeout(() => dropEntry(clipId), 180_000),
            };
            pending.set(clipId, entry);
          } else if (
            entry.from.identity !== participant.identity ||
            entry.from.sid !== participant.sid ||
            entry.sessionId !== sessionId ||
            entry.kind !== kind ||
            entry.count !== count ||
            entry.files[index] !== undefined
          ) {
            return;
          }

          const chunks: Uint8Array[] = [];
          let fileBytes = 0;
          for await (const chunk of reader) {
            if (pending.get(clipId) !== entry || sessionRef.current?.identity !== participant.identity) return;
            entry.size += chunk.byteLength;
            totalBytes += chunk.byteLength;
            fileBytes += chunk.byteLength;
            if (entry.size > MAX_CLIP_FILES_BYTES || totalBytes > MAX_CLIP_FILES_BYTES) {
              dropEntry(clipId);
              return;
            }
            chunks.push(chunk);
          }
          drained = true;
          if (pending.get(clipId) !== entry || sessionRef.current?.identity !== participant.identity) return;

          const bytes = new Uint8Array(fileBytes);
          let at = 0;
          for (const c of chunks) {
            bytes.set(c, at);
            at += c.byteLength;
          }
          entry.files[index] = { name: reader.info.name || "arquivo", bytes };
          if (entry.files.filter(Boolean).length < entry.count) return;
          dropEntry(clipId);
          bridge.deliverClip(entry.from, {
            sessionId: entry.sessionId,
            clipId,
            kind: entry.kind,
            files: entry.files as { name: string; bytes: Uint8Array }[],
          });
        } finally {
          if (!drained) {
            try {
              for await (const _ of reader) {
                // esvazia o stream para liberar o buffer do LiveKit em retornos antecipados
              }
            } catch {
              // stream já encerrado ou abortado
            }
          }
        }
      })().catch((error: unknown) => console.warn("Área de transferência remota falhou:", error));
    });
    return () => {
      room.unregisterByteStreamHandler(TOPIC_CLIP);
      clearPending();
      clearPendingRef.current = () => {};
    };
  }, [room, bridge]);

  // --- Processo principal → rede e interface.
  const chatRef = useRef({ sendChat, myName });
  chatRef.current = { sendChat, myName };
  useEffect(() => {
    const offSend = bridge.onSend((to, msg) => {
      const ctl = msg as Ctl;
      if (ctl.t === "grant") activeSessionIdRef.current = ctl.sessionId;
      void room.localParticipant
        .publishData(encodeCtl(ctl), { reliable: true, topic: TOPIC_CTL, destinationIdentities: [to] })
        .catch((error: unknown) => console.warn("rc.ctl não saiu:", error));
    });
    const offConsent = bridge.onConsent(setConsent);
    const offClosed = bridge.onConsentClosed((reqId) => setConsent((cur) => (cur?.reqId === reqId ? null : cur)));
    const offSession = bridge.onSession(({ session: next, ended }) => {
      const prev = sessionRef.current;
      sessionRef.current = next;
      if (!next || prev?.identity !== next.identity) {
        clearPendingRef.current();
      }
      if (!next) {
        activeSessionSidRef.current = null;
        activeSessionIdRef.current = null;
      } else {
        activeSessionSidRef.current = room.remoteParticipants.get(next.identity)?.sid ?? null;
      }
      setSession(next);
      const { sendChat: chat, myName: me } = chatRef.current;
      // Transparência para a sala inteira: uma linha no chat quando começa e quando acaba.
      if (next && !prev) {
        const line = next.direct
          ? `🖱 ${next.name} assumiu o controle da tela de ${me} (acesso direto).`
          : `🖱 ${next.name} começou a controlar a tela de ${me}.`;
        void chat(line).catch(() => {});
      }
      if (!next && ended) void chat(`🖱 ${ended.name} ${END_TEXT[ended.reason] ?? "parou de controlar"}.`).catch(() => {});
      room.localParticipant
        .setAttributes({ [ATTR_BY]: next ? next.identity : "" })
        .catch(() => {});
    });
    return () => {
      offSend();
      offConsent();
      offClosed();
      offSession();
    };
  }, [room, bridge]);

  const decide = useCallback(
    (allow: boolean) => {
      const cur = consentRef.current;
      if (cur) bridge.decide(cur.reqId, allow);
      setConsent(null);
    },
    [bridge],
  );

  return {
    capabilities,
    consent,
    session,
    decide,
    stop: () => bridge.stop(),
    pause: (paused) => bridge.pause(paused),
    elevating,
    elevate: () => {
      if (elevating) return;
      setElevating(true);
      void bridge
        .elevate()
        .catch(() => false)
        .finally(() => setElevating(false));
    },
  };
}
