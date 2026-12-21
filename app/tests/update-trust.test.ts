import { describe, expect, it } from "vitest";
import { feedMatchesRelease, releaseManifestUrl } from "@shared/updateTrust";

const A = "niu96no/KROc132GesF9yhvH5XROUrmEMFHRS76uyrE/cgjpJ8/IfRomGw+ILcEVsVtbit+XVhKKYWfrIh3jCg==";
const B = `${"A".repeat(86)}==`;
/** O latest.yml da 1.9.11, como o electron-builder publica. */
const manifest = `version: 1.9.11
files:
  - url: MyScreen-Setup-1.9.11.exe
    sha512: ${A}
    size: 112263740
path: MyScreen-Setup-1.9.11.exe
sha512: ${A}
releaseDate: '2026-12-19T00:33:55.932Z'
`;
const file = (sha512?: string) => ({ url: "MyScreen-Setup-1.9.11.exe", sha512 });

describe("atualização conferida com o GitHub", () => {
  it("aceita a mesma versão com o mesmo hash", () => {
    expect(feedMatchesRelease({ version: "1.9.11", files: [file(A)] }, manifest)).toBe(true);
    expect(feedMatchesRelease({ version: "1.9.11", files: [file(A)] }, manifest.replace(/\n/g, "\r\n"))).toBe(true);
  });
  it("recusa hash trocado, versão trocada, arquivo a mais ou sem hash", () => {
    expect(feedMatchesRelease({ version: "1.9.11", files: [file(B)] }, manifest)).toBe(false);
    expect(feedMatchesRelease({ version: "9.9.9", files: [file(A)] }, manifest)).toBe(false);
    expect(feedMatchesRelease({ version: "1.9.11", files: [file(A), file(B)] }, manifest)).toBe(false);
    expect(feedMatchesRelease({ version: "1.9.11", files: [file()] }, manifest)).toBe(false);
    expect(feedMatchesRelease({ version: "1.9.11", files: [] }, manifest)).toBe(false);
    expect(feedMatchesRelease({ version: "1.9.11", files: [file(A)], packages: { x64: {} } }, manifest)).toBe(false);
    expect(feedMatchesRelease({ version: "1.9.11", files: [file(A)] }, "<html>erro</html>")).toBe(false);
  });
  it("só monta endereço com versão x.y.z", () => {
    expect(releaseManifestUrl("1.10.0")).toBe("https://github.com/riique/MyScreen/releases/download/v1.10.0/latest.yml");
    for (const bad of ["1.10", "1.10.0/../../x", "../1.0.0", "1.0.0-beta"]) expect(releaseManifestUrl(bad)).toBeNull();
  });
});
