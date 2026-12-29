import { MOBILE, SYSTEM_NAME, SYSTEM_SOUND } from "@/lib/device";

import { ArrowRight, Mic, MicOff, Video, VideoOff, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  mobileAudioInputs,
  normalizeAudioOutputPref,
  type MediaPrefs,
} from "@shared/media";
import { Button, Field, Select, Sheet, Stamp, inputClass } from "@/components/sheet";
import { supportsAudioOutputChange, useAudioOutputList } from "@/lib/audioOutput";
import { writeMediaPrefs } from "@/lib/storage";
import { playCallCue } from "./callSounds";

/** O VU empurra estado para o React a 10 Hz; 60 Hz de re-render é caro e invisível. */
const METER_THROTTLE_MS = 100;
/** Abaixo disso o ruído de fundo da sala já passa. */
const MIC_LIVE_THRESHOLD = 5;

export interface GreenRoomJoinConfig {
  nickname: string;
  password?: string;
  audioEnabled: boolean;
  videoEnabled: boolean;
  audioDeviceId?: string;
  videoDeviceId?: string;
  audioOutputId?: string;
}

interface GreenRoomProps {
  roomId: string;
  roomTitle: string;
  isLocked: boolean;
  initialNickname?: string;
  /** Últimos estados salvos: mic/câmera ligados e os aparelhos escolhidos. */
  initialMedia?: MediaPrefs;
  /**
   * Precisa resolver `true` para travar o lobby. Só o valor estritamente `true`
   * conta: qualquer outro resolutions deixa a pessoa dentro da sala sem token e
   * com um botão travado.
   */
  onJoin: (config: GreenRoomJoinConfig) => Promise<boolean | void>;
}

type DeviceKind = "microfone" | "câmera";
/** "missing": o PC não tem o aparelho; não é defeito, e não pede nada da pessoa. */
type DeviceProblem = { kind: "missing" | "busy" | "privacy" | "other"; message: string };

/**
 * Cada aparelho falha por conta própria: PC sem webcam continua com microfone.
 */
function describeProblem(error: unknown, what: DeviceKind): DeviceProblem {
  const name = error instanceof DOMException ? error.name : "";
  const the = what === "câmera" ? "A câmera" : "O microfone";
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return {
      kind: "missing",
      message:
        what === "câmera"
          ? "Nenhuma câmera encontrada. Dá para entrar normalmente sem ela."
          : "Nenhum microfone encontrado. Você entra só ouvindo.",
    };
  }
  if (name === "NotReadableError") {
    return { kind: "busy", message: `${the} está em uso por outro aplicativo (Teams, OBS, Discord). Feche-o e clique no botão para tentar de novo.` };
  }
  if (name === "NotAllowedError") {
    // O app já concede a permissão: quem bloqueia aqui é o Windows.
    return {
      kind: "privacy",
      message: `O ${SYSTEM_NAME} está bloqueando ${what === "câmera" ? "a câmera" : "o microfone"}. ${MOBILE ? "Libere em Permissões, nos dados do app." : "Em Configurações → Privacidade, libere o acesso para aplicativos da área de trabalho."}`,
    };
  }
  return { kind: "other", message: `Não foi possível abrir ${what === "câmera" ? "a câmera" : "o microfone"} agora.` };
}

/** O aparelho escolhido não está mais no PC. */
function isGone(error: unknown): boolean {
  return error instanceof DOMException && (error.name === "OverconstrainedError" || error.name === "NotFoundError");
}

