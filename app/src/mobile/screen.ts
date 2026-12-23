import { call, on, tell } from "./native";

/**
 * O `getDisplayMedia` que o WebView do Android não tem. A captura é nativa
 * (`ScreenCapture.kt`): os quadros chegam crus (NV12) e viram uma trilha de
 * vídeo comum, que a sala publica pelo mesmo caminho do app de Windows. Uma
 * captura só alimenta todas as trilhas vivas: trocar a qualidade no ar cria a
 * nova antes de soltar a antiga, sem pedir permissão de novo.
 */

type FrameHead = { id: number; w: number; h: number };
type Sink = { track: MediaStreamTrack; write(frame: VideoFrame): void; close(): void };

/**
 * Tela parada não gera quadro. O último é repetido, para o codificador terminar
 * de afinar a imagem e ter o que mandar a quem entra agora.
 */
const REPEAT_MS = 200;

let oneApp = false;
const sinks = new Set<Sink>();
let last: VideoFrame | null = null;
let repeat: ReturnType<typeof setInterval> | undefined;

export function chooseSource(id: string): void {
  oneApp = id.startsWith("window:");
}

const now = () => Math.round(performance.now() * 1000);

function send(frame: VideoFrame): void {
  for (const sink of sinks) sink.write(frame);
  last?.close();
  last = frame;
}

function repeatLast(): void {
  if (last && now() - last.timestamp >= REPEAT_MS * 1000) send(new VideoFrame(last, { timestamp: now() }));
}

function onFrame({ id, w, h }: FrameHead, bytes: Uint8Array<ArrayBuffer>): void {
  // A criação copia os bytes: o Android já pode mandar o próximo.
  tell("capture.delivered", { id });
  if (sinks.size === 0) return;
  send(
    new VideoFrame(bytes, {
      format: "NV12",
      codedWidth: w,
      codedHeight: h,
      timestamp: now(),
      colorSpace: { matrix: "smpte170m", primaries: "bt709", transfer: "bt709", fullRange: false },
    }),
  );
}

type Generator = MediaStreamTrack & { writable: WritableStream<VideoFrame> };
declare const MediaStreamTrackGenerator: { new (init: { kind: "video" }): Generator } | undefined;

function makeSink(width: number, height: number): Sink {
  if (typeof MediaStreamTrackGenerator !== "undefined") {
    const track = new MediaStreamTrackGenerator({ kind: "video" });
    const writer = track.writable.getWriter();
    writer.closed.catch(() => {});
    return {
      track,
      write: (frame) => {
        // Fila cheia: o quadro velho não interessa mais.
        if ((writer.desiredSize ?? 0) > 0) writer.write(frame.clone()).catch(() => {});
      },
      close: () => void writer.close().catch(() => {}),
    };
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true })!;
  const [track] = canvas.captureStream().getVideoTracks();
  return {
    track,
    write: (frame) => {
      if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
        canvas.width = frame.displayWidth;
        canvas.height = frame.displayHeight;
      }
      ctx.drawImage(frame, 0, 0);
    },
    close: () => {},
  };
}

function drop(sink: Sink): void {
  if (!sinks.delete(sink)) return;
  sink.close();
  if (sinks.size > 0) return;
  clearInterval(repeat);
  last?.close();
  last = null;
  tell("capture.stop");
}

/** Número pedido numa restrição (`1080`, `{ ideal: 1080 }`...). */
function wanted(value: ConstrainULong | ConstrainDouble | undefined, fallback: number): number {
  if (typeof value === "number") return value;
  return value?.exact ?? value?.ideal ?? value?.max ?? fallback;
}

async function getDisplayMedia(options?: DisplayMediaStreamOptions): Promise<MediaStream> {
  const video = typeof options?.video === "object" ? options.video : {};
  const shortSide = Math.min(wanted(video.width, 1920), wanted(video.height, 1080));
  let size: { width: number; height: number };
  try {
    size = await call("capture.start", { oneApp, shortSide, fps: wanted(video.frameRate, 30) });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (reason === "denied") throw new DOMException("A captura foi recusada.", "NotAllowedError");
    if (reason === "busy") throw new DOMException("Já há um pedido de captura aberto.", "AbortError");
    throw new DOMException(reason, "NotReadableError");
  }
  const sink = makeSink(size.width, size.height);
  if (sinks.size === 0) repeat = setInterval(repeatLast, REPEAT_MS);
  sinks.add(sink);
  // Entrou com a tela já no ar e parada: começa com o que ela mostra agora.
  if (last) sink.write(last);
  // Quem parar a trilha solta a captura; `stop` não dispara "ended" por si.
  const stop = sink.track.stop.bind(sink.track);
  sink.track.stop = () => {
    stop();
    drop(sink);
  };
  return new MediaStream([sink.track]);
}

export function bootScreen(): void {
  navigator.mediaDevices.getDisplayMedia = getDisplayMedia;
  on<FrameHead>("capture.frame", onFrame);
  // A barra do sistema, a tela bloqueada ou outro app encerrou a captura.
  on<string | null>("capture.ended", (reason) => {
    if (reason) console.warn("Captura encerrada:", reason);
    for (const sink of [...sinks]) {
      sink.track.stop();
      sink.track.dispatchEvent(new Event("ended"));
    }
  });
}
