import {
  LiveKitRoom,
  RoomAudioRenderer,
  isTrackReference,
  useChat,
  useConnectionState,
  useIsMuted,
  useIsSpeaking,
  useLocalParticipant,
  useParticipantAttribute,
  useParticipants,
  useRoomContext,
  useTracks,
  VideoTrack,
  type TrackReferenceOrPlaceholder,
} from "@livekit/components-react";
import {
  AudioPresets,
  ConnectionQuality,
  ConnectionState,
  DisconnectReason,
  LocalAudioTrack,
  LocalVideoTrack,
  ParticipantEvent,
  RemoteTrackPublication,
  RoomEvent,
  Track,
  VideoPreset,
  VideoPresets,
  VideoQuality,
  type LocalTrackPublication,
  type Participant,
  type RemoteParticipant,
  type RemoteTrack,
  type ScreenShareCaptureOptions,
  type TrackPublishOptions,
} from "livekit-client";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AudioCapabilities, CaptureSource, SystemAudioMode } from "@shared/ipc";
import {
  CAMERA_BITRATE,
  MOBILE_CAMERA,
  MOBILE_CAMERA_BITRATE,
  MOBILE_VIEW_FPS,
  DEFAULT_MEDIA_PREFS,
  RESOLUTION,
  SCREEN_BITRATE,
  SCREEN_LOW_LAYER,
  mobileAudioDevice,
  normalizeAudioOutputPref,
  resolveAudioOutputTarget,
  screenBitrate,
  type MediaPrefs,
  type ScreenResolution,
} from "@shared/media";
import { ATTR_OS, ATTR_UAC, ATTR_UNATTENDED, ATTR_VERSION, RC_VERSION } from "@shared/remote/protocol";
import {
  ATTR_SHARE_SCREENS,
  TOPIC_SHARE_SWITCH,
  canSwitchTo,
  encodeShareScreens,
  encodeSwitchRequest,
  parseShareScreens,
  parseSwitchRequest,
  screenKey,
  type ShareScreensInfo,
} from "@shared/shareScreens";
import { AudioOutputControl } from "./AudioOutputControl";
import { ChatSidebar } from "./ChatSidebar";
import { useRoomChat } from "./useRoomChat";
import { MediaControls } from "./MediaControls";
import { ParticipantVolume, VolumeBadge, applySavedVolume } from "./ParticipantVolume";
import { SettingsModal, type MediaSettings } from "./SettingsModal";
import { ShareDialog } from "./ShareDialog";
import { ShareScreensControl } from "./ShareScreensControl";
import { SystemAudioControl } from "./SystemAudioControl";
import { TrackStatsDropdown } from "./TrackStatsDropdown";
import { AdminAccessDialog } from "./remote/AdminAccessDialog";
import { ConsentDialog } from "./remote/ConsentDialog";
import { ControlOverlay } from "./remote/ControlOverlay";
import { ControlPermissionDialog } from "./remote/ControlPermission";
import { SecureDesktop } from "./remote/SecureDesktop";
import { ControllingLabel, TouchSurface } from "./remote/TouchSurface";
import { useRemoteAdminHost } from "./remote/useRemoteAdminHost";
import { CallQuickControls, ControllingPill, ControlToolbar, type CallQuick } from "./remote/ControlToolbar";
import { PANIC_SHORTCUT_LABEL } from "./remote/labels";
import { useRemoteControlHost, type HostShare } from "./remote/useRemoteControlHost";
import { useRemoteControlViewer, type RemoteViewer } from "./remote/useRemoteControlViewer";
import { formatElapsed } from "@shared/recording";
import { RecordDialog, useNow, type RecordOption } from "./recording/RecordDialog";
import { SoundboardControl } from "./soundboard/SoundboardControl";
import { useSoundboard } from "./soundboard/useSoundboard";
import { syncCallSoundsSink, useCallSounds } from "./callSounds";
import { useLeftShares, type LeftShares } from "./useLeftShares";
import { useRecording } from "./recording/useRecording";
import { writeMediaPrefs } from "@/lib/storage";
import {
  readCapture,
  readOpenScreens,
  readSystemAudio,
  writeCapture,
  writeOpenScreens,
  writeSystemAudio,
  type CaptureSettings,
  type SystemAudioPrefs,
} from "@/components/capture/capturePrefs";
import { LogoMark } from "@/components/Logo";
import { buttonClass } from "@/components/sheet";
import { MOBILE, SYSTEM_NAME, SYSTEM_SOUND } from "@/lib/device";
import { cn } from "@/lib/utils";
import {
  CORNERS,
  MINI_GAP,
  MINI_MARGIN,
  NO_ZOOM,
  ZOOM_MAX,
  dropTarget,
  miniCapacity,
  miniDockWidth,
  miniWidth,
  panBy,
  readMiniCorner,
  readMiniHidden,
  wheelFactor,
  writeMiniCorner,
  writeMiniHidden,
  zoomAt,
  type Corner,
  type DropTarget,
  type Zoom,
} from "@/lib/stageLayout";
import {
  applyRoomAudioOutput,
  enumerateAudioOutputs,
  getRoomAudioContext,
  supportsAudioOutputChange,
} from "@/lib/audioOutput";
import { probeEncoders } from "@/lib/codecProbe";
import { VideoDemand, wantForWidth, type Want } from "@/lib/videoDemand";
import { isWindowVisible, useWindowVisible } from "@/lib/windowVisible";
import { chooseScreenCodec, isSvcCodec } from "@shared/codec";
import { usePlatform } from "@/platform";
import {
  Activity,
  Columns2,
  ExternalLink,
  KeyRound,
  LayoutGrid,
  LoaderCircle,
  Lock,
  Maximize,
  Maximize2,
  Minimize,
  Monitor,
  MicOff,
  MonitorUp,
  MoreHorizontal,
  MessageSquare,
  MousePointer2,
  PictureInPicture2,
  Pin,
  PinOff,
  Video,
  X,
  EyeOff,
  Eye,
  GripHorizontal,
  Palette,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { ThemeAssignDialog } from "./theme/ThemeAssignDialog";
import { ThemeGiftToast } from "./theme/ThemeGiftToast";
import { useThemeAssignments } from "./theme/useThemeAssignments";

/** Nomes de erro de mídia que valem uma explicação, e não um "erro desconhecido". */
const MEDIA_ERROR_NAMES = new Set([
  "NotReadableError",
  "NotAllowedError",
  "NotFoundError",
  "OverconstrainedError",
  "NotSupportedError",
  "AbortError",
]);

function getErrorName(error: unknown): string | undefined {
  return error instanceof Error && MEDIA_ERROR_NAMES.has(error.name) ? error.name : undefined;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface ConferenceRoomProps {
  roomId: string;
  token: string;
  serverUrl: string;
  initialAudioEnabled?: boolean;
  initialVideoEnabled?: boolean;
  initialAudioDeviceId?: string;
  initialVideoDeviceId?: string;
  initialAudioOutputId?: string;
  /** Aprimoramentos do microfone e saída de áudio salvos da última vez. */
  mediaPrefs?: MediaPrefs;
  /** A pessoa mudou microfone, câmera ou alto-falante na chamada: volta assim se a conexão cair. */
  onMediaChange?: (patch: MediaIntent) => void;
  onLeave: () => void;
  onReconnect: () => void;
}

type MediaIntent = {
  audioEnabled?: boolean;
  videoEnabled?: boolean;
  audioDeviceId?: string;
  videoDeviceId?: string;
  audioOutputId?: string;
};

/**
 * O que faz a sala se redesenhar: tudo que muda a lista de quadros, menos quem
 * está falando e a qualidade da rede. Esses mudam várias vezes por segundo, e
 * quem os mostra (o quadro, a barra) já escuta por conta própria.
 */
const ROOM_UPDATES: RoomEvent[] = [
  RoomEvent.ParticipantPermissionsChanged,
  RoomEvent.ParticipantMetadataChanged,
  RoomEvent.ParticipantNameChanged,
  RoomEvent.ParticipantAttributesChanged,
  RoomEvent.TrackMuted,
  RoomEvent.TrackUnmuted,
  RoomEvent.TrackPublished,
  RoomEvent.TrackUnpublished,
  RoomEvent.TrackStreamStateChanged,
  RoomEvent.TrackSubscriptionFailed,
  RoomEvent.TrackSubscriptionPermissionChanged,
  RoomEvent.TrackSubscriptionStatusChanged,
  RoomEvent.LocalTrackPublished,
  RoomEvent.LocalTrackUnpublished,
];

/**
 * A sala é uma folha com um instrumento montado nela: papel pautado em volta,
 * monitor escuro no meio — é contra um fundo neutro que se avalia imagem.
 */
export function ConferenceRoom({
  roomId,
  token,
  serverUrl,
  initialAudioEnabled = true,
  initialVideoEnabled = true,
  initialAudioDeviceId,
  initialVideoDeviceId,
  initialAudioOutputId,
  mediaPrefs = DEFAULT_MEDIA_PREFS,
  onMediaChange,
  onLeave,
  onReconnect,
}: ConferenceRoomProps) {
  const [fatalError, setFatalError] = useState<string | null>(null);
  // Uma saída pedida pelo usuário não é queda de conexão.
  const userInitiatedLeave = useRef(false);
  const effectiveAudioOutputId = normalizeAudioOutputPref(initialAudioOutputId ?? mediaPrefs.audioOutputId);

  function handleOnError(error: Error) {
    console.error("LiveKit Room disconnected:", error);
    if (userInitiatedLeave.current) return;
    const name = getErrorName(error);
    setFatalError(
      name
        ? `Não foi possível abrir um dispositivo (${name}). Você entrou sem ele — pode tentar de novo em Configurações de mídia.`
        : "A conexão com a conferência foi interrompida.",
    );
  }

  function handleOnDisconnected(reason?: DisconnectReason) {
    console.info("LiveKit encerrado. Motivo:", reason ?? "desconhecido");
    if (userInitiatedLeave.current) return;
    setFatalError("A conexão com a conferência foi interrompida.");
  }

  const leave = useCallback(() => {
    userInitiatedLeave.current = true;
    onLeave();
  }, [onLeave]);

  return (
    <div className="flex h-full flex-col">
      <LiveKitRoom
        token={token}
        serverUrl={serverUrl}
        connect
        audio={
          initialAudioEnabled
            ? {
                deviceId: initialAudioDeviceId,
                echoCancellation: mediaPrefs.echoCancellation,
                noiseSuppression: mediaPrefs.noiseSuppression,
                autoGainControl: mediaPrefs.autoGainControl,
              }
            : false
        }
        video={initialVideoEnabled ? { deviceId: initialVideoDeviceId } : false}
        onError={handleOnError}
        onConnected={() => setFatalError(null)}
        onDisconnected={handleOnDisconnected}
        options={{
          // Sem adaptiveStream: ele mede o <video> da página, e aqui o mesmo
          // vídeo também vive em janelas separadas e na gravação. Quem escolhe a
          // camada de cada um é o `VideoDemand`.
          adaptiveStream: false,
          dynacast: true,
          webAudioMix: true,
          stopLocalTrackOnUnpublish: true,
          ...(effectiveAudioOutputId ? { audioOutput: { deviceId: effectiveAudioOutputId } } : {}),
          videoCaptureDefaults: { resolution: MOBILE ? MOBILE_CAMERA : VideoPresets.h720.resolution },
          publishDefaults: {
            videoEncoding: MOBILE
              ? { maxBitrate: MOBILE_CAMERA_BITRATE, maxFramerate: MOBILE_CAMERA.frameRate, priority: "high" }
              : { maxBitrate: CAMERA_BITRATE, maxFramerate: 30, priority: "high" },
            // Camadas da câmera em 720p e 360p: com a rede apertada, quem
            // assiste desce um degrau em vez de ficar sem quadro. Duas camadas
            // (e não três) mantêm leve o encode ao ligar a câmera.
            videoSimulcastLayers: [MOBILE ? VideoPresets.h216 : VideoPresets.h360],
            screenShareEncoding: {
              maxBitrate: SCREEN_BITRATE["1080p"],
              maxFramerate: 30,
              priority: "high",
            },
            // Sem `degradationPreference` aqui: o padrão do SDK é
            // `maintain-framerate` na câmera (sob aperto ela perde nitidez, não
            // congela) e a tela recebe a sua em `startScreenShare`.
          },
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <RoomAudioRenderer />
        <ConferenceStage
          roomId={roomId}
          token={token}
          onLeave={leave}
          onMediaChange={onMediaChange}
          mediaPrefs={mediaPrefs}
          initialAudioDeviceId={initialAudioDeviceId}
          initialVideoDeviceId={initialVideoDeviceId}
          initialAudioOutputId={effectiveAudioOutputId || undefined}
        />
      </LiveKitRoom>

      {fatalError ? (
        <div role="alert" className="fixed inset-x-0 bottom-24 z-[60] flex justify-center px-4">
          <div className="flex w-full max-w-[34rem] flex-wrap items-center justify-between gap-3 border border-alert-line bg-sheet px-4 py-3 shadow-overlay [border-radius:var(--radius-sheet)]">
            <p className="min-w-0 flex-1 text-[0.875rem] text-alert">{fatalError}</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onReconnect}
                className="border border-rule-2 bg-sheet px-3 py-1.5 text-[0.8125rem] font-semibold text-ink transition-colors hover:bg-band [border-radius:var(--radius-cell)]"
              >
                Reconectar
              </button>
              <button
                type="button"
                onClick={leave}
                className="border border-transparent px-3 py-1.5 text-[0.8125rem] text-ink-2 transition-colors hover:text-ink [border-radius:var(--radius-sheet)]"
              >
                Início
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

type SystemAudioHandle = { track: MediaStreamTrack; close(): void };

export function ConferenceStage({
  roomId,
  token,
  onLeave,
  onMediaChange,
  mediaPrefs,
  initialAudioDeviceId,
  initialVideoDeviceId,
  initialAudioOutputId,
}: {
  roomId: string;
  token: string;
  onLeave: () => void;
  onMediaChange?: (patch: MediaIntent) => void;
  mediaPrefs: MediaPrefs;
  initialAudioDeviceId?: string;
  initialVideoDeviceId?: string;
  initialAudioOutputId?: string;
}) {
  const platform = usePlatform();
  const room = useRoomContext();
  const {
    localParticipant,
    isMicrophoneEnabled: isMicOn,
    isCameraEnabled: isCamOn,
    isScreenShareEnabled: isScreenSharing,
  } = useLocalParticipant();
  const connectionState = useConnectionState();
  const onMediaChangeRef = useRef(onMediaChange);
  onMediaChangeRef.current = onMediaChange;

  const [settings, setSettings] = useState<MediaSettings>(() => {
    const prefs = readCapture();
    return {
      screenFps: Number(prefs.frameRate),
      screenResolution: prefs.resolution,
      screenContentType: prefs.content === "text" ? "detail" : "motion",
      systemAudio: true,
      echoCancellation: mediaPrefs.echoCancellation,
      noiseSuppression: mediaPrefs.noiseSuppression,
      autoGainControl: mediaPrefs.autoGainControl,
      audioInputId: initialAudioDeviceId,
      videoInputId: initialVideoDeviceId,
      audioOutputId: normalizeAudioOutputPref(initialAudioOutputId ?? mediaPrefs.audioOutputId) || undefined,
    };
  });
  // Espelho síncrono: dois ajustes seguidos não podem partir do mesmo estado velho.
  const settingsRef = useRef<MediaSettings>(settings);
  const [capture, setCapture] = useState<CaptureSettings>(readCapture);
  const captureRef = useRef(capture);
  captureRef.current = capture;
  const [audioPrefs, setAudioPrefs] = useState<SystemAudioPrefs>(readSystemAudio);
  const audioPrefsRef = useRef(audioPrefs);
  audioPrefsRef.current = audioPrefs;
  // O que está no ar agora (para trocar de monitor sem parar) e os monitores do PC.
  const [sharedSource, setSharedSource] = useState<CaptureSource | null>(null);
  const [screens, setScreens] = useState<CaptureSource[]>([]);
  /** Monitores que quem assiste pode escolher; todos os outros ficam travados. */
  const [openScreens, setOpenScreens] = useState<string[]>(readOpenScreens);
  const [switching, setSwitching] = useState(false);
  const switchingRef = useRef(false);
  const [audioCaps, setAudioCaps] = useState<AudioCapabilities | null>(null);

  // Painel de estatísticas à direita, dentro da chamada; `statsKey` null segue o destaque.
  const [statsOpen, setStatsOpen] = useState(false);
  const [statsKey, setStatsKey] = useState<string | null>(null);

  // O chat vive aqui, e não no painel: o painel desmonta ao fechar.
  const chat = useChat();
  // Histórico guardado no servidor + o que chega ao vivo; apagar vale para todos.
  const roomChat = useRoomChat({ room, roomId, roomToken: token, live: chat.chatMessages, sendLive: chat.send });
  const [chatDraft, setChatDraft] = useState("");
  const chatCount = chat.chatMessages.length;

  // Mensagem nova com a janela fora de foco: notificação do Windows.
  const notifiedCount = useRef(chatCount);
  useEffect(() => {
    const fresh = chat.chatMessages.slice(notifiedCount.current);
    notifiedCount.current = chat.chatMessages.length;
    // No Android a página se acha em foco até com o app atrás de outro.
    if (MOBILE ? isWindowVisible() : document.hasFocus()) return;
    for (const msg of fresh) {
      if (msg.from?.isLocal) continue;
      window.myscreen.room.notify(`${msg.from?.name || "Participante"} no chat`, msg.message.slice(0, 300));
    }
  }, [chat.chatMessages]);

  /* --- Controle remoto ----------------------------------------------------
     Os dois papéis vivem na mesma sala: quem é controlado (o processo
     principal decide tudo) e quem controla (só manda eventos). */
  // O que está no ar (só tela inteira pode ser controlada).
  const [hostShare, setHostShare] = useState<HostShare | null>(null);
  const [remoteDisabled, setRemoteDisabled] = useState(false);
  const [unattendedEnabled, setUnattendedEnabled] = useState(false);
  const [soundboardEnabled, setSoundboardEnabled] = useState(false);
  useEffect(() => {
    void window.myscreen.settings.get().then((s) => {
      setRemoteDisabled(s.remoteControlDisabled);
      setUnattendedEnabled(s.unattendedAccessEnabled);
      setSoundboardEnabled(s.soundboardEnabled);
    });
  }, []);
  const remoteHost = useRemoteControlHost({
    room,
    share: hostShare,
    disabled: remoteDisabled,
    unattendedEnabled,
    myName: localParticipant.name || localParticipant.identity || "você",
    sendChat: roomChat.send,
  });
  const remoteViewer = useRemoteControlViewer(room);
  const remoteAdmin = useRemoteAdminHost(room);
  const [directTarget, setDirectTarget] = useState<Participant | null>(null);
  const sessionDirectPasswords = useRef(new Map<string, string>());
  // "Enviar texto" abre pela barra da sala, mas o formulário fica no quadro.
  const [rcTextOpen, setRcTextOpen] = useState(false);
  const rcActive = remoteViewer.state.phase === "active";
  useEffect(() => {
    if (!rcActive) setRcTextOpen(false);
    else setDirectTarget(null);
  }, [rcActive]);

  /* --- Gravação ------------------------------------------------------------ */
  const recording = useRecording({
    room,
    myName: localParticipant.name || localParticipant.identity || "Alguém",
    sendChat: roomChat.send,
  });
  const [isRecordOpen, setIsRecordOpen] = useState(false);

  /* --- Áudios do servidor (o botão só aparece para quem ligou; o som, todos ouvem) */
  const soundboard = useSoundboard(room, token);
  // Som de entrada e de saída: cada um toca no próprio alto-falante, então todos ouvem.
  useCallSounds(room);
  // Transmissões de que eu saí: não recebo a tela nem o som delas até voltar.
  const leftShares = useLeftShares(room);
  // Tema travado para outra pessoa (e o que alguém travou para você).
  const themes = useThemeAssignments();
  const [themeTarget, setThemeTarget] = useState<RemoteParticipant | null>(null);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isShareDialogOpen, setIsShareDialogOpen] = useState(false);
  const [permissionOpen, setPermissionOpen] = useState(false);
  const [controlError, setControlError] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string[]>([]);
  const [unstableConnection, setUnstableConnection] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [screenShareError, setScreenShareError] = useState<string | null>(null);
  const [systemAudioActive, setSystemAudioActive] = useState(false);
  const [audioPaused, setAudioPaused] = useState(false);
  const [devices, setDevices] = useState({
    audioInputs: [] as MediaDeviceInfo[],
    videoInputs: [] as MediaDeviceInfo[],
    audioOutputs: [] as MediaDeviceInfo[],
  });
  const [nativeDefaultOutputHint, setNativeDefaultOutputHint] = useState<string | undefined>(undefined);
  const nativeDefaultOutputHintRef = useRef<string | undefined>(undefined);
  nativeDefaultOutputHintRef.current = nativeDefaultOutputHint;
  const outputSyncChain = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    void platform.audioCapabilities().then(setAudioCaps);
  }, [platform]);

  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false, updateOnlyOn: ROOM_UPDATES },
  );

  const screenShareRefs = tracks.filter(isTrackReference).filter((t) => t.source === Track.Source.ScreenShare);
  const cameraTiles = tracks.filter((t) => t.source === Track.Source.Camera);
  const cameraRefs = cameraTiles.filter(isTrackReference);

  /* A qualidade pedida ao servidor para cada vídeo: a alta só para o que está
     grande na tela, em janela separada ou sendo gravado. */
  const demand = useMemo(
    () =>
      new VideoDemand((key, want) => {
        const cut = key.lastIndexOf(":");
        const publication = room.remoteParticipants
          .get(key.slice(0, cut))
          ?.getTrackPublication(key.slice(cut + 1) as Track.Source);
        if (publication instanceof RemoteTrackPublication) {
          publication.setEnabled(want !== "off");
          if (MOBILE) publication.setVideoFPS(MOBILE_VIEW_FPS);
          if (want !== "off") publication.setVideoQuality(want === "high" ? VideoQuality.HIGH : VideoQuality.LOW);
        }
      }),
    [room],
  );
  useEffect(() => () => demand.dispose(), [demand]);
  // Celular com outro app na frente: o vídeo que ninguém vê não gasta internet nem bateria.
  const appVisible = useWindowVisible();
  useEffect(() => demand.setBackground(MOBILE && !appVisible), [demand, appVisible]);
  const recordingKeys = recording.recordings.map((r) => r.key).join("|");
  useEffect(() => {
    const keys = recordingKeys ? recordingKeys.split("|") : [];
    for (const key of keys) demand.set(key, "recording", "high");
    return () => {
      for (const key of keys) demand.set(key, "recording", null);
    };
  }, [demand, recordingKeys]);

  const loadDevices = useCallback(async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setDevices({
        audioInputs: list.filter((d) => d.kind === "audioinput"),
        videoInputs: list.filter((d) => d.kind === "videoinput"),
        audioOutputs: list.filter((d) => d.kind === "audiooutput"),
      });
    } catch (error) {
      console.error("Could not enumerate devices:", error);
    }
  }, []);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  /**
   * Mantém a chamada na saída certa:
   * - Se a pessoa escolheu um alto-falante conectado, fica nele.
   * - Se está em "Padrão do sistema" (ou o escolhido saiu do PC), resolve para
   *   o `deviceId` físico do padrão atual do Windows e aplica no AudioContext e
   *   nos `<audio>` — assim, trocar o alto-falante do Windows de X para Y move
   *   a chamada na hora, sem reiniciar o app.
   */
  const syncAudioOutput = useCallback(
    (preferredDefaultName?: string) => {
      if (!supportsAudioOutputChange()) return Promise.resolve();
      const job = outputSyncChain.current.then(async () => {
        try {
          const outputs = await enumerateAudioOutputs();
          const hint = preferredDefaultName !== undefined ? preferredDefaultName : nativeDefaultOutputHintRef.current;
          const target = resolveAudioOutputTarget(
            settingsRef.current.audioOutputId,
            outputs,
            hint,
          );
          const ctx = getRoomAudioContext(room);
          const currentCtxSink = typeof ctx?.sinkId === "string" ? ctx.sinkId : "";
          const currentRoomSink = room.getActiveDevice("audiooutput") ?? "";

          if (ctx) {
            if (currentCtxSink !== target || currentRoomSink !== target) {
              await applyRoomAudioOutput(room, target);
              syncCallSoundsSink(target);
            }
          } else if (target && currentRoomSink !== target) {
            await applyRoomAudioOutput(room, target);
            syncCallSoundsSink(target);
          }
        } catch (error) {
          console.error("Não foi possível atualizar a saída de áudio:", error);
        }
      });
      outputSyncChain.current = job.catch(() => {});
      return job;
    },
    [room],
  );

  useEffect(() => {
    if (!supportsAudioOutputChange()) return;
    let alive = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const clearTimers = () => {
      while (timers.length > 0) clearTimeout(timers.pop());
    };
    const sync = (hint?: string) => {
      void loadDevices();
      void syncAudioOutput(hint);
    };
    const onRoomSync = () => sync();
    const onAudioTrackSubscribed = (track: RemoteTrack) => {
      if (track.kind === Track.Kind.Audio) void syncAudioOutput();
    };
    const onDeviceChange = () => {
      sync();
      timers.push(setTimeout(() => sync(), 200));
    };
    const onFocus = () => {
      void syncAudioOutput();
    };

    void window.myscreen.audio.defaultOutputName().then((name) => {
      if (!alive) return;
      if (name) {
        nativeDefaultOutputHintRef.current = name;
        setNativeDefaultOutputHint(name);
      }
      if (room.state === ConnectionState.Connected) sync(name || undefined);
    }).catch(() => {
      if (alive && room.state === ConnectionState.Connected) sync();
    });

    room
      .on(RoomEvent.Connected, onRoomSync)
      .on(RoomEvent.AudioPlaybackStatusChanged, onRoomSync)
      .on(RoomEvent.MediaDevicesChanged, onRoomSync)
      .on(RoomEvent.TrackSubscribed, onAudioTrackSubscribed);
    navigator.mediaDevices?.addEventListener?.("devicechange", onDeviceChange);
    window.addEventListener("focus", onFocus);

    const offNative = window.myscreen.audio.onDefaultOutputChanged((name) => {
      const hint = name || undefined;
      nativeDefaultOutputHintRef.current = hint;
      setNativeDefaultOutputHint(hint);
      sync(hint);
      clearTimers();
      timers.push(
        setTimeout(() => sync(hint), 180),
        setTimeout(() => sync(hint), 550),
      );
    });

    return () => {
      alive = false;
      clearTimers();
      room
        .off(RoomEvent.Connected, onRoomSync)
        .off(RoomEvent.AudioPlaybackStatusChanged, onRoomSync)
        .off(RoomEvent.MediaDevicesChanged, onRoomSync)
        .off(RoomEvent.TrackSubscribed, onAudioTrackSubscribed);
      navigator.mediaDevices?.removeEventListener?.("devicechange", onDeviceChange);
      window.removeEventListener("focus", onFocus);
      offNative();
    };
  }, [room, syncAudioOutput, loadDevices]);

  // No Android o som sai pelo par do microfone escolhido, e quem cuida disso é o app.
  const pickedAudio = mobileAudioDevice(devices.audioInputs.find((d) => d.deviceId === settings.audioInputId)?.label);
  useEffect(() => window.myscreen.mobile?.setAudioDevice(pickedAudio), [pickedAudio]);

  /* --- Som do PC (módulo nativo) ---------------------------------------- */
  const systemAudioRef = useRef<SystemAudioHandle | null>(null);
  const stopSystemAudio = useCallback(() => {
    const handle = systemAudioRef.current;
    systemAudioRef.current = null;
    setSystemAudioActive(false);
    setAudioPaused(false);
    if (handle) handle.close();
    const audio = localParticipant.getTrackPublication(Track.Source.ScreenShareAudio);
    if (audio?.track) void localParticipant.unpublishTrack(audio.track);
  }, [localParticipant]);

  const endSharing = useCallback(() => {
    stopSystemAudio();
    setHostShare(null);
    setSharedSource(null);
    window.myscreen.room.setSharing({
      active: false,
      kind: null,
      sourceName: "",
      displayId: null,
      trackSid: null,
      hideSelf: false,
      hasSystemAudio: false,
    });
  }, [stopSystemAudio]);

  // A tela pode parar sem passar pelo botão (janela capturada fechou, barra
  // flutuante, atalho): o som do PC e a barra param junto.
  useEffect(() => {
    const onUnpublished = (pub: LocalTrackPublication) => {
      if (pub.source === Track.Source.ScreenShare) endSharing();
    };
    localParticipant.on(ParticipantEvent.LocalTrackUnpublished, onUnpublished);
    return () => {
      localParticipant.off(ParticipantEvent.LocalTrackUnpublished, onUnpublished);
      endSharing();
    };
  }, [localParticipant, endSharing]);

  useEffect(() => {
    const offError = window.myscreen.audio.onError((message) =>
      setScreenShareError(`O ${SYSTEM_SOUND} falhou e está tentando de novo: ${message}`),
    );
    const offPause = window.myscreen.room.onAudioPauseChanged(setAudioPaused);
    return () => {
      offError();
      offPause();
    };
  }, []);

  // O token do LiveKit expira; sem trocar o token da engine, o SFU derruba a
  // sala na renovação seguinte mesmo com tudo saudável.
  useEffect(() => {
    const engine = (room as unknown as { engine?: { token: string } }).engine;
    if (engine) engine.token = token;
  }, [room, token]);

  useEffect(() => {
    function onQuality(quality: ConnectionQuality, participant: Participant) {
      // Segue a rede: aparece com ela ruim e some sozinho quando melhora.
      if (participant.isLocal) {
        setUnstableConnection(quality === ConnectionQuality.Poor || quality === ConnectionQuality.Lost);
      }
    }
    function onAudioPlayback(playing: boolean) {
      setAudioBlocked(!playing);
    }
    function onDevices() {
      void loadDevices();
    }
    // Vídeo novo nasce sem pedido de qualidade: recebe o que os quadros já pediram.
    function askQuality(publication: RemoteTrackPublication, participant: RemoteParticipant) {
      if (publication.kind === Track.Kind.Video) demand.refresh(`${participant.identity}:${publication.source}`);
    }
    function onSubscribed(track: RemoteTrack, publication: RemoteTrackPublication, participant: RemoteParticipant) {
      askQuality(publication, participant);
      applySavedVolume(track, publication.source, participant);
    }

    room
      .on(RoomEvent.ConnectionQualityChanged, onQuality)
      .on(RoomEvent.AudioPlaybackStatusChanged, onAudioPlayback)
      .on(RoomEvent.MediaDevicesChanged, onDevices)
      .on(RoomEvent.TrackSubscribed, onSubscribed)
      .on(RoomEvent.TrackPublished, askQuality);

    return () => {
      room
        .off(RoomEvent.ConnectionQualityChanged, onQuality)
        .off(RoomEvent.AudioPlaybackStatusChanged, onAudioPlayback)
        .off(RoomEvent.MediaDevicesChanged, onDevices)
        .off(RoomEvent.TrackSubscribed, onSubscribed)
        .off(RoomEvent.TrackPublished, askQuality);
    };
  }, [room, loadDevices, demand]);

  const toggleMic = useCallback(async () => {
    const current = settingsRef.current;
    const next = !localParticipant.isMicrophoneEnabled;
    try {
      await localParticipant.setMicrophoneEnabled(next, {
        deviceId: current.audioInputId,
        echoCancellation: current.echoCancellation,
        noiseSuppression: current.noiseSuppression,
        autoGainControl: current.autoGainControl,
      });
      writeMediaPrefs({ audioEnabled: next });
      onMediaChangeRef.current?.({ audioEnabled: next });
    } catch (error) {
      console.error("Erro ao alternar microfone:", error);
      throw new Error(mediaFailure(error, "microfone"));
    }
  }, [localParticipant]);

  const toggleCam = useCallback(async () => {
    const next = !localParticipant.isCameraEnabled;
    try {
      await localParticipant.setCameraEnabled(next, {
        deviceId: settingsRef.current.videoInputId,
      });
      writeMediaPrefs({ videoEnabled: next });
      onMediaChangeRef.current?.({ videoEnabled: next });
    } catch (error) {
      console.error("Erro ao alternar câmera:", error);
      throw new Error(mediaFailure(error, "câmera"));
    }
  }, [localParticipant]);

  const stopScreenShare = useCallback(async () => {
    endSharing();
    try {
      await localParticipant.setScreenShareEnabled(false);
    } catch (error) {
      console.error("Erro ao parar a tela:", error);
    }
  }, [localParticipant, endSharing]);

  /** Abre o som do PC pelo módulo nativo e publica como ScreenShareAudio. */
  const openNativeAudio = useCallback(
    async (nextAudio: SystemAudioPrefs, source: CaptureSource, hideSelf: boolean, trackSid: string | null) => {
      const mode: SystemAudioMode = { kind: "system-except-self", alsoExcludeDiscord: nextAudio.excludeDiscord };
      try {
        const handle = await platform.openSystemAudio(
          mode,
          { normalize: nextAudio.normalize, gainPct: nextAudio.gainPct },
          (lostMessage) => {
            systemAudioRef.current = null;
            setSystemAudioActive(false);
            const pub = localParticipant.getTrackPublication(Track.Source.ScreenShareAudio);
            if (pub?.track) void localParticipant.unpublishTrack(pub.track);
            setScreenShareError(lostMessage);
          },
        );
        systemAudioRef.current = handle;
        await localParticipant.publishTrack(handle.track, {
          source: Track.Source.ScreenShareAudio,
          name: "screen_share_audio",
          audioPreset: AudioPresets.musicHighQualityStereo,
          forceStereo: true,
          dtx: false,
          red: false,
        });
        setSystemAudioActive(true);
        window.myscreen.room.setSharing({
          active: true,
          kind: source.kind,
          sourceName: source.name,
          displayId: source.displayId,
          trackSid,
          hideSelf,
          hasSystemAudio: true,
        });
      } catch (error) {
        console.error("Erro ao abrir o som do PC:", error);
        stopSystemAudio();
        setScreenShareError(`Não foi possível abrir o ${SYSTEM_SOUND} (${getErrorMessage(error)}). A tela está no ar sem ele.`);
      }
    },
    [platform, localParticipant, stopSystemAudio],
  );

  /**
   * Troca a fonte com a tela no ar, sem despublicar: a trilha nova entra no
   * lugar da antiga na mesma publicação. Quem assiste não perde o quadro, a
   * gravação e o controle remoto seguem (o controle passa a mirar o monitor
   * novo). Devolve false se não havia tela no ar para trocar.
   */
  const switchLive = useCallback(
    async (
      next: CaptureSettings,
      source: CaptureSource,
      audio?: { next: SystemAudioPrefs; previous: SystemAudioPrefs },
    ): Promise<boolean> => {
      const publication = localParticipant.getTrackPublication(Track.Source.ScreenShare);
      const track = publication?.track;
      if (!(track instanceof LocalVideoTrack)) return false;

      const fps = Number(next.frameRate);
      const { width, height } = RESOLUTION[next.resolution];
      const fresh = await captureScreenTrack(platform, source.id, width, height, fps);
      const degradation = degradationFor(next.content);
      fresh.contentHint = next.content === "text" ? "detail" : "motion";
      const encoding = { maxBitrate: screenBitrate(next.resolution, fps), maxFramerate: fps, priority: "high" as const };
      // O LiveKit recalcula a codificação a partir destas opções ao trocar a trilha.
      const internal = track as unknown as { publishOptions?: TrackPublishOptions };
      if (internal.publishOptions) {
        internal.publishOptions.screenShareEncoding = encoding;
        internal.publishOptions.screenShareSimulcastLayers = [screenLowPreset(next.resolution)];
        internal.publishOptions.degradationPreference = degradation;
      }
      try {
        await track.replaceTrack(fresh, { userProvidedTrack: false });
      } catch (error) {
        fresh.stop();
        throw error;
      }
      await applySenderEncoding(track.sender, encoding, SCREEN_LOW_LAYER[next.resolution], degradation);

      const hasAudio = systemAudioRef.current !== null;
      const trackSid = publication?.trackSid ?? null;
      window.myscreen.room.setSharing({
        active: true,
        kind: source.kind,
        sourceName: source.name,
        displayId: source.displayId,
        trackSid,
        hideSelf: next.hideSelf,
        hasSystemAudio: hasAudio,
      });
      setHostShare({ kind: source.kind, display: source.detail ? source.detail.replace(/\s*×\s*/, "x") : null });
      setSharedSource(source);
      setScreenShareError(null);

      // "Ignorar o Discord" mudou no seletor: o som nativo reabre com o filtro novo.
      if (audio && hasAudio && audio.next.excludeDiscord !== audio.previous.excludeDiscord) {
        stopSystemAudio();
        await openNativeAudio(audio.next, source, next.hideSelf, trackSid);
      }
      return true;
    },
    [platform, localParticipant, stopSystemAudio, openNativeAudio],
  );

  /**
   * Compartilha a fonte escolhida no seletor do app. O vídeo sai do
   * `getDisplayMedia` (que o processo principal resolve para a fonte
   * escolhida); o som do PC sai do módulo nativo, publicado à parte como
   * ScreenShareAudio. Sem nativo, o plano B é o loopback do Chromium.
   */
  const startScreenShare = useCallback(
    async (next: CaptureSettings, source: CaptureSource, nextAudio: SystemAudioPrefs) => {
      const previousAudio = audioPrefsRef.current;
      writeCapture(next);
      writeSystemAudio(nextAudio);
      setCapture(next);
      setAudioPrefs(nextAudio);
      const merged: MediaSettings = {
        ...settingsRef.current,
        screenFps: Number(next.frameRate),
        screenResolution: next.resolution,
        screenContentType: next.content === "text" ? "detail" : "motion",
        systemAudio: true,
      };
      settingsRef.current = merged;
      setSettings(merged);

      // Tela já no ar: troca a fonte sem parar a transmissão. Só se a troca
      // não for possível (trilha sumiu) é que para e começa de novo.
      if (localParticipant.isScreenShareEnabled) {
        if (switchingRef.current) return;
        switchingRef.current = true;
        setSwitching(true);
        try {
          if (await switchLive(next, source, { next: nextAudio, previous: previousAudio })) return;
        } catch (error) {
          console.error("Erro ao trocar a tela no ar:", error);
          setScreenShareError(`Não foi possível trocar a tela: ${getErrorMessage(error)}. A anterior continua no ar.`);
          return;
        } finally {
          switchingRef.current = false;
          setSwitching(false);
        }
        await stopScreenShare();
      }

      const native = audioCaps?.native === true;
      // O som vai sempre completo: o sistema inteiro, menos o MyScreen.
      const loopback = !native;

      const { width, height } = RESOLUTION[merged.screenResolution];
      const contentHint = merged.screenContentType === "detail" ? "detail" : "motion";
      const codec = chooseScreenCodec("auto", await probeEncoders(width, height, merged.screenFps));
      const publishOptions: TrackPublishOptions = {
        screenShareEncoding: {
          maxBitrate: screenBitrate(merged.screenResolution, merged.screenFps),
          maxFramerate: merged.screenFps,
          priority: "high",
        },
        videoCodec: codec.codec,
        // AV1/VP9: uma camada espacial (a tela inteira, sempre) e três
        // temporais, para o SFU baixar a taxa de quem tem rede fraca sem
        // tirar a nitidez. Quem não decodifica recebe o codec reserva.
        ...(isSvcCodec(codec.codec)
          ? { scalabilityMode: "L1T3" as const, backupCodec: { codec: codec.backup ?? "vp8" } }
          : { backupCodec: false }),
        // H.264/VP8: a tela inteira e uma camada leve, para quem tem internet
        // fraca (ou só vê a miniatura) não travar tentando receber a inteira.
        simulcast: !isSvcCodec(codec.codec),
        screenShareSimulcastLayers: [screenLowPreset(merged.screenResolution)],
        // Texto precisa de nitidez (cai a taxa); vídeo e jogo, de fluidez.
        degradationPreference: degradationFor(next.content),
      };
      const captureOptions = (withAudio: boolean): ScreenShareCaptureOptions => ({
        // Som do sistema CRU: sem AEC, supressão ou AGC, que apagariam música e jogo.
        audio: withAudio ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false,
        systemAudio: withAudio ? "include" : "exclude",
        suppressLocalAudioPlayback: false,
        contentHint,
        resolution: { width, height, frameRate: merged.screenFps },
      });

      try {
        await platform.selectCaptureSource(source.id, { loopbackAudio: loopback });
        await localParticipant.setScreenShareEnabled(true, captureOptions(loopback), publishOptions);
        setScreenShareError(null);
      } catch (error) {
        const name = getErrorName(error) ?? (error instanceof Error ? error.name : "Erro");
        const message = getErrorMessage(error);
        console.error("Erro ao compartilhar tela:", error);
        if (name === "AbortError" || (name === "NotAllowedError" && !/system/i.test(message))) return;
        // O plano B do som falhou: a tela ainda pode ir sem ele.
        if (loopback) {
          try {
            await platform.selectCaptureSource(source.id, { loopbackAudio: false });
            await localParticipant.setScreenShareEnabled(true, captureOptions(false), publishOptions);
            setScreenShareError(`O som do PC não pôde ser capturado (${name}). A tela está indo só com vídeo.`);
          } catch (fallbackError) {
            setScreenShareError(`Não foi possível compartilhar a tela: ${getErrorMessage(fallbackError)}`);
            return;
          }
        } else {
          setScreenShareError(`Não foi possível compartilhar a tela (${name}): ${message}`);
          return;
        }
      }

      const trackSid = localParticipant.getTrackPublication(Track.Source.ScreenShare)?.trackSid ?? null;
      window.myscreen.room.setSharing({
        active: true,
        kind: source.kind,
        sourceName: source.name,
        displayId: source.displayId,
        trackSid,
        hideSelf: next.hideSelf,
        hasSystemAudio: false,
      });
      setHostShare({ kind: source.kind, display: source.detail ? source.detail.replace(/\s*×\s*/, "x") : null });
      setSharedSource(source);

      if (native) {
        await openNativeAudio(nextAudio, source, next.hideSelf, trackSid);
      } else if (loopback) {
        if (localParticipant.getTrackPublication(Track.Source.ScreenShareAudio)) {
          setScreenShareError(
            "O som do PC está indo pelo captador do Chromium, que também pega a voz da chamada. Use fone de ouvido para não fazer eco.",
          );
        }
      }
    },
    [platform, localParticipant, audioCaps, stopScreenShare, openNativeAudio, switchLive],
  );

  /* --- Monitores com a tela no ar ------------------------------------------
     A lista é leve (sem miniaturas) e se atualiza sozinha: monitor ligado ou
     desligado aparece para quem compartilha e para quem assiste. */
  const refreshScreens = useCallback(async () => {
    try {
      setScreens(await platform.listScreens());
    } catch (error) {
      console.error("Falha ao listar os monitores:", error);
    }
  }, [platform]);
  useEffect(() => {
    if (!isScreenSharing) {
      setScreens([]);
      return;
    }
    void refreshScreens();
    const id = setInterval(() => void refreshScreens(), SCREENS_REFRESH_MS);
    return () => clearInterval(id);
  }, [isScreenSharing, refreshScreens]);

  /** Troca para outro monitor com a qualidade atual (doca ou pedido de quem assiste). */
  const switchToScreen = useCallback(
    async (key: string) => {
      if (switchingRef.current) return;
      switchingRef.current = true;
      setSwitching(true);
      try {
        const list = await platform.listScreens();
        setScreens(list);
        const source = list.find((s) => screenKey(s) === key);
        if (!source) return;
        const next = { ...captureRef.current, lastSourceId: source.id };
        if (await switchLive(next, source)) {
          writeCapture(next);
          setCapture(next);
        }
      } catch (error) {
        console.error("Erro ao trocar de monitor:", error);
        setScreenShareError(`Não foi possível trocar de tela: ${getErrorMessage(error)}. A anterior continua no ar.`);
      } finally {
        switchingRef.current = false;
        setSwitching(false);
      }
    },
    [platform, switchLive],
  );

  const toggleScreenLock = useCallback((key: string) => {
    setOpenScreens((current) => {
      const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
      writeOpenScreens(next);
      return next;
    });
  }, []);

  // O que quem assiste vê: os monitores, o que está no ar e quais estão travados.
  const shareInfo = useMemo((): ShareScreensInfo | null => {
    if (!isScreenSharing || sharedSource?.kind !== "screen") return null;
    const current = screenKey(sharedSource);
    const list = screens.some((s) => screenKey(s) === current) ? screens : [sharedSource, ...screens];
    return {
      current,
      screens: list.map((s) => ({
        key: screenKey(s),
        name: s.name,
        detail: s.detail,
        locked: !openScreens.includes(screenKey(s)),
      })),
    };
  }, [isScreenSharing, sharedSource, screens, openScreens]);
  const shareInfoRef = useRef(shareInfo);
  shareInfoRef.current = shareInfo;

  // Com um monitor só não há o que trocar: o atributo fica vazio.
  const shareAttr = shareInfo && shareInfo.screens.length > 1 ? encodeShareScreens(shareInfo) : "";
  const publishedShareAttr = useRef("");
  useEffect(() => {
    if (publishedShareAttr.current === shareAttr) return;
    if (connectionState !== ConnectionState.Connected) return;
    publishedShareAttr.current = shareAttr;
    room.localParticipant.setAttributes({ [ATTR_SHARE_SCREENS]: shareAttr }).catch((error: unknown) => {
      publishedShareAttr.current = "";
      console.error("Falha ao anunciar os monitores:", error);
    });
  }, [room, shareAttr, connectionState]);

  // Pedido de quem assiste: só monitor existente, destravado e diferente do atual.
  const switchToScreenRef = useRef(switchToScreen);
  switchToScreenRef.current = switchToScreen;
  useEffect(() => {
    let lastAt = 0;
    const onData = (payload: Uint8Array, participant?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      if (topic !== TOPIC_SHARE_SWITCH || !participant) return;
      const key = parseSwitchRequest(payload);
      if (!key || !canSwitchTo(shareInfoRef.current, key)) return;
      const now = Date.now();
      if (now - lastAt < SWITCH_MIN_INTERVAL_MS) return;
      lastAt = now;
      void switchToScreenRef.current(key);
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
    };
  }, [room]);

  const requestScreen = useCallback(
    (participant: Participant, key: string) => {
      room.localParticipant
        .publishData(encodeSwitchRequest(key), {
          reliable: true,
          topic: TOPIC_SHARE_SWITCH,
          destinationIdentities: [participant.identity],
        })
        .catch((error: unknown) => setControlError(`Não foi possível pedir a troca de tela: ${getErrorMessage(error)}`));
    },
    [room],
  );

  const resumeAudioPlayback = useCallback(async () => {
    try {
      await room.startAudio();
      setAudioBlocked(false);
    } catch (error) {
      console.error("Não foi possível retomar o áudio:", error);
    }
  }, [room]);

  /**
   * Aplica um patch nos ajustes de mídia, ou não aplica nada: cada grupo volta
   * atrás sozinho se o Chromium recusar.
   */
  const applyMediaSettings = useCallback(
    async (patch: Partial<MediaSettings>) => {
      const previous = settingsRef.current;
      const next = { ...previous, ...patch };
      const rollback = () => {
        settingsRef.current = previous;
        setSettings(previous);
      };

      const touchesProcessors =
        patch.echoCancellation !== undefined ||
        patch.noiseSuppression !== undefined ||
        patch.autoGainControl !== undefined;

      // `applyConstraints` e NÃO `restartTrack`, que perde o `deviceId`.
      if (touchesProcessors) {
        const track = localParticipant.getTrackPublication(Track.Source.Microphone)?.track;
        if (track instanceof LocalAudioTrack) {
          try {
            await track.applyConstraints({
              echoCancellation: next.echoCancellation,
              noiseSuppression: next.noiseSuppression,
              autoGainControl: next.autoGainControl,
            });
          } catch (error) {
            console.error("Erro ao aplicar aprimoramentos de microfone:", error);
            rollback();
            return;
          }
        }
      }

      if (patch.audioInputId !== undefined || "audioInputId" in patch) {
        try {
          const switched = await room.switchActiveDevice("audioinput", patch.audioInputId ?? "default");
          if (!switched) throw new Error("O microfone selecionado foi recusado.");
        } catch (error) {
          console.error("Erro ao trocar o microfone:", error);
          rollback();
          return;
        }
      }
      if (patch.videoInputId !== undefined || "videoInputId" in patch) {
        try {
          const switched = await room.switchActiveDevice("videoinput", patch.videoInputId ?? "default");
          if (!switched) throw new Error("A câmera selecionada foi recusada.");
        } catch (error) {
          console.error("Erro ao trocar a câmera:", error);
          rollback();
          return;
        }
      }
      if (patch.audioOutputId !== undefined || "audioOutputId" in patch) {
        const wanted = normalizeAudioOutputPref(patch.audioOutputId);
        next.audioOutputId = wanted || undefined;
        if (supportsAudioOutputChange()) {
          try {
            const outputs = await enumerateAudioOutputs();
            const target = resolveAudioOutputTarget(wanted, outputs, nativeDefaultOutputHintRef.current);
            await applyRoomAudioOutput(room, target);
            syncCallSoundsSink(target);
          } catch (error) {
            console.error("Erro ao trocar a saída de áudio:", error);
            setControlError("Não foi possível trocar o alto-falante agora. Confira se o dispositivo está ligado.");
            rollback();
            return;
          }
        }
      }

      settingsRef.current = next;
      setSettings(next);
      writeMediaPrefs({
        echoCancellation: next.echoCancellation,
        noiseSuppression: next.noiseSuppression,
        autoGainControl: next.autoGainControl,
        audioInputId: next.audioInputId ?? "",
        videoInputId: next.videoInputId ?? "",
        audioOutputId: next.audioOutputId ?? "",
      });
      onMediaChangeRef.current?.({
        audioDeviceId: next.audioInputId || undefined,
        videoDeviceId: next.videoInputId || undefined,
        audioOutputId: next.audioOutputId || undefined,
      });
    },
    [localParticipant, room],
  );

  /** Frontal ↔ traseira: a primeira câmera que olha para o outro lado. */
  const flipCamera = useCallback(() => {
    const now = localParticipant.getTrackPublication(Track.Source.Camera)?.track?.mediaStreamTrack.getSettings();
    const back = now?.facingMode === "environment";
    const next =
      devices.videoInputs.find((d) => (back ? /front/i : /back/i).test(d.label)) ??
      devices.videoInputs.find((d) => d.deviceId !== now?.deviceId);
    if (next) void applyMediaSettings({ videoInputId: next.deviceId });
  }, [localParticipant, devices.videoInputs, applyMediaSettings]);

  const handleLeave = useCallback(() => {
    endSharing();
    void room.disconnect();
    onLeave();
  }, [room, onLeave, endSharing]);

  /* --- Tela cheia --------------------------------------------------------- */
  const shellRef = useRef<HTMLDivElement>(null);
  const [fullscreenEl, setFullscreenEl] = useState<Element | null>(null);
  const [canFullscreen, setCanFullscreen] = useState(false);

  useEffect(() => {
    setCanFullscreen(Boolean(document.fullscreenEnabled));
    const onChange = () => setFullscreenEl(document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFullscreen = useCallback((element: Element | null) => {
    if (!element) return;
    if (document.fullscreenElement === element) {
      void document.exitFullscreen();
      return;
    }
    void element.requestFullscreen().catch((error: unknown) => {
      console.error("Tela cheia recusada:", error);
    });
  }, []);

  /** Um erro de microfone/câmera vira aviso na régua, nunca promessa rejeitada solta. */
  const guard = useCallback(
    (action: () => Promise<void>) => () => {
      action().catch((error: unknown) => setControlError(getErrorMessage(error)));
    },
    [],
  );

  /* --- Integração com o Windows -------------------------------------------
     A bandeja, os botões da miniatura e os atalhos globais seguem o estado
     da sala; o que eles pedem chega aqui. */
  useEffect(() => {
    window.myscreen.room.setState({ inRoom: true, micOn: isMicOn, camOn: isCamOn, sharing: isScreenSharing });
  }, [isMicOn, isCamOn, isScreenSharing]);
  useEffect(
    () => () => window.myscreen.room.setState({ inRoom: false, micOn: false, camOn: false, sharing: false }),
    [],
  );

  const actionsRef = useRef({ toggleMic, toggleCam, stopScreenShare, handleLeave, guard });
  actionsRef.current = { toggleMic, toggleCam, stopScreenShare, handleLeave, guard };
  useEffect(() => {
    const offShortcut = window.myscreen.room.onShortcut((action) => {
      const a = actionsRef.current;
      if (action === "mic") a.guard(a.toggleMic)();
      else if (action === "cam") a.guard(a.toggleCam)();
      else if (action === "stop-share") void a.stopScreenShare();
    });
    const offLeave = window.myscreen.room.onLeaveRequest(() => actionsRef.current.handleLeave());
    const offStop = window.myscreen.room.onStopShareRequest(() => void actionsRef.current.stopScreenShare());
    return () => {
      offShortcut();
      offLeave();
      offStop();
    };
  }, []);

  /* --- Composição do palco ----------------------------------------------- */
  const allTiles: TrackReferenceOrPlaceholder[] = [...screenShareRefs, ...cameraTiles];
  const pinnedTiles = pinned
    .map((key) => allTiles.find((t) => tileKey(t) === key))
    .filter((t): t is TrackReferenceOrPlaceholder => t !== undefined);
  // Transmissão de que saí não toma o destaque sozinha; fica na faixa, com "Voltar".
  const isLeftShare = (t: TrackReferenceOrPlaceholder) =>
    t.source === Track.Source.ScreenShare && !t.participant.isLocal && leftShares.left.has(t.participant.identity);
  // No celular a própria tela não toma o destaque: seria um espelho dentro do outro.
  const autoFocus = screenShareRefs.find((t) => !isLeftShare(t) && !(MOBILE && t.participant.isLocal));
  const focusTiles = pinnedTiles.length > 0 ? pinnedTiles : autoFocus ? [autoFocus] : [];
  // Sem destaque, as transmissões deixadas entram na grade junto das câmeras.
  const gridTiles = [...screenShareRefs.filter(isLeftShare), ...cameraTiles];
  const focusKeys = focusTiles.map(tileKey);
  const focus = focusTiles[0];

  /* Destaque ou grade, como no Discord: o destaque ocupa a chamada inteira;
     um clique nele mostra todos em grade, e um clique num quadro da grade o
     põe em destaque. Tela nova no ar volta ao destaque sozinha. */
  const [view, setView] = useState<"focus" | "grid">("focus");
  const autoFocusKey = autoFocus ? tileKey(autoFocus) : null;
  useEffect(() => {
    if (autoFocusKey) setView("focus");
  }, [autoFocusKey]);
  const showFocus = view === "focus" && focus !== undefined;

  /* Altura da chamada: a divisória entre a chamada e o chat arrasta (e as
     setas do teclado mexem nela). Fica guardada para a próxima sala. */
  const [wantedH, setCallH] = useState(readCallHeight);
  const [viewport, setViewport] = useState({ w: window.innerWidth, h: window.innerHeight });
  const clampCallH = useCallback(
    (h: number) => Math.round(Math.max(CALL_MIN_H, Math.min(viewport.h - 48 - CHAT_MIN_H, h))),
    [viewport.h],
  );
  // A altura escolhida fica guardada: a janela (ou o teclado do celular) aperta só o que se vê.
  const callH = clampCallH(wantedH);
  /* Celular deitado: não há altura para os dois. A chamada toma a tela e o chat
     abre ao lado, pelo botão dele. */
  const short = MOBILE && viewport.w > viewport.h && viewport.w * 0.62 > viewport.h - 48;
  const [sideChat, setSideChat] = useState(false);
  const seenChat = useRef(chatCount);
  if (sideChat || !short) seenChat.current = chatCount;
  const unseenChat = chatCount - seenChat.current;
  const dragRef = useRef<{ y: number; h: number } | null>(null);
  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  useEffect(
    () =>
      window.myscreen.mobile?.onBack(() => {
        if (!sideChat || !short) return false;
        setSideChat(false);
        return true;
      }),
    [sideChat, short],
  );
  useEffect(() => {
    const t = setTimeout(() => writeCallHeight(wantedH), 300);
    return () => clearTimeout(t);
  }, [wantedH]);

  /* Os controles da chamada só aparecem com o mouse mexendo sobre ela; parado
     um instante (ou fora dela), somem. Com um menu deles aberto, ou o mouse em
     cima deles, ficam. */
  const [awake, setAwake] = useState(true);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const overDock = useRef(false);
  const sleepSoon = useCallback(() => {
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => {
      if (!overDock.current) setAwake(false);
    }, CONTROLS_IDLE_MS);
  }, []);
  const wake = useCallback(() => {
    setAwake(true);
    sleepSoon();
  }, [sleepSoon]);
  // Controlando pelo toque, cada toque é do outro lado: a doca só vem quando pedida.
  const touchControlling = MOBILE && remoteViewer.state.phase === "active";
  useEffect(() => {
    if (touchControlling) setAwake(false);
  }, [touchControlling]);
  /* Controlando pelo mouse, ele anda pela tela do outro o tempo todo: a doca
     abrindo a cada movimento taparia justo o que se quer clicar. Microfone e
     câmera vão para a barra de título (ou a aba do topo, em tela cheia), e a
     doca só abre quando pedida lá. */
  const mouseControlling = !MOBILE && remoteViewer.state.phase === "active";
  const [dockAsked, setDockAsked] = useState(false);
  useEffect(() => {
    if (!mouseControlling) setDockAsked(false);
  }, [mouseControlling]);
  const dockVisible = mouseControlling ? dockAsked : awake;
  useEffect(() => {
    sleepSoon();
    return () => clearTimeout(idleTimer.current);
  }, [sleepSoon]);

  const togglePin = useCallback((key: string) => {
    setPinned((current) => (current.includes(key) ? current.filter((k) => k !== key) : [key]));
    setView("focus");
  }, []);

  const focusKeysJoined = focusKeys.join("|");
  const addSideBySide = useCallback(
    (key: string) => {
      const base = focusKeysJoined ? focusKeysJoined.split("|") : [];
      setPinned(base.includes(key) ? base : [...base, key]);
      setView("focus");
    },
    [focusKeysJoined],
  );

  /* --- Miniaturas e arrastar quadros --------------------------------------
     No destaque (e na tela cheia da chamada), quem não está nele fica em
     miniatura num canto. Segurar e arrastar: uma miniatura solta no meio vai
     para o destaque; solta num canto, leva as miniaturas para lá. O destaque
     arrastado até um canto vira miniatura, e outro quadro assume o meio. */
  const [miniCorner, setMiniCornerState] = useState<Corner>(readMiniCorner);
  const [miniHidden, setMiniHiddenState] = useState(readMiniHidden);
  const setMiniCorner = useCallback((corner: Corner) => {
    setMiniCornerState(corner);
    writeMiniCorner(corner);
  }, []);
  const setMiniHidden = useCallback((hidden: boolean) => {
    setMiniHiddenState(hidden);
    writeMiniHidden(hidden);
  }, []);
  const miniTiles = showFocus ? allTiles.filter((t) => !focusKeys.includes(tileKey(t))) : [];

  const stageRef = useRef<HTMLDivElement>(null);
  const [stageBox, setStageBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setStageBox({ w: width, h: height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const showMiniDock = miniTiles.length > 0 && !touchControlling;
  const dockSideW = showMiniDock && !miniHidden ? miniDockWidth(stageBox.w) : 0;
  const dockLeftW = dockSideW > 0 && miniCorner.endsWith("left") ? dockSideW : 0;
  const dockRightW = dockSideW > 0 && miniCorner.endsWith("right") ? dockSideW : 0;
  const stageAvoid: Corner | null = showMiniDock && dockSideW === 0 ? miniCorner : null;

  const [drag, setDrag] = useState<StageDrag | null>(null);
  const dragCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => dragCleanup.current?.(), []);

  /** O que soltar faz; lê o estado da hora, não o de quando o arrasto começou. */
  const dropRef = useRef<(kind: StageDrag["kind"], key: string | null, target: DropTarget) => void>(() => {});
  dropRef.current = (kind, key, target) => {
    if (target === "center") {
      if (kind === "mini" && key) {
        setPinned([key]);
        setView("focus");
      }
      return;
    }
    setMiniCorner(target);
    setMiniHidden(false);
    if (kind !== "stage" || !key) return;
    const rest = focusKeys.filter((k) => k !== key);
    if (rest.length > 0) {
      setPinned(rest);
      return;
    }
    // O meio não fica vazio: entra outra tela no ar, ou a primeira câmera.
    const others = allTiles.filter((t) => tileKey(t) !== key);
    const next = others.find((t) => t.source === Track.Source.ScreenShare && !isLeftShare(t)) ?? others[0];
    if (next) setPinned([tileKey(next)]);
  };

  const beginDrag = useCallback((kind: StageDrag["kind"], key: string | null, x: number, y: number) => {
    const stage = stageRef.current;
    if (!stage) return;
    dragCleanup.current?.();
    const tile = key ? tilesRef.current.find((t) => tileKey(t) === key) : undefined;
    const allowCenter = kind !== "group";
    const locate = (cx: number, cy: number) => {
      const r = stage.getBoundingClientRect();
      const px = cx - r.left;
      const py = cy - r.top;
      return { x: px, y: py, target: dropTarget(px, py, r.width, r.height, allowCenter) };
    };
    let last = locate(x, y);
    setDrag({
      kind,
      key,
      label: tile ? trackLabel(tile) : "Miniaturas",
      isScreen: tile?.source === Track.Source.ScreenShare,
      ...last,
    });
    const userSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";

    const move = (event: PointerEvent) => {
      last = locate(event.clientX, event.clientY);
      setDrag((d) => (d ? { ...d, ...last } : d));
    };
    const end = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", cancel);
      document.body.style.userSelect = userSelect;
      dragCleanup.current = null;
      setDrag(null);
      if (commit) dropRef.current(kind, key, last.target);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      end(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", cancel);
    dragCleanup.current = cancel;
  }, []);

  const canDragTiles = showFocus && allTiles.length > 1;
  const onDragTile = useCallback(
    (kind: "stage" | "mini", key: string, x: number, y: number) => beginDrag(kind, key, x, y),
    [beginDrag],
  );

  /* --- Janelas separadas e flutuantes -------------------------------------
     `window.open("")` vira uma BrowserWindow com moldura nativa (o processo
     principal acrescenta "Sempre no topo" e "Mover para o monitor" no botão
     direito). A flutuante é a mesma coisa sem moldura e sempre no topo: uma
     por quadro, quantas a pessoa quiser. O vídeo usa a MESMA trilha já
     recebida, sem nova assinatura, e não depende do <video> do quadro: o
     quadro pode trocar de lugar (grade, destaque, faixa) sem a janela apagar —
     era isso que deixava preto o PiP do Chromium. */
  const popouts = useRef(new Map<string, Popout>());
  const tilesRef = useRef(allTiles);
  tilesRef.current = allTiles;

  /** Reata a janela à trilha atual; se a trilha recebida morreu, assina de novo. */
  const reloadPopout = useCallback((key: string) => {
    const popout = popouts.current.get(key);
    if (!popout || popout.win.closed) return;
    const publication = tilesRef.current.find((t) => tileKey(t) === popout.tileKey)?.publication;
    const track = publication?.track?.mediaStreamTrack;
    if (track) {
      popout.track = track;
      popout.video.srcObject = new MediaStream([track]);
      void popout.video.play().catch(() => {});
    }
    if (publication instanceof RemoteTrackPublication && (!track || track.readyState === "ended")) {
      publication.setSubscribed(false);
      setTimeout(() => publication.setSubscribed(true), 300);
    }
  }, []);

  const openPopout = useCallback(
    (trackRef: TrackReferenceOrPlaceholder, label: string, floating = false) => {
      const tKey = tileKey(trackRef);
      const key = floating ? `float:${tKey}` : tKey;
      const existing = popouts.current.get(key);
      if (existing && !existing.win.closed) {
        existing.win.focus();
        return;
      }
      const track = trackRef.publication?.track?.mediaStreamTrack;
      if (!track) {
        setControlError("Este quadro ainda não tem vídeo para abrir em outra janela.");
        return;
      }
      const isScreen = trackRef.source === Track.Source.ScreenShare;
      const size = floating
        ? isScreen
          ? "width=560,height=315"
          : "width=400,height=225"
        : isScreen
          ? "width=1280,height=720"
          : "width=640,height=360";
      const win = window.open(
        "",
        `${floating ? FLOAT_WINDOW_PREFIX : "myscreen-"}${tKey.replace(/[^a-z0-9]/gi, "-")}`,
        `popup,${size}`,
      );
      if (!win) {
        setControlError("Não foi possível abrir a nova janela.");
        return;
      }
      const video = mountPopout(win, label, trackRef.participant.isLocal && !isScreen, {
        floating,
        onReload: () => reloadPopout(key),
      });
      video.srcObject = new MediaStream([track]);
      popouts.current.set(key, { win, video, track, tileKey: tKey });
      demand.set(tKey, `popout:${key}`, "high");
      win.addEventListener("pagehide", () => demand.set(tKey, `popout:${key}`, null));
    },
    [reloadPopout, demand],
  );

  useEffect(() => {
    for (const [key, popout] of popouts.current) {
      const tile = allTiles.find((t) => tileKey(t) === popout.tileKey);
      const track = tile?.publication?.track?.mediaStreamTrack;
      // Saí da transmissão: a janela dela fecha junto.
      if (popout.win.closed || !tile || isLeftShare(tile)) {
        if (!popout.win.closed) popout.win.close();
        popouts.current.delete(key);
        demand.set(popout.tileKey, `popout:${key}`, null);
        continue;
      }
      demand.set(popout.tileKey, `popout:${key}`, "high");
      if (track && track !== popout.track) {
        popout.video.srcObject = new MediaStream([track]);
        popout.track = track;
      }
    }
  });

  useEffect(() => {
    const map = popouts.current;
    const closeAll = () => {
      for (const { win } of map.values()) if (!win.closed) win.close();
      map.clear();
    };
    window.addEventListener("pagehide", closeAll);
    return () => {
      window.removeEventListener("pagehide", closeAll);
      closeAll();
    };
  }, []);

  const participants = useParticipants({ updateOnlyOn: ROOM_UPDATES });
  const participantCount = participants.length;

  // Cada câmera e cada tela publicada na sala, de qualquer pessoa.
  const recordOptions: RecordOption[] = participants.flatMap((p) => {
    const person = p.name || p.identity || (p.isLocal ? "Você" : "Participante");
    const out: RecordOption[] = [];
    const cam = p.getTrackPublication(Track.Source.Camera);
    if (cam) {
      out.push({
        identity: p.identity,
        source: Track.Source.Camera,
        label: `Câmera de ${person}`,
        person,
        isLocal: p.isLocal,
        live: !cam.isMuted && Boolean(cam.track),
      });
    }
    const screen = p.getTrackPublication(Track.Source.ScreenShare);
    if (screen) {
      out.push({
        identity: p.identity,
        source: Track.Source.ScreenShare,
        label: `Tela de ${person}`,
        person,
        isLocal: p.isLocal,
        live: !screen.isMuted && Boolean(screen.track),
      });
    }
    return out;
  });
  const roomLabel = room.name || roomId;

  const reconnecting =
    connectionState === ConnectionState.Reconnecting || connectionState === ConnectionState.SignalReconnecting;

  // Só trilhas com mídia de verdade: câmera desligada não tem o que medir.
  const statsOptions = [...screenShareRefs, ...cameraRefs].filter((t) => t.publication?.track);
  const statsTrack =
    statsOptions.find((t) => tileKey(t) === statsKey) ??
    (focus && isTrackReference(focus) ? focus : undefined) ??
    screenShareRefs[0] ??
    cameraRefs[0];

  const notices = [
    screenShareError ? { key: "screen", text: screenShareError, dismiss: () => setScreenShareError(null) } : null,
    controlError ? { key: "control", text: controlError, dismiss: () => setControlError(null) } : null,
    recording.error ? { key: "record", text: recording.error, dismiss: recording.dismissError } : null,
    remoteViewer.notice ? { key: "remote", text: remoteViewer.notice, dismiss: remoteViewer.dismissNotice } : null,
    remoteViewer.state.phase === "requesting"
      ? {
          key: "remote-wait",
          text: `Aguardando ${remoteViewer.state.targetName} permitir o controle…`,
          dismiss: remoteViewer.cancel,
        }
      : null,
  ].filter((n): n is { key: string; text: string; dismiss: () => void } => n !== null);

  const closeShareDialog = useCallback(() => setIsShareDialogOpen(false), []);
  const closeRecordDialog = useCallback(() => setIsRecordOpen(false), []);
  const openMediaSettings = useCallback(() => setIsSettingsOpen(true), []);

  const updateAudioPrefs = useCallback((patch: Partial<SystemAudioPrefs>) => {
    setAudioPrefs((prev) => {
      const next = { ...prev, ...patch };
      writeSystemAudio(next);
      return next;
    });
    window.myscreen.audio.update({ normalize: patch.normalize, gainPct: patch.gainPct });
  }, []);

  const openDirectAccess = useCallback(
    (participant: Participant) => {
      remoteViewer.dismissAuthError();
      setDirectTarget(participant);
    },
    [remoteViewer],
  );

  const callRef = useRef<HTMLElement>(null);
  // O que ocupa a direita da chamada: as estatísticas (que num celular em pé a cobrem) ou o chat.
  const rightW = statsOpen && viewport.w >= 700 ? STATS_W : short && sideChat ? SIDE_CHAT_W : 0;
  const callFullscreen = fullscreenEl !== null && fullscreenEl === callRef.current;

  /* Tela cheia de um quadro é a da chamada com ele no destaque: as outras
     pessoas continuam em miniatura no canto escolhido. */
  const fullscreenTile = useCallback(
    (key: string) => {
      const call = callRef.current;
      if (!call) return;
      if (document.fullscreenElement === call) {
        void document.exitFullscreen();
        return;
      }
      if (!focusKeysJoined.split("|").includes(key)) setPinned([key]);
      setView("focus");
      toggleFullscreen(call);
    },
    [focusKeysJoined, toggleFullscreen],
  );

  const rcTarget = remoteViewer.state.phase === "active" ? remoteViewer.state.target : null;
  const targetIsAndroid = participants.find((p) => p.identity === rcTarget)?.attributes[ATTR_OS] === "android";

  // No celular a doca já ocupa a largura toda: lá a tela cheia fica no "···".
  const fullscreenButton = canFullscreen && viewport.w >= 640;
  const callQuick: CallQuick = {
    isMicOn,
    isCamOn,
    onToggleMic: guard(toggleMic),
    onToggleCam: guard(toggleCam),
    dockOpen: dockAsked,
    onToggleDock: () => setDockAsked((o) => !o),
  };

  const tileProps: TileShared = {
    onShowCall: wake,
    callQuick,
    demand,
    awake,
    stageFullscreen: callFullscreen,
    onStageFullscreen: fullscreenTile,
    avoidCorner: stageAvoid,
    onDragTile: canDragTiles ? onDragTile : null,
    draggingKey: drag?.key ?? null,
    onStats: (key: string) => {
      setStatsKey(key);
      setStatsOpen(true);
    },
    pinnedKeys: pinned,
    canSideBySide: focus !== undefined,
    onSideBySide: addSideBySide,
    onPopout: openPopout,
    fullscreenEl,
    onTogglePin: togglePin,
    onToggleFullscreen: toggleFullscreen,
    remote: remoteViewer,
    onDirectControl: openDirectAccess,
    rcTextOpen,
    setRcTextOpen,
    leftShares,
    onThemeFor: (p: Participant) => {
      if (!p.isLocal) setThemeTarget(p as RemoteParticipant);
    },
    themeOf: themes.assignedTo,
  };

  return (
    <div ref={shellRef} className="app-floor fixed inset-0 z-50 flex flex-col overscroll-none bg-paper text-ink">
      {/* --- Barra de título (área de arrastar da janela) --------------- */}
      <header className="app-drag titlebar-pad flex h-12 shrink-0 items-center justify-between gap-3 bg-band-2 pl-4">
        <div className="flex min-w-0 items-center gap-3">
          <LogoMark live={isScreenSharing} className="size-[22px]" />
          <span className="text-[0.9375rem] font-bold tracking-[-0.01em] text-ink max-sm:hidden">MyScreen</span>
          <span
            role="img"
            aria-label={reconnecting ? "Reconectando" : unstableConnection ? "Rede instável" : "Conectado"}
            title={reconnecting ? "Reconectando" : unstableConnection ? "Rede instável" : "Conectado"}
            className={cn(
              "size-2 shrink-0 rounded-full",
              reconnecting ? "animate-pulse bg-warn-dot" : unstableConnection ? "bg-warn-dot" : "bg-ok",
            )}
          />
          <RoomStatus
            reconnecting={
              reconnecting
                ? connectionState === ConnectionState.SignalReconnecting
                  ? "Reconectando a sinalização…"
                  : "Reconectando…"
                : null
            }
            unstable={unstableConnection && !reconnecting}
            notices={notices}
            audioBlocked={audioBlocked}
            onResumeAudio={resumeAudioPlayback}
            onDismissAudio={() => setAudioBlocked(false)}
          />
        </div>

        <div className="flex shrink-0 items-center gap-1 max-sm:min-w-0 max-sm:shrink">
          {remoteHost.session ? (
            <ControlledPill
              name={remoteHost.session.name}
              paused={remoteHost.session.paused}
              elevated={remoteHost.session.elevated}
              elevating={remoteHost.elevating}
              onElevate={remoteHost.elevate}
              admin={remoteAdmin}
              onPause={() => remoteHost.pause(!remoteHost.session?.paused)}
              onStop={remoteHost.stop}
            />
          ) : null}
          {recording.recordings.length > 0 ? (
            <RecordingPill
              count={recording.recordings.length}
              since={Math.min(...recording.recordings.map((r) => r.startedAt))}
              onClick={() => setIsRecordOpen(true)}
            />
          ) : null}
          {remoteViewer.state.phase === "active" && MOBILE ? (
            <ControllingLabel state={remoteViewer.state} rtt={remoteViewer.rtt} />
          ) : null}
          {mouseControlling ? <CallQuickControls {...callQuick} /> : null}
          {remoteViewer.state.phase === "active" && !MOBILE ? (
            <ControllingPill
              send={remoteViewer.send}
              android={targetIsAndroid}
              state={remoteViewer.state}
              rtt={remoteViewer.rtt}
              textOpen={rcTextOpen}
              onToggleText={() => setRcTextOpen((v) => !v)}
              onFullscreen={() => toggleFullscreen(document.querySelector("[data-rc-controlled]"))}
              onStop={remoteViewer.stop}
              onAdmin={remoteViewer.state.adminStatus === "enabled" ? remoteViewer.stopAdmin : remoteViewer.requestAdmin}
            />
          ) : null}
        </div>
      </header>

      {/* --- A chamada: destaque ou grade, sempre sobre preto ---------- */}
      <section
        ref={callRef}
        aria-label="Chamada"
        onPointerMove={touchControlling ? undefined : wake}
        onPointerDown={touchControlling ? undefined : wake}
        // Na captura: a tela controlada não deixa o clique subir.
        onPointerDownCapture={(event) => {
          if (dockAsked && !(event.target as HTMLElement).closest("[data-call-dock]")) setDockAsked(false);
        }}
        onPointerLeave={(event) => {
          // O dedo "sai" a cada toque: quem apaga os controles é o tempo.
          if (event.pointerType === "touch") return;
          clearTimeout(idleTimer.current);
          overDock.current = false;
          setAwake(false);
        }}
        className={cn("relative z-10 shrink-0 bg-monitor", !awake && showFocus && "cursor-none")}
        style={{ height: callFullscreen ? "100%" : short ? viewport.h - 48 : callH }}
      >
        <div ref={stageRef} className="absolute inset-y-0 left-0 flex" style={{ right: rightW }}>
          <div className="relative flex min-h-0 min-w-0 flex-1">
            {showFocus && focusTiles.length > 1 ? (
              <div className="flex min-h-0 min-w-0 flex-1 p-2">
                <SplitStage tiles={focusTiles} tileProps={tileProps} onExit={() => setPinned([])} />
              </div>
            ) : showFocus && focus ? (
              <Tile trackRef={focus} variant="stage" onActivate={() => setView("grid")} {...tileProps} />
            ) : allTiles.length > 0 ? (
              <div className="flex min-h-0 min-w-0 flex-1 px-4 pt-3 pb-20">
                <CameraGrid
                  tiles={allTiles}
                  tileProps={tileProps}
                  onPick={(key) => {
                    setPinned([key]);
                    setView("focus");
                  }}
                />
              </div>
            ) : (
              <EmptyStage onShare={() => setIsShareDialogOpen(true)} />
            )}
          </div>

          {/* Controlando pelo toque, as miniaturas tapariam a tela remota e a barra. */}
          {showMiniDock ? (
            <MiniDock
              tiles={miniTiles}
              corner={miniCorner}
              hidden={miniHidden}
              docked={dockSideW > 0}
              stage={stageBox}
              awake={awake}
              tileProps={tileProps}
              onCorner={setMiniCorner}
              onHidden={setMiniHidden}
              onPick={(key) => {
                setPinned([key]);
                setView("focus");
              }}
              onShowAll={() => setView("grid")}
              onDragGroup={(x, y) => beginDrag("group", null, x, y)}
            />
          ) : null}

          {drag ? <DropZones drag={drag} stage={stageBox} /> : null}
        </div>

        {statsOpen ? (
          <aside
            aria-label="Estatísticas do fluxo"
            className="absolute inset-y-0 right-0 z-20 flex flex-col bg-sheet text-ink"
            style={{ width: Math.min(STATS_W, viewport.w) }}
          >
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <StatsPicker
                options={statsOptions}
                selected={statsTrack ? tileKey(statsTrack) : null}
                onSelect={setStatsKey}
              />
              <TrackStatsDropdown
                key={statsTrack ? tileKey(statsTrack) : "none"}
                trackRef={statsTrack}
                open
                onClose={() => setStatsOpen(false)}
              />
            </div>
          </aside>
        ) : null}

        {/* Controles: flutuam sobre o vídeo e somem com o mouse parado. */}
        <div
          role="toolbar"
          aria-label="Controles da chamada"
          data-call-dock=""
          onPointerEnter={() => {
            overDock.current = true;
            clearTimeout(idleTimer.current);
            setAwake(true);
          }}
          onPointerLeave={() => {
            overDock.current = false;
            sleepSoon();
          }}
          onFocus={() => {
            clearTimeout(idleTimer.current);
            setAwake(true);
          }}
          className={cn(
            // Três colunas: a doca fica no meio e a tela cheia na ponta, sem uma cobrir a outra.
            "absolute bottom-4 z-30 grid grid-cols-[1fr_auto_1fr] items-center gap-2.5 px-4 transition-[opacity,transform] duration-200 ease-out max-sm:gap-0 max-sm:px-3",
            dockVisible ? "opacity-100" : "pointer-events-none translate-y-2 opacity-0",
          )}
          style={{ left: dockLeftW, right: rightW + dockRightW }}
          // Fora da vista, fora do Tab também.
          inert={mouseControlling && !dockAsked}
        >
          <span aria-hidden />
          <MediaControls
            isMicOn={isMicOn}
            isCamOn={isCamOn}
            isScreenSharing={isScreenSharing}
            isFullscreen={callFullscreen}
            canFullscreen={canFullscreen && !fullscreenButton}
            onToggleMic={guard(toggleMic)}
            onToggleCam={guard(toggleCam)}
            onToggleScreenShare={() => (isScreenSharing ? void stopScreenShare() : setIsShareDialogOpen(true))}
            recordingCount={recording.recordings.length}
            onRecord={() => setIsRecordOpen(true)}
            onToggleFullscreen={() => toggleFullscreen(callRef.current)}
            onOpenSettings={() => setIsSettingsOpen(true)}
            onStats={() => {
              setStatsKey(null);
              setStatsOpen(true);
            }}
            onLeave={handleLeave}
            onFlipCamera={MOBILE && isCamOn && devices.videoInputs.length > 1 ? flipCamera : undefined}
            outputControl={
              supportsAudioOutputChange() ? (
                <AudioOutputControl
                  devices={devices.audioOutputs}
                  selectedId={settings.audioOutputId}
                  defaultHint={nativeDefaultOutputHint}
                  onOpen={() => void loadDevices()}
                  onSelect={(audioOutputId) => void applyMediaSettings({ audioOutputId })}
                  onOpenSettings={() => setIsSettingsOpen(true)}
                />
              ) : undefined
            }
            shareExtra={
              <>
                {focusTiles
                  .filter((t) => t.source === Track.Source.ScreenShare && !t.participant.isLocal && !isLeftShare(t))
                  .map((t) => (
                    <ScreenSwitcher key={tileKey(t)} participant={t.participant} onRequest={requestScreen} />
                  ))}
                {isScreenSharing ? (
                  <ShareScreensControl
                    screens={screens}
                    currentKey={sharedSource?.kind === "screen" ? screenKey(sharedSource) : null}
                    locked={screens.map(screenKey).filter((k) => !openScreens.includes(k))}
                    busy={switching}
                    onOpen={() => void refreshScreens()}
                    onSwitch={(key) => void switchToScreen(key)}
                    onToggleLock={toggleScreenLock}
                    onOpenDialog={() => setIsShareDialogOpen(true)}
                  />
                ) : null}
              </>
            }
            extra={
              <>
                {short ? (
                  <button
                    type="button"
                    aria-label={unseenChat > 0 ? `Chat, ${unseenChat} mensagens novas` : "Chat"}
                    aria-pressed={sideChat}
                    onClick={() => setSideChat((o) => !o)}
                    className={cn(
                      "relative flex size-10 items-center justify-center rounded-lg text-[#dbdee1] transition-colors",
                      sideChat && "bg-[#2e3035] text-white",
                    )}
                  >
                    <MessageSquare size={20} strokeWidth={1.75} aria-hidden />
                    {unseenChat > 0 ? <span aria-hidden className="absolute top-1.5 right-1.5 size-2 rounded-full bg-[#f23f43]" /> : null}
                  </button>
                ) : null}
                {systemAudioActive ? (
                  <SystemAudioControl
                    prefs={audioPrefs}
                    paused={audioPaused}
                    onChange={updateAudioPrefs}
                    onPausedChange={(p) => {
                      setAudioPaused(p);
                      window.myscreen.audio.update({ paused: p });
                    }}
                  />
                ) : null}
                {soundboardEnabled ? <SoundboardControl board={soundboard} /> : null}
              </>
            }
          />
          {fullscreenButton ? (
            <button
              type="button"
              onClick={() => toggleFullscreen(callRef.current)}
              aria-label={callFullscreen ? "Sair da tela cheia" : "Tela cheia, sem o chat"}
              title={callFullscreen ? "Sair da tela cheia" : "Tela cheia, sem o chat"}
              className={cn(
                "flex size-12 items-center justify-center rounded-[10px] bg-[#1e1f22] text-[#dbdee1] transition-colors duration-150 hover:bg-[#2e3035] hover:text-white",
                // Com miniaturas flutuando nesse canto, encosta na doca.
                stageAvoid === "bottom-right" ? "justify-self-start" : "justify-self-end",
              )}
            >
              {callFullscreen ? (
                <Minimize size={20} strokeWidth={1.75} aria-hidden />
              ) : (
                <Maximize size={20} strokeWidth={1.75} aria-hidden />
              )}
            </button>
          ) : null}
        </div>
      </section>

      {/* --- Divisória: arrasta para dar mais espaço à tela ou ao chat -- */}
      <div
        hidden={short}
        role="separator"
        aria-orientation="horizontal"
        aria-label="Arraste para mudar o tamanho da chamada e do chat"
        aria-valuemin={CALL_MIN_H}
        aria-valuemax={Math.max(CALL_MIN_H, window.innerHeight - 48 - CHAT_MIN_H)}
        aria-valuenow={callH}
        tabIndex={short ? -1 : 0}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          dragRef.current = { y: event.clientY, h: callH };
        }}
        onPointerMove={(event) => {
          if (!dragRef.current) return;
          setCallH(clampCallH(dragRef.current.h + event.clientY - dragRef.current.y));
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setCallH(clampCallH(callH - 32));
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            setCallH(clampCallH(callH + 32));
          }
        }}
        className="group/grip flex h-2 shrink-0 [&[hidden]]:hidden pointer-coarse:h-4 cursor-row-resize touch-none items-center justify-center bg-band-2 focus-visible:outline-none"
      >
        <span
          aria-hidden
          className="h-1 w-12 rounded-full bg-rule-2 transition-colors group-hover/grip:bg-signal group-focus-visible/grip:bg-signal"
        />
      </div>

      {/* --- Chat embaixo da chamada ------------------------------------ */}
      <div
        hidden={short && !sideChat}
        className={cn("flex flex-col [&[hidden]]:hidden", short ? "app-floor absolute top-12 right-0 bottom-0 z-20 bg-paper" : "min-h-0 flex-1")}
        style={short ? { width: SIDE_CHAT_W } : undefined}
      >
        <ChatSidebar
          isOpen
          inviteUrl={platform.inviteUrl(roomId)}
          onOpenSettings={openMediaSettings}
          chatMessages={roomChat.entries}
          send={roomChat.send}
          onDelete={roomChat.remove}
          loadFile={roomChat.loadFile}
          isSending={chat.isSending}
          draft={chatDraft}
          onDraftChange={setChatDraft}
          onArchive={roomChat.archive}
          listArchives={roomChat.listArchives}
          openArchive={roomChat.openArchive}
          archiveVersion={roomChat.archiveVersion}
        />
      </div>

      <SettingsModal
        open={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        onApply={applyMediaSettings}
        devices={devices}
        defaultOutputHint={nativeDefaultOutputHint}
      />

      {themeTarget ? (
        <ThemeAssignDialog
          name={themeTarget.name || themeTarget.identity}
          current={themes.assignedTo(themeTarget)}
          onAssign={(theme) => themes.assign(themeTarget, theme)}
          onClear={() => themes.clear(themeTarget)}
          onClose={() => setThemeTarget(null)}
        />
      ) : null}

      {themes.gift ? <ThemeGiftToast gift={themes.gift} onDismiss={themes.dismissGift} /> : null}

      {remoteHost.consent ? (
        <ConsentDialog key={remoteHost.consent.reqId} request={remoteHost.consent} onDecide={remoteHost.decide} />
      ) : null}

      {directTarget ? (
        <AdminAccessDialog
          key={directTarget.identity}
          targetName={directTarget.name || directTarget.identity}
          targetIdentity={directTarget.identity}
          initialPassword={sessionDirectPasswords.current.get(directTarget.identity) ?? ""}
          busy={remoteViewer.state.phase === "authenticating" && remoteViewer.state.target === directTarget.identity}
          error={remoteViewer.authError}
          onClearError={remoteViewer.dismissAuthError}
          onSubmit={(password, remember) => {
            if (remember) sessionDirectPasswords.current.set(directTarget.identity, password);
            else sessionDirectPasswords.current.delete(directTarget.identity);
            remoteViewer.requestDirect(directTarget, password);
          }}
          onCancel={() => {
            if (remoteViewer.state.phase === "authenticating") remoteViewer.cancel();
            remoteViewer.dismissAuthError();
            setDirectTarget(null);
          }}
        />
      ) : null}

      <RecordDialog
        open={isRecordOpen}
        options={recordOptions}
        recordings={recording.recordings}
        lastFile={recording.lastFile}
        onClose={closeRecordDialog}
        onStart={(targets, audio) => {
          recording.start(targets, audio);
          setIsRecordOpen(false);
        }}
        onStop={(key) => void recording.stop(key)}
        onStopAll={() => void recording.stopAll()}
        onReveal={(file) => window.myscreen.recording.reveal(file)}
      />

      {permissionOpen ? <ControlPermissionDialog onClose={() => setPermissionOpen(false)} /> : null}

      <ShareDialog
        onControlSetup={() => setPermissionOpen(true)}
        open={isShareDialogOpen}
        initial={capture}
        audioPrefs={audioPrefs}
        capabilities={audioCaps}
        live={isScreenSharing}
        onClose={closeShareDialog}
        onConfirm={(next, source, nextAudio) => {
          setIsShareDialogOpen(false);
          void startScreenShare(next, source, nextAudio);
        }}
      />
    </div>
  );
}

/** Menor altura da chamada e do chat, em px. */
const CALL_MIN_H = 240;
const CHAT_MIN_H = 160;
/** Largura do chat ao lado da chamada, com o celular deitado. */
const SIDE_CHAT_W = 320;
/** Largura do painel de estatísticas dentro da chamada. */
const STATS_W = 340;
/** Parado este tempo sobre a chamada, os controles somem. */
const CONTROLS_IDLE_MS = MOBILE ? 4000 : 2200;
const CALL_HEIGHT_KEY = "myscreen:call-height";

function readCallHeight(): number {
  try {
    const saved = Number(localStorage.getItem(CALL_HEIGHT_KEY));
    if (Number.isFinite(saved) && saved >= CALL_MIN_H) return Math.min(saved, window.innerHeight - 48 - CHAT_MIN_H);
  } catch {
    // Sem armazenamento: o padrão.
  }
  return Math.max(CALL_MIN_H, Math.round((window.innerHeight - 48) * (MOBILE ? 0.55 : 0.66)));
}

function writeCallHeight(h: number): void {
  try {
    localStorage.setItem(CALL_HEIGHT_KEY, String(h));
  } catch {
    // Vale só nesta sessão.
  }
}

/** Com a tela no ar, de quanto em quanto tempo a lista de monitores é conferida. */
const SCREENS_REFRESH_MS = 10_000;
/** Pedidos de troca de quem assiste mais juntos que isto são ignorados. */
const SWITCH_MIN_INTERVAL_MS = 1_000;

/**
 * Captura uma fonte nova para trocar a que está no ar. Com clique recente,
 * pelo mesmo caminho do começo (`getDisplayMedia`, resolvido pelo processo
 * principal); sem clique (pedido de quem assiste), pela captura de desktop do
 * Chromium, que não exige gesto. Se um caminho falhar, tenta o outro.
 */
async function captureScreenTrack(
  platform: ReturnType<typeof usePlatform>,
  sourceId: string,
  width: number,
  height: number,
  fps: number,
): Promise<MediaStreamTrack> {
  const viaDisplayMedia = async () => {
    await platform.selectCaptureSource(sourceId, { loopbackAudio: false });
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width, height, frameRate: fps },
      audio: false,
    });
    return firstVideoTrack(stream);
  };
  const viaDesktop = async () => {
    const constraints = {
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: "desktop",
          chromeMediaSourceId: sourceId,
          maxWidth: width,
          maxHeight: height,
          maxFrameRate: fps,
        },
      },
    };
    const stream = await navigator.mediaDevices.getUserMedia(constraints as unknown as MediaStreamConstraints);
    return firstVideoTrack(stream);
  };
  const withGesture = navigator.userActivation?.isActive === true;
  try {
    return await (withGesture ? viaDisplayMedia() : viaDesktop());
  } catch (error) {
    console.warn("Captura da fonte nova falhou; tentando o outro caminho:", error);
    return await (withGesture ? viaDesktop() : viaDisplayMedia());
  }
}

