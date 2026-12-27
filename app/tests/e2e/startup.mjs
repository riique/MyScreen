// O app abre, aguenta a queda da interface e volta para onde estava? Roda no
// GitHub antes de publicar (release-app.yml): um processo principal que não
// abre, com a atualização automática, tiraria o app de todo mundo.
// Uso: npm run build && node tests/e2e/startup.mjs
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { _electron as electron } from "playwright-core";

const profile = mkdtempSync(path.join(os.tmpdir(), "myscreen-startup-"));
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};
/** Uma pergunta à página que acabou de cair não volta nunca: nada espera para sempre. */
const within = (promise, ms = 3000) =>
  Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error("sem resposta")), ms))]);
const until = async (fn, ms = 20_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await within(fn()).catch(() => false)) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
};
const launch = () =>
  electron.launch({
    args: [".", "--use-fake-device-for-media-stream", `--user-data-dir=${profile}`],
    env: { ...process.env, VITE_DEV_SERVER_URL: "", MYSCREEN_INPUT_DRYRUN: "1" },
  });
/** Pela janela, e não pela página do Playwright: ela não sobrevive à queda. */
const inPage = (app, code) =>
  app.evaluate(({ BrowserWindow }, js) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(js, true), code);
const homeUp = (app) => () => inPage(app, "document.body.innerText.includes('Criar uma sala')");
const win = (app, fn) => app.evaluate(({ BrowserWindow }, name) => BrowserWindow.getAllWindows()[0][name](), fn);

/** Fecha pelo caminho de verdade; se o app não sair sozinho, é falha. */
async function close() {
  const proc = app.process();
  const gone = new Promise((resolve) => proc.once("exit", () => resolve(true)));
  await within(app.evaluate(({ app: a }) => void setTimeout(() => a.quit(), 50))).catch(() => {});
  const left = await within(gone, 15_000).catch(() => false);
  check(left, "o app sai quando pedem");
  if (!left) proc.kill();
}

// ------------------------------------------------------------ primeira abertura
let app = await launch();
check(await until(homeUp(app)), "a Início aparece");
check(await until(() => win(app, "isVisible")), "a janela aparece");

const log = path.join(profile, "logs", "main.log");
check(existsSync(log) && readFileSync(log, "utf8").includes(`MyScreen ${version} iniciado`), "o registro em arquivo começou");

const shortcuts = await inPage(app, "window.myscreen.settings.get().then((s) => s.shortcuts)");
check(shortcuts.cam === "Ctrl+Shift+F8", `atalho padrão da câmera (${shortcuts.cam})`);
const set = (patch) => inPage(app, `window.myscreen.settings.set(${JSON.stringify(patch)})`);
check((await set({ shortcuts: { cam: "Ctrl+Alt+K" } })).data?.shortcuts.cam === "Ctrl+Alt+K", "trocar um atalho");
check((await set({ shortcuts: { mic: "Ctrl+Alt+K" } })).ok === false, "atalho repetido é recusado");
check((await set({ shortcuts: { mic: "V" } })).ok === false, "tecla solta é recusada");

await inPage(app, "window.__v = []; window.myscreen.app.onVisible((v) => window.__v.push(v)); 1");
await win(app, "hide");
check(await until(() => inPage(app, "window.__v.at(-1) === false")), "a página sabe que a janela sumiu");
await win(app, "show");
check(await until(() => inPage(app, "window.__v.at(-1) === true")), "e que voltou");

// ------------------------------------------------------------ queda da interface
await inPage(app, "window.myscreen.room.setState({ inRoom: true, micOn: true, camOn: false, sharing: false }); window.__antes = 1; 1");
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
console.log("     (interface derrubada)");
check(
  await until(() => inPage(app, "window.__antes === undefined && document.body.innerText.includes('Criar uma sala')")),
  "a interface caiu e voltou sozinha",
);
check(readFileSync(log, "utf8").includes("A interface caiu"), "a queda ficou no registro");

// ------------------------------------------------------------ posição e bandeja
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 40, y: 30, width: 940, height: 640 }));
await new Promise((r) => setTimeout(r, 1200));
await close();

app = await launch();
check(await until(homeUp(app)), "abre de novo (sem a pergunta de estar numa sala)");
const b = await win(app, "getNormalBounds");
check(b.width === 940 && b.height === 640 && b.x === 40 && b.y === 30, `a janela volta para onde estava (${JSON.stringify(b)})`);
await close();

writeFileSync(path.join(profile, "start-hidden"), "");
app = await launch();
check(await until(homeUp(app)), "abre depois de se atualizar na bandeja");
await new Promise((r) => setTimeout(r, 1500));
check((await win(app, "isVisible")) === false, "e continua na bandeja");
check(!existsSync(path.join(profile, "start-hidden")), "só dessa vez");
await close();

// ------------------------------------------------------------ o X da janela
app = await launch();
check(await until(homeUp(app)), "abre para testar o X");
const room = (inRoom) => inPage(app, `window.myscreen.room.setState({ inRoom: ${inRoom}, micOn: false, camOn: false, sharing: false }); 1`);
const proc = app.process();
const exited = new Promise((resolve) => proc.once("exit", () => resolve(true)));
const pressX = () => within(app.evaluate(({ BrowserWindow }) => void setTimeout(() => BrowserWindow.getAllWindows()[0].close(), 50))).catch(() => {});
await room(true);
await pressX();
check(await until(async () => (await win(app, "isVisible")) === false, 5000), "numa chamada, o X só esconde a janela");
await room(false);
await pressX();
const closed = await within(exited, 15_000).catch(() => false);
check(closed, "fora da chamada, o X fecha o app de verdade");
if (!closed) proc.kill();

// Mensagem mandada à página no instante em que ela foi derrubada de propósito: não chega mesmo.
const expected = /A interface caiu|Render frame was disposed before WebFrameMain could be accessed/;
const errors = readFileSync(log, "utf8").split("\n").filter((l) => / ERROR /.test(l) && !expected.test(l));
check(errors.length === 0, `sem erros no registro${errors.length ? `:\n${errors.slice(0, 5).join("\n")}` : ""}`);

if (failures) {
  console.error(`\n${failures} falha(s)`);
  process.exit(1);
}
console.log("\nabertura ok");
process.exit(0);
