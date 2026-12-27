import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { HttpError } from "@/lib/validate";

/**
 * Histórico do chat, uma pasta por sala. Quem sai, reinicia o app e volta
 * para a mesma sala encontra as mensagens e os arquivos como estavam.
 *
 * Disco, não banco: os anexos já são arquivos, e o histórico de uma sala é
 * sempre lido e escrito inteiro — um JSON por sala basta. Escritas na mesma
 * sala passam por uma fila, então dois envios simultâneos não se atropelam.
 */

export const MAX_CHAT_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_FILES_PER_MESSAGE = 10;
export const MAX_MESSAGE_CHARS = 20_000;
/** Acima disso as mensagens mais antigas (e os arquivos delas) saem. */
const MAX_MESSAGES = 2_000;
export const MAX_ROOM_FILE_BYTES = 2 * 1024 * 1024 * 1024;
export const MAX_TOTAL_CHAT_BYTES = 10 * 1024 * 1024 * 1024;
/** Arquivo enviado e nunca preso a uma mensagem (envio que falhou no meio). */
const ORPHAN_MS = 60 * 60 * 1000;
/** Conversas arquivadas por sala; acima disso a mais antiga sai (com os arquivos). */
const MAX_ARCHIVES = 100;
const QUOTA_RESCAN_MS = 60_000;
const GLOBAL_SWEEP_INTERVAL_MS = 15 * 60_000;

export interface StoredFile {
  id: string;
  name: string;
  type: string;
  size: number;
}

export interface StoredMessage {
  id: string;
  timestamp: number;
  message: string;
  attributes: Record<string, string>;
  fromIdentity: string;
  fromName: string;
  files: StoredFile[];
}

interface FileMeta extends StoredFile {
  uploader: string;
  createdAt: number;
}

export function chatDir(): string {
  return process.env.CHAT_DIR || path.join(process.cwd(), "data", "chat");
}

function maxRoomFileBytes(): number {
  const raw = Number(process.env.CHAT_MAX_ROOM_BYTES);
  return Number.isFinite(raw) && raw > 0 ? raw : MAX_ROOM_FILE_BYTES;
}

function maxTotalChatBytes(): number {
  const raw = Number(process.env.CHAT_MAX_BYTES);
  return Number.isFinite(raw) && raw > 0 ? raw : MAX_TOTAL_CHAT_BYTES;
}

/** O código da sala vira um hash: nada do que a pessoa digita chega ao caminho. */
function roomHash(roomId: string): string {
  return createHash("sha256").update(roomId).digest("hex").slice(0, 32);
}

function roomDir(roomId: string, base = chatDir()): string {
  return path.join(base, roomHash(roomId));
}

const HEX_32 = /^[0-9a-f]{32}$/;

export function isFileId(id: string): boolean {
  return HEX_32.test(id);
}

function isEnoent(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

const queues = new Map<string, Promise<unknown>>();

function serializedDir<T>(dir: string, task: () => Promise<T>): Promise<T> {
  const key = path.resolve(dir);
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  queues.set(key, next);
  void next.finally(() => {
    if (queues.get(key) === next) queues.delete(key);
  }).catch(() => {});
  return next;
}

function serialized<T>(roomId: string, task: () => Promise<T>, base = chatDir()): Promise<T> {
  return serializedDir(roomDir(roomId, base), task);
}

async function writeAtomicJson(file: string, data: unknown): Promise<void> {
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(data));
    await rename(tmp, file);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
}

async function readMessages(dir: string): Promise<StoredMessage[]> {
  let rawText: string;
  try {
    rawText = await readFile(path.join(dir, "messages.json"), "utf8");
  } catch (err) {
    if (isEnoent(err)) return [];
    throw err;
  }
  const raw: unknown = JSON.parse(rawText);
  if (!Array.isArray(raw)) {
    throw new Error("Formato inválido em messages.json.");
  }
  return raw as StoredMessage[];
}

async function writeMessages(dir: string, messages: StoredMessage[]): Promise<void> {
  await writeAtomicJson(path.join(dir, "messages.json"), messages);
}

export async function listMessages(roomId: string, base = chatDir()): Promise<StoredMessage[]> {
  return readMessages(roomDir(roomId, base));
}

