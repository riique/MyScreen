import { beforeEach, describe, expect, it, vi } from "vitest";
import { mobileAudioDevice, mobileAudioInputs, nextAudioOutput } from "@shared/media";
import { readScreenVolume, readVoiceVolume, resetCallVolumes, writeScreenVolume, writeVoiceVolume } from "@/lib/storage";

const KEY = "myscreen:voice-volumes";
const data = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => void data.set(k, v),
});

beforeEach(() => {
  data.clear();
  resetCallVolumes();
});

describe("volume da voz", () => {
  it("abaixar vale só na chamada atual", () => {
    writeVoiceVolume("name:ana", 0.3);
    expect(readVoiceVolume("name:ana")).toBe(0.3);
    resetCallVolumes();
    expect(readVoiceVolume("name:ana")).toBe(1);
  });
  it("reforço acima de 100% fica para as próximas", () => {
    writeVoiceVolume("name:ana", 1.5);
    resetCallVolumes();
    expect(readVoiceVolume("name:ana")).toBe(1.5);
  });
  it("abaixar apaga o reforço; silenciar não", () => {
    writeVoiceVolume("name:ana", 2);
    writeVoiceVolume("name:ana", 0);
    expect(readVoiceVolume("name:ana")).toBe(0);
    resetCallVolumes();
    expect(readVoiceVolume("name:ana")).toBe(2);
    writeVoiceVolume("name:ana", 0.4);
    resetCallVolumes();
    expect(readVoiceVolume("name:ana")).toBe(1);
  });
  it("ignora valores baixos deixados por versões antigas", () => {
    data.set(KEY, JSON.stringify({ "name:a": 0.3, "name:b": 0, "name:c": 1.75 }));
    expect(["a", "b", "c"].map((n) => readVoiceVolume(`name:${n}`))).toEqual([1, 1, 1.75]);
  });
  it("o som da tela continua guardado", () => {
    writeScreenVolume("name:ana", 0);
    resetCallVolumes();
    expect(readScreenVolume("name:ana")).toBe(0);
  });
});

describe("nextAudioOutput", () => {
  it("vai para a escolhida quando ela existe e ainda não está em uso", () => {
    expect(nextAudioOutput("fone", ["default", "fone"], "")).toBe("wanted");
    expect(nextAudioOutput("fone", ["default", "fone"], "fone")).toBeNull();
  });
  it("sem a escolhida no PC, fica no padrão; se estava nela, volta", () => {
    expect(nextAudioOutput("fone", ["default"], "")).toBeNull();
    expect(nextAudioOutput("fone", ["default"], "fone")).toBe("default");
  });
  it("sem escolha, não mexe", () => {
    expect(nextAudioOutput(undefined, ["default"], "")).toBeNull();
    expect(nextAudioOutput("default", ["default"], "")).toBeNull();
  });
});

describe("mobileAudioDevice", () => {
  it("reconhece os nomes que o WebView dá aos aparelhos", () => {
    expect(mobileAudioDevice("Bluetooth headset")).toBe("bluetooth");
    expect(mobileAudioDevice("Wired headset")).toBe("wired");
    expect(mobileAudioDevice("USB audio")).toBe("usb");
    expect(mobileAudioDevice("Headset earpiece")).toBe("earpiece");
    expect(mobileAudioDevice("Speakerphone")).toBe("speaker");
  });
  it("o padrão e o desconhecido ficam no automático", () => {
    expect(mobileAudioDevice(undefined)).toBe("");
    expect(mobileAudioDevice("Default")).toBe("");
  });
  it("a lista sai em português e sem o padrão repetido", () => {
    const list = [
      { deviceId: "default", label: "" },
      { deviceId: "a", label: "Speakerphone" },
      { deviceId: "b", label: "Bluetooth headset" },
    ] as MediaDeviceInfo[];
    expect(mobileAudioInputs(list)).toEqual([
      { deviceId: "a", label: "Alto-falante" },
      { deviceId: "b", label: "Fone Bluetooth" },
    ]);
  });
});
