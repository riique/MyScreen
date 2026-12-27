import { describe, expect, it } from "vitest";
import {
  createUacKeyPair,
  decryptUacFrame,
  deriveUacKey,
  encryptUacFrame,
} from "../src/renderer/components/conference/remote/uacVideoCrypto";

describe("uacVideoCrypto (ECDH + HKDF-SHA256 + AES-256-GCM)", () => {
  it("cifra o quadro sem sessionId e autentica a sessão e a geração", async () => {
    const [host, controller, stranger] = await Promise.all([createUacKeyPair(), createUacKeyPair(), createUacKeyPair()]);
    const [send, receive, wrong] = await Promise.all([
      deriveUacKey(host.privateKey, controller.publicKey),
      deriveUacKey(controller.privateKey, host.publicKey),
      deriveUacKey(stranger.privateKey, host.publicKey),
    ]);
    const session = "AAECAwQFBgcICQoLDA0ODw";
    const frame = new Uint8Array([255, 216, 255, 217]);
    const cipher = await encryptUacFrame(send, session, 42, frame.buffer);
    expect(cipher).not.toEqual(frame);
    expect(new Uint8Array(await decryptUacFrame(receive, session, 42, cipher))).toEqual(frame);
    await expect(decryptUacFrame(wrong, session, 42, cipher)).rejects.toThrow();
    await expect(decryptUacFrame(receive, session, 43, cipher)).rejects.toThrow();
    await expect(decryptUacFrame(receive, "EBESExQVFhcYGRobHB0eHw", 42, cipher)).rejects.toThrow();
  });

  it("vincula a chave derivada ao sessionId e isola sessões distintas", async () => {
    const [host, controller] = await Promise.all([createUacKeyPair(), createUacKeyPair()]);
    const sessionA = "session-alpha-1";
    const sessionB = "session-beta-2";
    const [sendA, receiveA, receiveB, receiveNoSession] = await Promise.all([
      deriveUacKey(host.privateKey, controller.publicKey, sessionA),
      deriveUacKey(controller.privateKey, host.publicKey, sessionA),
      deriveUacKey(controller.privateKey, host.publicKey, sessionB),
      deriveUacKey(controller.privateKey, host.publicKey),
    ]);
    const frame = new Uint8Array([255, 216, 1, 2, 3, 255, 217]);
    const cipher = await encryptUacFrame(sendA, sessionA, 7, frame.buffer);
    expect(new Uint8Array(await decryptUacFrame(receiveA, sessionA, 7, cipher))).toEqual(frame);
    // Mesmo com o mesmo par ECDH e o mesmo AAD, outra sessionId deriva outra chave AES-GCM.
    await expect(decryptUacFrame(receiveB, sessionA, 7, cipher)).rejects.toThrow();
    await expect(decryptUacFrame(receiveNoSession, sessionA, 7, cipher)).rejects.toThrow();
  });
});