async function readFileMeta(dir: string, fileId: string): Promise<FileMeta | null> {
  try {
    return JSON.parse(await readFile(path.join(dir, "files", `${fileId}.json`), "utf8")) as FileMeta;
  } catch {
    return null;
  }
}

async function unlinkChatFile(filesDir: string, fileId: string): Promise<boolean> {
  let removed = false;
  try {
    await unlink(path.join(filesDir, fileId));
    removed = true;
  } catch (err) {
    if (!isEnoent(err)) throw err;
  }
  await unlink(path.join(filesDir, `${fileId}.json`)).catch(() => {});
  return removed;
}

/* --- Controle de cotas por sala e global ------------------------------------ */

interface BaseQuotaState {
  roomBytes: Map<string, number>;
  scannedAt: number;
}

const quotaCache = new Map<string, BaseQuotaState>();
const inFlightBytes = new Map<string, number>();
const lastGlobalSweep = new Map<string, number>();

function invalidateRoomQuota(dir: string): void {
  const resolvedDir = path.resolve(dir);
  const resolvedBase = path.dirname(resolvedDir);
  const state = quotaCache.get(resolvedBase);
  if (state) {
    state.roomBytes.delete(path.basename(resolvedDir));
    state.scannedAt = 0;
  }
}

async function roomFilesBytes(dir: string): Promise<number> {
  const filesDir = path.join(dir, "files");
  let names: string[];
  try {
    names = await readdir(filesDir);
  } catch (err) {
    if (isEnoent(err)) return 0;
    throw err;
  }
  let total = 0;
  for (const name of names) {
    if (!isFileId(name)) continue;
    const s = await stat(path.join(filesDir, name)).catch(() => null);
    if (s?.isFile()) total += s.size;
  }
  return total;
}

async function getBaseQuotaState(base: string): Promise<BaseQuotaState> {
  const resolvedBase = path.resolve(base);
  const now = Date.now();
  const cached = quotaCache.get(resolvedBase);
  if (cached && now - cached.scannedAt < QUOTA_RESCAN_MS) {
    return cached;
  }
  const roomBytes = new Map<string, number>();
  let entries: string[];
  try {
    entries = await readdir(resolvedBase);
  } catch (err) {
    if (isEnoent(err)) {
      const empty: BaseQuotaState = { roomBytes, scannedAt: now };
      quotaCache.set(resolvedBase, empty);
      return empty;
    }
    throw err;
  }
  for (const entry of entries) {
    if (!HEX_32.test(entry)) continue;
    roomBytes.set(entry, await roomFilesBytes(path.join(resolvedBase, entry)));
  }
  const state: BaseQuotaState = { roomBytes, scannedAt: now };
  quotaCache.set(resolvedBase, state);
  return state;
}

/** Guarda um anexo; ele só entra no histórico quando uma mensagem o citar. */
export async function saveChatFile(
  roomId: string,
  uploader: string,
  file: { name: string; type: string; bytes: Uint8Array },
  base = chatDir()
): Promise<StoredFile> {
  void maybeSweepAllOrphans(base);

  const dir = roomDir(roomId, base);
  const resolvedBase = path.resolve(base);
  const hash = path.basename(path.resolve(dir));
  const incoming = file.bytes.byteLength;

  return serializedDir(dir, async () => {
    const roomUsed = await roomFilesBytes(dir);
    if (roomUsed + incoming > maxRoomFileBytes()) {
      throw new HttpError(507, "O limite de armazenamento de arquivos desta sala foi atingido.");
    }

    const state = await getBaseQuotaState(base);
    state.roomBytes.set(hash, roomUsed);

    let globalUsed = 0;
    for (const bytes of state.roomBytes.values()) globalUsed += bytes;
    const reserved = inFlightBytes.get(resolvedBase) ?? 0;
    if (globalUsed + reserved + incoming > maxTotalChatBytes()) {
      throw new HttpError(507, "O limite de armazenamento de arquivos do servidor foi atingido.");
    }

    // Reserva síncrona antes de qualquer await de escrita: impede corrida entre salas diferentes.
    inFlightBytes.set(resolvedBase, reserved + incoming);
    const filesDir = path.join(dir, "files");
    const id = randomUUID().replace(/-/g, "");
    const dataPath = path.join(filesDir, id);
    const metaPath = path.join(filesDir, `${id}.json`);
    const meta: FileMeta = {
      id,
      name: path.basename(file.name.replace(/\\/g, "/")).slice(0, 200) || "arquivo",
      type: /^[\w.+-]+\/[\w.+-]+$/.test(file.type) ? file.type.slice(0, 100) : "application/octet-stream",
      size: incoming,
      uploader,
      createdAt: Date.now(),
    };
    try {
      await mkdir(filesDir, { recursive: true });
      await writeFile(dataPath, file.bytes);
      await writeFile(metaPath, JSON.stringify(meta));
      state.roomBytes.set(hash, roomUsed + incoming);
      return { id, name: meta.name, type: meta.type, size: meta.size };
    } catch (err) {
      await unlink(dataPath).catch(() => {});
      await unlink(metaPath).catch(() => {});
      throw err;
    } finally {
      const current = (inFlightBytes.get(resolvedBase) ?? incoming) - incoming;
      if (current <= 0) inFlightBytes.delete(resolvedBase);
      else inFlightBytes.set(resolvedBase, current);
    }
  });
}

