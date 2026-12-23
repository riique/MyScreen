/**
 * O canal com o Android (`Bridge.kt`, que descreve o formato). Só existe para a
 * origem do próprio app; nada aqui interpreta o que passa.
 */

type NativePort = {
  postMessage(message: string | ArrayBuffer): void;
  onmessage: ((event: MessageEvent<string | ArrayBuffer>) => void) | null;
};

type Wait = { resolve: (value: never) => void; reject: (error: Error) => void; bytes: boolean };
type Listener = (data: never, bytes: Uint8Array<ArrayBuffer>) => void;

const EMPTY = new Uint8Array(0);
const waits = new Map<number, Wait>();
const listeners = new Map<string, Set<Listener>>();
let port: NativePort | null = null;
let lastId = 0;

export function pack(head: unknown, body: Uint8Array): ArrayBuffer {
  const json = new TextEncoder().encode(JSON.stringify(head));
  const out = new Uint8Array(4 + json.byteLength + body.byteLength);
  new DataView(out.buffer).setUint32(0, json.byteLength);
  out.set(json, 4);
  out.set(body, 4 + json.byteLength);
  return out.buffer;
}

export function unpack(data: ArrayBuffer): { head: unknown; body: Uint8Array<ArrayBuffer> } {
  const size = new DataView(data).getUint32(0);
  return { head: JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, size))), body: new Uint8Array(data, 4 + size) };
}

function receive(event: MessageEvent<string | ArrayBuffer>): void {
  const { head, body } = typeof event.data === "string" ? { head: JSON.parse(event.data), body: EMPTY } : unpack(event.data);
  const msg = head as { i?: number; r?: unknown; e?: string; v?: string; d?: unknown };
  if (msg.v !== undefined) {
    for (const fn of listeners.get(msg.v) ?? []) fn(msg.d as never, body);
    return;
  }
  const wait = waits.get(msg.i ?? 0);
  if (!wait) return;
  waits.delete(msg.i ?? 0);
  if (msg.e !== undefined) wait.reject(new Error(msg.e));
  else wait.resolve((wait.bytes ? { value: msg.r, bytes: body } : msg.r) as never);
}

export function connect(): void {
  port = (window as unknown as { MyScreenNative: NativePort }).MyScreenNative;
  port.onmessage = receive;
}

function post(id: number, method: string, args: object, body?: Uint8Array): void {
  const head = { i: id, m: method, a: args };
  port?.postMessage(body && body.byteLength > 0 ? pack(head, body) : JSON.stringify(head));
}

function request<T>(method: string, args: object, body: Uint8Array | undefined, bytes: boolean): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = ++lastId;
    waits.set(id, { resolve: resolve as Wait["resolve"], reject, bytes });
    post(id, method, args, body);
  });
}

/** Pede e espera a resposta. */
export function call<T = void>(method: string, args: object = {}, body?: Uint8Array): Promise<T> {
  return request<T>(method, args, body, false);
}

/** Pede e espera uma resposta que traz bytes junto. */
export function callBytes<T>(method: string, args: object = {}, body?: Uint8Array): Promise<{ value: T; bytes: Uint8Array<ArrayBuffer> }> {
  return request(method, args, body, true);
}

/** Manda sem esperar; a falha fica no registro do Android. */
export function tell(method: string, args: object = {}, body?: Uint8Array): void {
  post(++lastId, method, args, body);
}

export function on<T = unknown>(name: string, fn: (data: T, bytes: Uint8Array<ArrayBuffer>) => void): () => void {
  const set = listeners.get(name) ?? new Set<Listener>();
  listeners.set(name, set);
  set.add(fn as Listener);
  return () => {
    set.delete(fn as Listener);
  };
}

/** Lista de ouvintes para o que nasce deste lado da ponte. */
export class Emitter<A extends unknown[]> {
  private readonly fns = new Set<(...args: A) => void>();
  readonly on = (fn: (...args: A) => void): (() => void) => {
    this.fns.add(fn);
    return () => {
      this.fns.delete(fn);
    };
  };
  emit(...args: A): void {
    for (const fn of [...this.fns]) fn(...args);
  }
}
