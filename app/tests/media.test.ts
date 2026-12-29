import { describe, expect, it } from "vitest";
import {
  bestGridTile,
  bestSplitColumns,
  DEFAULT_MEDIA_PREFS,
  defaultAudioOutputLabel,
  hwndFromSourceId,
  nextAudioOutput,
  normalizeAudioOutputPref,
  parseMediaPrefs,
  resolveAudioOutputTarget,
  resolveDefaultAudioOutput,
  screenBitrate,
  selectableAudioOutputs,
} from "@shared/media";

describe("screenBitrate", () => {
  it("segue o orçamento por resolução, +50% a 60 FPS", () => {
    expect(screenBitrate("720p", 30)).toBe(5_000_000);
    expect(screenBitrate("1080p", 60)).toBe(12_000_000);
    expect(screenBitrate("1440p", 30)).toBe(12_000_000);
    expect(screenBitrate("1440p", 60)).toBe(18_000_000);
  });
});

describe("bestGridTile", () => {
  it("um participante ocupa o palco 16:9", () => {
    const t = bestGridTile(1, 1600, 900);
    expect(t.cols).toBe(1);
    expect(Math.round(t.w)).toBe(1600);
  });
  it("quatro num palco 16:9 viram 2×2", () => {
    expect(bestGridTile(4, 1600, 900).cols).toBe(2);
  });
  it("dois num palco muito largo ficam lado a lado", () => {
    expect(bestGridTile(2, 2000, 500).cols).toBe(2);
  });
});

describe("bestSplitColumns", () => {
  it("duas telas: lado a lado no largo, empilhadas no estreito", () => {
    expect(bestSplitColumns(2, 2400, 800)).toBe(2);
    expect(bestSplitColumns(2, 800, 1400)).toBe(1);
  });
});

describe("hwndFromSourceId", () => {
  it("extrai o HWND de janelas e ignora telas", () => {
    expect(hwndFromSourceId("window:197346:0")).toBe(197346n);
    expect(hwndFromSourceId("screen:0:0")).toBeNull();
    expect(hwndFromSourceId("window:abc:0")).toBeNull();
  });
});

describe("preferências de mídia", () => {
  it("mescla só os campos válidos sobre a base", () => {
    const base = { ...DEFAULT_MEDIA_PREFS, audioInputId: "mic-1" };
    expect(parseMediaPrefs({ audioEnabled: false, videoInputId: "cam-2", noiseSuppression: "x", extra: 1 }, base)).toEqual({
      ...base,
      audioEnabled: false,
      videoInputId: "cam-2",
    });
  });
  it("lixo vira o padrão", () => {
    expect(parseMediaPrefs(null)).toEqual(DEFAULT_MEDIA_PREFS);
    expect(parseMediaPrefs([1, 2])).toEqual(DEFAULT_MEDIA_PREFS);
    expect(parseMediaPrefs({ audioInputId: "x".repeat(300) })).toEqual(DEFAULT_MEDIA_PREFS);
  });
});

