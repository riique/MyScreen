import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AccessToken } from "livekit-server-sdk";
import { vi, afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as listChat, POST as appendChat } from "@/app/api/rooms/[id]/chat/route";
import { DELETE as deleteChat } from "@/app/api/rooms/[id]/chat/[messageId]/route";
import { POST as uploadChatFile } from "@/app/api/rooms/[id]/chat/files/route";
import { GET as getChatFile } from "@/app/api/rooms/[id]/chat/files/[fileId]/route";
import { GET as listArchives, POST as archiveChat } from "@/app/api/rooms/[id]/chat/archives/route";
import { GET as getArchive } from "@/app/api/rooms/[id]/chat/archives/[archiveId]/route";
import { GET as listSounds, POST as uploadSound } from "@/app/api/sounds/route";
import { DELETE as deleteSound, PATCH as renameSound } from "@/app/api/sounds/[id]/route";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "myscreen-api-"));
  process.env.CHAT_DIR = path.join(dir, "chat");
  process.env.SOUNDS_DIR = path.join(dir, "sounds");
});
afterAll(async () => {
  delete process.env.CHAT_DIR;
  delete process.env.SOUNDS_DIR;
  await rm(dir, { recursive: true, force: true });
});

async function tokenFor(room: string, identity: string) {
  const at = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, { identity, name: identity });
  at.addGrant({ roomJoin: true, room });
  return at.toJwt();
}

let ip = 0;
function req(url: string, jwt: string, init: RequestInit = {}) {
  ip += 1;
  return new Request(`http://x${url}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${jwt}`, "x-forwarded-for": `10.9.0.${ip}` },
  });
}
const ctx = <T,>(params: T) => ({ params: Promise.resolve(params) });

