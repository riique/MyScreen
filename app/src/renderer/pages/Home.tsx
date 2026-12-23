import { AlertTriangle, Check, Download, LogIn, RefreshCw, Settings, X } from "lucide-react";
import { useState } from "react";
import type { UpdateStatus } from "@shared/ipc";
import { GENERAL_ROOM_ID, GENERAL_ROOM_TITLE, parseRoomInput } from "@shared/room";
import { AppBar } from "@/components/AppBar";
import { AppSettingsDialog } from "@/components/AppSettingsDialog";
import { DownloadFacts, ProgressBar } from "@/components/UpdateProgress";
import { Button } from "@/components/sheet";
import { forgetRoom, readRecent, rememberRoom, type RecentRoom } from "@/lib/storage";
import { INSTALL_LABEL } from "@/lib/device";
import { cn } from "@/lib/utils";
import { usePlatform } from "@/platform";

/** Campo: recuo escuro sem borda, como no Discord; o foco acende o anel violeta. */
const field =
  "h-11 w-full bg-band-2 px-3 text-[0.9375rem] text-ink placeholder:text-ink-3 transition-[box-shadow] duration-150 focus:outline-none focus:shadow-[0_0_0_2px_var(--color-signal)] [border-radius:var(--radius-cell)]";

/** Cores dos avatares das recentes: tons fechados, texto branco por cima. */
const TONES = ["#7a5a2e", "#2e5e6e", "#3b6e5b", "#6b4e73", "#7a3e46", "#4a5a7a"];

function toneFor(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length];
}

function initialsOf(title: string): string {
  const parts = title.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return ((parts[0][0] ?? "") + (parts.length > 1 ? (parts[1][0] ?? "") : "")).toUpperCase();
}

