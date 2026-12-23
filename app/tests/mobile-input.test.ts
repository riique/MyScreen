import { createHash, createHmac, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { KeyTyper, layoutFor, type KeyOut, type Layout } from "../src/mobile/keyLayout";
import { RemoteInput, type NativeInput } from "../src/mobile/remoteInput";
import { KEYMAP } from "../src/shared/remote/keymap";
import { hmacSha256, sha256 } from "../src/shared/remote/hmac";

/** Digita uma sequência de `code`s; "+X" aperta e segura, "-X" solta, "X" toca. */
function run(layout: Layout, keys: string): KeyOut[] {
  const typer = new KeyTyper(layout);
  const out: (KeyOut | null)[] = [];
  for (const k of keys.split(" ")) {
    const code = KEYMAP[k.replace(/^[+-]/, "")];
    if (code === undefined) throw new Error(`tecla ${k}`);
    if (!k.startsWith("-")) out.push(typer.key(code, true));
    if (!k.startsWith("+")) out.push(typer.key(code, false));
  }
  return out.filter((o) => o !== null);
}
const typed = (layout: Layout, keys: string) => run(layout, keys).map((o) => (o.t === "text" ? o.text : `<${o.t}>`)).join("");

describe("teclas físicas viram texto", () => {
  it("ABNT2: acentos, cedilha e pontuação", () => {
    expect(typed("abnt2", "KeyA Semicolon Quote KeyA KeyO")).toBe("ação");
    expect(typed("abnt2", "KeyV KeyO KeyC +ShiftLeft Quote -ShiftLeft KeyE")).toBe("você");
    expect(typed("abnt2", "BracketLeft KeyA +ShiftLeft BracketLeft -ShiftLeft KeyA")).toBe("áà");
    expect(typed("abnt2", "+ShiftLeft Digit6 -ShiftLeft KeyU")).toBe("ü");
    expect(typed("abnt2", "IntlRo +ShiftRight IntlRo -ShiftRight Slash Backslash BracketRight")).toBe("/?;][");
    expect(typed("abnt2", "NumpadComma NumpadDecimal")).toBe(".,");
  });

  it("tecla morta sozinha ou com letra que não aceita", () => {
    expect(typed("abnt2", "Quote Space")).toBe("~");
    expect(typed("abnt2", "Quote KeyB")).toBe("~b");
    expect(typed("abnt2", "Quote Quote")).toBe("~~");
  });

  it("AltGr chega do Windows com um Ctrl junto", () => {
    expect(typed("abnt2", "+ControlLeft +AltRight KeyQ -AltRight -ControlLeft")).toBe("/");
  });

  it("US: sem tecla morta; a tecla do teclado brasileiro troca o layout", () => {
    expect(typed("us", "Quote KeyA +ShiftLeft Digit2 -ShiftLeft")).toBe("'a@");
    expect(typed("us", "IntlRo Semicolon")).toBe("/ç");
  });

  it("Caps Lock só mexe em letra, e o Shift desfaz", () => {
    expect(typed("abnt2", "CapsLock KeyA Digit1 +ShiftLeft KeyA -ShiftLeft CapsLock KeyA")).toBe("A1aa");
  });

  it("numérico com e sem Num Lock", () => {
    expect(run("us", "Numpad7 NumLock Numpad7")).toEqual([
      { t: "text", text: "7" },
      { t: "key", key: "home", shift: false, ctrl: false, alt: false },
    ]);
  });

  it("o idioma do aparelho escolhe o layout", () => {
    expect([layoutFor("pt-BR"), layoutFor("en-US")]).toEqual(["abnt2", "us"]);
  });
});

describe("atalhos viram ações do Android", () => {
  it("edição", () => {
    expect(run("abnt2", "+ControlLeft KeyC KeyV +ShiftLeft KeyZ -ShiftLeft -ControlLeft")).toEqual([
      { t: "edit", action: "copy" },
      { t: "edit", action: "paste" },
      { t: "edit", action: "redo" },
    ]);
  });

  it("sistema", () => {
    expect(run("us", "Escape +AltLeft Tab -AltLeft MetaLeft +MetaLeft KeyD -MetaLeft").map((o) => o.t === "global" && o.action)).toEqual([
      "back",
      "recents",
      "home",
      "home",
    ]);
  });

  it("Ctrl com letra sem ação não digita a letra", () => {
    expect(run("us", "+ControlLeft KeyB -ControlLeft")).toEqual([]);
  });

  it("segurar Esc não volta várias telas; segurar o volume continua", () => {
    const typer = new KeyTyper("us");
    expect(typer.key(KEYMAP.Escape, true)).not.toBeNull();
    expect(typer.key(KEYMAP.Escape, true)).toBeNull();
    expect(typer.key(KEYMAP.AudioVolumeUp, true)).not.toBeNull();
    expect(typer.key(KEYMAP.AudioVolumeUp, true)).not.toBeNull();
  });
});

describe("mouse vira toque", () => {
  const setup = () => {
    const out: NativeInput[] = [];
    return { out, input: new RemoteInput((c) => out.push(c), "us", () => 2.4) };
  };

  it("esquerdo é o dedo, direito é Voltar, meio é Início", () => {
    const { out, input } = setup();
    for (const [button, down] of [[0, true], [0, false], [2, true], [2, false], [1, true], [4, true]] as const) {
      input.apply({ t: "button", button, down, px: 10, py: 20 });
    }
    expect(out).toEqual([
      { t: "down", x: 10, y: 20 },
      { t: "up", x: 10, y: 20 },
      { t: "global", action: "back" },
      { t: "global", action: "home" },
      { t: "global", action: "recents" },
    ]);
  });

  it("roda para baixo mostra o que está embaixo", () => {
    const { out, input } = setup();
    input.apply({ t: "wheel", dx: 0, dy: -120, px: 1, py: 2 });
    expect(out[0]).toMatchObject({ t: "scroll", x: 1, y: 2, dy: 240 });
  });

  it("soltar tudo solta também os modificadores", () => {
    const { out, input } = setup();
    input.apply({ t: "key", scancode: KEYMAP.ControlLeft, down: true });
    input.apply({ t: "release" });
    input.apply({ t: "key", scancode: KEYMAP.KeyC, down: true });
    expect(out).toEqual([{ t: "release" }, { t: "text", text: "c" }]);
  });
});

describe("HMAC-SHA256 síncrono", () => {
  it("igual ao do Node, em qualquer tamanho", () => {
    for (const size of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
      const data = randomBytes(size);
      expect(Buffer.from(sha256(data)).toString("hex")).toBe(createHash("sha256").update(data).digest("hex"));
      const key = randomBytes(size === 0 ? 32 : size);
      expect(Buffer.from(hmacSha256(key, data)).toString("hex")).toBe(createHmac("sha256", key).update(data).digest("hex"));
    }
  });
});