export function GreenRoom({
  roomId,
  roomTitle,
  isLocked,
  initialNickname = "",
  initialMedia,
  onJoin,
}: GreenRoomProps) {
  const [nickname, setNickname] = useState(initialNickname);
  const [password, setPassword] = useState("");
  const [audioEnabled, setAudioEnabled] = useState(initialMedia?.audioEnabled ?? true);
  const [videoEnabled, setVideoEnabled] = useState(initialMedia?.videoEnabled ?? true);
  const [joining, setJoining] = useState(false);

  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const canSelectOutput = supportsAudioOutputChange();
  const { outputs: outputDevices, defaultLabel: defaultOutputLabel, nativeHint: outputHint } = useAudioOutputList();
  /** "" = o padrão do Windows. */
  const [selectedAudioId, setSelectedAudioId] = useState(initialMedia?.audioInputId ?? "");
  const [selectedVideoId, setSelectedVideoId] = useState(initialMedia?.videoInputId ?? "");
  const [selectedOutputId, setSelectedOutputId] = useState(normalizeAudioOutputPref(initialMedia?.audioOutputId));

  const [audioProblem, setAudioProblem] = useState<DeviceProblem | null>(null);
  const [videoProblem, setVideoProblem] = useState<DeviceProblem | null>(null);
  // Mudam para abrir o aparelho de novo (clique depois de um erro, aparelho plugado).
  const [audioTry, setAudioTry] = useState(0);
  const [videoTry, setVideoTry] = useState(0);

  const [isCapturing, setIsCapturing] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const meterTrackRef = useRef<HTMLDivElement>(null);
  const meterBarRef = useRef<HTMLDivElement>(null);
  const micIconRef = useRef<SVGSVGElement | null>(null);

  // Sem trilha viva a tecla não pode ficar acesa: seria a interface afirmar
  // "Captando" com nada atrás.
  const micLive = audioEnabled && audioProblem === null;
  const camLive = videoEnabled && videoProblem === null;

  const loadDevices = useCallback(async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setAudioDevices(list.filter((d) => d.kind === "audioinput" && d.deviceId !== ""));
      setVideoDevices(list.filter((d) => d.kind === "videoinput" && d.deviceId !== ""));
    } catch (error) {
      console.warn("Não foi possível listar os aparelhos:", error);
    }
  }, []);

  const problems = useRef({ audioProblem, videoProblem });
  problems.current = { audioProblem, videoProblem };
  useEffect(() => {
    void loadDevices();
    const onChange = () => {
      void loadDevices();
      // Plugou o que faltava: tenta sozinho.
      if (problems.current.audioProblem?.kind === "missing") setAudioTry((n) => n + 1);
      if (problems.current.videoProblem?.kind === "missing") setVideoTry((n) => n + 1);
    };
    navigator.mediaDevices.addEventListener("devicechange", onChange);
    return () => navigator.mediaDevices.removeEventListener("devicechange", onChange);
  }, [loadDevices]);

  /** A câmera só é aberta ligada: desligada, a luz dela fica apagada. */
  useEffect(() => {
    setVideoProblem(null);
    if (!videoEnabled) return;
    let active = true;
    let stream: MediaStream | null = null;
    const video = videoRef.current;
    navigator.mediaDevices
      .getUserMedia({ video: selectedVideoId ? { deviceId: { exact: selectedVideoId } } : true })
      .then((s) => {
        if (!active) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (video) video.srcObject = s;
        void loadDevices();
      })
      .catch((error: unknown) => {
        if (!active) return;
        // A câmera salva saiu do PC: volta ao padrão em vez de travar.
        if (selectedVideoId && isGone(error)) return setSelectedVideoId("");
        console.warn("Câmera indisponível:", error);
        setVideoProblem(describeProblem(error, "câmera"));
      });
    return () => {
      active = false;
      if (video) video.srcObject = null;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [videoEnabled, selectedVideoId, videoTry, loadDevices]);

  /** O microfone e o medidor de nível, também só com ele ligado. */
  useEffect(() => {
    setAudioProblem(null);
    if (!audioEnabled) return;
    let active = true;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let raf = 0;
    let lastPush = 0;

    const removeResumeListeners = () => {
      window.removeEventListener("pointerdown", resume);
      window.removeEventListener("keydown", resume);
    };

    // O Chromium só deixa o AudioContext rodar depois de um gesto, em alguns casos.
    const resume = () => {
      if (!ctx) return;
      const current = ctx;
      if (current.state === "running") {
        removeResumeListeners();
        if (active) setAudioBlocked(false);
        return;
      }
      void current
        .resume()
        .catch(() => {})
        .then(() => {
          if (!active) return;
          const running = current.state === "running";
          setAudioBlocked(!running);
          if (running) removeResumeListeners();
        });
    };
    window.addEventListener("pointerdown", resume);
    window.addEventListener("keydown", resume);

    const bar = meterBarRef.current;
    const meter = meterTrackRef.current;
    meter?.setAttribute("aria-valuenow", "0");
    navigator.mediaDevices
      .getUserMedia({ audio: selectedAudioId ? { deviceId: { exact: selectedAudioId } } : true })
      .then((s) => {
        if (!active) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        void loadDevices();
        ctx = new AudioContext();
        resume();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        ctx.createMediaStreamSource(s).connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const measure = (now: number) => {
          if (!active) return;
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (const v of data) sum += v;
          const level = Math.min(100, sum / data.length);
          const capturing = level > MIC_LIVE_THRESHOLD;
          // 60 Hz no DOM: a barra é o instrumento, não o estado do React.
          if (bar) bar.style.width = `${level}%`;
          micIconRef.current?.classList.toggle("text-ok", capturing);
          if (now - lastPush >= METER_THROTTLE_MS) {
            lastPush = now;
            meter?.setAttribute("aria-valuenow", String(Math.round(level)));
            setIsCapturing((prev) => (prev === capturing ? prev : capturing));
          }
          raf = requestAnimationFrame(measure);
        };
        raf = requestAnimationFrame(measure);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (selectedAudioId && isGone(error)) return setSelectedAudioId("");
        console.warn("Microfone indisponível:", error);
        setAudioProblem(describeProblem(error, "microfone"));
      });

    return () => {
      active = false;
      cancelAnimationFrame(raf);
      removeResumeListeners();
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close().catch(() => {});
      if (bar) bar.style.width = "0%";
      meter?.setAttribute("aria-valuenow", "0");
      setIsCapturing(false);
      setAudioBlocked(false);
    };
  }, [audioEnabled, selectedAudioId, audioTry, loadDevices]);

  function toggleAudio() {
    if (audioProblem) return setAudioTry((n) => n + 1);
    setAudioEnabled(!audioEnabled);
    writeMediaPrefs({ audioEnabled: !audioEnabled });
  }

  function toggleVideo() {
    if (videoProblem) return setVideoTry((n) => n + 1);
    setVideoEnabled(!videoEnabled);
    writeMediaPrefs({ videoEnabled: !videoEnabled });
  }

  async function handleJoinClick(event: React.SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (joining || !nickname.trim()) return;
    setJoining(true);

    const audioDeviceId = selectedDeviceId(selectedAudioId, audioDevices);
    const videoDeviceId = selectedDeviceId(selectedVideoId, videoDevices);
    const audioOutputId = canSelectOutput ? selectedDeviceId(selectedOutputId, outputDevices) : undefined;
    const entered =
      (await onJoin({
        nickname: nickname.trim(),
        password: password.trim() || undefined,
        // Aparelho com erro não tem trilha viva; o outro entra normalmente.
        audioEnabled: micLive,
        videoEnabled: camLive,
        audioDeviceId,
        videoDeviceId,
        audioOutputId,
      })) === true;

    if (!entered) {
      setJoining(false);
      return;
    }
    writeMediaPrefs({
      ...(audioDeviceId ? { audioInputId: audioDeviceId } : {}),
      ...(videoDeviceId ? { videoInputId: videoDeviceId } : {}),
      ...(canSelectOutput ? { audioOutputId: audioOutputId ?? "" } : {}),
    });
  }

  return (
    <Sheet>
      <div className="grid lg:grid-cols-[minmax(0,1fr)_23rem]">
        {/* O monitor de pré-visualização. Escuro como o da sala: é contra um
            fundo neutro que se avalia o que a câmera está vendo. */}
        <div className="border-b border-rule p-4 sm:p-5 lg:border-b-0 lg:border-r">
          <div className="relative aspect-video overflow-hidden bg-monitor [border-radius:calc(var(--radius-sheet)-4px)]">
            <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover" />
            {!camLive ? (
              <div className="absolute inset-0 flex items-center justify-center px-4">
                <span className="text-center text-[0.8125rem] text-monitor-ink">
                  {videoProblem ? (videoProblem.kind === "missing" ? "Sem câmera" : "Câmera sem acesso") : "Câmera desligada"}
                </span>
              </div>
            ) : null}
            {nickname.trim() ? (
              <span className="absolute bottom-3 left-3 max-w-[60%] truncate bg-black/55 px-2 py-1 text-[0.75rem] font-medium text-white [border-radius:6px]">
                {nickname.trim()}
              </span>
            ) : null}
            {/* As duas teclas ficam sobre a imagem, como na sala. */}
            <div className="absolute right-3 bottom-3 flex gap-2">
              <ToggleCell
                on={micLive}
                onClick={toggleAudio}
                disabled={joining}
                icon={
                  micLive ? (
                    <Mic ref={micIconRef} size={18} strokeWidth={1.75} aria-hidden />
                  ) : (
                    <MicOff size={18} strokeWidth={1.75} aria-hidden />
                  )
                }
                label={micLive ? "Microfone ligado" : audioProblem ? "Microfone sem acesso: clique para tentar de novo" : "Microfone mudo"}
                pressedLabel="Silenciar microfone"
                unpressedLabel="Ativar microfone"
              />
              <ToggleCell
                on={camLive}
                onClick={toggleVideo}
                disabled={joining}
                icon={
                  camLive ? (
                    <Video size={18} strokeWidth={1.75} aria-hidden />
                  ) : (
                    <VideoOff size={18} strokeWidth={1.75} aria-hidden />
                  )
                }
                label={camLive ? "Câmera ligada" : videoProblem ? "Câmera sem acesso: clique para tentar de novo" : "Câmera desligada"}
                pressedLabel="Desligar câmera"
                unpressedLabel="Ligar câmera"
              />
            </div>
          </div>

          {/* O VU. A barra anda a 60 Hz, o valor acessível a 10 Hz, e o estado
              também é escrito por extenso. */}
          <div className="mt-4">
            <div className="flex items-baseline justify-between">
              <span className="label-col">
                Nível do microfone
              </span>
              <span className="text-[0.75rem] text-ink-3">
                {!micLive ? "Indisponível" : isCapturing ? "Captando áudio" : "Silêncio"}
              </span>
            </div>
            <div
              ref={meterTrackRef}
              role="meter"
              aria-label="Nível do microfone"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuetext={
                !micLive
                  ? "Indisponível"
                  : isCapturing
                    ? "Captando áudio"
                    : "Silêncio"
              }
              className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-band-2"
            >
              <div ref={meterBarRef} className="h-full rounded-full bg-ok" style={{ width: "0%" }} />
            </div>
            {audioBlocked ? (
              <p className="mt-2 flex items-start gap-1.5 text-[0.75rem] leading-[1.5] text-ink-3">
                <Volume2 size={13} strokeWidth={1.5} aria-hidden className="mt-px shrink-0" />
                {MOBILE ? "Toque na tela" : "Clique ou pressione uma tecla"} para ativar a medição de áudio.
              </p>
            ) : null}
          </div>
        </div>

        {/* Identidade e acesso. */}
        <form onSubmit={handleJoinClick} aria-busy={joining} className="flex flex-col p-5 sm:p-6">
          <p className="label-col">Lobby pré-reunião</p>
          <h1 className="mt-1 truncate text-[1.25rem] font-semibold tracking-[-0.025em] text-ink">{roomTitle}</h1>
          <div className="mt-2 flex items-center gap-2">
            <span className="font-mono text-[0.75rem] text-ink-3">{roomId}</span>
            <Stamp state={isLocked ? "travado" : "pendente"}>{isLocked ? "Com senha" : "Aberta"}</Stamp>
          </div>

          <ProblemNote problem={audioProblem} privacy="microphone" label="Abrir privacidade do microfone" />
          <ProblemNote problem={videoProblem} privacy="webcam" label="Abrir privacidade da câmera" />

          <div className="mt-5 space-y-4">
            <Field label="Seu nome ou apelido" htmlFor="greenroom-nickname">
              <input
                id="greenroom-nickname"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="Ex: Henrique"
                autoComplete="nickname"
                maxLength={64}
                required
                disabled={joining}
                className={inputClass}
              />
            </Field>

            {isLocked ? (
              <Field label="Senha da reunião" htmlFor="greenroom-password">
                <input
                  id="greenroom-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Digite a senha da sala"
                  autoComplete="current-password"
                  required
                  disabled={joining}
                  className={inputClass}
                />
              </Field>
            ) : null}

            <Field label="Microfone" htmlFor="greenroom-audio-device">
              <Select
                id="greenroom-audio-device"
                value={selectedAudioId}
                onChange={(e) => {
                  setSelectedAudioId(e.target.value);
                  writeMediaPrefs({ audioInputId: e.target.value });
                }}
                disabled={joining || audioDevices.length === 0}
              >
                <option value="">{audioDevices.length === 0 ? "Nenhum aparelho encontrado" : `Padrão do ${SYSTEM_NAME}`}</option>
                {(MOBILE ? mobileAudioInputs(audioDevices) : audioDevices).map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Microfone ${d.deviceId.slice(0, 4)}`}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Câmera" htmlFor="greenroom-video-device">
              <Select
                id="greenroom-video-device"
                value={selectedVideoId}
                onChange={(e) => {
                  setSelectedVideoId(e.target.value);
                  writeMediaPrefs({ videoInputId: e.target.value });
                }}
                disabled={joining || videoDevices.length === 0}
              >
                <option value="">{videoDevices.length === 0 ? "Nenhum aparelho encontrado" : `Padrão do ${SYSTEM_NAME}`}</option>
                {videoDevices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Câmera ${d.deviceId.slice(0, 4)}`}
                  </option>
                ))}
              </Select>
            </Field>

            {canSelectOutput ? (
              <Field label="Saída de áudio (alto-falante)" htmlFor="greenroom-output-device">
                <div className="flex gap-2">
                  <Select
                    id="greenroom-output-device"
                    value={outputDevices.some((d) => d.deviceId === selectedOutputId) ? selectedOutputId : ""}
                    onChange={(e) => {
                      const next = normalizeAudioOutputPref(e.target.value);
                      setSelectedOutputId(next);
                      writeMediaPrefs({ audioOutputId: next });
                    }}
                    disabled={joining}
                    className="min-w-0 flex-1"
                  >
                    <option value="">
                      {defaultOutputLabel ? `Padrão do ${SYSTEM_NAME} (${defaultOutputLabel})` : `Padrão do ${SYSTEM_NAME}`}
                    </option>
                    {outputDevices.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Alto-falante ${d.deviceId.slice(0, 4)}`}
                      </option>
                    ))}
                  </Select>
                  <button
                    type="button"
                    disabled={joining}
                    title="Tocar som de teste na saída selecionada"
                    aria-label="Testar saída de áudio"
                    onClick={() => void playCallCue("join", selectedOutputId || undefined, outputHint)}
                    className="inline-flex shrink-0 items-center justify-center border border-rule-2 px-3 text-[0.8125rem] font-medium text-ink transition-colors hover:bg-band disabled:opacity-50 [border-radius:var(--radius-cell)]"
                  >
                    <Volume2 size={15} strokeWidth={1.75} aria-hidden className="text-ink-2" />
                  </button>
                </div>
              </Field>
            ) : null}
          </div>

          <Button
            type="submit"
            tone="primary"
            size="lg"
            disabled={!nickname.trim() || joining}
            className="mt-6 w-full"
          >
            {joining ? "Conectando…" : "Entrar na reunião"}
            <ArrowRight size={17} strokeWidth={1.75} aria-hidden />
          </Button>

          <p className="mt-3 text-[0.75rem] leading-[1.5] text-ink-3">
            Lá dentro você compartilha a tela com o {SYSTEM_SOUND} e a câmera ao mesmo tempo.
          </p>
        </form>
      </div>

    </Sheet>
  );
}

/** O aviso de um aparelho: vermelho quando dá para resolver, discreto quando só não existe. */
function ProblemNote({
  problem,
  privacy,
  label,
}: {
  problem: DeviceProblem | null;
  privacy: "webcam" | "microphone";
  label: string;
}) {
  if (!problem) return null;
  if (problem.kind === "missing") {
    return (
      <p role="status" className="mt-4 bg-band px-3 py-2.5 text-[0.8125rem] leading-[1.5] text-ink-2 [border-radius:var(--radius-cell)]">
        {problem.message}
      </p>
    );
  }
  return (
    <p
      role="alert"
      className="mt-4 bg-alert-wash px-3 py-2.5 text-[0.8125rem] leading-[1.5] text-alert [border-radius:var(--radius-cell)]"
    >
      {problem.message}
      {problem.kind === "privacy" ? (
        <button
          type="button"
          onClick={() => window.myscreen.app.openPrivacySettings(privacy)}
          className="mt-2 block bg-alert-wash-2 px-2.5 py-1 text-[0.75rem] font-semibold text-alert transition-colors hover:brightness-125 [border-radius:var(--radius-cell)]"
        >
          {label}
        </button>
      ) : null}
    </p>
  );
}

/**
 * `enumerateDevices` só devolve `deviceId` de verdade depois que a permissão foi
 * concedida. Sem permissão, a string é vazia e mandá-la como `deviceId` para o
 * `getUserMedia` do SFU rejeitaria o join — melhor não mandar id nenhum.
 */
function selectedDeviceId(id: string, devices: MediaDeviceInfo[]): string | undefined {
  if (!id) return undefined;
  return devices.some((d) => d.deviceId === id) ? id : undefined;
}

function ToggleCell({
  on,
  onClick,
  icon,
  label,
  pressedLabel,
  unpressedLabel,
  disabled,
}: {
  on: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  pressedLabel: string;
  unpressedLabel: string;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      aria-label={on ? pressedLabel : unpressedLabel}
      title={label}
      className={`flex size-11 items-center justify-center rounded-[10px] transition-colors duration-150 disabled:pointer-events-none disabled:opacity-55 ${
        on ? "bg-[#1e1f22] text-[#dbdee1] hover:bg-[#2e3035] hover:text-white" : "bg-[#3a1d22] text-[#f23f43] hover:bg-[#4a2229]"
      }`}
    >
      {icon}
    </button>
  );
}
