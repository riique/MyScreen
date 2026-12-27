import { RoomEvent, type Participant, type RemoteParticipant, type Room } from "livekit-client";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { RichClipboard } from "@shared/ipc";
import {
  AUTH_TIMEOUT_MS,
  CLIP_ATTR,
  CONSENT_TIMEOUT_MS,
  MAX_UAC_FRAME_BYTES,
  RC_VERSION,
  TOPIC_CLIP,
  TOPIC_CTL,
  TOPIC_IN,
  TOPIC_UAC_FRAME,
  encodeCtl,
  encodeInput,
  isLossy,
  parseCtl,
  randomId,
  sessionTag,
  type AdminStatus,
  type Ctl,
  type DenyReason,
  type InputEvent,
  type PauseWhy,
  type RevokeReason,
} from "@shared/remote/protocol";
import { proveUnattendedChallenge } from "@shared/remote/unattendedAuth";
import { createUacKeyPair, decryptUacFrame, deriveUacKey } from "./uacVideoCrypto";

/**
 * Lado de quem controla: pede, espera a permissão (ou autentica por senha de
 * acesso direto), manda o input e mede a latência. Um controle por vez. Nada
 * aqui tem poder no PC remoto — quem decide é o processo principal de lá.
 */

export interface RttStore {
  getSnapshot(): number | null;
  subscribe(listener: () => void): () => void;
}