describe("saída de áudio (alto-falante)", () => {
  const speakers = { deviceId: "spk-1", groupId: "g-realtek", label: "Alto-falantes (Realtek Audio)" };
  const headset = { deviceId: "hp-2", groupId: "g-hyperx", label: "Fone de ouvido (HyperX Cloud)" };
  const frontJack = { deviceId: "front-3", groupId: "g-realtek", label: "Fones frontais (Realtek Audio)" };

  it("filtra entradas virtuais, vazias e duplicadas", () => {
    const raw = [
      { deviceId: "default", groupId: "g-realtek", label: "Padrão - Alto-falantes (Realtek Audio)" },
      { deviceId: "communications", groupId: "g-realtek", label: "Comunicações - Alto-falantes (Realtek Audio)" },
      { deviceId: "", groupId: "", label: "" },
      speakers,
      headset,
      speakers,
    ];
    expect(selectableAudioOutputs(raw)).toEqual([speakers, headset]);
  });

  it("normaliza vazio e 'default' como padrão do sistema", () => {
    expect(normalizeAudioOutputPref(undefined)).toBe("");
    expect(normalizeAudioOutputPref("")).toBe("");
    expect(normalizeAudioOutputPref("default")).toBe("");
    expect(normalizeAudioOutputPref("hp-2")).toBe("hp-2");
  });

  it("resolve o dispositivo físico do padrão mesmo com dois aparelhos no mesmo groupId", () => {
    const list = [
      { deviceId: "default", groupId: "g-realtek", label: "Padrão - Fones frontais (Realtek Audio)" },
      speakers,
      frontJack,
      headset,
    ];
    expect(resolveDefaultAudioOutput(list)?.deviceId).toBe("front-3");
    expect(defaultAudioOutputLabel(list)).toBe("Fones frontais (Realtek Audio)");
  });

  it("acompanha na hora quando o Windows muda o padrão de X para Y, mesmo antes do Chromium atualizar o rótulo 'default'", () => {
    // O Chromium ainda mostra 'default' apontando para os alto-falantes, mas o Windows já avisou que o padrão virou o fone.
    const staleList = [
      { deviceId: "default", groupId: "g-realtek", label: "Padrão - Alto-falantes (Realtek Audio)" },
      speakers,
      headset,
    ];
    expect(resolveAudioOutputTarget("", staleList)).toBe("spk-1");
    expect(resolveAudioOutputTarget("", staleList, "Fone de ouvido (HyperX Cloud)")).toBe("hp-2");
    expect(resolveAudioOutputTarget("default", staleList, "Fone de ouvido (HyperX Cloud)")).toBe("hp-2");
    expect(defaultAudioOutputLabel(staleList, "Fone de ouvido (HyperX Cloud)")).toBe("Fone de ouvido (HyperX Cloud)");
  });

  it("casa dispositivos USB cujo rótulo no Chromium termina com (VID:PID)", () => {
    const usbHeadset = {
      deviceId: "g733-id",
      groupId: "g-usb",
      label: "Logitech G733 (Logitech G733 Gaming Headset) (046d:0afe)",
    };
    const list = [
      { deviceId: "default", groupId: "g-realtek", label: "Default - Alto-falantes (Realtek Audio)" },
      speakers,
      usbHeadset,
    ];
    // O WASAPI devolve o nome amigável sem "(046d:0afe)".
    expect(resolveAudioOutputTarget("", list, "Logitech G733 (Logitech G733 Gaming Headset)")).toBe("g733-id");
  });

  it("mantém o alto-falante escolhido mesmo se o padrão do Windows mudar, e cai no padrão se ele for desconectado", () => {
    const both = [
      { deviceId: "default", groupId: "g-realtek", label: "Padrão - Alto-falantes (Realtek Audio)" },
      speakers,
      headset,
    ];
    expect(resolveAudioOutputTarget("hp-2", both)).toBe("hp-2");

    // Desplugou o fone: cai automaticamente nos alto-falantes (padrão atual).
    const onlySpeakers = [
      { deviceId: "default", groupId: "g-realtek", label: "Padrão - Alto-falantes (Realtek Audio)" },
      speakers,
    ];
    expect(resolveAudioOutputTarget("hp-2", onlySpeakers)).toBe("spk-1");

    // Plugou o fone de volta: volta para o fone escolhido.
    expect(resolveAudioOutputTarget("hp-2", both)).toBe("hp-2");
  });

  it("nextAudioOutput volta ao padrão quando o usuário limpa a escolha", () => {
    expect(nextAudioOutput("", ["spk-1"], "spk-1")).toBe("default");
    expect(nextAudioOutput("", ["spk-1"], "")).toBeNull();
    expect(nextAudioOutput("hp-2", ["spk-1", "hp-2"], "spk-1")).toBe("wanted");
    expect(nextAudioOutput("hp-2", ["spk-1"], "hp-2")).toBe("default");
  });
});