function firstVideoTrack(stream: MediaStream): MediaStreamTrack {
  const [video] = stream.getVideoTracks();
  for (const t of stream.getAudioTracks()) t.stop();
  if (!video) throw new Error("a captura não trouxe vídeo");
  return video;
}

/** Rede ou CPU no limite: texto perde quadros e segue nítido; jogo perde nitidez e segue fluido. */
function degradationFor(content: CaptureSettings["content"]): RTCDegradationPreference {
  return content === "text" ? "maintain-resolution" : "maintain-framerate";
}

function screenLowPreset(resolution: ScreenResolution): VideoPreset {
  const low = SCREEN_LOW_LAYER[resolution];
  return new VideoPreset(low.width, low.height, low.bitrate, low.fps);
}

/** Taxa e FPS da nova qualidade, direto no emissor (vale mesmo se o tamanho não mudou). */
async function applySenderEncoding(
  sender: RTCRtpSender | undefined,
  encoding: { maxBitrate: number; maxFramerate: number },
  low: { bitrate: number; fps: number },
  degradation: RTCDegradationPreference,
): Promise<void> {
  if (!sender) return;
  const params = sender.getParameters();
  if (!params.encodings?.length) return;
  // As camadas vêm da menor para a maior: a última é a tela inteira.
  const top = params.encodings.length - 1;
  params.encodings.forEach((e, i) => {
    e.maxBitrate = i === top ? encoding.maxBitrate : low.bitrate;
    e.maxFramerate = i === top ? encoding.maxFramerate : low.fps;
  });
  params.degradationPreference = degradation;
  try {
    await sender.setParameters(params);
  } catch (error) {
    console.warn("Não foi possível aplicar a nova taxa da tela:", error);
  }
}