describe("API do chat e dos áudios", () => {
  it("anexo, mensagem, histórico, download e apagar", async () => {
    const ana = await tokenFor("sala1", "ana");
    const bob = await tokenFor("sala1", "bob");

    const form = new FormData();
    form.append("file", new Blob([new Uint8Array([7, 7, 7])], { type: "application/x-msdownload" }), "setup.exe");
    const up = await uploadChatFile(req("/api/rooms/sala1/chat/files", ana, { method: "POST", body: form }), ctx({ id: "sala1" }));
    expect(up.status).toBe(201);
    const { file } = await up.json();

    const post = await appendChat(
      req("/api/rooms/sala1/chat", ana, {
        method: "POST",
        body: JSON.stringify({ id: "msg-1", timestamp: Date.now(), message: "olha", fileIds: [file.id] }),
      }),
      ctx({ id: "sala1" })
    );
    expect(post.status).toBe(201);

    const hist = await (await listChat(req("/api/rooms/sala1/chat", bob), ctx({ id: "sala1" }))).json();
    expect(hist.messages).toHaveLength(1);
    expect(hist.messages[0]).toMatchObject({ fromIdentity: "ana", message: "olha", files: [{ name: "setup.exe", size: 3 }] });

    const other = await tokenFor("sala2", "eve");
    expect((await listChat(req("/api/rooms/sala1/chat", other), ctx({ id: "sala1" }))).status).toBe(403);

    const dl = await getChatFile(req("/x", bob), ctx({ id: "sala1", fileId: file.id }));
    expect(dl.status).toBe(200);
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(new Uint8Array([7, 7, 7]));

    expect((await deleteChat(req("/x", bob, { method: "DELETE" }), ctx({ id: "sala1", messageId: "msg-1" }))).status).toBe(403);
    expect((await deleteChat(req("/x", ana, { method: "DELETE" }), ctx({ id: "sala1", messageId: "msg-1" }))).status).toBe(204);
    const after = await (await listChat(req("/api/rooms/sala1/chat", bob), ctx({ id: "sala1" }))).json();
    expect(after.messages).toEqual([]);
  });

  it("arquivar guarda a conversa e os anexos e deixa o chat vazio", async () => {
    const ana = await tokenFor("sala3", "ana");
    const bob = await tokenFor("sala3", "bob");
    const room = ctx({ id: "sala3" });

    expect((await archiveChat(req("/x", ana, { method: "POST" }), room)).status).toBe(409);

    const form = new FormData();
    form.append("file", new Blob([new Uint8Array([9, 8])], { type: "image/png" }), "foto.png");
    const { file } = await (await uploadChatFile(req("/x", ana, { method: "POST", body: form }), room)).json();
    for (const [id, fileIds] of [["m1", [file.id]], ["m2", []]] as const) {
      const r = await appendChat(
        req("/x", ana, { method: "POST", body: JSON.stringify({ id, timestamp: Date.now(), message: id, fileIds }) }),
        room
      );
      expect(r.status).toBe(201);
    }

    const other = await tokenFor("sala9", "eve");
    expect((await archiveChat(req("/x", other, { method: "POST" }), room)).status).toBe(403);

    const res = await archiveChat(req("/x", bob, { method: "POST" }), room);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.archivedIds).toEqual(["m1", "m2"]);
    expect(body.archive).toMatchObject({ archivedByName: "bob", messageCount: 2, fileCount: 1 });

    // Chat novo, vazio, e a conversa antiga à parte.
    expect((await (await listChat(req("/x", ana), room)).json()).messages).toEqual([]);
    const list = (await (await listArchives(req("/x", ana), room)).json()).archives;
    expect(list).toHaveLength(1);
    expect(list[0].messages).toBeUndefined();

    const full = await getArchive(req("/x", ana), ctx({ id: "sala3", archiveId: list[0].id }));
    expect(full.status).toBe(200);
    const archived = (await full.json()).archive;
    expect(archived.messages.map((m: { message: string }) => m.message)).toEqual(["m1", "m2"]);

    // O anexo da conversa arquivada continua baixando, mesmo depois de outra mensagem (que limpa órfãos).
    await appendChat(req("/x", ana, { method: "POST", body: JSON.stringify({ id: "m3", timestamp: Date.now(), message: "nova" }) }), room);
    const dl = await getChatFile(req("/x", bob), ctx({ id: "sala3", fileId: file.id }));
    expect(dl.status).toBe(200);
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(new Uint8Array([9, 8]));

    expect((await getArchive(req("/x", ana), ctx({ id: "sala3", archiveId: "f".repeat(32) }))).status).toBe(404);
    expect((await getArchive(req("/x", other), ctx({ id: "sala3", archiveId: list[0].id }))).status).toBe(403);
  });

  it("qualquer um na sala manda áudio; quem não está, não", async () => {
    const form = () => {
      const f = new FormData();
      f.append("file", new Blob([new Uint8Array([1, 2, 3])]), "Buzina.mp3");
      return f;
    };
    const noToken = new Request("http://x/api/sounds", { method: "POST", body: form(), headers: { "x-forwarded-for": "10.9.1.1" } });
    expect((await uploadSound(noToken)).status).toBe(401);

    const jwt = await tokenFor("qualquer", "zé");
    const res = await uploadSound(req("/api/sounds", jwt, { method: "POST", body: form() }));
    expect(res.status).toBe(201);
    const list = await (await listSounds(req("/api/sounds", jwt))).json();
    expect(list.sounds.map((s: { id: string }) => s.id)).toEqual(["Buzina.mp3"]);
  });

  it("renomeia sem sobrescrever e só apaga com a senha", async () => {
    const jwt = await tokenFor("qualquer", "zé");
    const up = (name: string) => {
      const f = new FormData();
      f.append("file", new Blob([new Uint8Array([4, 5, 6])]), name);
      return uploadSound(req("/api/sounds", jwt, { method: "POST", body: f }));
    };
    expect((await up("Grito.mp3")).status).toBe(201);
    const names = async () =>
      ((await (await listSounds(req("/api/sounds", jwt))).json()).sounds as { id: string }[]).map((s) => s.id).sort();

    const patch = (id: string, body: unknown, token = jwt) =>
      renameSound(req(`/api/sounds/${id}`, token, { method: "PATCH", body: JSON.stringify(body) }), ctx({ id }));
    const del = (id: string, body: unknown) =>
      deleteSound(req(`/api/sounds/${id}`, jwt, { method: "DELETE", body: JSON.stringify(body) }), ctx({ id }));

    expect((await renameSound(new Request("http://x", { method: "PATCH", body: "{}" }), ctx({ id: "Grito.mp3" }))).status).toBe(401);
    expect((await patch("Grito.mp3", { name: "Buzina" })).status).toBe(409);
    expect((await patch("Grito.mp3", { name: "???" })).status).toBe(400);
    expect((await patch("Nada.mp3", { name: "x" })).status).toBe(404);
    const ok = await patch("Grito.mp3", { name: "Grito alto" });
    expect(ok.status).toBe(200);
    expect((await ok.json()).sound).toMatchObject({ id: "Grito alto.mp3", name: "Grito alto", size: 3 });
    expect(await names()).toEqual(["Buzina.mp3", "Grito alto.mp3"]);

    // Sem senha configurada no servidor, ninguém apaga.
    vi.stubEnv("SOUNDS_DELETE_PASSWORD", "");
    expect((await del("Buzina.mp3", { password: "" })).status).toBe(503);
    vi.stubEnv("SOUNDS_DELETE_PASSWORD", "senha-de-teste");
    expect((await del("Buzina.mp3", {})).status).toBe(403);
    expect((await del("Buzina.mp3", { password: "errada" })).status).toBe(403);
    expect((await del("Buzina.mp3", { password: "senha-de-teste" })).status).toBe(204);
    expect((await del("Buzina.mp3", { password: "senha-de-teste" })).status).toBe(404);
    vi.unstubAllEnvs();
    expect(await names()).toEqual(["Grito alto.mp3"]);
  });
});
