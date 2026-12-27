import { HttpError } from "@/lib/validate";

/**
 * Rate limit em memoria, por janela fixa.
 *
 * Suficiente para uma instancia. Em producao com mais de um container este
 * mapa nao e compartilhado e o limite vira por-processo — nesse caso troque
 * por Redis. Ainda assim resolve a grande maioria do abuso (forca bruta de
 * senha, enumeracao de salas).
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

/** Evita crescimento infinito do Map: remove janela expirada a cada limpeza e impõe teto. */
let lastSweep = 0;
const SWEEP_INTERVAL_MS = 60_000;
export const MAX_BUCKETS = 50_000;

function sweep(now: number, force = false) {
  if (!force && now - lastSweep < SWEEP_INTERVAL_MS) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    if (now > bucket.resetAt) buckets.delete(key);
  }
}

function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  sweep(now);

  const bucket = buckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    if (bucket) {
      // Reinserção atualiza a ordem de inserção (LRU simples em caso de teto).
      buckets.delete(key);
    } else if (buckets.size >= MAX_BUCKETS) {
      sweep(now, true);
      while (buckets.size >= MAX_BUCKETS) {
        const oldest = buckets.keys().next().value;
        if (oldest === undefined) break;
        buckets.delete(oldest);
      }
    }
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  bucket.count += 1;
  if (bucket.count <= limit) {
    return { allowed: true, retryAfterSeconds: 0 };
  }
  const remainingMs = Math.max(1_000, bucket.resetAt - now);
  return { allowed: false, retryAfterSeconds: Math.ceil(remainingMs / 1000) };
}

/** Retorna `true` se a requisicao passa. */
export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  return checkRateLimit(key, limit, windowMs).allowed;
}

function trimHeader(req: Request, name: string): string | null {
  const val = req.headers.get(name)?.trim();
  return val ? val : null;
}

function rightmostForwardedFor(req: Request): string | null {
  const forwarded = req.headers.get("x-forwarded-for");
  if (!forwarded) return null;
  const parts = forwarded.split(",");
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const ip = parts[i]?.trim();
    if (ip) return ip;
  }
  return null;
}

/**
 * IP do cliente, respeitando `TRUST_PROXY`:
 * - `cloudflare`: `cf-connecting-ip` primeiro, depois `x-real-ip` e último hop de `x-forwarded-for`.
 * - `caddy` (ou padrão): `x-real-ip` primeiro, depois o ÚLTIMO IP não vazio de `x-forwarded-for`
 *   (o hop adicionado pelo proxy confiável — nunca o primeiro, que qualquer cliente pode falsificar).
 */
export function clientIp(req: Request): string {
  const proxy = (process.env.TRUST_PROXY ?? "").trim().toLowerCase();
  if (proxy === "cloudflare") {
    return (
      trimHeader(req, "cf-connecting-ip") ??
      trimHeader(req, "x-real-ip") ??
      rightmostForwardedFor(req) ??
      "unknown"
    );
  }
  return (
    trimHeader(req, "x-real-ip") ??
    rightmostForwardedFor(req) ??
    "unknown"
  );
}

/**
 * Aplica um limite por IP. Lanca `HttpError(429)` quando estoura, com
 * `Retry-After` calculado a partir da janela restante.
 */
export function enforceRateLimit(
  req: Request,
  scope: string,
  limit: number,
  windowMs: number
): void {
  const result = checkRateLimit(`${scope}:${clientIp(req)}`, limit, windowMs);
  if (result.allowed) return;
  throw new HttpError(
    429,
    "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
    undefined,
    result.retryAfterSeconds
  );
}