export async function openChatFile(
  roomId: string,
  fileId: string,
  base = chatDir()
): Promise<{ meta: StoredFile; filePath: string; size: number } | null> {
  if (!isFileId(fileId)) return null;
  const dir = roomDir(roomId, base);
  const meta = await readFileMeta(dir, fileId);
  if (!meta) return null;
  const filePath = path.join(dir, "files", fileId);
  try {
    const s = await stat(filePath);
    if (!s.isFile()) return null;
    return {
      meta: { id: meta.id, name: meta.name, type: meta.type, size: s.size },
      filePath,
      size: s.size,
    };
  } catch {
    return null;
  }
}

export async function readChatFile(
  roomId: string,
  fileId: string,
  base = chatDir()
): Promise<{ meta: StoredFile; bytes: Buffer } | null> {
  const opened = await openChatFile(roomId, fileId, base);
  if (!opened) return null;
  try {
    const bytes = await readFile(opened.filePath);
    return { meta: opened.meta, bytes };
  } catch {
    return null;
  }
}

export type AppendResult = { ok: true; message: StoredMessage; duplicate: boolean } | { ok: false; error: string };

/**
 * Acrescenta uma mensagem. O mesmo `id` duas vezes (reenvio, dois cliques)
 * fica uma só. Os anexos precisam ter sido enviados por quem manda a mensagem
 * e não podem já estar vinculados a outra mensagem ou conversa arquivada.
 */
export function appendMessage(
  roomId: string,
  input: Omit<StoredMessage, "files"> & { fileIds: string[] },
  base = chatDir()
): Promise<AppendResult> {
  return serialized(
    roomId,
    async () => {
      const dir = roomDir(roomId, base);
      await mkdir(dir, { recursive: true });
      const messages = await readMessages(dir);
      const existing = messages.find((m) => m.id === input.id);
      if (existing) return { ok: true, message: existing, duplicate: true };

      const archiveIndex = await readArchiveIndex(dir);
      const uniqueFileIds = Array.from(new Set(input.fileIds));
      const files: StoredFile[] = [];

      if (uniqueFileIds.length > 0) {
        const claimed = new Set<string>();
        for (const m of messages) for (const f of m.files) claimed.add(f.id);
        for (const a of archiveIndex) for (const fid of a.fileIds) claimed.add(fid);

        for (const fileId of uniqueFileIds) {
          if (!isFileId(fileId) || claimed.has(fileId)) {
            return { ok: false, error: "Anexo não encontrado." };
          }
          const meta = await readFileMeta(dir, fileId);
          if (!meta || meta.uploader !== input.fromIdentity) {
            return { ok: false, error: "Anexo não encontrado." };
          }
          claimed.add(fileId);
          files.push({ id: meta.id, name: meta.name, type: meta.type, size: meta.size });
        }
      }

      const message: StoredMessage = {
        id: input.id,
        timestamp: input.timestamp,
        message: input.message,
        attributes: input.attributes,
        fromIdentity: input.fromIdentity,
        fromName: input.fromName,
        files,
      };
      messages.push(message);
      messages.sort((a, b) => a.timestamp - b.timestamp);
      await prune(dir, messages, { archiveIndex });
      await writeMessages(dir, messages);
      return { ok: true, message, duplicate: false };
    },
    base
  );
}

