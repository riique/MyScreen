import type { UpdateStatus } from "@shared/ipc";

type Downloading = Extract<UpdateStatus, { state: "downloading" }>;

/** Bytes em MB com vírgula: "41,3 MB". Abaixo de 1 MB, em KB. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(0, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

/** "faltam ~8 s" / "faltam ~2 min"; vazio sem velocidade medida. */
export function formatEta(status: Downloading): string {
  if (status.bytesPerSecond <= 0 || status.total <= 0) return "";
  const seconds = Math.ceil((status.total - status.transferred) / status.bytesPerSecond);
  if (seconds <= 0) return "";
  return seconds < 90 ? `faltam ~${seconds} s` : `faltam ~${Math.round(seconds / 60)} min`;
}

/** As medidas do download: quanto já veio, de quanto, a que velocidade e quanto falta. */
export function DownloadFacts({ status, className }: { status: Downloading; className?: string }) {
  const eta = formatEta(status);
  return (
    <span className={className}>
      {status.total > 0 ? (
        <span className="tabular-nums">
          {formatBytes(status.transferred)} de {formatBytes(status.total)}
        </span>
      ) : (
        <span>Conectando…</span>
      )}
      {status.bytesPerSecond > 0 ? <span className="tabular-nums">{formatBytes(status.bytesPerSecond)}/s</span> : null}
      {eta ? <span className="tabular-nums text-ink-3">{eta}</span> : null}
    </span>
  );
}

/** Barra fina de progresso; o leitor de tela recebe a porcentagem. */
export function ProgressBar({ percent, label, className }: { percent: number; label: string; className?: string }) {
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={className ?? "block h-1.5 overflow-hidden rounded-full bg-band-2"}
    >
      <span
        className="block h-full rounded-full bg-signal transition-[width] duration-500 ease-linear"
        style={{ width: `${percent}%` }}
      />
    </span>
  );
}