/**
 * Para quem assiste: os monitores de quem compartilha, num botão da doca —
 * nada sobre a tela e nada roubando altura do palco. Clicar num monitor pede
 * a troca; quem compartilha troca no ar, para todos. Monitor travado aparece,
 * mas não pode ser escolhido.
 */
function ScreenSwitcher({
  participant,
  onRequest,
}: {
  participant: Participant;
  onRequest: (participant: Participant, key: string) => void;
}) {
  const raw = useParticipantAttribute(ATTR_SHARE_SCREENS, { participant });
  const info = useMemo(() => parseShareScreens(raw), [raw]);
  const [pending, setPending] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = info?.current ?? null;

  useEffect(() => {
    setPending(null);
  }, [current]);
  useEffect(() => {
    if (!pending) return;
    const id = setTimeout(() => setPending(null), 8_000);
    return () => clearTimeout(id);
  }, [pending]);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!info || info.screens.length < 2) return null;
  const name = participant.name || participant.identity || "Participante";
  const live = info.screens.find((s) => s.key === info.current);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`Escolher a tela de ${name}`}
        title={`Telas de ${name}${live ? ` · no ar: ${live.name}` : ""}`}
        className="flex h-10 max-w-[14rem] items-center gap-1.5 rounded-lg px-2.5 text-[0.8125rem] font-semibold text-[#dbdee1] transition-colors hover:bg-[#2e3035] hover:text-white"
      >
        {pending ? (
          <LoaderCircle size={18} strokeWidth={1.75} aria-hidden className="shrink-0 animate-spin" />
        ) : (
          <Monitor size={18} strokeWidth={1.75} aria-hidden className="shrink-0" />
        )}
        <span className="hidden truncate sm:inline">Telas de {name}</span>
        <span className="font-mono text-[0.6875rem] text-[#949ba4]">{info.screens.length}</span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label={`Telas de ${name}`}
          className="dock-pop absolute bottom-full left-1/2 z-30 mb-4 w-[22rem] -translate-x-1/2 bg-sheet shadow-overlay [border-radius:var(--radius-cell)]"
        >
          <div className="border-b border-rule px-4 py-3">
            <p className="text-[0.875rem] font-semibold text-ink">Telas de {name}</p>
            <p className="mt-0.5 text-[0.75rem] leading-[1.45] text-ink-3">
              Escolha qual monitor ver. A troca vale para todos que assistem.
            </p>
          </div>
          <div role="radiogroup" aria-label={`Telas de ${name}`} className="py-1">
            {info.screens.map((screen) => {
              const isLive = screen.key === info.current;
              const waiting = screen.key === pending;
              return (
                <div key={screen.key} className="px-2">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={isLive}
                    disabled={isLive || screen.locked || pending !== null}
                    onClick={() => {
                      setPending(screen.key);
                      onRequest(participant, screen.key);
                    }}
                    title={screen.locked ? `${name} travou esta tela` : isLive ? "No ar agora" : `Ver ${screen.name}`}
                    className={cn(
                      "flex h-9 w-full min-w-0 items-center gap-2 px-2 text-left text-[0.8125rem] transition-colors [border-radius:var(--radius-cell)]",
                      isLive
                        ? "bg-signal-wash text-ink"
                        : screen.locked
                          ? "cursor-not-allowed text-ink-3 opacity-60"
                          : "text-ink hover:bg-band disabled:opacity-60",
                    )}
                  >
                    {waiting ? (
                      <LoaderCircle size={15} strokeWidth={1.75} aria-hidden className="shrink-0 animate-spin" />
                    ) : screen.locked ? (
                      <Lock size={15} strokeWidth={1.75} aria-hidden className="shrink-0" />
                    ) : (
                      <Monitor size={15} strokeWidth={1.75} aria-hidden className="shrink-0" />
                    )}
                    <span className="truncate font-medium">{screen.name}</span>
                    {screen.detail ? (
                      <span className="shrink-0 font-mono text-[0.6875rem] text-ink-3">{screen.detail}</span>
                    ) : null}
                    {isLive ? (
                      <span className="ml-auto shrink-0 text-[0.6875rem] font-semibold tracking-[0.04em] text-live">NO AR</span>
                    ) : screen.locked ? (
                      <span className="ml-auto shrink-0 text-[0.6875rem] text-ink-3">travada</span>
                    ) : null}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Mensagem específica para cada falha de dispositivo no Windows. */
function mediaFailure(error: unknown, what: "microfone" | "câmera"): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotReadableError") return `A ${what === "câmera" ? "câmera" : "placa de som"} está em uso por outro aplicativo.`;
  if (name === "NotAllowedError")
    return `O ${SYSTEM_NAME} bloqueou ${what === "câmera" ? "o acesso à câmera" : "o microfone"}. Libere em Configurações → ${MOBILE ? "Apps → MyScreen → Permissões" : "Privacidade"}.`;
  if (name === "NotFoundError") return what === "câmera" ? "Nenhuma câmera encontrada." : "Nenhum microfone encontrado.";
  return `Não foi possível usar ${what === "câmera" ? "a câmera" : "o microfone"} selecionado.`;
}


/** A câmera traseira mostra o mundo como ele é: só a frontal é espelho. */
function facesAway(t: TrackReferenceOrPlaceholder): boolean {
  return t.publication?.track?.mediaStreamTrack.getSettings().facingMode === "environment";
}

type Popout = { win: Window; video: HTMLVideoElement; track: MediaStreamTrack; tileKey: string };

/** O processo principal reconhece a janela flutuante por este começo do nome. */
const FLOAT_WINDOW_PREFIX = "myscreen-float-";

/**
 * Monta a página da janela separada: só o vídeo, em fundo preto. Duplo clique
 * alterna a tela cheia, e o cursor some depois de um tempo parado.
 *
 * A flutuante não tem moldura: uma barra sobre o vídeo (por onde se arrasta)
 * traz o nome, recarregar e fechar. Ela some com o mouse parado; a faixa de
 * arrastar continua lá mesmo invisível. F5 também recarrega.
 */
function mountPopout(
  win: Window,
  title: string,
  mirror: boolean,
  { floating, onReload }: { floating: boolean; onReload: () => void },
): HTMLVideoElement {
  const doc = win.document;
  doc.title = `${title} · MyScreen`;
  doc.body.replaceChildren();
  doc.body.style.cssText =
    "margin:0;background:#000;overflow:hidden;height:100vh;font:500 12px/1 'Segoe UI',system-ui,sans-serif";

  const video = doc.createElement("video");
  video.autoplay = true;
  video.muted = true;
  video.playsInline = true;
  video.style.cssText = `display:block;width:100vw;height:100vh;object-fit:contain${
    mirror ? ";transform:scaleX(-1)" : ""
  }`;
  doc.body.append(video);

  video.addEventListener("dblclick", () => {
    if (doc.fullscreenElement) void doc.exitFullscreen();
    else void doc.documentElement.requestFullscreen().catch(() => {});
  });

  let bar: HTMLDivElement | null = null;
  if (floating) {
    const style = doc.createElement("style");
    style.textContent = `
      .bar{position:fixed;inset:0 0 auto 0;height:32px;display:flex;align-items:center;gap:2px;
        padding:0 4px 0 10px;color:#fff;background:linear-gradient(rgba(0,0,0,.7),rgba(0,0,0,0));
        -webkit-app-region:drag;user-select:none;transition:opacity .2s}
      .bar.idle{opacity:0}
      .bar span{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;text-shadow:0 1px 2px #000}
      .bar button{all:unset;-webkit-app-region:no-drag;display:flex;align-items:center;justify-content:center;
        width:28px;height:26px;border-radius:5px;color:#fff}
      .bar button:hover{background:rgba(255,255,255,.18)}
      .bar button:focus-visible{outline:2px solid #fff}
      .bar button.close:hover{background:#c42b1c}
      .bar svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
      @media(hover:none){
        .bar{height:40px}
        .bar button{width:40px;height:40px}
        .bar svg{width:18px;height:18px}
        /* Escondida, o toque só a traz de volta: não fecha a janela sem querer. */
        .bar.idle button{pointer-events:none}
      }
    `;
    doc.head.append(style);
    bar = doc.createElement("div");
    bar.className = "bar";
    const name = doc.createElement("span");
    name.textContent = title;
    const button = (label: string, icon: string, onClick: () => void, className = "") => {
      const b = doc.createElement("button");
      b.type = "button";
      b.title = label;
      b.setAttribute("aria-label", label);
      if (className) b.className = className;
      b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`;
      b.addEventListener("click", onClick);
      return b;
    };
    bar.append(
      name,
      button("Recarregar (F5)", '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/>', onReload),
      button("Fechar", '<path d="M18 6 6 18M6 6l12 12"/>', () => win.close(), "close"),
    );
    doc.body.append(bar);
    doc.addEventListener("keydown", (event) => {
      if (event.key === "F5" || (event.ctrlKey && event.key.toLowerCase() === "r")) {
        event.preventDefault();
        onReload();
      }
    });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const wake = () => {
    doc.body.style.cursor = "";
    bar?.classList.remove("idle");
    clearTimeout(timer);
    timer = setTimeout(() => {
      doc.body.style.cursor = "none";
      bar?.classList.add("idle");
    }, FULLSCREEN_IDLE_MS);
  };
  doc.addEventListener("pointermove", wake);
  doc.addEventListener("pointerdown", wake);
  win.addEventListener("focus", wake);
  wake();

  return video;
}

function tileKey(t: TrackReferenceOrPlaceholder): string {
  return `${t.participant.identity}:${t.source}`;
}

/** O nome que o quadro mostra: "Sua tela", "Tela de Ana", "Ana (você)". */
function trackLabel(t: TrackReferenceOrPlaceholder): string {
  const { participant } = t;
  const name = participant.name || participant.identity || (participant.isLocal ? "Você" : "Participante");
  if (t.source === Track.Source.ScreenShare) return participant.isLocal ? "Sua tela" : `Tela de ${name}`;
  return participant.isLocal && name !== "Você" ? `${name} (você)` : name;
}

/**
 * Escolhe de qual trilha o painel mostra as estatísticas: cada câmera e cada
 * tela da sala é um botão.
 */
function StatsPicker({
  options,
  selected,
  onSelect,
}: {
  options: TrackReferenceOrPlaceholder[];
  selected: string | null;
  onSelect: (key: string) => void;
}) {
  if (options.length === 0) {
    return <p className="mb-3 text-[0.8125rem] text-ink-3">Nenhuma câmera ou tela no ar para medir.</p>;
  }
  return (
    <div role="radiogroup" aria-label="Trilha medida" className="mb-3 flex flex-wrap gap-1.5">
      {options.map((t) => {
        const key = tileKey(t);
        const active = key === selected;
        const Icon = t.source === Track.Source.ScreenShare ? MonitorUp : Video;
        return (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onSelect(key)}
            className={cn(
              "flex h-8 max-w-full min-w-0 items-center gap-1.5 border px-2.5 text-[0.75rem] font-medium transition-colors [border-radius:var(--radius-cell)]",
              active
                ? "border-signal-line bg-signal-wash text-ink"
                : "border-rule text-ink-2 hover:border-rule-3 hover:bg-band hover:text-ink",
            )}
          >
            <Icon size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
            <span className="truncate">
              {trackLabel(t)}
              <span className="sr-only">{t.source === Track.Source.ScreenShare ? " (tela)" : " (câmera)"}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

type TileShared = {
  /** Mostra os controles da chamada por um instante. */
  onShowCall: () => void;
  /** Microfone, câmera e a doca, para a aba do controle remoto em tela cheia. */
  callQuick: CallQuick;
  /** Onde cada quadro pede a qualidade do próprio vídeo. */
  demand: VideoDemand;
  /** O mouse está mexendo sobre a chamada: o nome no destaque aparece. */
  awake: boolean;
  /** Abre o painel de estatísticas medindo este quadro. */
  onStats: (key: string) => void;
  pinnedKeys: string[];
  canSideBySide: boolean;
  onSideBySide: (key: string) => void;
  onPopout: (trackRef: TrackReferenceOrPlaceholder, label: string, floating?: boolean) => void;
  fullscreenEl: Element | null;
  onTogglePin: (key: string) => void;
  onToggleFullscreen: (element: Element | null) => void;
  remote: RemoteViewer;
  onDirectControl: (participant: Participant) => void;
  rcTextOpen: boolean;
  setRcTextOpen: (open: boolean | ((v: boolean) => boolean)) => void;
  leftShares: LeftShares;
  /** Abre a escolha de tema para essa pessoa. */
  onThemeFor: (participant: Participant) => void;
  /** O tema que você travou para essa pessoa. */
  themeOf: (participant: Participant) => string | null;
  /** A chamada está em tela cheia: o destaque se porta como quadro em tela cheia. */
  stageFullscreen: boolean;
  /** Tela cheia (da chamada) com este quadro no destaque, ou sair dela. */
  onStageFullscreen: (key: string) => void;
  /** Canto ocupado pelas miniaturas: nome e zoom do destaque saem dele. */
  avoidCorner: Corner | null;
  /** Começa a arrastar um quadro pelo palco; null quando não há para onde. */
  onDragTile: ((kind: "stage" | "mini", key: string, x: number, y: number) => void) | null;
  /** O quadro que está sendo arrastado agora. */
  draggingKey: string | null;
};

type StageDrag = {
  kind: "stage" | "mini" | "group";
  key: string | null;
  label: string;
  isScreen: boolean;
  /** Ponteiro, relativo ao palco. */
  x: number;
  y: number;
  target: DropTarget;
};

/** Arrasto só começa depois de o ponteiro andar isto: clique continua clique. */
const DRAG_THRESHOLD = 6;

const CORNER_LABEL: Record<Corner, string> = {
  "top-left": "Canto superior esquerdo",
  "top-right": "Canto superior direito",
  "bottom-left": "Canto inferior esquerdo",
  "bottom-right": "Canto inferior direito",
};

function cornerStyle(corner: Corner, inset: number): React.CSSProperties {
  return {
    [corner.startsWith("top") ? "top" : "bottom"]: inset,
    [corner.endsWith("left") ? "left" : "right"]: inset,
  };
}

/** Os quatro cantos num quadradinho 2×2: um clique leva as miniaturas para lá. */
function CornerPicker({ value, onChange }: { value: Corner; onChange: (corner: Corner) => void }) {
  return (
    <div role="radiogroup" aria-label="Canto das miniaturas" className="grid grid-cols-2 gap-0.5 p-1">
      {CORNERS.map((corner) => (
        <button
          key={corner}
          type="button"
          role="radio"
          aria-checked={corner === value}
          aria-label={CORNER_LABEL[corner]}
          title={CORNER_LABEL[corner]}
          onClick={(event) => {
            event.stopPropagation();
            onChange(corner);
          }}
          className={cn(
            "size-2.5 rounded-[2px] transition-colors",
            corner === value ? "bg-white" : "bg-white/30 hover:bg-white/60",
          )}
        />
      ))}
    </div>
  );
}

/**
 * As miniaturas de quem não está no destaque, empilhadas num canto. A barrinha
 * junto ao canto arrasta todas, escolhe o canto num clique ou esconde.
 */
function MiniDock({
  tiles,
  corner,
  hidden,
  docked,
  stage,
  awake,
  tileProps,
  onCorner,
  onHidden,
  onPick,
  onShowAll,
  onDragGroup,
}: {
  tiles: TrackReferenceOrPlaceholder[];
  corner: Corner;
  hidden: boolean;
  /** Em palco largo, as miniaturas ficam numa coluna ao lado em vez de cobrir o vídeo. */
  docked: boolean;
  stage: { w: number; h: number };
  awake: boolean;
  tileProps: TileShared;
  onCorner: (corner: Corner) => void;
  onHidden: (hidden: boolean) => void;
  onPick: (key: string) => void;
  onShowAll: () => void;
  onDragGroup: (x: number, y: number) => void;
}) {
  const grip = useRef<{ x: number; y: number; id: number } | null>(null);
  const top = corner.startsWith("top");
  const right = corner.endsWith("right");

  if (stage.w === 0) return null;

  if (hidden) {
    return (
      <button
        type="button"
        onClick={() => onHidden(false)}
        className={cn(
          "absolute z-20 flex items-center gap-1.5 rounded-md bg-black/65 px-2.5 py-1.5 text-[0.75rem] font-medium text-white backdrop-blur-sm transition-[opacity,background-color] duration-200 hover:bg-black/85",
          !awake && "opacity-40",
        )}
        style={cornerStyle(corner, MINI_MARGIN)}
      >
        <Eye size={13} strokeWidth={2} aria-hidden />
        {tiles.length === 1 ? "Mostrar a miniatura" : `Mostrar ${tiles.length} miniaturas`}
      </button>
    );
  }

  const w = miniWidth(stage.w);
  const h = Math.round(w / ASPECT);
  const BAR_H = 24;
  const capacity = miniCapacity(stage.h, h, BAR_H + MINI_GAP);
  const overflow = tiles.length > capacity;
  const shown = overflow ? tiles.slice(0, capacity - 1) : tiles;

  return (
    <div
      aria-label="Miniaturas"
      className={cn(
        "z-20 flex shrink-0",
        top ? "flex-col" : "flex-col-reverse",
        right ? "items-end" : docked ? "order-first items-start" : "items-start",
        docked ? "h-full" : "absolute",
      )}
      style={
        docked
          ? {
              gap: MINI_GAP,
              paddingTop: MINI_MARGIN,
              paddingBottom: MINI_MARGIN,
              paddingLeft: right ? MINI_GAP : MINI_MARGIN,
              paddingRight: right ? MINI_MARGIN : MINI_GAP,
            }
          : { ...cornerStyle(corner, MINI_MARGIN), gap: MINI_GAP }
      }
    >
      <div
        className={cn(
          "flex items-center gap-0.5 rounded-md bg-black/65 text-white backdrop-blur-sm transition-opacity duration-200",
          !right && "flex-row-reverse",
          awake ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        style={{ height: BAR_H }}
      >
        <button
          type="button"
          aria-label="Arraste para levar as miniaturas a outro canto"
          title="Arraste para outro canto"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            grip.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
          }}
          onPointerMove={(event) => {
            const g = grip.current;
            if (!g || g.id !== event.pointerId) return;
            if (Math.hypot(event.clientX - g.x, event.clientY - g.y) < DRAG_THRESHOLD) return;
            grip.current = null;
            event.currentTarget.releasePointerCapture(event.pointerId);
            onDragGroup(event.clientX, event.clientY);
          }}
          onPointerUp={() => {
            grip.current = null;
          }}
          onPointerCancel={() => {
            grip.current = null;
          }}
          className="flex h-full cursor-grab items-center px-1.5 text-white/80 hover:text-white active:cursor-grabbing"
        >
          <GripHorizontal size={14} strokeWidth={2} aria-hidden />
        </button>
        <CornerPicker value={corner} onChange={onCorner} />
        <button
          type="button"
          aria-label="Esconder as miniaturas"
          title="Esconder as miniaturas"
          onClick={() => onHidden(true)}
          className="flex h-full items-center px-1.5 text-white/80 hover:text-white"
        >
          <EyeOff size={13} strokeWidth={2} aria-hidden />
        </button>
      </div>

      {shown.map((t) => {
        const key = tileKey(t);
        return (
          <div
            key={key}
            className={cn(
              "overflow-hidden shadow-[0_6px_20px_rgba(0,0,0,0.45)] ring-1 ring-white/15 transition-opacity [border-radius:var(--radius-cell)]",
              tileProps.draggingKey === key && "opacity-40",
            )}
            style={{ width: w, height: h }}
          >
            <Tile trackRef={t} variant="mini" onActivate={() => onPick(key)} {...tileProps} />
          </div>
        );
      })}

      {overflow ? (
        <button
          type="button"
          onClick={onShowAll}
          className="flex items-center justify-center bg-black/70 text-[0.875rem] font-semibold text-white ring-1 ring-white/15 transition-colors hover:bg-black/85 [border-radius:var(--radius-cell)]"
          style={{ width: w, height: h }}
        >
          +{tiles.length - shown.length} · ver todos
        </button>
      ) : null}
    </div>
  );
}

/** Enquanto arrasta: os cantos (e o meio, quando vale) acendem onde o quadro vai cair. */
function DropZones({ drag, stage }: { drag: StageDrag; stage: { w: number; h: number } }) {
  const w = miniWidth(stage.w);
  const h = Math.round(w / ASPECT);
  const center =
    drag.kind === "mini" ? "Pôr no destaque" : drag.kind === "stage" ? "Manter no destaque" : null;
  const Icon = drag.isScreen ? Monitor : Video;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-40">
      <div className="absolute inset-0 bg-black/25" />
      {CORNERS.map((corner) => (
        <div
          key={corner}
          className={cn(
            "absolute border-2 border-dashed transition-colors duration-100 [border-radius:var(--radius-cell)]",
            drag.target === corner ? "border-signal bg-signal/25" : "border-white/35 bg-white/5",
          )}
          style={{ ...cornerStyle(corner, MINI_MARGIN), width: w, height: h }}
        />
      ))}
      {center ? (
        <div
          className={cn(
            "absolute top-1/2 left-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center border-2 border-dashed text-[0.875rem] font-semibold transition-colors duration-100 [border-radius:var(--radius-sheet)]",
            drag.target === "center" ? "border-signal bg-signal/25 text-white" : "border-white/35 bg-white/5 text-white/75",
          )}
          style={{ width: stage.w * 0.4, height: stage.h * 0.5 }}
        >
          {center}
        </div>
      ) : null}
      {drag.kind !== "group" ? (
        <div
          className="absolute flex items-center justify-center gap-1.5 bg-[#1e1f22]/90 px-2 text-[0.75rem] font-semibold text-white shadow-[0_10px_30px_rgba(0,0,0,0.5)] ring-2 ring-signal [border-radius:var(--radius-cell)]"
          style={{ left: drag.x - w / 2, top: drag.y - h / 2, width: w, height: h }}
        >
          <Icon size={14} strokeWidth={2} className="shrink-0" />
          <span className="truncate">{drag.label}</span>
        </div>
      ) : null}
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Grade de câmeras

   Mede o palco e escolhe o número de colunas que dá o MAIOR quadro 16:9
   possível. Um, dois ou nove participantes: o palco é sempre preenchido, e
   redimensionar a janela recalcula na hora.
   ------------------------------------------------------------------------ */
const GRID_GAP = 8;
const ASPECT = 16 / 9;

/* ---------------------------------------------------------------------------
   Palco dividido

   Os quadros fixados lado a lado repartem o palco inteiro em células iguais.
   Diferente da grade de câmeras, a célula não é um 16:9 encolhido: ela ocupa
   toda a fatia, e o vídeo (contain) cresce até onde o formato dele deixa. O
   número de colunas é o que dá a maior imagem 16:9 visível em cada célula, então
   num monitor largo duas telas ficam lado a lado, e num estreito, empilhadas.
   ------------------------------------------------------------------------ */
function SplitStage({
  tiles,
  tileProps,
  onExit,
}: {
  tiles: TrackReferenceOrPlaceholder[];
  tileProps: TileShared;
  onExit: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setBox({ w: width, h: height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const n = tiles.length;
  let bestCols = 1;
  let bestW = -1;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cellW = (box.w - GRID_GAP * (cols - 1)) / cols;
    const cellH = (box.h - GRID_GAP * (rows - 1)) / rows;
    const visible = Math.min(cellW, cellH * ASPECT);
    if (visible > bestW) {
      bestW = visible;
      bestCols = cols;
    }
  }
  const rows = Math.ceil(n / bestCols);

  return (
    <div className="group/split relative flex min-h-0 flex-1">
      <div
        ref={ref}
        className="grid min-h-0 min-w-0 flex-1"
        style={{
          gap: GRID_GAP,
          gridTemplateColumns: `repeat(${bestCols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
        }}
      >
        {tiles.map((t) => (
          <div key={tileKey(t)} className="flex min-h-0 min-w-0">
            <Tile trackRef={t} variant="stage" {...tileProps} />
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={onExit}
        className="absolute top-2 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-md bg-black/55 px-2.5 py-1.5 text-[0.75rem] font-medium text-white opacity-0 backdrop-blur-sm transition-opacity duration-150 group-hover/split:opacity-100 hover:bg-black/75 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
      >
        <X size={13} strokeWidth={2} aria-hidden />
        Desfazer divisão
      </button>
    </div>
  );
}

function CameraGrid({
  tiles,
  tileProps,
  onPick,
}: {
  tiles: TrackReferenceOrPlaceholder[];
  tileProps: TileShared;
  /** Clique num quadro: ele vai para o destaque. */
  onPick: (key: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setBox({ w: width, h: height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const n = tiles.length;
  let best = { w: 0, h: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const maxW = (box.w - GRID_GAP * (cols - 1)) / cols;
    const maxH = (box.h - GRID_GAP * (rows - 1)) / rows;
    const w = Math.max(0, Math.min(maxW, maxH * ASPECT));
    if (w > best.w) best = { w, h: w / ASPECT };
  }

  return (
    <div
      ref={ref}
      className="flex min-h-0 flex-1 flex-wrap content-center items-center justify-center"
      style={{ gap: GRID_GAP }}
    >
      {box.w > 0
        ? tiles.map((t) => (
            <div
              key={tileKey(t)}
              className="transition-[width,height] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]"
              style={{ width: Math.floor(best.w), height: Math.floor(best.h) }}
            >
              <Tile trackRef={t} variant="grid" onActivate={() => onPick(tileKey(t))} {...tileProps} />
            </div>
          ))
        : null}
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Quadro

   O vídeo fica sobre o fundo do monitor, escuro nos dois temas: é contra preto
   que se avalia imagem. Tela compartilhada nunca é cortada (contain); câmera
   preenche o quadro na grade e na faixa, e aparece inteira no destaque.
   ------------------------------------------------------------------------ */
function Tile({
  trackRef,
  variant,
  onActivate,
  demand,
  awake,
  onStats,
  pinnedKeys,
  canSideBySide,
  onSideBySide,
  onPopout,
  fullscreenEl,
  onTogglePin,
  onToggleFullscreen,
  remote,
  onDirectControl,
  rcTextOpen,
  setRcTextOpen,
  leftShares,
  onThemeFor,
  themeOf,
  stageFullscreen,
  onStageFullscreen,
  avoidCorner,
  onDragTile,
  draggingKey,
  onShowCall,
  callQuick,
}: {
  trackRef: TrackReferenceOrPlaceholder;
  /** "stage": o destaque, ocupando a chamada; "grid": um quadro da grade; "mini": miniatura no canto. */
  variant: "stage" | "grid" | "mini";
  /** Clique simples no quadro (destaque → grade; grade ou miniatura → destaque). */
  onActivate?: () => void;
} & TileShared) {
  const ref = useRef<HTMLDivElement>(null);
  const participant = trackRef.participant;
  const key = tileKey(trackRef);
  const isScreen = trackRef.source === Track.Source.ScreenShare;
  const isPinned = pinnedKeys.includes(key);
  const isMini = variant === "mini";
  // O próprio quadro em tela cheia (só ao controlar), ou o destaque da chamada em tela cheia.
  const ownFullscreen = fullscreenEl !== null && fullscreenEl === ref.current;
  const isFullscreen = ownFullscreen || (variant === "stage" && stageFullscreen);

  const speaking = useIsSpeaking(participant);
  const micMuted = useIsMuted({
    participant,
    source: Track.Source.Microphone,
    publication: participant.getTrackPublication(Track.Source.Microphone),
  });
  const videoMuted = useIsMuted(trackRef);
  // Transmissão de outra pessoa: dá para sair dela (e voltar) só para mim.
  const canLeave = isScreen && !participant.isLocal;
  const isLeft = canLeave && leftShares.left.has(participant.identity);
  // Idem num quadro qualquer: mostrar a própria tela nela mesma só gasta bateria.
  const isMirror = MOBILE && isScreen && participant.isLocal;
  const hasVideo = isTrackReference(trackRef) && !videoMuted && !isLeft && !isMirror;

  // Miniatura, quadro pequeno ou janela escondida: a camada leve basta.
  const windowVisible = useWindowVisible();
  const consumer = useId();
  const [gridWant, setGridWant] = useState<Want>("low");
  useEffect(() => {
    const el = ref.current;
    if (variant !== "grid" || !el) return;
    const observer = new ResizeObserver(([entry]) => {
      // No celular os pixels são minúsculos: contá-los pediria a alta para qualquer miniatura.
      const px = entry.contentRect.width * (MOBILE ? 1 : window.devicePixelRatio || 1);
      setGridWant((before) => wantForWidth(px, before));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [variant]);
  const want: Want = !windowVisible || isMini ? "low" : variant === "stage" ? "high" : gridWant;
  useEffect(() => {
    if (!participant.isLocal) demand.set(key, consumer, want);
  }, [demand, key, consumer, want, participant.isLocal]);
  useEffect(() => () => demand.set(key, consumer, null), [demand, key, consumer]);

  const name = participant.name || participant.identity || (participant.isLocal ? "Você" : "Participante");
  const label = trackLabel(trackRef);
  const isStage = variant === "stage";

  // Controle remoto: só a tela de quem anuncia `rc.v` compatível (app de
  // Windows, tela inteira, recurso ligado) oferece "Pedir controle".
  const rcVersion = useParticipantAttribute(ATTR_VERSION, { participant });
  const rcUnattended = useParticipantAttribute(ATTR_UNATTENDED, { participant }) === "1";
  const android = useParticipantAttribute(ATTR_OS, { participant }) === "android";
  const secureDesktop = useParticipantAttribute(ATTR_UAC, { participant }) === "1" && isScreen;
  const rs = remote.state;
  const isTarget = rs.phase !== "idle" && rs.target === participant.identity && isScreen;
  const controlling =
    isTarget && rs.phase === "active" && trackRef.publication?.trackSid === rs.trackSid;
  const requesting = isTarget && (rs.phase === "requesting" || rs.phase === "authenticating");
  const canRequest =
    isScreen && !participant.isLocal && hasVideo && rcVersion === String(RC_VERSION) && rs.phase === "idle";
  const canDirect = canRequest && rcUnattended;

  // Em tela cheia, nome e ações só aparecem quando o mouse mexe, e somem (com
  // o cursor) depois de um tempo parado: o quadro é para ser assistido.
  const [chromeAwake, setChromeAwake] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!isFullscreen || !el) {
      setChromeAwake(true);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wake = () => {
      setChromeAwake(true);
      clearTimeout(timer);
      timer = setTimeout(() => setChromeAwake(false), FULLSCREEN_IDLE_MS);
    };
    wake();
    el.addEventListener("pointermove", wake);
    el.addEventListener("pointerdown", wake);
    el.addEventListener("keydown", wake);
    return () => {
      clearTimeout(timer);
      el.removeEventListener("pointermove", wake);
      el.removeEventListener("pointerdown", wake);
      el.removeEventListener("keydown", wake);
    };
  }, [isFullscreen]);
  const chromeHidden = isFullscreen ? !chromeAwake : isStage && !awake;

  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  /* --- Zoom -----------------------------------------------------------------
     No destaque: a roda aproxima no ponto do mouse (a pinça do touchpad
     também), e com zoom, arrastar passeia pela imagem. Guardado em fração do
     quadro, para a tela cheia não desalinhar o que se estava olhando.
     Controlando o PC remoto não há zoom: o clique tem de cair onde se vê. */
  const zoomable = isStage && hasVideo && !controlling && !secureDesktop;
  const [zoom, setZoom] = useState<Zoom>(NO_ZOOM);
  const zoomed = zoom.s > 1;
  useEffect(() => {
    setZoom(NO_ZOOM);
  }, [key, zoomable]);
  useEffect(() => {
    const el = ref.current;
    if (!el || !zoomable) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      const factor = wheelFactor(event.deltaY, event.deltaMode, event.ctrlKey);
      setZoom((z) => zoomAt(z, factor, (event.clientX - r.left) / r.width, (event.clientY - r.top) / r.height, 1, 1));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomable]);
  // Pinça: com dois dedos, a imagem segue o meio deles (e o arrasto de um dedo só para).
  useEffect(() => {
    const el = ref.current;
    if (!el || !zoomable) return;
    const fingers = new Map<number, { x: number; y: number }>();
    const center = () => {
      const [a, b] = [...fingers.values()];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
    };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "touch") fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size === 2) {
        gesture.current = null;
        movedRef.current = true;
      }
    };
    const onMove = (e: PointerEvent) => {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      if (fingers.size !== 2) return void fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const from = center();
      f.x = e.clientX;
      f.y = e.clientY;
      const to = center();
      const r = el.getBoundingClientRect();
      if (from.d === 0 || r.width === 0 || r.height === 0) return;
      setZoom((z) =>
        panBy(
          zoomAt(z, to.d / from.d, (from.x - r.left) / r.width, (from.y - r.top) / r.height, 1, 1),
          (to.x - from.x) / r.width,
          (to.y - from.y) / r.height,
          1,
          1,
        ),
      );
    };
    const onEnd = (e: PointerEvent) => void fingers.delete(e.pointerId);
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
    };
  }, [zoomable]);
  const zoomBy = (factor: number) => setZoom((z) => zoomAt(z, factor, 0.5, 0.5, 1, 1));

  /* --- Segurar e arrastar ----------------------------------------------------
     Com zoom, arrastar passeia pela imagem. Sem zoom, o destaque e as
     miniaturas saem do lugar: quem solta decide (canto ou meio). */
  const dragKind = controlling || ownFullscreen ? null : isStage ? "stage" : isMini ? "mini" : null;
  const gesture = useRef<{ x: number; y: number; id: number; mode: "pan" | "drag"; z0: Zoom } | null>(null);
  const movedRef = useRef(false);
  const clickTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(clickTimer.current), []);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    // O segundo dedo é da pinça, não de um arrasto novo.
    if (!event.isPrimary) return;
    movedRef.current = false;
    if (event.button !== 0 || menu) return;
    if ((event.target as HTMLElement).closest("button, a, input, [role=menu]")) return;
    const mode = zoomable && zoomed ? "pan" : dragKind && onDragTile ? "drag" : null;
    if (!mode) return;
    gesture.current = { x: event.clientX, y: event.clientY, id: event.pointerId, mode, z0: zoom };
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId) return;
    const dx = event.clientX - g.x;
    const dy = event.clientY - g.y;
    if (!movedRef.current) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      movedRef.current = true;
      if (g.mode === "drag") {
        gesture.current = null;
        if (dragKind && onDragTile) onDragTile(dragKind, key, event.clientX, event.clientY);
        return;
      }
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const el = ref.current;
    if (!el || el.clientWidth === 0 || el.clientHeight === 0) return;
    setZoom(panBy(g.z0, dx / el.clientWidth, dy / el.clientHeight, 1, 1));
  };
  const endGesture = () => {
    gesture.current = null;
  };

  // Nome e zoom do destaque fogem do canto das miniaturas.
  const labelRight = isStage && avoidCorner === "bottom-left";
  const zoomLeft = avoidCorner === "top-right";
  const showZoomBar = zoomable && (zoomed || isScreen);

  return (
    <div
      ref={ref}
      data-rc-controlled={controlling ? "" : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endGesture}
      onPointerCancel={endGesture}
      // Controlando, o clique, o duplo clique e o botão direito são do PC remoto.
      onClick={(event) => {
        // Arrastou (ou passeou com zoom): não é clique. Com zoom, clicar não troca de vista.
        if (movedRef.current || zoomed) return;
        if (controlling || isFullscreen || menu || !onActivate) return;
        // No toque, tocar no destaque só traz os controles; a grade fica no menu.
        if (MOBILE && isStage) return;
        if ((event.target as HTMLElement).closest("button, a, input, [role=menu]")) return;
        // Espera um instante: o segundo clique de um duplo é tela cheia, não troca de vista.
        clearTimeout(clickTimer.current);
        if (event.detail > 1) return;
        clickTimer.current = setTimeout(onActivate, 220);
      }}
      onDoubleClick={(event) => {
        clearTimeout(clickTimer.current);
        if (controlling) return;
        if ((event.target as HTMLElement).closest("button, a, input, [role=menu]")) return;
        if (ownFullscreen) onToggleFullscreen(ref.current);
        else onStageFullscreen(key);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        if (!controlling) setMenu({ x: event.clientX, y: event.clientY });
      }}
      className={cn(
        "group relative flex h-full w-full touch-none items-center justify-center overflow-hidden",
        isStage ? "bg-monitor" : "bg-[#1e1f22] [border-radius:var(--radius-cell)]",
        "outline outline-2 -outline-offset-2 transition-[outline-color,opacity] duration-200",
        controlling ? "outline-live" : speaking && !isScreen && !isStage ? "outline-ok" : "outline-transparent",
        zoomed ? "cursor-grab active:cursor-grabbing" : onActivate && !controlling && "cursor-pointer",
        isFullscreen && "[border-radius:0]",
        chromeHidden && "cursor-none",
        isStage && draggingKey === key && "opacity-50",
      )}
    >
      {isLeft ? (
        <div className={cn("flex flex-col items-center px-3 text-center text-white", isMini ? "gap-1" : "gap-2")}>
          <EyeOff size={isMini ? 18 : 26} strokeWidth={1.5} aria-hidden className="text-white/70" />
          {isMini ? null : (
            <p className="text-[0.8125rem] text-white/80">Você saiu desta transmissão. A tela e o som não chegam até você.</p>
          )}
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              leftShares.rejoin(participant.identity);
            }}
            onDoubleClick={(event) => event.stopPropagation()}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md bg-white/15 font-medium text-white transition-colors hover:bg-white/25",
              isMini ? "px-2 py-1 text-[0.75rem]" : "px-3 py-1.5 text-[0.8125rem]",
            )}
          >
            <Eye size={14} strokeWidth={1.75} aria-hidden />
            {isMini ? "Voltar" : "Voltar à transmissão"}
          </button>
        </div>
      ) : isMirror ? (
        <div className="flex flex-col items-center gap-2 px-3 text-center text-white">
          <MonitorUp size={isMini ? 18 : 28} strokeWidth={1.5} aria-hidden className="text-[#ff8a90]" />
          {isMini ? null : <p className="text-[0.8125rem] text-white/80">Sua tela está no ar. Pode sair do app: ela continua.</p>}
        </div>
      ) : secureDesktop ? (
        <p role="status" className="px-4 text-center text-sm text-white">O Windows está exibindo um aviso protegido.</p>
      ) : hasVideo ? (
        <div
          data-zoom-layer=""
          className="h-full w-full origin-top-left"
          style={
            zoomed
              ? { transform: `translate(${zoom.x * 100}%, ${zoom.y * 100}%) scale(${zoom.s})`, willChange: "transform" }
              : undefined
          }
        >
          <VideoTrack
            trackRef={trackRef}
            className={cn(
              "h-full w-full",
              isScreen || variant === "stage" || isFullscreen ? "object-contain" : "object-cover",
              participant.isLocal && !isScreen && !facesAway(trackRef) && "-scale-x-100",
            )}
          />
        </div>
      ) : (
        <span
          aria-hidden
          className={cn(
            "flex items-center justify-center rounded-full bg-white/10 font-semibold text-white/85",
            isStage ? "size-24 text-[2rem]" : isMini ? "size-11 text-[1rem]" : "size-16 text-[1.375rem]",
          )}
        >
          {initials(name)}
        </span>
      )}

      {/* Zoom do destaque: −, a porcentagem (clique volta a 100%) e +. */}
      {showZoomBar ? (
        <div
          role="group"
          aria-label="Zoom"
          onDoubleClick={(event) => event.stopPropagation()}
          className={cn(
            "absolute top-3 z-10 flex items-center gap-0.5 rounded-lg bg-black/70 p-0.5 text-white backdrop-blur-sm transition-[opacity,transform] duration-200",
            zoomLeft ? "left-3" : "right-3",
            chromeHidden && "pointer-events-none -translate-y-1 opacity-0",
          )}
        >
          <button
            type="button"
            aria-label="Afastar"
            title="Afastar (roda do mouse)"
            disabled={!zoomed}
            onClick={(event) => {
              event.stopPropagation();
              zoomBy(1 / 1.25);
            }}
            className="flex size-7 items-center justify-center rounded-md transition-colors hover:bg-white/15 disabled:opacity-40"
          >
            <ZoomOut size={15} strokeWidth={2} aria-hidden />
          </button>
          <button
            type="button"
            aria-label={zoomed ? `Zoom em ${Math.round(zoom.s * 100)}%. Voltar a 100%` : "Zoom em 100%"}
            title={zoomed ? "Voltar a 100%" : "Role a roda do mouse sobre a tela para aproximar"}
            onClick={(event) => {
              event.stopPropagation();
              setZoom(NO_ZOOM);
            }}
            className="h-7 min-w-[3.25rem] rounded-md px-1.5 text-[0.75rem] font-semibold tabular-nums transition-colors hover:bg-white/15"
          >
            {Math.round(zoom.s * 100)}%
          </button>
          <button
            type="button"
            aria-label="Aproximar"
            title="Aproximar (roda do mouse)"
            disabled={zoom.s >= ZOOM_MAX}
            onClick={(event) => {
              event.stopPropagation();
              zoomBy(1.25);
            }}
            className="flex size-7 items-center justify-center rounded-md transition-colors hover:bg-white/15 disabled:opacity-40"
          >
            <ZoomIn size={15} strokeWidth={2} aria-hidden />
          </button>
        </div>
      ) : null}

      {controlling && rs.phase === "active" ? (
        <>
          {rs.adminView && rs.adminView.desktop !== "normal" ? (
            <SecureDesktop
              key={rs.adminView.desktop === "prompt" ? rs.adminView.generation : rs.adminView.desktop}
              view={rs.adminView}
              onClick={remote.adminClick}
              frame={rs.adminImage}
            />
          ) : !secureDesktop && hasVideo && MOBILE ? (
            <TouchSurface
              state={rs}
              rtt={remote.rtt}
              android={android}
              fullscreen={isFullscreen}
              send={remote.send}
              sendClip={remote.sendClip}
              onPeerPointer={remote.onPeerPointer}
              onFullscreen={() => (stageFullscreen ? onStageFullscreen(key) : onToggleFullscreen(ref.current))}
              onShowCall={onShowCall}
              onStop={remote.stop}
              onAdmin={rs.adminStatus === "enabled" ? remote.stopAdmin : remote.requestAdmin}
            />
          ) : !secureDesktop && hasVideo ? (
            <ControlOverlay
              send={remote.send}
              sendClip={remote.sendClip}
              label={`Tela de ${name}, controlada por você`}
              peerName={name}
              onPeerPointer={remote.onPeerPointer}
            />
          ) : null}
          <ControlToolbar
            state={rs}
            rtt={remote.rtt}
            // A doca mora na chamada: em tela cheia só deste quadro, ela não está à vista.
            quick={ownFullscreen ? { ...callQuick, onToggleDock: undefined } : callQuick}
            clip={remote.clipNotice}
            hidden={chromeHidden}
            bar={isFullscreen && !MOBILE}
            android={android}
            textOpen={rcTextOpen}
            setTextOpen={setRcTextOpen}
            onFullscreen={() => (stageFullscreen ? onStageFullscreen(key) : onToggleFullscreen(ref.current))}
            onStop={remote.stop}
            onAdmin={rs.adminStatus === "enabled" ? remote.stopAdmin : remote.requestAdmin}
            send={remote.send}
          />
        </>
      ) : null}

      {/* Identificação: no destaque, um monitorzinho (ou a câmera) e o nome de
          quem é, só com o mouse mexendo; na grade, sempre. Oculta enquanto
          controla para não tapar o canto da tela remota. */}
      {!controlling ? (
        <div
          className={cn(
            "pointer-events-none absolute flex max-w-[calc(100%-4.5rem)] items-center gap-1.5 bg-black/70 font-semibold text-white transition-[opacity,transform] duration-200",
            isStage
              ? cn("bottom-4 rounded-lg py-1.5 pr-3 pl-2.5 text-[0.9375rem]", labelRight ? "right-4 sm:right-20" : "left-4")
              : isMini
                ? "bottom-1.5 left-1.5 max-w-[calc(100%-3rem)] rounded px-1.5 py-px text-[0.6875rem]"
                : "bottom-2 left-2 rounded-md px-2 py-0.5 text-[0.8125rem]",
            chromeHidden && "translate-y-1 opacity-0",
          )}
        >
          {isScreen ? (
            <Monitor size={isStage ? 17 : 13} strokeWidth={2} aria-hidden className="shrink-0" />
          ) : isStage ? (
            <Video size={17} strokeWidth={2} aria-hidden className="shrink-0" />
          ) : null}
          <span className="truncate">{isStage ? name : isScreen ? label : name}</span>
          {!isScreen && micMuted ? (
            <>
              <MicOff size={isStage ? 15 : 13} strokeWidth={2} aria-hidden className="shrink-0 text-[#f23f43]" />
              <span className="sr-only">, microfone mudo</span>
            </>
          ) : null}
          {!participant.isLocal && !isLeft && (!isScreen || participant.getTrackPublication(Track.Source.ScreenShareAudio)) ? (
            <VolumeBadge
              participant={participant as RemoteParticipant}
              kind={isScreen ? "screen" : "voice"}
              size={isStage ? 15 : 13}
            />
          ) : null}
        </div>
      ) : null}

      {requesting ? (
        <div role="status" className="absolute top-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-lg bg-black/75 py-1 pr-1 pl-3 text-[0.8125rem] font-medium text-white">
          <LoaderCircle size={14} strokeWidth={2} aria-hidden className="animate-spin" />
          Pedindo controle a {name}…
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              remote.cancel();
            }}
            onDoubleClick={(event) => event.stopPropagation()}
            className="rounded-md px-2 py-1 text-[0.75rem] font-semibold text-white/80 transition-colors hover:bg-white/15 hover:text-white"
          >
            Cancelar
          </button>
        </div>
      ) : null}

      {/* Na grade, o "···" abre o mesmo menu do botão direito; na miniatura, só com o mouse em cima. */}
      {!isStage && !controlling ? (
        <button
          type="button"
          aria-label={`Mais opções de ${label}`}
          title="Mais opções"
          onClick={(event) => {
            event.stopPropagation();
            const r = event.currentTarget.getBoundingClientRect();
            setMenu({ x: r.left, y: r.bottom + 4 });
          }}
          onDoubleClick={(event) => event.stopPropagation()}
          className={cn(
            "absolute flex items-center justify-center rounded-md bg-black/70 text-white transition-[background-color,opacity] hover:bg-black/90",
            isMini
              ? "right-1.5 bottom-1.5 h-5 w-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:h-7 pointer-coarse:w-8 pointer-coarse:opacity-100"
              : "right-2 bottom-2 h-6 w-8",
          )}
        >
          <MoreHorizontal size={isMini ? 14 : 16} strokeWidth={2} aria-hidden />
        </button>
      ) : null}

      {/* No toque não há botão direito: as ações do destaque ficam à vista. */}
      {MOBILE && isStage && !controlling && !requesting ? (
        <div
          onDoubleClick={(event) => event.stopPropagation()}
          className={cn(
            "absolute top-3 z-10 flex items-center gap-1.5 text-white transition-opacity duration-200",
            zoomLeft ? "right-3" : "left-3",
            chromeHidden && "pointer-events-none opacity-0",
          )}
        >
          {canRequest ? (
            <button
              type="button"
              onClick={() => (canDirect ? onDirectControl(participant) : remote.request(participant))}
              className="flex h-10 items-center gap-1.5 rounded-lg bg-black/70 px-3 text-[0.8125rem] font-semibold active:bg-black/90"
            >
              <MousePointer2 size={16} strokeWidth={2} aria-hidden />
              Controlar
            </button>
          ) : null}
          <button
            type="button"
            aria-label={`Mais opções de ${label}`}
            onClick={(event) => {
              const r = event.currentTarget.getBoundingClientRect();
              setMenu({ x: r.left, y: r.bottom + 4 });
            }}
            className="flex size-10 items-center justify-center rounded-lg bg-black/70 active:bg-black/90"
          >
            <MoreHorizontal size={18} strokeWidth={2} aria-hidden />
          </button>
        </div>
      ) : null}

      {menu ? (
        <TileMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            MOBILE && isStage && onActivate
              ? {
                  label: "Ver todos em grade",
                  icon: <LayoutGrid size={14} strokeWidth={1.75} aria-hidden />,
                  onSelect: onActivate,
                }
              : null,
            !participant.isLocal
              ? {
                  label: themeOf(participant) ? `Tema de ${name} (travado)` : `Escolher tema para ${name}`,
                  icon: <Palette size={14} strokeWidth={1.75} aria-hidden />,
                  onSelect: () => onThemeFor(participant),
                }
              : null,
            canLeave
              ? isLeft
                ? {
                    label: "Voltar à transmissão",
                    icon: <Eye size={14} strokeWidth={1.75} aria-hidden />,
                    onSelect: () => leftShares.rejoin(participant.identity),
                  }
                : {
                    label: "Sair da transmissão",
                    icon: <EyeOff size={14} strokeWidth={1.75} aria-hidden />,
                    onSelect: () => {
                      if (ownFullscreen) onToggleFullscreen(ref.current);
                      leftShares.leave(participant.identity);
                    },
                  }
              : null,
            canDirect
              ? {
                  label: "Acesso direto (admin)",
                  icon: <KeyRound size={14} strokeWidth={1.75} aria-hidden />,
                  onSelect: () => onDirectControl(participant),
                }
              : null,
            canRequest
              ? {
                  label: "Pedir controle",
                  icon: <MousePointer2 size={14} strokeWidth={1.75} aria-hidden />,
                  onSelect: () => remote.request(participant),
                }
              : null,
            // No Android toda janela à parte é flutuante.
            MOBILE
              ? null
              : {
                  label: "Abrir em nova janela",
                  icon: <ExternalLink size={14} strokeWidth={1.75} aria-hidden />,
                  disabled: !hasVideo,
                  onSelect: () => onPopout(trackRef, label),
                },
            {
              label: "Janela flutuante",
              icon: <PictureInPicture2 size={14} strokeWidth={1.75} aria-hidden />,
              disabled: !hasVideo,
              onSelect: () => onPopout(trackRef, label, true),
            },
            !isStage && canSideBySide && !isPinned
              ? {
                  label: "Pôr lado a lado no destaque",
                  icon: <Columns2 size={14} strokeWidth={1.75} aria-hidden />,
                  onSelect: () => onSideBySide(key),
                }
              : null,
            {
              label: isPinned ? "Soltar do destaque" : "Fixar em destaque",
              icon: isPinned ? (
                <PinOff size={14} strokeWidth={1.75} aria-hidden />
              ) : (
                <Pin size={14} strokeWidth={1.75} aria-hidden />
              ),
              onSelect: () => onTogglePin(key),
            },
            {
              label: isFullscreen ? "Sair da tela cheia" : "Tela cheia",
              icon: <Maximize2 size={14} strokeWidth={1.75} aria-hidden />,
              onSelect: () => (ownFullscreen ? onToggleFullscreen(ref.current) : onStageFullscreen(key)),
            },
            zoomable && zoomed
              ? {
                  label: "Voltar o zoom a 100%",
                  icon: <ZoomOut size={14} strokeWidth={1.75} aria-hidden />,
                  onSelect: () => setZoom(NO_ZOOM),
                }
              : null,
            hasVideo
              ? {
                  label: "Estatísticas do fluxo",
                  icon: <Activity size={14} strokeWidth={1.75} aria-hidden />,
                  onSelect: () => onStats(key),
                }
              : null,
            requesting
              ? {
                  label: "Cancelar o pedido de controle",
                  icon: <X size={14} strokeWidth={1.75} aria-hidden />,
                  onSelect: remote.cancel,
                }
              : null,
          ]}
          extra={
            !participant.isLocal && !isLeft ? (
              <ParticipantVolume
                participant={participant as RemoteParticipant}
                kind={isScreen ? "screen" : "voice"}
                tone="sheet"
              />
            ) : null
          }
        />
      ) : null}
    </div>
  );
}

