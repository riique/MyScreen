// So no deploy temporario do Render (plano gratis): o servico dorme apos 15 min
// sem acesso externo e perde salas e chat. Ele acessa a propria URL publica para
// ficar acordado. RENDER_EXTERNAL_URL e definida pelo Render; sem ela, nao faz nada.
const base = process.env.RENDER_EXTERNAL_URL;
const interval = Number(process.env.KEEPALIVE_MS) || 10 * 60_000;

if (base) {
  const url = new URL("/api/health", base);
  setInterval(async () => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      await res.arrayBuffer();
      console.log(`[keepalive] ${res.status}`);
    } catch (err) {
      console.warn("[keepalive] falhou:", err instanceof Error ? err.message : err);
    }
  }, interval).unref();
}