/* --- Conversas arquivadas ----------------------------------------------------
   "Arquivar" tira a conversa inteira do chat e a guarda à parte: o chat da sala
   recomeça vazio e a conversa antiga continua legível, com os anexos. Os
   arquivos não mudam de lugar (`files/`): um índice leve (`archives/index.json`)
   mantém os resumos e os `fileIds` referenciados, evitando ler e parsear todos
   os arquivos completos a cada mensagem ou listagem. */

export interface ArchiveSummary {
  id: string;
  createdAt: number;
  /** Quem arquivou (nome na sala). */
  archivedByName: string;
  messageCount: number;
  fileCount: number;
  /** Hora da primeira e da última mensagem. */
  firstAt: number;
  lastAt: number;
}

export interface ChatArchive extends ArchiveSummary {
  messages: StoredMessage[];
}

interface ArchiveIndexEntry extends ArchiveSummary {
  fileIds: string[];
}

export function isArchiveId(id: string): boolean {
  return HEX_32.test(id);
}

function archivesDir(dir: string): string {
  return path.join(dir, "archives");
}

function archivesIndexPath(dir: string): string {
  return path.join(archivesDir(dir), "index.json");
}

function summaryOf(a: ArchiveSummary): ArchiveSummary {
  return {
    id: a.id,
    createdAt: a.createdAt,
    archivedByName: a.archivedByName,
    messageCount: a.messageCount,
    fileCount: a.fileCount,
    firstAt: a.firstAt,
    lastAt: a.lastAt,
  };
}

function indexEntryOf(a: ChatArchive): ArchiveIndexEntry {
  const fileIds = Array.from(new Set(a.messages.flatMap((m) => m.files.map((f) => f.id))));
  return {
    ...summaryOf(a),
    fileIds,
  };
}

function isValidArchiveIndex(raw: unknown): raw is ArchiveIndexEntry[] {
  if (!Array.isArray(raw)) return false;
  return raw.every(
    (item) =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as ArchiveIndexEntry).id === "string" &&
      isArchiveId((item as ArchiveIndexEntry).id) &&
      typeof (item as ArchiveIndexEntry).createdAt === "number" &&
      Array.isArray((item as ArchiveIndexEntry).fileIds)
  );
}

async function writeArchiveIndex(dir: string, entries: ArchiveIndexEntry[]): Promise<void> {
  await mkdir(archivesDir(dir), { recursive: true });
  await writeAtomicJson(archivesIndexPath(dir), entries);
}