const FULLSCREEN_IDLE_MS = 2500;

type TileMenuItem = {
  label: string;
  icon: React.ReactNode;
  disabled?: boolean;
  onSelect: () => void;
};

/**
 * Menu do botão direito num quadro. Fica dentro do próprio quadro (com
 * `position: fixed`) para continuar visível quando o quadro está em tela cheia.
 */
function TileMenu({
  x,
  y,
  items,
  extra,
  onClose,
}: {
  x: number;
  y: number;
  items: (TileMenuItem | null)[];
  /** Controle que não é ação (o volume), embaixo das ações. */
  extra?: React.ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // Encosta o menu para dentro da janela quando o clique foi perto da borda.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
    });
    el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [x, y]);

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      role="menu"
      onContextMenu={(event) => event.preventDefault()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      className="fixed z-[70] min-w-[15rem] bg-band-2 p-1.5 text-ink shadow-overlay [border-radius:var(--radius-cell)]"
      style={pos}
    >
      {items
        .filter((item): item is TileMenuItem => item !== null)
        .map((item) => (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={(event) => {
              event.stopPropagation();
              onClose();
              item.onSelect();
            }}
            className="group/mi flex h-8 w-full items-center gap-2.5 px-2 text-left text-[0.8125rem] font-medium transition-colors hover:bg-signal hover:text-on-signal focus-visible:bg-signal focus-visible:text-on-signal focus:outline-none disabled:pointer-events-none disabled:opacity-40 [border-radius:4px]"
          >
            <span className="shrink-0 text-ink-2 group-hover/mi:text-on-signal group-focus-visible/mi:text-on-signal">{item.icon}</span>
            {item.label}
          </button>
        ))}
      {extra ? (
        <div className="mt-1 border-t border-rule px-1 pt-2 pb-1">
          <p className="mb-1 px-1 text-[0.6875rem] font-semibold text-ink-3">Volume (só para você)</p>
          {extra}
        </div>
      ) : null}
    </div>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : "";
  return (first + last).toUpperCase();
}

