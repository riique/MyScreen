import { Eye, EyeOff, KeyRound, Lock, Volume2, X } from "lucide-react";
import { INSTALL_LABEL, MOBILE, SYSTEM_NAME, THIS_DEVICE } from "@/lib/device";
import { ControlPermissionSteps } from "@/components/conference/remote/ControlPermission";
import { playCallCue } from "@/components/conference/callSounds";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AppSettings, ShortcutAction, UpdateStatus } from "@shared/ipc";
import {
  DEFAULT_MEDIA_PREFS,
  mobileAudioInputs,
  normalizeAudioOutputPref,
  type MediaPrefs,
} from "@shared/media";
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, SHORTCUT_LABEL, shortcutFromKey } from "@shared/shortcuts";
import { UNATTENDED_PASSWORD_MAX, UNATTENDED_PASSWORD_MIN } from "@shared/remote/unattendedAuth";
import { Button, CheckCell, Field, Select, inputClass } from "@/components/sheet";
import { ThemeGallery } from "@/components/ThemeGallery";
import { DownloadFacts, ProgressBar } from "@/components/UpdateProgress";
import { supportsAudioOutputChange, useAudioOutputList } from "@/lib/audioOutput";
import { setThemeChoice, setThemeFx, useThemeState } from "@/lib/theme";
import { THEMES } from "@/lib/themes";
import { setServerUrlCache } from "@/platform";

/** Como a pessoa controlada encerra na hora. */
const STOP_HINT = MOBILE ? "“Parar” no topo da tela ou na notificação encerra na hora" : "Ctrl+Alt+Shift+S encerra na hora";

type Section = "tema" | "voz" | "servidor" | "atalhos" | "controle" | "audios" | "updates";

const NAV: ({ heading: string } | { id: Section; label: string })[] = [
  { heading: "App" },
  { id: "tema", label: "Aparência" },
  { id: "voz", label: "Voz e vídeo" },
  { id: "atalhos", label: MOBILE ? "Atalhos do teclado" : "Atalhos globais" },
  { id: "controle", label: "Controle remoto" },
  { id: "audios", label: "Áudios na chamada" },
  { heading: "Sistema" },
  { id: "servidor", label: "Servidor" },
  { id: "updates", label: "Atualizações" },
];

/**
 * Configurações do app, num modal grande no jeito do Discord: a lista de
 * seções à esquerda e a seção aberta à direita. Fica na Início: trocar de
 * servidor no meio de uma sala não faz sentido.
 */