async function readArchives(dir: string): Promise<ChatArchive[]> {
  let names: string[];
  try {
    names = await readdir(archivesDir(dir));
  } catch (err) {
    if (isEnoent(err)) return [];
    throw err;
  }
  const out: ChatArchive[] = [];
  for (const name of names) {
    if (!name.endsWith(".json") || !isArchiveId(name.slice(0, -5))) continue;
    let rawText: string;
    try {
      rawText = await readFile(path.join(archivesDir(dir), name), "utf8");
    } catch (err) {
      if (isEnoent(err)) continue;
      throw err;
    }
    const a = JSON.parse(rawText) as ChatArchive;
    if (!a || !Array.isArray(a.messages)) {
      throw new Error(`Formato inválido no arquivo de conversa ${name}.`);
    }
    out.push(a);
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

async function rebuildArchiveIndex(dir: string): Promise<ArchiveIndexEntry[]> {
  const archives = await readArchives(dir);
  const entries = archives.map(indexEntryOf);
  if (entries.length > 0) {
    await writeArchiveIndex(dir, entries);
  }
  return entries;
}

async function readArchiveIndex(dir: string): Promise<ArchiveIndexEntry[]> {
  let rawText: string;
  try {
    rawText = await readFile(archivesIndexPath(dir), "utf8");
  } catch (err) {
    if (isEnoent(err)) return rebuildArchiveIndex(dir);
    throw err;
  }
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (isValidArchiveIndex(parsed)) {
      return parsed;
    }
  } catch {
    // Índice corrompido: reconstrói uma vez a partir dos arquivos completos.
  }
  return rebuildArchiveIndex(dir);
}

export type ArchiveResult = { ok: true; archive: ArchiveSummary; archivedIds: string[] } | { ok: false; error: "empty" };

/**
 * Move a conversa atual para um arquivo e deixa o chat vazio. As duas
 * escritas vão na fila da sala: nenhuma mensagem nova cai no meio delas.
 */
export function archiveChat(roomId: string, archivedByName: string, base = chatDir()): Promise<ArchiveResult> {
  return serialized(
    roomId,
    async () => {
      const dir = roomDir(roomId, base);
      const messages = await readMessages(dir);
      if (messages.length === 0) return { ok: false, error: "empty" };
      const index = await readArchiveIndex(dir);

      const archive: ChatArchive = {
        id: randomUUID().replace(/-/g, ""),
        createdAt: Date.now(),
        archivedByName: archivedByName.slice(0, 64),
        messageCount: messages.length,
        fileCount: messages.reduce((n, m) => n + m.files.length, 0),
        firstAt: messages[0].timestamp,
        lastAt: messages[messages.length - 1].timestamp,
        messages,
      };
      await mkdir(archivesDir(dir), { recursive: true });
      await writeAtomicJson(path.join(archivesDir(dir), `${archive.id}.json`), archive);
      // Só esvazia depois do arquivo gravado: uma falha no meio não perde nada.
      await writeMessages(dir, []);

      index.unshift(indexEntryOf(archive));
      index.sort((a, b) => b.createdAt - a.createdAt);

      const evictedArchives = index.splice(MAX_ARCHIVES);
      const evictedFileIds: string[] = [];
      for (const old of evictedArchives) {
        await unlink(path.join(archivesDir(dir), `${old.id}.json`)).catch(() => {});
        evictedFileIds.push(...old.fileIds);
      }
      await writeArchiveIndex(dir, index);

      await prune(dir, [], { archiveIndex: index, evictedFileIds });
      return { ok: true, archive: summaryOf(archive), archivedIds: messages.map((m) => m.id) };
    },
    base
  );
}

export async function listArchives(roomId: string, base = chatDir()): Promise<ArchiveSummary[]> {
  return (await readArchiveIndex(roomDir(roomId, base))).map(summaryOf);
}

export async function readArchive(roomId: string, archiveId: string, base = chatDir()): Promise<ChatArchive | null> {
  if (!isArchiveId(archiveId)) return null;
  try {
    const a = JSON.parse(
      await readFile(path.join(archivesDir(roomDir(roomId, base)), `${archiveId}.json`), "utf8")
    ) as ChatArchive;
    return a && Array.isArray(a.messages) ? a : null;
  } catch {
    return null;
  }
}

export type DeleteResult = "deleted" | "missing" | "forbidden";

/** Só o autor apaga. Os anexos da mensagem saem do disco se nada mais os citar. */
export function deleteMessage(roomId: string, messageId: string, identity: string, base = chatDir()): Promise<DeleteResult> {
  return serialized(
    roomId,
    async () => {
      const dir = roomDir(roomId, base);
      const messages = await readMessages(dir);
      const index = messages.findIndex((m) => m.id === messageId);
      if (index < 0) return "missing";
      if (messages[index].fromIdentity !== identity) return "forbidden";
      const [gone] = messages.splice(index, 1);
      await writeMessages(dir, messages);

      if (gone.files.length > 0) {
        const stillReferenced = new Set<string>();
        for (const m of messages) for (const f of m.files) stillReferenced.add(f.id);
        for (const a of await readArchiveIndex(dir)) {
          for (const fid of a.fileIds) stillReferenced.add(fid);
        }
        const filesDir = path.join(dir, "files");
        let removedAny = false;
        for (const f of gone.files) {
          if (stillReferenced.has(f.id)) continue;
          if (await unlinkChatFile(filesDir, f.id).catch(() => false)) {
            removedAny = true;
          }
        }
        if (removedAny) invalidateRoomQuota(dir);
      }
      return "deleted";
    },
    base
  );
}

interface PruneOptions {
  archiveIndex?: ArchiveIndexEntry[];
  evictedFileIds?: string[];
}

/** Tira as mensagens mais antigas além dos tetos e apaga os arquivos que ninguém mais cita. */
async function prune(dir: string, messages: StoredMessage[], opts?: PruneOptions): Promise<void> {
  const evictedFileIds = new Set<string>(opts?.evictedFileIds ?? []);
  const roomLimit = maxRoomFileBytes();
  let bytes = messages.reduce((sum, m) => sum + m.files.reduce((s, f) => s + f.size, 0), 0);
  while (messages.length > MAX_MESSAGES || (bytes > roomLimit && messages.length > 1)) {
    const old = messages.shift()!;
    bytes -= old.files.reduce((s, f) => s + f.size, 0);
    for (const f of old.files) evictedFileIds.add(f.id);
  }

  const referenced = new Set(messages.flatMap((m) => m.files.map((f) => f.id)));
  const archives = opts?.archiveIndex ?? (await readArchiveIndex(dir));
  for (const a of archives) {
    for (const fid of a.fileIds) referenced.add(fid);
  }

  const filesDir = path.join(dir, "files");
  let removedAny = false;

  // Arquivos explicitamente removidos por rotação saem imediatamente (sem carência ORPHAN_MS).
  for (const fid of evictedFileIds) {
    if (referenced.has(fid)) continue;
    if (await unlinkChatFile(filesDir, fid).catch(() => false)) {
      removedAny = true;
    }
  }

  // Órfãos nunca anexados continuam com carência de ORPHAN_MS para uploads em andamento.
  let names: string[];
  try {
    names = await readdir(filesDir);
  } catch (err) {
    if (removedAny) invalidateRoomQuota(dir);
    if (isEnoent(err)) return;
    throw err;
  }
  const now = Date.now();
  for (const name of names) {
    if (!isFileId(name) || referenced.has(name) || evictedFileIds.has(name)) continue;
    const meta = await readFileMeta(dir, name);
    // Recém-enviado: a mensagem que o cita pode estar a caminho.
    if (meta && now - meta.createdAt < ORPHAN_MS) continue;
    if (!meta) {
      const s = await stat(path.join(filesDir, name)).catch(() => null);
      if (s && now - s.mtimeMs < ORPHAN_MS) continue;
    }
    if (await unlinkChatFile(filesDir, name).catch(() => false)) {
      removedAny = true;
    }
  }
  if (removedAny) invalidateRoomQuota(dir);
}

/** Varre todas as salas do diretório base e remove órfãos expirados (mais antigos que `ORPHAN_MS`). */
export async function sweepOrphanFiles(base = chatDir()): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(base);
  } catch (err) {
    if (isEnoent(err)) return;
    throw err;
  }
  for (const entry of entries) {
    if (!HEX_32.test(entry)) continue;
    const dir = path.join(base, entry);
    await serializedDir(dir, async () => {
      const messages = await readMessages(dir);
      const archives = await readArchiveIndex(dir);
      const referenced = new Set(messages.flatMap((m) => m.files.map((f) => f.id)));
      for (const a of archives) {
        for (const fid of a.fileIds) referenced.add(fid);
      }
      const filesDir = path.join(dir, "files");
      let names: string[];
      try {
        names = await readdir(filesDir);
      } catch (err) {
        if (isEnoent(err)) return;
        throw err;
      }
      const now = Date.now();
      let removedAny = false;
      for (const name of names) {
        if (!isFileId(name) || referenced.has(name)) continue;
        const meta = await readFileMeta(dir, name);
        if (meta && now - meta.createdAt < ORPHAN_MS) continue;
        if (!meta) {
          const s = await stat(path.join(filesDir, name)).catch(() => null);
          if (s && now - s.mtimeMs < ORPHAN_MS) continue;
        }
        if (await unlinkChatFile(filesDir, name).catch(() => false)) {
          removedAny = true;
        }
      }
      if (removedAny) invalidateRoomQuota(dir);
    }).catch(() => {});
  }
}

async function maybeSweepAllOrphans(base: string): Promise<void> {
  const resolved = path.resolve(base);
  const now = Date.now();
  const prev = lastGlobalSweep.get(resolved) ?? 0;
  if (now - prev < GLOBAL_SWEEP_INTERVAL_MS) return;
  lastGlobalSweep.set(resolved, now);
  await sweepOrphanFiles(base).catch(() => {});
}
