import { BrowserWindow, screen } from "electron";

/**
 * O cursor de quem controla, desenhado no PC controlado: uma camada
 * transparente sobre o monitor que está no ar, que não pega clique nem foco e
 * fica fora da transmissão (quem controla já vê o próprio cursor e a própria
 * animação do lado de lá).
 *
 * O Windows só tem um cursor. Enquanto quem controla mexe, ele é o cursor do
 * sistema; quando a pessoa daqui pega o mouse, o cursor do sistema volta para
 * ela, e o de quem controla fica onde parou, rosa e com o nome. Clique dele
 * vira a bola que abre e some, como no AnyDesk.
 */

/** Cor de "a outra pessoa" nos dois lados do controle. */
export const PEER_COLOR = "#f47fb0";
/** Movimento sai para a camada a ~30 por segundo; clique na hora. */
const FLUSH_MS = 33;

let win: BrowserWindow | null = null;
let ready = false;
let displayId: number | null = null;
let pending: { x: number; y: number } | null = null;
let clicks: { x: number; y: number }[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let name = "";

function page(): string {
  // Só números e um nome em JSON entram depois, por `executeJavaScript`.
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;font:600 12px "Segoe UI",system-ui,sans-serif}
#c{position:absolute;left:0;top:0;transform:translate(-100px,-100px);transition:opacity .25s;opacity:0;will-change:transform}
#c.on{opacity:1}
#t{position:absolute;left:16px;top:20px;white-space:nowrap;background:${PEER_COLOR};color:#1a0f14;padding:2px 7px;border-radius:5px;box-shadow:0 2px 6px rgb(0 0 0/.35)}
.r{position:absolute;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:3px solid ${PEER_COLOR};background:${PEER_COLOR}33;animation:r .55s ease-out forwards;pointer-events:none}
@keyframes r{0%{transform:scale(.15);opacity:1}55%{transform:scale(1);opacity:.9}100%{transform:scale(.6);opacity:0}}
</style></head><body><div id="c"><svg width="22" height="26" viewBox="0 0 22 26"><path d="M2 2v19l5-4.6 3.4 7.4 3.6-1.7-3.4-7.3H17Z" fill="${PEER_COLOR}" stroke="#1a0f14" stroke-width="1.6" stroke-linejoin="round"/></svg><span id="t"></span></div><script>
const c=document.getElementById("c"),t=document.getElementById("t");let h=0;
window.n=(s)=>{t.textContent=s};
window.p=(x,y,k)=>{c.style.transform="translate("+x+"px,"+y+"px)";c.classList.add("on");clearTimeout(h);h=setTimeout(()=>c.classList.remove("on"),4000);
for(const[a,b]of k){const r=document.createElement("div");r.className="r";r.style.left=a+"px";r.style.top=b+"px";document.body.appendChild(r);setTimeout(()=>r.remove(),700)}};
</script></body></html>`;
}

function targetDisplay(px: number, py: number): Electron.Display {
  return screen.getDisplayNearestPoint(screen.screenToDipPoint({ x: px, y: py }));
}

function ensureWindow(display: Electron.Display): BrowserWindow {
  if (win && !win.isDestroyed() && displayId === display.id) return win;
  close(false);
  displayId = display.id;
  ready = false;
  const w = new BrowserWindow({
    ...display.bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  w.setIgnoreMouseEvents(true);
  w.setAlwaysOnTop(true, "screen-saver");
  // Fora da transmissão: quem controla não vê a própria bola duas vezes.
  w.setContentProtection(true);
  w.setBounds(display.bounds);
  w.webContents.once("did-finish-load", () => {
    ready = true;
    void w.webContents.executeJavaScript(`window.n(${JSON.stringify(name)})`).catch(() => {});
    w.showInactive();
    flush();
  });
  void w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page())}`);
  win = w;
  return w;
}

function flush(): void {
  timer = null;
  if (!win || win.isDestroyed() || !ready || !pending) return;
  const display = screen.getAllDisplays().find((d) => d.id === displayId);
  if (!display) return;
  const local = (x: number, y: number) => {
    const p = screen.screenToDipPoint({ x, y });
    return [Math.round(p.x - display.bounds.x), Math.round(p.y - display.bounds.y)];
  };
  const [x, y] = local(pending.x, pending.y);
  const k = clicks.map((c) => local(c.x, c.y));
  clicks = [];
  void win.webContents.executeJavaScript(`window.p(${x},${y},${JSON.stringify(k)})`).catch(() => {});
}

/** Quem controla começou: guarda o nome que vai na etiqueta do cursor. */
export function startPeerCursor(peerName: string): void {
  if (process.platform !== "win32") return;
  name = peerName.slice(0, 64);
  if (win && !win.isDestroyed() && ready) {
    void win.webContents.executeJavaScript(`window.n(${JSON.stringify(name)})`).catch(() => {});
  }
}

/** O cursor de quem controla mexeu (ou clicou) neste pixel físico. */
export function movePeerCursor(px: number, py: number, click: boolean): void {
  if (process.platform !== "win32" || !name) return;
  ensureWindow(targetDisplay(px, py));
  pending = { x: px, y: py };
  if (click) {
    clicks.push({ x: px, y: py });
    if (timer) clearTimeout(timer);
    flush();
    return;
  }
  timer ??= setTimeout(flush, FLUSH_MS);
}

/** Acabou o controle: a camada some. */
export function stopPeerCursor(): void {
  name = "";
  close(true);
}

function close(resetName: boolean): void {
  if (timer) clearTimeout(timer);
  timer = null;
  pending = null;
  clicks = [];
  if (resetName) name = "";
  if (win && !win.isDestroyed()) win.destroy();
  win = null;
  ready = false;
  displayId = null;
}