function EmptyStage({ onShare }: { onShare: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 bg-sheet px-6 text-center shadow-lift [border-radius:var(--radius-sheet)]">
      <LogoMark className="size-10" />
      <div>
        <p className="text-[1.0625rem] font-semibold tracking-[-0.01em] text-ink">
          Ninguém está transmitindo ainda
        </p>
        <p className="mt-1.5 max-w-[40ch] text-[0.875rem] leading-[1.55] text-ink-2">
          Compartilhe a tela inteira ou {MOBILE ? "um app só" : "uma janela"}. O {SYSTEM_SOUND} vai junto, sem a voz da
          chamada.
        </p>
      </div>
      <button
        type="button"
        onClick={onShare}
        className={buttonClass("primary", "lg")}
      >
        <MonitorUp size={17} strokeWidth={1.75} aria-hidden />
        Compartilhar tela
      </button>
    </div>
  );
}

function ControlledPill({
  name,
  paused,
  elevated,
  elevating,
  onElevate,
  admin,
  onPause,
  onStop,
}: {
  name: string;
  paused: boolean;
  /** Janela de administrador na frente: quem controla não alcança sem "Liberar". */
  elevated: boolean;
  elevating: boolean;
  onElevate: () => void;
  admin: boolean;
  onPause: () => void;
  onStop: () => void;
}) {
  return (
    <div
      role="status"
      className="mr-1 flex h-9 items-center gap-1 border border-alert-line bg-alert-wash pr-1 pl-2.5 text-[0.8125rem] text-alert [border-radius:var(--radius-cell)]"
      title={MOBILE ? undefined : `Parar a qualquer momento: ${PANIC_SHORTCUT_LABEL}`}
    >
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full bg-live", !paused && "animate-pulse")} />
      <span className="max-w-[14rem] min-w-0 truncate font-medium max-sm:max-w-[7rem]">
        {paused ? `Controle de ${name} pausado` : `${name} está controlando`}
      </span>
      {admin ? (
        <button
          type="button"
          onClick={() => window.myscreen.remote.stopAdmin()}
          title="Revogar acesso aos avisos do UAC"
          className="h-7 px-2 text-[0.75rem] font-semibold hover:bg-alert-wash-2"
        >
          Revogar UAC
        </button>
      ) : null}
      {elevated && !paused ? (
        <button
          type="button"
          onClick={onElevate}
          disabled={elevating}
          title={`Há uma janela de administrador na frente (jogo, instalador). Deixa ${name} mexer nela; o Windows vai pedir confirmação.`}
          className="ml-1 h-7 border border-alert-line px-2 text-[0.75rem] font-semibold transition-colors hover:bg-alert-wash-2 disabled:opacity-60 [border-radius:var(--radius-cell)]"
        >
          {elevating ? "Aguardando…" : "Liberar"}
        </button>
      ) : null}
      <button
        type="button"
        onClick={onPause}
        className="ml-1 h-7 px-2 text-[0.75rem] font-semibold transition-colors hover:bg-alert-wash-2 [border-radius:var(--radius-cell)]"
      >
        {paused ? "Retomar" : "Pausar"}
      </button>
      <button
        type="button"
        onClick={onStop}
        className="h-7 bg-[#b42318] px-2.5 text-[0.75rem] font-semibold text-white transition-colors hover:bg-[#912018] [border-radius:var(--radius-cell)]"
      >
        Parar
      </button>
    </div>
  );
}

