import { describe, expect, it } from "vitest";
import { pack, unpack } from "../src/mobile/native";
import { newestRelease } from "../src/mobile/updates";
import { checkSettingsPatch, defaultSettings, parseSettings, unattendedPasswordProblem } from "../src/shared/settings";

const DEFAULTS = defaultSettings("https://exemplo.test");

describe("mensagens com bytes", () => {
  it("vão e voltam iguais, com acento no cabeçalho", () => {
    const { head, body } = unpack(pack({ i: 1, a: { name: "Gravação" } }, new Uint8Array([1, 2, 3])));
    expect(head).toEqual({ i: 1, a: { name: "Gravação" } });
    expect([...body]).toEqual([1, 2, 3]);
  });
});

describe("atualização", () => {
  const sha = "a".repeat(64);
  const rel = (tag: string, over: object = {}, asset: object = {}) => {
    const v = tag.replace("android-v", "");
    const file = { name: `MyScreen-${v}.apk`, digest: `sha256:${sha}`, size: 9, browser_download_url: `https://x/${v}.apk`, ...asset };
    return { tag_name: tag, assets: [file], ...over };
  };

  it("a maior versão de Android, ignorando as do Windows", () => {
    const list = [rel("v9.0.0"), rel("android-v1.2.0"), rel("android-v1.10.0"), rel("android-v1.9.0")];
    expect(newestRelease(list)).toEqual({ version: "1.10.0", url: "https://x/1.10.0.apk", sha256: sha, size: 9 });
  });

  it("sem hash, rascunho ou lixo não valem", () => {
    expect(newestRelease([rel("android-v2.0.0", {}, { digest: null }), rel("android-v3.0.0", { draft: true }), null, 3])).toBeNull();
    expect(newestRelease({ message: "rate limit" })).toBeNull();
  });
});

describe("configurações", () => {
  it("o que está guardado passa pela conferência", () => {
    const s = parseSettings({ serverUrl: "http://mau.test", nickname: " Ana ", soundboardEnabled: "sim", unattendedAccess: { salt: "x" } }, DEFAULTS);
    expect(s.public).toMatchObject({ serverUrl: "https://exemplo.test", nickname: "Ana", soundboardEnabled: false, unattendedAccessEnabled: false });
    expect(s.unattended).toBeNull();
  });

  it("mudança recusada diz o campo", () => {
    expect(checkSettingsPatch({ serverUrl: "ftp://x" }, DEFAULTS)).toMatchObject({ ok: false, field: "serverUrl" });
    expect(checkSettingsPatch({ shortcuts: { mic: "M" } }, DEFAULTS)).toMatchObject({ ok: false, field: "shortcuts" });
    expect(checkSettingsPatch({ shortcuts: { mic: "Ctrl+Shift+F8" } }, DEFAULTS)).toMatchObject({ ok: false, field: "shortcuts" });
    expect(checkSettingsPatch({ shortcuts: { mic: "Ctrl+K" } }, DEFAULTS, () => "Ctrl+K")).toMatchObject({ ok: false });
  });

  it("mídia chega em pedaços e mescla", () => {
    const r = checkSettingsPatch({ media: { audioEnabled: false } }, DEFAULTS);
    expect(r.ok && r.next.media).toEqual({ ...DEFAULTS.media, audioEnabled: false });
  });

  it("senha de acesso direto", () => {
    expect(unattendedPasswordProblem("12345")).not.toBeNull();
    expect(unattendedPasswordProblem("       ")).not.toBeNull();
    expect(unattendedPasswordProblem("123456")).toBeNull();
  });
});