export function AppSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [server, setServer] = useState("");
  const [serverError, setServerError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const theme = useThemeState();
  const [section, setSection] = useState<Section>("tema");
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    setSaved(false);
    setServerError(null);
    void window.myscreen.settings.get().then((s) => {
      setSettings(s);
      setServer(s.serverUrl);
    });
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  async function saveServer(event: React.FormEvent) {
    event.preventDefault();
    const r = await window.myscreen.settings.set({ serverUrl: server });
    if (!r.ok) {
      setServerError(r.error);
      return;
    }
    setSettings(r.data);
    setServer(r.data.serverUrl);
    setServerUrlCache(r.data.serverUrl);
    setServerError(null);
    setSaved(true);
  }

  async function toggleShortcuts(on: boolean) {
    const r = await window.myscreen.settings.set({ shortcutsEnabled: on });
    if (r.ok) setSettings(r.data);
  }

  async function toggleRemoteDisabled(on: boolean) {
    const r = await window.myscreen.settings.set({ remoteControlDisabled: on });
    if (r.ok) setSettings(r.data);
  }

  async function toggleSoundboard(on: boolean) {
    const r = await window.myscreen.settings.set({ soundboardEnabled: on });
    if (r.ok) setSettings(r.data);
  }

  async function toggleAutoDownload(on: boolean) {
    const r = await window.myscreen.settings.set({ autoDownloadUpdates: on });
    if (r.ok) setSettings(r.data);
  }

  async function updateMedia(patch: Partial<MediaPrefs>) {
    const r = await window.myscreen.settings.set({ media: patch });
    if (r.ok) setSettings(r.data);
  }

  const current = NAV.find((n): n is { id: Section; label: string } => "id" in n && n.id === section);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-scrim p-6 max-sm:p-0"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-settings-title"
        className="flex h-[min(44rem,90vh)] w-full max-w-[62rem] overflow-hidden max-sm:h-full max-sm:flex-col max-sm:rounded-none! bg-paper shadow-overlay [border-radius:var(--radius-sheet)] focus:outline-none"
      >
        <nav aria-label="Seções das configurações" className="flex w-60 shrink-0 flex-col gap-0.5 overflow-y-auto bg-sheet px-3 py-6 max-md:w-48 max-sm:w-full max-sm:flex-row max-sm:overflow-x-auto max-sm:py-2 no-scrollbar">
          <h2 id="app-settings-title" className="sr-only">
            Configurações
          </h2>
          {NAV.map((n) =>
            "heading" in n ? (
              <span key={n.heading} className="mt-3 px-2.5 pb-1 max-sm:hidden text-[0.6875rem] font-bold tracking-[0.04em] text-ink-3 uppercase first:mt-0">
                {n.heading}
              </span>
            ) : (
              <button
                key={n.id}
                type="button"
                aria-current={section === n.id ? "page" : undefined}
                onClick={() => setSection(n.id)}
                className={
                  section === n.id
                    ? "h-8 max-sm:h-10 shrink-0 bg-signal-wash px-2.5 text-left text-[0.9375rem] font-medium text-ink [border-radius:6px]"
                    : "h-8 max-sm:h-10 shrink-0 px-2.5 text-left text-[0.9375rem] font-medium text-ink-2 transition-colors hover:bg-band hover:text-ink [border-radius:6px]"
                }
              >
                {n.label}
              </button>
            ),
          )}
        </nav>

        <div className="min-w-0 flex-1 overflow-y-auto px-10 py-8 max-md:px-5 max-sm:py-4">
          <div className="flex items-start justify-between gap-6">
            <h3 className="text-[1.25rem] font-bold tracking-[-0.01em] text-ink">{current?.label}</h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar configurações"
              className="flex shrink-0 flex-col items-center gap-1 text-[0.6875rem] font-semibold text-ink-3 transition-colors hover:text-ink"
            >
              <span className="flex size-9 items-center justify-center rounded-full border-2 border-current">
                <X size={17} strokeWidth={2} aria-hidden />
              </span>
              {MOBILE ? null : "ESC"}
            </button>
          </div>

          <div className="mt-6 max-w-[40rem] space-y-6">
            {section === "tema" ? (
              <>
                {theme.lock ? (
                  <div className="flex items-start gap-3 border border-signal-line bg-signal-wash px-4 py-3 [border-radius:var(--radius-sheet)]">
                    <Lock aria-hidden size={16} strokeWidth={2.25} className="mt-0.5 shrink-0 text-ink" />
                    <p className="text-[0.875rem] leading-[1.5] text-ink">
                      <strong className="font-semibold">{theme.lock.byName || "Alguém"}</strong> travou seu tema em{" "}
                      <strong className="font-semibold">{THEMES[theme.lock.theme].name}</strong>. Só essa pessoa pode
                      tirar, numa sala com você.
                    </p>
                  </div>
                ) : null}
                <div>
                  <span className="label-col">Tema</span>
                  <div className="mt-2">
                    <ThemeGallery
                      includeSystem
                      value={theme.lock ? theme.lock.theme : theme.choice}
                      lockedTheme={theme.lock?.theme}
                      disabled={theme.lock !== null}
                      onChange={setThemeChoice}
                    />
                  </div>
                </div>
                <div className="border-y border-rule bg-sheet [border-radius:var(--radius-sheet)]">
                  <CheckCell
                    name="set-theme-fx"
                    checked={theme.fx}
                    onChange={setThemeFx}
                    label="Fundo animado"
                    note={`Neon, corações, rabiscos, brasas e código caindo nos temas que têm. Desligue se o ${THIS_DEVICE} estiver no limite durante a transmissão.`}
                  />
                </div>
              </>
            ) : null}

            {section === "voz" ? (
              <VoiceAndVideoSection
                media={settings?.media ?? DEFAULT_MEDIA_PREFS}
                disabled={!settings}
                onChange={(patch) => void updateMedia(patch)}
              />
            ) : null}

            {section === "servidor" ? (
              <form onSubmit={saveServer}>
                <Field
                  label="Endereço do servidor"
                  htmlFor="set-server"
                  error={serverError ?? undefined}
                  hint={
                    saved
                      ? "Salvo. As próximas salas usam este servidor."
                      : "O endereço do seu MyScreen (o mesmo do site). Quem hospeda o próprio servidor troca aqui."
                  }
                >
                  <div className="flex gap-2">
                    <input
                      id="set-server"
                      value={server}
                      onChange={(e) => {
                        setServer(e.target.value);
                        setSaved(false);
                      }}
                      spellCheck={false}
                      autoComplete="off"
                      className={`${inputClass} font-mono`}
                    />
                    <Button type="submit" tone="primary" disabled={!settings || server === settings.serverUrl}>
                      Salvar
                    </Button>
                  </div>
                </Field>
              </form>
            ) : null}

            {section === "atalhos" ? (
              <div>
                <CheckCell
                  name="set-shortcuts"
                  checked={settings?.shortcutsEnabled ?? true}
                  disabled={!settings}
                  onChange={(v) => void toggleShortcuts(v)}
                  label="Ligar atalhos durante a chamada"
                  note={
                    MOBILE
                      ? "Para quem usa um teclado ligado ao aparelho: valem com o MyScreen na frente. Fora dele, microfone, câmera, tela e sair ficam na notificação da chamada."
                      : "Funcionam com o app fora de foco. Durante a chamada, a combinação deixa de funcionar nos outros programas."
                  }
                />
                <ShortcutRows settings={settings} onUpdated={setSettings} />
              </div>
            ) : null}

            {section === "controle" ? (
              <div>
                {MOBILE ? (
                  <div className="mb-4 bg-sheet p-5 [border-radius:var(--radius-sheet)]">
                    <ControlPermissionSteps />
                  </div>
                ) : null}
                <CheckCell
                  name="set-remote-disabled"
                  checked={settings?.remoteControlDisabled ?? false}
                  disabled={!settings}
                  onChange={(v) => void toggleRemoteDisabled(v)}
                  label="Nunca aceitar pedidos de controle"
                  note={`Com a tela inteira no ar, quem está na sala pode pedir para controlar ${MOBILE ? "o seu aparelho" : "o seu mouse e teclado"}, só com o seu “Permitir”. Ligado, ninguém nem vê a opção de pedir. Durante um controle, ${STOP_HINT}.`}
                />
                <UnattendedAccessRow settings={settings} onUpdated={(next) => setSettings(next)} />
              </div>
            ) : null}

            {section === "audios" ? (
              <CheckCell
                name="set-soundboard"
                checked={settings?.soundboardEnabled ?? false}
                disabled={!settings}
                onChange={(v) => void toggleSoundboard(v)}
                label="Mostrar o botão de áudios na sala"
                note="Dentro da sala aparece um botão com os áudios do servidor. O que você tocar, todo mundo na chamada escuta — tenha ou não o botão ligado."
              />
            ) : null}

            {section === "updates" ? (
              <div>
                <UpdatesRow />
                {MOBILE ? (
                  <CheckCell
                    name="set-auto-update"
                    checked={settings?.autoDownloadUpdates ?? true}
                    disabled={!settings}
                    onChange={(v) => void toggleAutoDownload(v)}
                    label="Baixar atualizações automaticamente"
                    note="Baixa assim que sai uma versão nova. Quem instala é o Android, com a sua confirmação, e nunca no meio de uma chamada."
                  />
                ) : null}
                <div className="mt-4 flex items-center justify-between gap-4 bg-sheet p-5 [border-radius:var(--radius-sheet)]">
                  <p className="text-[0.8125rem] leading-[1.5] text-ink-3">
                    Se algo falhar, os registros de erro ajudam a descobrir o porquê. Ficam só neste {THIS_DEVICE}.
                  </p>
                  <Button tone="secondary" onClick={() => window.myscreen.app.openLogs()}>
                    {MOBILE ? "Enviar registros" : "Abrir registros"}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Dispositivos de áudio e vídeo e aprimoramentos do microfone. */
function VoiceAndVideoSection({
  media,
  disabled,
  onChange,
}: {
  media: MediaPrefs;
  disabled: boolean;
  onChange: (patch: Partial<MediaPrefs>) => void;
}) {
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([]);
  const canSelectOutput = supportsAudioOutputChange();
  const { outputs: audioOutputs, defaultLabel, nativeHint } = useAudioOutputList();

  const loadInputs = useCallback(async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setAudioInputs(list.filter((d) => d.kind === "audioinput" && d.deviceId !== ""));
      setVideoInputs(list.filter((d) => d.kind === "videoinput" && d.deviceId !== ""));
    } catch {
      // Sem permissão ou sem dispositivos.
    }
  }, []);

  useEffect(() => {
    void loadInputs();
    navigator.mediaDevices?.addEventListener?.("devicechange", loadInputs);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", loadInputs);
  }, [loadInputs]);

  const outputPref = normalizeAudioOutputPref(media.audioOutputId);
  const selectedOutput = outputPref && audioOutputs.some((d) => d.deviceId === outputPref) ? outputPref : "";
  const micList = MOBILE ? mobileAudioInputs(audioInputs) : audioInputs;
  const selectedMic = media.audioInputId && micList.some((d) => d.deviceId === media.audioInputId) ? media.audioInputId : "";
  const selectedCam = media.videoInputId && videoInputs.some((d) => d.deviceId === media.videoInputId) ? media.videoInputId : "";

  return (
    <div className="space-y-6">
      <div className="space-y-4 bg-sheet p-5 [border-radius:var(--radius-sheet)]">
        {canSelectOutput ? (
          <Field
            label="Saída de áudio (alto-falante)"
            htmlFor="app-set-output"
            hint="Em “Padrão do sistema”, o MyScreen acompanha automaticamente quando você troca o alto-falante ou fone no Windows, sem precisar reiniciar o app."
          >
            <div className="flex gap-2">
              <Select
                id="app-set-output"
                disabled={disabled}
                value={selectedOutput}
                onChange={(e) => onChange({ audioOutputId: normalizeAudioOutputPref(e.target.value) })}
                className="min-w-0 flex-1"
              >
                <option value="">
                  {defaultLabel ? `Padrão do ${SYSTEM_NAME} (${defaultLabel})` : `Padrão do ${SYSTEM_NAME}`}
                </option>
                {audioOutputs.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Alto-falante (${d.deviceId.slice(0, 5)})`}
                  </option>
                ))}
              </Select>
              <Button
                tone="secondary"
                disabled={disabled}
                onClick={() => void playCallCue("join", selectedOutput || undefined, nativeHint)}
              >
                <Volume2 size={15} strokeWidth={1.75} aria-hidden />
                Testar som
              </Button>
            </div>
          </Field>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={MOBILE ? "Microfone e saída de som" : "Microfone"} htmlFor="app-set-mic">
            <Select
              id="app-set-mic"
              disabled={disabled || micList.length === 0}
              value={selectedMic}
              onChange={(e) => onChange({ audioInputId: e.target.value })}
            >
              <option value="">
                {micList.length === 0 ? "Nenhum microfone encontrado" : `Padrão do ${SYSTEM_NAME}`}
              </option>
              {micList.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Microfone (${d.deviceId.slice(0, 5)})`}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Câmera" htmlFor="app-set-cam">
            <Select
              id="app-set-cam"
              disabled={disabled || videoInputs.length === 0}
              value={selectedCam}
              onChange={(e) => onChange({ videoInputId: e.target.value })}
            >
              <option value="">
                {videoInputs.length === 0 ? "Nenhuma câmera encontrada" : `Padrão do ${SYSTEM_NAME}`}
              </option>
              {videoInputs.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Câmera (${d.deviceId.slice(0, 5)})`}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </div>

      <div className="border-y border-rule bg-sheet [border-radius:var(--radius-sheet)]">
        <CheckCell
          name="app-set-echo"
          checked={media.echoCancellation}
          disabled={disabled}
          onChange={(v) => onChange({ echoCancellation: v })}
          label="Cancelamento de eco"
          note="Evita retorno de áudio dos alto-falantes."
        />
        <CheckCell
          name="app-set-noise"
          checked={media.noiseSuppression}
          disabled={disabled}
          onChange={(v) => onChange({ noiseSuppression: v })}
          label="Supressão de ruído de fundo"
          note="Filtra digitação no teclado e barulhos ambientais."
        />
        <CheckCell
          name="app-set-agc"
          checked={media.autoGainControl}
          disabled={disabled}
          onChange={(v) => onChange({ autoGainControl: v })}
          label="Ganho automático (AGC)"
          note="Nivela o volume da sua voz automaticamente."
        />
      </div>
    </div>
  );
}

/** As combinações dos atalhos: clicar no campo e apertar a nova. */
function ShortcutRows({ settings, onUpdated }: { settings: AppSettings | null; onUpdated: (next: AppSettings) => void }) {
  const [listening, setListening] = useState<ShortcutAction | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(shortcuts: Partial<AppSettings["shortcuts"]>) {
    setListening(null);
    const r = await window.myscreen.settings.set({ shortcuts });
    if (r.ok) onUpdated(r.data);
    setError(r.ok ? null : r.error);
  }

  const quiet =
    "px-2.5 py-1.5 text-[0.8125rem] font-medium text-ink-2 transition-colors hover:text-ink disabled:opacity-45 [border-radius:var(--radius-cell)]";
  return (
    <div className="mt-4 bg-sheet p-5 [border-radius:var(--radius-sheet)]">
      <ul className="space-y-2.5">
        {SHORTCUT_ACTIONS.map((action) => {
          const value = settings?.shortcuts[action] ?? "";
          const active = listening === action;
          return (
            <li key={action} className="flex items-center gap-3">
              <span className="min-w-0 flex-1 text-[0.875rem] text-ink">{SHORTCUT_LABEL[action]}</span>
              <button
                type="button"
                disabled={!settings}
                aria-label={`${SHORTCUT_LABEL[action]}: ${value || "desligado"}. Clique para trocar.`}
                onClick={() => {
                  setError(null);
                  setListening(action);
                }}
                onBlur={() => setListening((cur) => (cur === action ? null : cur))}
                onKeyDown={(e) => {
                  if (!active) return;
                  // Tab sai do campo; o resto é a combinação sendo escolhida.
                  if (e.key === "Tab") return;
                  e.preventDefault();
                  e.stopPropagation();
                  e.nativeEvent.stopImmediatePropagation();
                  if (e.key === "Escape") return setListening(null);
                  if (["Control", "Shift", "Alt", "AltGraph", "Meta"].includes(e.key)) return;
                  const next = shortcutFromKey(e);
                  if (next) void save({ [action]: next });
                  else setError("Use Ctrl ou Alt com uma letra, um número ou uma tecla F1 a F24.");
                }}
                className={`h-9 min-w-[11rem] px-3 text-center font-mono text-[0.8125rem] transition-colors [border-radius:var(--radius-cell)] ${
                  active ? "bg-signal-wash text-ink shadow-[0_0_0_2px_var(--color-signal)]" : "bg-band-2 text-ink hover:bg-band"
                }`}
              >
                {active ? "Aperte a combinação…" : value || "Desligado"}
              </button>
              <button type="button" disabled={!value} onClick={() => void save({ [action]: "" })} className={quiet}>
                Desligar
              </button>
            </li>
          );
        })}
      </ul>
      {error ? (
        <p role="alert" className="mt-3 text-[0.8125rem] text-alert">
          {error}
        </p>
      ) : null}
      <button
        type="button"
        disabled={!settings}
        onClick={() => void save(DEFAULT_SHORTCUTS)}
        className="mt-3 text-[0.8125rem] font-medium text-link hover:underline disabled:opacity-45"
      >
        Voltar ao padrão
      </button>
    </div>
  );
}

/** Configuração da senha de acesso direto (admin / não assistido) deste PC. */
function UnattendedAccessRow({
  settings,
  onUpdated,
}: {
  settings: AppSettings | null;
  onUpdated: (next: AppSettings) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const enabled = settings?.unattendedAccessEnabled ?? false;
  const pausedByDisable = enabled && (settings?.remoteControlDisabled ?? false);

  function closeEditor() {
    setEditing(false);
    setPassword("");
    setConfirm("");
    setShow(false);
    setError(null);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (password.length < UNATTENDED_PASSWORD_MIN || password.trim().length === 0) {
      setError(`Use pelo menos ${UNATTENDED_PASSWORD_MIN} caracteres.`);
      return;
    }
    if (password.length > UNATTENDED_PASSWORD_MAX) {
      setError(`A senha pode ter no máximo ${UNATTENDED_PASSWORD_MAX} caracteres.`);
      return;
    }
    if (password !== confirm) {
      setError("As senhas não coincidem.");
      return;
    }
    setBusy(true);
    setError(null);
    setStatusNote(null);
    try {
      const r = await window.myscreen.settings.setUnattendedPassword(password);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      onUpdated(r.data);
      closeEditor();
      setStatusNote("Senha salva. Quem tiver esta senha pode controlar sua tela sem pedir permissão.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setStatusNote(null);
    try {
      const r = await window.myscreen.settings.setUnattendedPassword(null);
      if (r.ok) {
        onUpdated(r.data);
        closeEditor();
        setStatusNote("Acesso direto desativado.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 bg-sheet p-5 [border-radius:var(--radius-sheet)]">
      <div className="flex items-start justify-between gap-4 max-sm:flex-col">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <KeyRound size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-2" />
            <p className="text-[0.875rem] font-medium text-ink">Acesso direto (admin)</p>
            <span
              className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold ${
                pausedByDisable
                  ? "bg-band text-ink-3"
                  : enabled
                    ? "bg-signal-wash text-ink"
                    : "bg-band text-ink-3"
              }`}
            >
              {pausedByDisable ? "Pausado" : enabled ? "Ativo" : "Desativado"}
            </span>
          </div>
          <p className="mt-1 max-w-[58ch] text-[0.8125rem] leading-[1.5] text-ink-3">
            {pausedByDisable
              ? "A senha está salva, mas fica pausada enquanto “Nunca aceitar pedidos de controle” estiver ligado."
              : enabled
                ? `Com a tela inteira no ar, quem souber a senha pode assumir o controle direto sem o seu “Permitir”. O aviso continua visível e ${STOP_HINT}.`
                : `Permite definir uma senha fixa neste ${THIS_DEVICE} para que administradores assumam o controle sem esperar aprovação manual.`}
          </p>
          {statusNote && !editing ? (
            <p aria-live="polite" className="mt-1.5 text-[0.8125rem] text-ink-2">
              {statusNote}
            </p>
          ) : null}
        </div>
        {!editing ? (
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              disabled={!settings || busy}
              onClick={() => {
                setStatusNote(null);
                setError(null);
                setEditing(true);
              }}
              className="bg-rule-2 px-3.5 py-1.5 text-[0.8125rem] font-semibold text-ink transition-colors hover:bg-rule-3 disabled:opacity-45 [border-radius:var(--radius-cell)]"
            >
              {enabled ? "Alterar senha" : "Definir senha"}
            </button>
            {enabled ? (
              <button
                type="button"
                disabled={!settings || busy}
                onClick={() => void remove()}
                className="border border-alert-line bg-transparent px-3 py-1.5 text-[0.8125rem] font-semibold text-alert transition-colors hover:bg-alert-wash disabled:opacity-45 [border-radius:var(--radius-cell)]"
              >
                Remover
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {editing ? (
        <form onSubmit={(e) => void save(e)} className="mt-3.5 space-y-3 border-t border-rule pt-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="set-unattended-pw" className="label-col block">
                {enabled ? "Nova senha" : "Senha de acesso"}
              </label>
              <div className="relative mt-1.5">
                <input
                  id="set-unattended-pw"
                  type={show ? "text" : "password"}
                  autoFocus
                  value={password}
                  disabled={busy}
                  autoComplete="new-password"
                  placeholder={`Mínimo ${UNATTENDED_PASSWORD_MIN} caracteres`}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  className={`${inputClass} pr-10`}
                />
                <button
                  type="button"
                  aria-label={show ? "Ocultar senha" : "Mostrar senha"}
                  onClick={() => setShow((v) => !v)}
                  className="absolute top-1/2 right-2 flex size-7 -translate-y-1/2 items-center justify-center text-ink-3 transition-colors hover:text-ink [border-radius:var(--radius-cell)]"
                >
                  {show ? <EyeOff size={15} strokeWidth={1.75} aria-hidden /> : <Eye size={15} strokeWidth={1.75} aria-hidden />}
                </button>
              </div>
            </div>
            <div>
              <label htmlFor="set-unattended-pw-confirm" className="label-col block">
                Confirmar senha
              </label>
              <input
                id="set-unattended-pw-confirm"
                type={show ? "text" : "password"}
                value={confirm}
                disabled={busy}
                autoComplete="new-password"
                placeholder="Repita a senha"
                onChange={(e) => {
                  setConfirm(e.target.value);
                  if (error) setError(null);
                }}
                className={`${inputClass} mt-1.5`}
              />
            </div>
          </div>
          {error ? (
            <p role="alert" className="text-[0.8125rem] text-alert">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={closeEditor}
              className="bg-rule-2 px-3.5 py-1.5 text-[0.8125rem] font-semibold text-ink transition-colors hover:bg-rule-3 disabled:opacity-45 [border-radius:var(--radius-cell)]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={busy || !password || !confirm}
              className="bg-signal px-4 py-1.5 text-[0.8125rem] font-semibold text-on-signal transition-colors hover:bg-signal-2 disabled:opacity-45 [border-radius:var(--radius-cell)]"
            >
              {busy ? "Salvando…" : "Salvar senha"}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

/** Versão instalada, o estado da atualização e o botão que cabe a cada estado. */
function UpdatesRow() {
  const [version, setVersion] = useState("");
  const [status, setStatus] = useState<UpdateStatus>({ state: "idle" });

  useEffect(() => {
    void window.myscreen.app.info().then((i) => setVersion(i.version));
    void window.myscreen.updates.status().then(setStatus);
    return window.myscreen.updates.onStatus(setStatus);
  }, []);

  const text =
    status.state === "checking"
      ? "Procurando versão nova…"
      : status.state === "uptodate"
        ? "Você está na versão mais recente."
        : status.state === "available"
          ? `A versão ${status.version} está disponível.`
          : status.state === "ready"
            ? `A versão ${status.version} foi baixada e está pronta. Você está na ${version}.`
            : status.state === "error"
              ? status.message
              : "Procure versão nova quando quiser.";

  const button =
    status.state === "available"
      ? { label: "Baixar", onClick: () => window.myscreen.updates.download() }
      : status.state === "ready"
        ? { label: INSTALL_LABEL, onClick: () => window.myscreen.updates.install() }
        : {
            label: "Verificar atualizações",
            onClick: () => window.myscreen.updates.check(),
            disabled: status.state === "checking" || status.state === "downloading",
          };
  const primary = status.state === "available" || status.state === "ready";

  return (
    <div className="mb-2 bg-sheet p-5 [border-radius:var(--radius-sheet)]">
      {status.state === "downloading" ? (
        <div aria-live="polite" className="flex flex-col gap-2.5">
          <p className="flex items-baseline gap-3">
            <span className="flex-1 text-[0.9375rem] font-semibold text-ink">
              Baixando {status.version ? `a versão ${status.version}` : "a atualização"}
            </span>
            <span className="text-[0.9375rem] font-semibold text-ink tabular-nums">{status.percent}%</span>
          </p>
          <ProgressBar percent={status.percent} label={`Download da atualização: ${status.percent}%`} />
          <DownloadFacts status={status} className="flex flex-wrap gap-x-4 text-[0.8125rem] text-ink-2" />
        </div>
      ) : (
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[0.9375rem] font-medium text-ink">
              MyScreen <span className="font-mono text-[0.8125rem] text-ink-2">{version ? `v${version}` : ""}</span>
            </p>
            <p
              aria-live="polite"
              className={`mt-0.5 text-[0.8125rem] leading-[1.5] ${status.state === "error" ? "text-warn" : "text-ink-3"}`}
            >
              {text}
            </p>
          </div>
          <Button
            tone={primary ? "primary" : "secondary"}
            onClick={button.onClick}
            disabled={"disabled" in button ? button.disabled : false}
          >
            {button.label}
          </Button>
        </div>
      )}
    </div>
  );
}