function whenLabel(at: number): string {
  const days = Math.floor((Date.now() - at) / 86_400_000);
  if (days <= 0) return "hoje";
  if (days === 1) return "ontem";
  if (days < 7) return `há ${days} dias`;
  return new Date(at).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

/**
 * A Início: a Sala Geral num clique, criar ou entrar com código, e as
 * recentes. Nada de vitrine — quem abre o app quer entrar numa sala.
 */
export function Home({
  onEnterRoom,
  update,
  version,
  minVersion,
  updateRequired,
}: {
  onEnterRoom: (id: string) => void;
  update: UpdateStatus;
  version: string;
  minVersion: string | null;
  updateRequired: boolean;
}) {
  const platform = usePlatform();
  const [title, setTitle] = useState("");
  const [password, setPassword] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [roomCode, setRoomCode] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentRoom[]>(readRecent);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const outdated = updateRequired;

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (outdated) return;
    setCreating(true);
    setCreateError(null);
    try {
      const room = await platform.api.createRoom({
        title: title.trim() || "Reunião instantânea",
        password: password || undefined,
      });
      rememberRoom(room.id, room.title);
      onEnterRoom(room.id);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "Não foi possível criar a sala.");
      setCreating(false);
    }
  }

  async function handleInstant() {
    if (outdated || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      const room = await platform.api.createRoom({ title: "Reunião instantânea" });
      rememberRoom(room.id, room.title);
      onEnterRoom(room.id);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "Não foi possível criar a sala.");
      setCreating(false);
    }
  }

  function handleJoin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (outdated) return;
    if (!roomCode.trim()) {
      setJoinError("Cole o código ou o link que mandaram para você.");
      return;
    }
    const id = parseRoomInput(roomCode);
    if (!id) {
      setJoinError("Isso não é um código nem um link de sala. Confira se veio inteiro, como abc-def-ghi.");
      return;
    }
    setJoinError(null);
    onEnterRoom(id);
  }

  return (
    <div className="app-floor flex h-full flex-col bg-paper">
      <AppBar>
        <span className="mr-2 hidden items-center gap-2 text-[0.8125rem] text-ink-2 sm:flex">
          <span aria-hidden className="size-2 rounded-full bg-ok" />
          Conectado a{" "}
          <span className="font-mono text-[0.75rem] text-ink">{platform.serverUrl().replace(/^https?:\/\//, "")}</span>
        </span>
        <Button tone="quiet" size="sm" onClick={() => setSettingsOpen(true)}>
          <Settings size={17} strokeWidth={1.75} aria-hidden />
          <span className="max-sm:sr-only">Configurações</span>
        </Button>
      </AppBar>

      {updateRequired ? (
        <MandatoryUpdateGate status={update} version={version} minVersion={minVersion} />
      ) : (
        <>
          <UpdateStrip status={update} />

          <main className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex w-full max-w-[52.5rem] flex-col gap-10 px-5 pt-10 pb-14 max-sm:gap-6 max-sm:px-3 max-sm:pt-4">

          {/* A sala de sempre: mesmo código, nada para criar. */}
          <section
            aria-labelledby="geral-t"
            className="flex flex-wrap items-center gap-4 bg-sheet py-5 pr-5 pl-6 [border-radius:var(--radius-sheet)]"
          >
            <div className="min-w-[12rem] flex-1">
              <h1 id="geral-t" className="text-[1.25rem] font-bold tracking-[-0.01em] text-ink">
                {GENERAL_ROOM_TITLE}
              </h1>
              <p className="mt-1 text-[0.875rem] leading-[1.45] text-ink-2">
                A sala aberta deste servidor. Entra direto, sem código e sem senha.
              </p>
            </div>
            <Button
              tone="primary"
              size="lg"
              disabled={outdated}
              className="max-sm:w-full"
              onClick={() => {
                rememberRoom(GENERAL_ROOM_ID, GENERAL_ROOM_TITLE);
                onEnterRoom(GENERAL_ROOM_ID);
              }}
            >
              <LogIn size={18} strokeWidth={1.75} aria-hidden />
              Entrar na {GENERAL_ROOM_TITLE}
            </Button>
          </section>

          <section
            aria-label="Outras salas"
            className="grid gap-8 bg-sheet p-6 md:grid-cols-[1fr_1px_1fr] [border-radius:var(--radius-sheet)]"
          >
            <form onSubmit={handleCreate} className="flex flex-col gap-3.5">
              <div>
                <h2 className="text-[1rem] font-semibold text-ink">Criar uma sala</h2>
                <p className="mt-1 text-[0.8125rem] leading-[1.45] text-ink-3">Você é o anfitrião enquanto ela existir.</p>
              </div>
              <label className="flex flex-col gap-1.5 text-[0.8125rem] font-medium text-ink-2">
                Nome da sala
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={120}
                  placeholder="Revisão do deploy"
                  autoComplete="off"
                  className={field}
                />
              </label>
              <label className="flex flex-col gap-1.5 text-[0.8125rem] font-medium text-ink-2">
                <span>
                  Senha <span className="font-normal text-ink-3">(opcional)</span>
                </span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Em branco, a sala fica aberta"
                  autoComplete="new-password"
                  className={field}
                />
              </label>
              {createError ? (
                <p role="alert" className="text-[0.8125rem] text-alert">
                  {createError}
                </p>
              ) : null}
              <div className="mt-1 flex flex-wrap gap-2">
                <Button type="submit" tone="primary" disabled={creating || outdated} className="min-w-[9rem] flex-1">
                  {creating ? "Criando sala…" : "Criar e entrar"}
                </Button>
                <Button
                  tone="secondary"
                  disabled={creating || outdated}
                  className="min-w-[9rem] flex-1"
                  onClick={() => void handleInstant()}
                >
                  Reunião instantânea
                </Button>
              </div>
            </form>

            <span aria-hidden className="bg-rule max-md:h-px" />

            <form onSubmit={handleJoin} className="flex flex-col gap-3.5">
              <div>
                <h2 className="text-[1rem] font-semibold text-ink">Entrar com código ou link</h2>
                <p className="mt-1 text-[0.8125rem] leading-[1.45] text-ink-3">O que mandaram para você.</p>
              </div>
              <label className="flex flex-col gap-1.5 text-[0.8125rem] font-medium text-ink-2">
                Código ou link
                <input
                  value={roomCode}
                  onChange={(e) => {
                    setRoomCode(e.target.value);
                    setJoinError(null);
                  }}
                  aria-invalid={joinError ? true : undefined}
                  aria-describedby="code-help"
                  placeholder="abc-def-ghi"
                  autoComplete="off"
                  spellCheck={false}
                  className={cn(field, "font-mono", joinError && "shadow-[inset_0_0_0_1px_var(--color-live)]")}
                />
              </label>
              {joinError ? (
                <p id="code-help" role="alert" className="flex gap-2 text-[0.8125rem] leading-[1.45] text-alert">
                  <AlertTriangle size={15} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0" />
                  {joinError}
                </p>
              ) : (
                <p id="code-help" className="text-[0.8125rem] leading-[1.5] text-ink-3">
                  Vale o código, o link do site ou{" "}
                  <span className="font-mono text-[0.75rem] text-ink-2">myscreen://room/…</span>
                </p>
              )}
              <Button
                type="submit"
                tone={parseRoomInput(roomCode) ? "primary" : "secondary"}
                disabled={outdated}
                className="mt-auto"
              >
                Entrar
              </Button>
            </form>
          </section>

          <section aria-labelledby="rec-t">
            <h2 id="rec-t" className="mb-2 ml-3 text-[0.875rem] font-semibold text-ink-2">
              Recentes
            </h2>
            {recent.length > 0 ? (
              <ul className="flex flex-col gap-0.5">
                {recent.map((r) => (
                  <li key={r.id} className="group relative">
                    <button
                      type="button"
                      disabled={outdated}
                      onClick={() => onEnterRoom(r.id)}
                      className="flex w-full items-center gap-3 py-2 pr-14 pl-3 text-left transition-colors hover:bg-band disabled:opacity-50 [border-radius:var(--radius-cell)]"
                    >
                      <span
                        aria-hidden
                        className="flex size-9 shrink-0 items-center justify-center rounded-full text-[0.8125rem] font-semibold text-white"
                        style={{ background: toneFor(r.id) }}
                      >
                        {initialsOf(r.title)}
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-[0.9375rem] font-medium text-ink">{r.title}</span>
                        <span className="text-[0.75rem] text-ink-3">
                          <span className="font-mono">{r.id}</span> · {whenLabel(r.at)}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Tirar ${r.title} das recentes`}
                      title="Tirar das recentes"
                      onClick={() => {
                        forgetRoom(r.id);
                        setRecent(readRecent());
                      }}
                      className="absolute top-1/2 right-2.5 flex size-8 -translate-y-1/2 items-center justify-center text-ink-3 opacity-0 transition-opacity group-hover:opacity-100 [@media(hover:none)]:opacity-100 hover:bg-rule-2 hover:text-ink focus-visible:opacity-100 [border-radius:6px]"
                    >
                      <X size={15} strokeWidth={1.75} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mx-3 text-[0.875rem] leading-[1.5] text-ink-3">As salas em que você entrar aparecem aqui.</p>
            )}
          </section>

          <p className="mx-3 font-mono text-[0.6875rem] text-ink-3">MyScreen {version}</p>
        </div>
      </main>
        </>
      )}

      <AppSettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}

/**
 * Bloqueia o uso do app enquanto houver atualização pendente. Não interrompe
 * chamadas já abertas, mas impede entrar em salas até reiniciar na versão nova.
 */
function MandatoryUpdateGate({
  status,
  version,
  minVersion,
}: {
  status: UpdateStatus;
  version: string;
  minVersion: string | null;
}) {
  return (
    <main className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-5 py-10">
      <section
        role="alert"
        aria-labelledby="mandatory-update-t"
        className="flex w-full max-w-[30rem] flex-col gap-5 bg-sheet p-7 shadow-lift [border-radius:var(--radius-sheet)]"
      >
        <div className="flex items-start gap-3.5">
          <span
            aria-hidden
            className={cn(
              "mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full",
              status.state === "ready" ? "bg-ok/15 text-ok" : "bg-signal-wash text-signal",
            )}
          >
            {status.state === "ready" ? (
              <Check size={20} strokeWidth={2} />
            ) : (
              <Download size={20} strokeWidth={1.75} />
            )}
          </span>
          <div className="min-w-0">
            <h1 id="mandatory-update-t" className="text-[1.125rem] font-bold tracking-[-0.01em] text-ink">
              Atualização obrigatória
            </h1>
            <p className="mt-1 text-[0.875rem] leading-[1.5] text-ink-2">
              {status.state === "downloading"
                ? `Baixando ${status.version ? `a versão ${status.version}` : "a nova versão"}. Assim que terminar, reinicie o MyScreen para continuar.`
                : status.state === "ready"
                  ? `A versão ${status.version} já foi baixada. Reinicie o MyScreen para continuar usando.`
                  : status.state === "available"
                    ? `A versão ${status.version} está disponível. Atualize o MyScreen para continuar usando.`
                    : `Esta versão (${version}) é antiga demais para o servidor, que pede a ${minVersion} ou mais nova.`}
            </p>
          </div>
        </div>

        {status.state === "downloading" ? (
          <div className="flex flex-col gap-2">
            <ProgressBar percent={status.percent} label={`Download da atualização: ${status.percent}%`} />
            <div className="flex flex-wrap items-center justify-between gap-2 text-[0.8125rem] text-ink-2">
              <DownloadFacts status={status} className="flex flex-wrap gap-x-3" />
              <span className="font-semibold text-ink tabular-nums">{status.percent}%</span>
            </div>
          </div>
        ) : status.state === "ready" ? (
          <Button tone="primary" size="lg" className="w-full" onClick={() => window.myscreen.updates.install()}>
            {INSTALL_LABEL}
          </Button>
        ) : status.state === "available" ? (
          <Button tone="primary" size="lg" className="w-full" onClick={() => window.myscreen.updates.download()}>
            Baixar atualização
          </Button>
        ) : (
          <div className="flex flex-col gap-3">
            {status.state === "error" ? (
              <p className="flex gap-2 bg-alert-wash px-3.5 py-2.5 text-[0.8125rem] leading-[1.45] text-alert [border-radius:var(--radius-cell)]">
                <AlertTriangle size={15} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0" />
                {status.message}
              </p>
            ) : null}
            <Button
              tone="primary"
              size="lg"
              className="w-full"
              disabled={status.state === "checking"}
              onClick={() => window.myscreen.updates.check()}
            >
              <RefreshCw size={16} strokeWidth={1.75} aria-hidden className={cn(status.state === "checking" && "animate-spin")} />
              {status.state === "checking" ? "Verificando atualizações…" : "Verificar atualizações"}
            </Button>
          </div>
        )}

        {version ? <p className="font-mono text-[0.6875rem] text-ink-3">Versão atual: MyScreen {version}</p> : null}
      </section>
    </main>
  );
}

/**
 * Faixa de atualização logo abaixo do topo: baixando (quanto, de quanto, a
 * que velocidade), disponível (botão Baixar) ou pronta (Reiniciar e atualizar).
 */
function UpdateStrip({ status }: { status: UpdateStatus }) {
  if (status.state !== "downloading" && status.state !== "available" && status.state !== "ready") return null;
  return (
    <div role="status" aria-live="polite" className="relative shrink-0 border-t border-band-2 bg-sheet">
      <div className="mx-auto flex max-w-[52.5rem] flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-[0.8125rem]">
        {status.state === "downloading" ? (
          <>
            <Download size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-2" />
            <span className="font-semibold text-ink">
              Baixando {status.version ? `a versão ${status.version}` : "a atualização"}
            </span>
            <DownloadFacts status={status} className="flex flex-wrap gap-x-3 text-ink-2" />
            <span className="ml-auto font-semibold text-ink tabular-nums">{status.percent}%</span>
          </>
        ) : status.state === "available" ? (
          <>
            <Download size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-2" />
            <span className="min-w-[12rem] flex-1 text-ink-2">
              <span className="font-semibold text-ink">A versão {status.version} está disponível.</span>
            </span>
            <Button tone="primary" size="sm" onClick={() => window.myscreen.updates.download()}>
              Baixar
            </Button>
          </>
        ) : (
          <>
            <Check size={16} strokeWidth={2} aria-hidden className="shrink-0 text-ok" />
            <span className="min-w-[12rem] flex-1 text-ink-2">
              <span className="font-semibold text-ink">A versão {status.version} está pronta.</span> Instale quando
              quiser, nunca no meio de uma chamada.
            </span>
            <Button tone="primary" size="sm" onClick={() => window.myscreen.updates.install()}>
              {INSTALL_LABEL}
            </Button>
          </>
        )}
      </div>
      {status.state === "downloading" ? (
        <ProgressBar
          percent={status.percent}
          label={`Download da atualização: ${status.percent}%`}
          className="absolute inset-x-0 bottom-0 block h-[3px] bg-band-2"
        />
      ) : null}
    </div>
  );
}