/** Assina só a latência da sessão ativa sem re-renderizar o palco inteiro a cada 2 s. */
export function useRemoteRtt(store: RttStore): number | null {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export type ViewerState =
  | { phase: "idle" }
  | { phase: "requesting"; target: string; targetSid: string; targetName: string; reqId: string }
  | { phase: "authenticating"; target: string; targetSid: string; targetName: string; reqId: string }
  | {
      phase: "active";
      target: string;
      targetSid: string;
      targetName: string;
      sessionId: string;
      trackSid: string;
      width: number;
      height: number;
      paused: boolean;
      why: PauseWhy | null;
      /** Um clique acabou de cair numa janela do MyScreen escondida da transmissão. */
      blocked: boolean;
      adminAvailable: boolean;
      adminStatus: AdminStatus | null;
      adminView: Extract<Ctl, { t: "admin-view" }> | null;
      adminImage: Blob | null;
    };

/** Imagem/arquivos indo para a área de transferência do PC controlado. */
export type ClipNotice = { tone: "busy" | "ok" | "error"; text: string };

export interface RemoteViewer {
  state: ViewerState;
  /** Latência (ida e volta do `ping` em ms) isolada fora do estado principal. */
  rtt: RttStore;
  clipNotice: ClipNotice | null;
  /**
   * Manda ao PC controlado a imagem ou os arquivos copiados aqui. Resolve com
   * `true` quando o outro lado confirma que já estão na área de transferência
   * dele (ou `false` se falhou/cancelou): só então um Ctrl+V cola o novo.
   */
  sendClip(clip: RichClipboard): Promise<boolean>;
  notice: string | null;
  dismissNotice(): void;
  /** Erro da última tentativa de acesso direto (exibido dentro do diálogo de senha). */
  authError: string | null;
  dismissAuthError(): void;
  request(participant: Participant): void;
  requestDirect(participant: Participant, password: string): void;
  cancel(): void;
  stop(): void;
  send(ev: InputEvent): void;
  requestAdmin(): void;
  stopAdmin(): void;
  adminClick(generation: number, x: number, y: number): void;
  /**
   * O cursor de quem é controlado (0..65535 do quadro), a cada movimento e
   * clique do mouse de verdade dela. Fora do React: chega a ~30 por segundo.
   */
  onPeerPointer(fn: (p: PeerPointer) => void): () => void;
}

export type PeerPointer = { x: number; y: number; click: boolean };

const PING_INTERVAL_MS = 2000;
/** Sem resposta do outro lado em tanto tempo, a transferência é dada como perdida. */
const CLIP_ACK_TIMEOUT_MS = 120_000;
const CLIP_NOTICE_MS = 4000;

function denyText(name: string, reason: DenyReason): string {
  switch (reason) {
    case "refused":
      return `${name} recusou o pedido de controle.`;
    case "timeout":
      return `${name} não respondeu ao pedido de controle.`;
    case "busy":
      return `Outra pessoa já está controlando a tela de ${name}.`;
    case "disabled":
      return `${name} não aceita pedidos de controle.`;
    case "not-sharing":
      return `${name} não está compartilhando uma tela inteira pelo app.`;
    case "cooldown":
      return `Espere alguns segundos antes de pedir de novo a ${name}.`;
    case "bad-password":
      return "Senha de acesso incorreta.";
    case "auth-unavailable":
      return `${name} não tem acesso direto configurado.`;
  }
}

function revokeText(name: string, reason: RevokeReason): string {
  switch (reason) {
    case "user":
      return `${name} encerrou o controle remoto.`;
    case "share-ended":
      return `O controle terminou: ${name} parou ou trocou a tela compartilhada.`;
    case "left":
      return `O controle terminou: ${name} saiu da sala.`;
    case "reconnected":
      return "O controle terminou porque a conexão foi refeita. Peça de novo.";
    case "locked":
      return `O controle terminou: o aparelho de ${name} foi bloqueado.`;
    case "panic":
      return `${name} usou o atalho de emergência e encerrou o controle.`;
    case "error":
      return "O controle remoto foi encerrado por um erro.";
  }
}

export function useRemoteControlViewer(room: Room): RemoteViewer {
  const [state, setState] = useState<ViewerState>({ phase: "idle" });
  const [notice, setNotice] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const pendingAuthRef = useRef<{ reqId: string; password: string } | null>(null);
  const stateRef = useRef(state);
  const adminKey = useRef<{ sessionId: string; privateKey?: CryptoKey } | null>(null);
  const adminFeed = useRef<{
    sessionId: string;
    generation: number;
    key: Promise<CryptoKey | null>;
  } | null>(null);
  stateRef.current = state;
  const seq = useRef(0);
  const pings = useRef(new Map<number, number>());
  const pingN = useRef(0);
  const rttRef = useRef<number | null>(null);
  const rttListeners = useRef(new Set<() => void>());
  const rtt = useMemo<RttStore>(
    () => ({
      getSnapshot: () => rttRef.current,
      subscribe: (listener) => {
        rttListeners.current.add(listener);
        return () => {
          rttListeners.current.delete(listener);
        };
      },
    }),
    [],
  );
  const setRtt = useCallback((next: number | null) => {
    if (rttRef.current === next) return;
    rttRef.current = next;
    for (const listener of rttListeners.current) listener();
  }, []);
  const blockedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pointerListeners = useRef(new Set<(p: PeerPointer) => void>());
  const onPeerPointer = useCallback((fn: (p: PeerPointer) => void) => {
    pointerListeners.current.add(fn);
    return () => {
      pointerListeners.current.delete(fn);
    };
  }, []);
  useEffect(() => () => clearTimeout(blockedTimer.current), []);
  const [clipNotice, setClipNotice] = useState<ClipNotice | null>(null);
  const clipTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clipWaits = useRef(new Map<string, { resolve: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> }>());
  const settleClip = useCallback((clipId: string, ok: boolean) => {
    const wait = clipWaits.current.get(clipId);
    if (!wait) return;
    clipWaits.current.delete(clipId);
    clearTimeout(wait.timer);
    wait.resolve(ok);
  }, []);
  useEffect(
    () => () => {
      clearTimeout(clipTimer.current);
      for (const { resolve, timer } of clipWaits.current.values()) {
        clearTimeout(timer);
        resolve(false);
      }
      clipWaits.current.clear();
    },
    [],
  );
  const showClip = useCallback((notice: ClipNotice | null) => {
    clearTimeout(clipTimer.current);
    setClipNotice(notice);
    if (notice && notice.tone !== "busy") clipTimer.current = setTimeout(() => setClipNotice(null), CLIP_NOTICE_MS);
  }, []);

  const sendCtl = useCallback(
    (to: string, msg: Ctl) => {
      void room.localParticipant
        .publishData(encodeCtl(msg), { reliable: true, topic: TOPIC_CTL, destinationIdentities: [to] })
        .catch((error: unknown) => console.warn("rc.ctl não saiu:", error));
    },
    [room],
  );

  const send = useCallback(
    (ev: InputEvent) => {
      const s = stateRef.current;
      if (s.phase !== "active" || (s.adminView && s.adminView.desktop !== "normal")) return;
      seq.current = (seq.current + 1) & 0xffff;
      const bytes = encodeInput(sessionTag(s.sessionId), seq.current, ev);
      void room.localParticipant
        .publishData(bytes, { reliable: !isLossy(ev), topic: TOPIC_IN, destinationIdentities: [s.target] })
        .catch(() => {
          // Movimento perdido não importa; o próximo põe o cursor no lugar.
        });
    },
    [room],
  );

  const sendClip = useCallback(
    async (clip: RichClipboard): Promise<boolean> => {
      const s = stateRef.current;
      if (s.phase !== "active" || (s.adminView && s.adminView.desktop !== "normal")) return false;
      if (clip.kind === "unsupported") {
        showClip({ tone: "error", text: clip.message });
        return false;
      }
      if (clip.kind !== "image" && clip.kind !== "files") return false;
      const files = clip.kind === "image" ? [{ name: clip.name, bytes: clip.bytes }] : clip.files;
      const what =
        clip.kind === "image" ? "a imagem" : files.length === 1 ? `"${files[0].name}"` : `${files.length} arquivos`;
      const clipId = randomId();
      showClip({ tone: "busy", text: `Levando ${what} para a área de transferência de ${s.targetName}…` });
      const ack = new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          if (clipWaits.current.delete(clipId)) resolve(false);
        }, CLIP_ACK_TIMEOUT_MS);
        clipWaits.current.set(clipId, { resolve, timer });
      });
      try {
        for (const [index, file] of files.entries()) {
          await room.localParticipant.sendBytes(file.bytes, {
            topic: TOPIC_CLIP,
            destinationIdentities: [s.target],
            name: file.name,
            mimeType: clip.kind === "image" ? "image/png" : "application/octet-stream",
            attributes: {
              [CLIP_ATTR.session]: s.sessionId,
              [CLIP_ATTR.clip]: clipId,
              [CLIP_ATTR.kind]: clip.kind,
              [CLIP_ATTR.index]: String(index),
              [CLIP_ATTR.count]: String(files.length),
            },
          });
        }
      } catch (error) {
        console.warn("Área de transferência não saiu:", error);
        settleClip(clipId, false);
      }
      const ok = await ack;
      const cur = stateRef.current;
      if (cur.phase !== "active" || cur.sessionId !== s.sessionId) return false;
      const skipped = clip.kind === "files" && clip.skippedFolders > 0 ? " (pastas ficaram de fora)" : "";
      showClip(
        ok
          ? { tone: "ok", text: `Pronto: Ctrl+V cola ${what} do lado de ${s.targetName}${skipped}.` }
          : { tone: "error", text: `Não foi possível levar ${what} para o aparelho de ${s.targetName}.` },
      );
      return ok;
    },
    [room, showClip, settleClip],
  );

  const request = useCallback(
    (participant: Participant) => {
      if (stateRef.current.phase !== "idle" || participant.isLocal) return;
      const reqId = randomId();
      const name = participant.name || participant.identity;
      setNotice(null);
      setAuthError(null);
      pendingAuthRef.current = null;
      setState({ phase: "requesting", target: participant.identity, targetSid: participant.sid, targetName: name, reqId });
      sendCtl(participant.identity, { t: "request", v: RC_VERSION, reqId });
    },
    [sendCtl],
  );

  const requestDirect = useCallback(
    (participant: Participant, password: string) => {
      if (stateRef.current.phase !== "idle" || participant.isLocal || !password) return;
      const reqId = randomId();
      const name = participant.name || participant.identity;
      setNotice(null);
      setAuthError(null);
      pendingAuthRef.current = { reqId, password };
      setState({ phase: "authenticating", target: participant.identity, targetSid: participant.sid, targetName: name, reqId });
      sendCtl(participant.identity, { t: "auth-request", v: RC_VERSION, reqId });
    },
    [sendCtl],
  );

  const cancel = useCallback(() => {
    const s = stateRef.current;
    if (s.phase !== "requesting" && s.phase !== "authenticating") return;
    pendingAuthRef.current = null;
    sendCtl(s.target, { t: "cancel", reqId: s.reqId });
    setState({ phase: "idle" });
  }, [sendCtl]);

  const stop = useCallback(() => {
    const s = stateRef.current;
    if (s.phase === "requesting" || s.phase === "authenticating") return cancel();
    if (s.phase !== "active") return;
    send({ t: "release" });
    sendCtl(s.target, { t: "revoke", sessionId: s.sessionId, reason: "user" });
    setState({ phase: "idle" });
  }, [cancel, send, sendCtl]);

  // Mensagens de controle vindas do PC que está (ou vai ser) controlado.
  useEffect(() => {
    const onData = (payload: Uint8Array, participant?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      if (topic !== TOPIC_CTL || !participant) return;
      const s = stateRef.current;
      if (s.phase === "idle" || participant.identity !== s.target || participant.sid !== s.targetSid) return;
      const msg = parseCtl(payload);
      if (!msg) return;
      switch (msg.t) {
        case "auth-challenge": {
          if (s.phase !== "authenticating" || msg.reqId !== s.reqId) return;
          const pending = pendingAuthRef.current;
          if (!pending || pending.reqId !== msg.reqId) return;
          const { password, reqId } = pending;
          pendingAuthRef.current = null;
          void proveUnattendedChallenge(password, msg.salt, reqId, msg.nonce)
            .then((proof) => {
              const cur = stateRef.current;
              if (cur.phase !== "authenticating" || cur.reqId !== reqId || cur.target !== s.target) return;
              sendCtl(cur.target, { t: "auth-response", reqId, proof });
            })
            .catch(() => {
              const cur = stateRef.current;
              if (cur.phase !== "authenticating" || cur.reqId !== reqId) return;
              setAuthError("Não foi possível verificar a senha de acesso.");
              setState({ phase: "idle" });
            });
          break;
        }
        case "grant":
          if ((s.phase !== "requesting" && s.phase !== "authenticating") || msg.reqId !== s.reqId) return;
          pendingAuthRef.current = null;
          setAuthError(null);
          seq.current = 0;
          pings.current.clear();
          setRtt(null);
          setState({
            phase: "active",
            target: s.target,
            targetSid: s.targetSid,
            targetName: s.targetName,
            sessionId: msg.sessionId,
            trackSid: msg.trackSid,
            width: msg.width,
            height: msg.height,
            paused: false,
            why: null,
            blocked: false,
            adminAvailable: msg.admin === true,
            adminStatus: null,
            adminView: null,
            adminImage: null,
          });
          break;
        case "deny":
          if ((s.phase !== "requesting" && s.phase !== "authenticating") || msg.reqId !== s.reqId) return;
          pendingAuthRef.current = null;
          if (s.phase === "authenticating") {
            setAuthError(denyText(s.targetName, msg.reason));
          } else {
            setNotice(denyText(s.targetName, msg.reason));
          }
          setState({ phase: "idle" });
          break;
        case "revoke":
          if (s.phase !== "active" || msg.sessionId !== s.sessionId) return;
          setNotice(revokeText(s.targetName, msg.reason));
          setState({ phase: "idle" });
          break;
        case "state":
          if (s.phase !== "active" || msg.sessionId !== s.sessionId) return;
          setState((cur) => cur.phase === "active" && cur.sessionId === msg.sessionId
            ? { ...cur, paused: msg.paused, why: msg.why ?? null }
            : cur);
          break;
        case "admin-status":
          if (s.phase !== "active" || msg.sessionId !== s.sessionId) return;
          if (msg.status === "refused" || msg.status === "unavailable" || msg.status === "revoked") {
            adminKey.current = null;
            adminFeed.current = null;
          }
          if (msg.status === "refused") setNotice(`${s.targetName} recusou o acesso administrativo.`);
          if (msg.status === "unavailable") setNotice("O acesso administrativo está indisponível no PC remoto.");
          setState((cur) => cur.phase === "active" && cur.sessionId === msg.sessionId
            ? { ...cur, adminStatus: msg.status, adminView: msg.status === "enabled" ? cur.adminView : null,
                adminImage: msg.status === "enabled" ? cur.adminImage : null }
            : cur);
          break;
        case "admin-view":
          if (s.phase !== "active" || msg.sessionId !== s.sessionId) return;
          setState((cur) => cur.phase === "active" && cur.sessionId === msg.sessionId && cur.adminStatus === "enabled"
            ? { ...cur, adminView: msg, adminImage: null }
            : cur);
          adminFeed.current = null;
          if (msg.desktop === "prompt") {
            const approval = adminKey.current;
            if (approval?.sessionId === msg.sessionId && approval.privateKey) {
              adminFeed.current = {
                sessionId: msg.sessionId,
                generation: msg.generation,
                key: deriveUacKey(approval.privateKey, msg.publicKey, msg.sessionId).catch(() => null),
              };
            }
          }
          break;
        case "blocked": {
          if (s.phase !== "active" || msg.sessionId !== s.sessionId) return;
          const id = s.sessionId;
          const set = (blocked: boolean) =>
            setState((cur) => (cur.phase === "active" && cur.sessionId === id ? { ...cur, blocked } : cur));
          set(true);
          clearTimeout(blockedTimer.current);
          blockedTimer.current = setTimeout(() => set(false), 3500);
          break;
        }
        case "pointer": {
          if (s.phase !== "active" || msg.sessionId !== s.sessionId) return;
          const p: PeerPointer = { x: msg.x, y: msg.y, click: msg.click === true };
          for (const fn of pointerListeners.current) fn(p);
          break;
        }
        case "clip": {
          if (s.phase !== "active" || msg.sessionId !== s.sessionId) return;
          settleClip(msg.clipId, msg.ok);
          break;
        }
        case "pong": {
          if (s.phase !== "active" || msg.sessionId !== s.sessionId) return;
          const sent = pings.current.get(msg.n);
          if (sent === undefined) return;
          pings.current.delete(msg.n);
          setRtt(Math.round(performance.now() - sent));
          break;
        }
        default:
          break;
      }
    };
    const onGone = (participant: RemoteParticipant) => {
      const s = stateRef.current;
      if (s.phase === "idle" || participant.identity !== s.target) return;
      pendingAuthRef.current = null;
      if (s.phase === "authenticating") setAuthError(`${s.targetName} saiu da sala.`);
      else setNotice(s.phase === "active" ? revokeText(s.targetName, "left") : `${s.targetName} saiu da sala.`);
      setState({ phase: "idle" });
    };
    // A reconexão de sinalização é transitória e não interrompe a mídia nem a
    // sessão de controle. Só uma reconexão completa (que troca a conexão do
    // participante) deve encerrar o controle. Encerrar em SignalReconnecting
    // fazia o controle desaparecer durante oscilações breves da rede.
    const onReconnecting = () => {
      const s = stateRef.current;
      if (s.phase === "idle") return;
      pendingAuthRef.current = null;
      if (s.phase === "authenticating") setAuthError("A conexão caiu durante a verificação.");
      else setNotice(s.phase === "active" ? revokeText(s.targetName, "reconnected") : null);
      setState({ phase: "idle" });
    };
    room
      .on(RoomEvent.DataReceived, onData)
      .on(RoomEvent.ParticipantDisconnected, onGone)
      .on(RoomEvent.Reconnecting, onReconnecting);
    room.registerByteStreamHandler(TOPIC_UAC_FRAME, (reader, info) => {
      void (async () => {
        let drained = false;
        try {
          const s = stateRef.current;
          const feed = adminFeed.current;
          const attrs = reader.info.attributes;
          if (
            s.phase !== "active" ||
            !feed ||
            s.target !== info.identity ||
            room.remoteParticipants.get(info.identity)?.sid !== s.targetSid ||
            s.sessionId !== feed.sessionId ||
            attrs?.session !== feed.sessionId ||
            attrs.generation !== String(feed.generation)
          ) {
            return;
          }
          const chunks: Uint8Array[] = [];
          let size = 0;
          for await (const chunk of reader) {
            size += chunk.byteLength;
            if (size > MAX_UAC_FRAME_BYTES || adminFeed.current !== feed) return;
            chunks.push(chunk);
          }
          drained = true;
          const key = await feed.key;
          if (!key || size < 28 || adminFeed.current !== feed) return;
          const bytes = new Uint8Array(size);
          let offset = 0;
          for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.byteLength;
          }
          const plain = await decryptUacFrame(key, feed.sessionId, feed.generation, bytes);
          if (adminFeed.current !== feed) return;
          const adminImage = new Blob([plain], { type: "image/jpeg" });
          setState((cur) =>
            cur.phase === "active" &&
            cur.sessionId === feed.sessionId &&
            cur.adminView?.desktop === "prompt" &&
            cur.adminView.generation === feed.generation
              ? { ...cur, adminImage }
              : cur,
          );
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
      })().catch(() => {});
    });
    return () => {
      room.unregisterByteStreamHandler(TOPIC_UAC_FRAME);
      room
        .off(RoomEvent.DataReceived, onData)
        .off(RoomEvent.ParticipantDisconnected, onGone)
        .off(RoomEvent.Reconnecting, onReconnecting);
    };
  }, [room, sendCtl, setRtt, settleClip]);

  // O pedido expira do outro lado; se a resposta se perder, desiste aqui também.
  const requestKey = state.phase === "requesting" || state.phase === "authenticating" ? state.reqId : null;
  const requestPhase = state.phase === "requesting" || state.phase === "authenticating" ? state.phase : null;
  useEffect(() => {
    if (!requestKey || !requestPhase) return;
    const ms = (requestPhase === "authenticating" ? AUTH_TIMEOUT_MS : CONSENT_TIMEOUT_MS) + 5000;
    const timer = setTimeout(() => {
      const s = stateRef.current;
      if ((s.phase === "requesting" || s.phase === "authenticating") && s.reqId === requestKey) {
        pendingAuthRef.current = null;
        if (s.phase === "authenticating") setAuthError(denyText(s.targetName, "timeout"));
        else setNotice(denyText(s.targetName, "timeout"));
        setState({ phase: "idle" });
      }
    }, ms);
    return () => clearTimeout(timer);
  }, [requestKey, requestPhase]);

  // Latência medida: ping pelo canal de controle a cada 2 s.
  const sessionKey = state.phase === "active" ? state.sessionId : null;
  useEffect(() => {
    if (!sessionKey) return;
    const tick = () => {
      const s = stateRef.current;
      if (s.phase !== "active" || s.sessionId !== sessionKey) return;
      const n = ++pingN.current;
      pings.current.set(n, performance.now());
      if (pings.current.size > 8) pings.current.delete(pings.current.keys().next().value as number);
      sendCtl(s.target, { t: "ping", sessionId: s.sessionId, n });
    };
    tick();
    const id = setInterval(tick, PING_INTERVAL_MS);
    return () => clearInterval(id);
  }, [sessionKey, sendCtl]);

  // Sair da sala no meio do controle: solta tudo e avisa.
  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => () => stopRef.current(), []);

  const dismissNotice = useCallback(() => setNotice(null), []);
  const dismissAuthError = useCallback(() => setAuthError(null), []);

  // A sessão acabou: o que estava esperando confirmação desiste.
  useEffect(() => {
    if (sessionKey) return;
    adminKey.current = null;
    adminFeed.current = null;
    setRtt(null);
    for (const { resolve, timer } of clipWaits.current.values()) {
      clearTimeout(timer);
      resolve(false);
    }
    clipWaits.current.clear();
    showClip(null);
  }, [sessionKey, showClip, setRtt]);

  const requestAdmin = useCallback(() => {
    const s = stateRef.current;
    if (s.phase !== "active" || !s.adminAvailable || s.paused || s.adminStatus === "enabled" || s.adminStatus === "waiting") return;
    const approval: NonNullable<typeof adminKey.current> = { sessionId: s.sessionId };
    adminKey.current = approval;
    setNotice(null);
    const prevStatus = s.adminStatus;
    stateRef.current = { ...s, adminStatus: "waiting" };
    setState((cur) =>
      cur.phase === "active" && cur.sessionId === s.sessionId ? { ...cur, adminStatus: "waiting" } : cur,
    );
    void createUacKeyPair()
      .then(({ publicKey, privateKey }) => {
        const current = stateRef.current;
        if (
          adminKey.current !== approval ||
          current.phase !== "active" ||
          current.sessionId !== s.sessionId ||
          current.paused
        ) {
          if (adminKey.current === approval) adminKey.current = null;
          setState((cur) =>
            cur.phase === "active" && cur.sessionId === s.sessionId && cur.adminStatus === "waiting"
              ? { ...cur, adminStatus: prevStatus }
              : cur,
          );
          return;
        }
        approval.privateKey = privateKey;
        sendCtl(s.target, { t: "admin-request", sessionId: s.sessionId, publicKey });
      })
      .catch(() => {
        if (adminKey.current === approval) adminKey.current = null;
        setState((cur) =>
          cur.phase === "active" && cur.sessionId === s.sessionId && cur.adminStatus === "waiting"
            ? { ...cur, adminStatus: prevStatus }
            : cur,
        );
        setNotice("Não foi possível iniciar o acesso administrativo.");
      });
  }, [sendCtl]);
  const stopAdmin = useCallback(() => {
    const s = stateRef.current;
    if (s.phase === "active") sendCtl(s.target, { t: "admin-stop", sessionId: s.sessionId });
  }, [sendCtl]);
  const adminClick = useCallback((generation: number, x: number, y: number) => {
    const s = stateRef.current;
    if (s.phase !== "active" || s.paused || s.adminView?.desktop !== "prompt" || s.adminView.generation !== generation) return;
    sendCtl(s.target, { t: "admin-click", sessionId: s.sessionId, generation, x, y });
  }, [sendCtl]);

  return {
    state,
    rtt,
    clipNotice,
    sendClip,
    notice,
    dismissNotice,
    authError,
    dismissAuthError,
    request,
    requestDirect,
    cancel,
    stop,
    send,
    requestAdmin,
    stopAdmin,
    adminClick,
    onPeerPointer,
  };
}