/** Na barra da sala enquanto grava: quantos arquivos e há quanto tempo. */
function RecordingPill({ count, since, onClick }: { count: number; since: number; onClick: () => void }) {
  const now = useNow(true);
  return (
    <button
      type="button"
      onClick={onClick}
      title="Gravações em andamento"
      className="mr-1 flex h-9 items-center gap-2 border border-alert-line bg-alert-wash px-2.5 text-[0.8125rem] font-medium text-alert transition-colors hover:bg-alert-wash-2 [border-radius:var(--radius-cell)]"
    >
      <span aria-hidden className="size-2 shrink-0 animate-pulse rounded-full bg-live" />
      <span>{count > 1 ? `Gravando ${count}` : "Gravando"}</span>
      <span className="font-mono text-[0.75rem] [font-variant-numeric:tabular-nums]">{formatElapsed(now - since)}</span>
    </button>
  );
}

type RoomNotice = { key: string; text: string; dismiss: () => void };

/**
 * Avisos da sala ao lado do nome, sem faixa sobre o palco: rede instável e
 * reconexão em texto curto; o resto vira um aviso só (o mais novo, com "+N"),
 * que abre a lista ao clicar.
 */
function RoomStatus({
  reconnecting,
  unstable,
  notices,
  audioBlocked,
  onResumeAudio,
  onDismissAudio,
}: {
  reconnecting: string | null;
  unstable: boolean;
  notices: RoomNotice[];
  audioBlocked: boolean;
  onResumeAudio: () => void;
  onDismissAudio: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const all: (RoomNotice & { action?: React.ReactNode })[] = [
    ...notices,
    ...(audioBlocked
      ? [
          {
            key: "audio",
            text: "A reprodução de áudio foi bloqueada.",
            dismiss: onDismissAudio,
            action: (
              <button
                type="button"
                onClick={onResumeAudio}
                className="shrink-0 border border-rule-2 bg-sheet px-2 py-0.5 text-[0.75rem] font-semibold text-ink transition-colors hover:border-rule-3 [border-radius:var(--radius-cell)]"
              >
                Retomar áudio
              </button>
            ),
          },
        ]
      : []),
  ];
  const latest = all.at(-1);

  useEffect(() => {
    if (all.length === 0) setOpen(false);
  }, [all.length]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      {reconnecting ? (
        <span role="status" className="shrink-0 text-[0.75rem] text-warn">
          {reconnecting}
        </span>
      ) : unstable ? (
        <span role="status" title="A qualidade da sua rede caiu." className="shrink-0 text-[0.75rem] text-warn">
          Rede instável
        </span>
      ) : null}
      {latest ? (
        <div ref={ref} className="relative min-w-0">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            title={latest.text}
            className="flex h-7 max-w-[26rem] min-w-0 items-center gap-1.5 px-1.5 text-[0.75rem] text-ink-2 transition-colors hover:text-ink [border-radius:var(--radius-cell)] hover:bg-band"
          >
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warn-dot" />
            <span className="truncate">{latest.text}</span>
            {all.length > 1 ? (
              <span className="shrink-0 font-mono text-[0.6875rem] text-ink-3">+{all.length - 1}</span>
            ) : null}
          </button>
          <span role="status" aria-live="polite" className="sr-only">
            {latest.text}
          </span>
          {open ? (
            <div
              role="dialog"
              aria-label="Avisos"
              className="app-no-drag absolute top-full left-0 z-[70] mt-2 w-[24rem] max-w-[80vw] bg-sheet shadow-overlay [border-radius:var(--radius-cell)]"
            >
              {all.map((n) => (
                <div key={n.key} className="flex items-start gap-2.5 border-b border-rule px-3 py-2.5 last:border-b-0">
                  <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warn-dot" />
                  <p className="min-w-0 flex-1 text-[0.8125rem] leading-[1.45] text-ink-2">{n.text}</p>
                  {n.action}
                  <button
                    type="button"
                    aria-label="Dispensar aviso"
                    onClick={n.dismiss}
                    className="shrink-0 p-0.5 text-ink-3 transition-colors hover:text-ink"
                  >
                    <X size={14} strokeWidth={1.75} aria-hidden />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
