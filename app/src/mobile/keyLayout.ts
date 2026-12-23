/**
 * Do scancode que viaja no controle remoto (tecla física) para o que o Android
 * entende: texto pronto, teclas de edição e ações do sistema. No Windows quem
 * faz essa conta é o próprio sistema, com o layout do PC controlado; aqui o
 * aparelho não tem teclado físico, então o layout vem do idioma dele.
 */

export type Layout = "abnt2" | "us";

export type KeyOut =
  | { t: "text"; text: string }
  | { t: "key"; key: string; shift: boolean; ctrl: boolean; alt: boolean }
  | { t: "edit"; action: "copy" | "cut" | "paste" | "selectAll" | "undo" | "redo" }
  | { t: "global"; action: string };

const E = 0x100;
const SHIFT = [0x2a, 0x36];
const CTRL = [0x1d, E | 0x1d];
const ALT = 0x38;
const ALTGR = E | 0x38;
const META = [E | 0x5b, E | 0x5c];
const CAPS = 0x3a;
const NUM = E | 0x45;

/** Fileiras a partir de um scancode: uma letra por tecla, normal e com Shift. */
function rows(...defs: [first: number, normal: string, shifted: string][]): Map<number, [string, string]> {
  const out = new Map<number, [string, string]>();
  for (const [first, normal, shifted] of defs) {
    const a = [...normal];
    const b = [...shifted];
    a.forEach((ch, i) => out.set(first + i, [ch, b[i]]));
  }
  return out;
}

/** Marcas das teclas mortas (caracteres de combinação Unicode). */
const ACUTE = "\u0301";
const GRAVE = "\u0300";
const TILDE = "\u0303";
const CIRC = "\u0302";
const UMLAUT = "\u0308";
/** A marca sozinha: tecla morta seguida de espaço. */
const ALONE: Record<string, string> = { [ACUTE]: "´", [GRAVE]: "`", [TILDE]: "~", [CIRC]: "^", [UMLAUT]: "¨" };

const LAYOUTS: Record<Layout, Map<number, [string, string]>> = {
  us: rows(
    [0x02, "1234567890-=", "!@#$%^&*()_+"],
    [0x10, "qwertyuiop[]", "QWERTYUIOP{}"],
    [0x1e, "asdfghjkl;'`", 'ASDFGHJKL:"~'],
    [0x2b, "\\zxcvbnm,./", "|ZXCVBNM<>?"],
    [0x56, "\\", "|"],
  ),
  abnt2: rows(
    [0x02, "1234567890-=", `!@#$%${UMLAUT}&*()_+`],
    [0x10, `qwertyuiop${ACUTE}[`, `QWERTYUIOP${GRAVE}{`],
    [0x1e, `asdfghjklç${TILDE}'`, `ASDFGHJKLÇ${CIRC}"`],
    [0x2b, "]zxcvbnm,.;", "}ZXCVBNM<>:"],
    [0x56, "\\", "|"],
    [0x73, "/", "?"],
    [0x7e, ".", "."],
  ),
};

/** AltGr no ABNT2. */
const ALTGR_ABNT2 = new Map<number, string>([
  [0x02, "¹"], [0x03, "²"], [0x04, "³"], [0x05, "£"], [0x06, "¢"], [0x07, "¬"], [0x0d, "§"],
  [0x10, "/"], [0x11, "?"], [0x12, "°"], [0x1b, "ª"], [0x2b, "º"], [0x2e, "₢"], [0x73, "°"],
]);

const NUMPAD_DIGIT: Record<number, string> = {
  0x47: "7", 0x48: "8", 0x49: "9", 0x4b: "4", 0x4c: "5", 0x4d: "6", 0x4f: "1", 0x50: "2", 0x51: "3", 0x52: "0",
};
const NUMPAD_NAV: Record<number, string> = {
  0x47: "home", 0x48: "up", 0x49: "pageUp", 0x4b: "left", 0x4d: "right", 0x4f: "end", 0x50: "down", 0x51: "pageDown", 0x53: "delete",
};
const NUMPAD_SIGN: Record<number, string> = { 0x37: "*", 0x4a: "-", 0x4e: "+", [E | 0x35]: "/" };

const NAMED: Record<number, string> = {
  0x0e: "backspace", 0x0f: "tab", 0x1c: "enter", [E | 0x1c]: "enter", [E | 0x47]: "home", [E | 0x48]: "up", [E | 0x49]: "pageUp",
  [E | 0x4b]: "left", [E | 0x4d]: "right", [E | 0x4f]: "end", [E | 0x50]: "down", [E | 0x51]: "pageDown", [E | 0x53]: "delete",
};

const GLOBAL: Record<number, string> = {
  0x01: "back", [E | 0x37]: "screenshot", [E | 0x10]: "previousTrack", [E | 0x19]: "nextTrack", [E | 0x20]: "volumeMute",
  [E | 0x22]: "playPause", [E | 0x2e]: "volumeDown", [E | 0x30]: "volumeUp",
};

/** Ctrl + a letra física, igual nos dois layouts. */
const EDIT: Record<number, Extract<KeyOut, { t: "edit" }>["action"]> = {
  0x2e: "copy", 0x2d: "cut", 0x2f: "paste", 0x1e: "selectAll", 0x2c: "undo", 0x15: "redo",
};

export function layoutFor(language: string): Layout {
  return language.toLowerCase().startsWith("pt") ? "abnt2" : "us";
}

export class KeyTyper {
  private readonly held = new Set<number>();
  private caps = false;
  private numLock = true;
  private dead: string | null = null;
  /** A tecla Windows só vira "Início" se nada foi apertado junto dela. */
  private metaAlone = false;

  constructor(private layout: Layout) {}

  key(scancode: number, down: boolean): KeyOut | null {
    if (META.includes(scancode)) {
      if (down) {
        if (!this.held.has(scancode)) this.metaAlone = true;
        this.held.add(scancode);
        return null;
      }
      this.held.delete(scancode);
      return this.metaAlone ? { t: "global", action: "home" } : null;
    }
    const repeat = this.held.has(scancode);
    if (down) this.held.add(scancode);
    else this.held.delete(scancode);
    if (!down || SHIFT.includes(scancode) || CTRL.includes(scancode) || scancode === ALT || scancode === ALTGR) return null;
    this.metaAlone = false;
    if (scancode === CAPS || scancode === NUM) {
      if (repeat) return null;
      if (scancode === CAPS) this.caps = !this.caps;
      else this.numLock = !this.numLock;
      return null;
    }

    const shift = SHIFT.some((k) => this.held.has(k));
    const altGr = this.held.has(ALTGR);
    // O Windows manda Ctrl esquerdo junto do AltGr: não é um Ctrl de verdade.
    const ctrl = !altGr && CTRL.some((k) => this.held.has(k));
    const alt = this.held.has(ALT);

    if (META.some((k) => this.held.has(k))) {
      if (scancode === 0x20) return { t: "global", action: "home" };
      if (scancode === 0x0f) return { t: "global", action: "recents" };
      if (scancode === 0x1e || scancode === 0x31) return { t: "global", action: "notifications" };
      return null;
    }
    if (alt && scancode === 0x0f) return repeat ? null : { t: "global", action: "recents" };
    if (alt && scancode === 0x3e) return { t: "global", action: "home" };
    if (GLOBAL[scancode]) {
      this.dead = null;
      const action = GLOBAL[scancode];
      // Segurar o volume repete; segurar Esc não sai voltando tela atrás de tela.
      return repeat && !/^volume(Up|Down)$/.test(action) ? null : { t: "global", action };
    }
    if (ctrl && !alt && EDIT[scancode]) {
      const action = EDIT[scancode];
      return { t: "edit", action: action === "undo" && shift ? "redo" : action };
    }

    const named = NAMED[scancode] ?? (this.numLock ? undefined : NUMPAD_NAV[scancode]);
    if (named) {
      this.dead = null;
      return { t: "key", key: named, shift, ctrl, alt };
    }
    if (ctrl || alt) return null;
    const ch = this.char(scancode, shift, altGr);
    return ch === null ? null : this.compose(ch);
  }

  /** Soltou tudo: nenhum modificador fica preso. */
  release(): void {
    this.held.clear();
    this.dead = null;
    this.metaAlone = false;
  }

  private char(scancode: number, shift: boolean, altGr: boolean): string | null {
    if (scancode === 0x39) return " ";
    if (NUMPAD_SIGN[scancode]) return NUMPAD_SIGN[scancode];
    if (NUMPAD_DIGIT[scancode]) return NUMPAD_DIGIT[scancode];
    // Só o teclado brasileiro tem a tecla ao lado do Shift direito.
    if (scancode === 0x73) this.layout = "abnt2";
    if (scancode === 0x53) return this.layout === "abnt2" ? "," : ".";
    if (altGr) return this.layout === "abnt2" ? (ALTGR_ABNT2.get(scancode) ?? null) : null;
    const pair = LAYOUTS[this.layout].get(scancode);
    if (!pair) return null;
    const letter = pair[0].toLowerCase() !== pair[0].toUpperCase();
    return pair[(letter && this.caps ? !shift : shift) ? 1 : 0];
  }

  private compose(ch: string): KeyOut | null {
    const dead = this.dead;
    this.dead = null;
    if (dead === null) {
      if (!(ch in ALONE)) return { t: "text", text: ch };
      this.dead = ch;
      return null;
    }
    if (ch in ALONE) return { t: "text", text: ALONE[dead] + ALONE[ch] };
    if (ch === " ") return { t: "text", text: ALONE[dead] };
    const joined = (ch + dead).normalize("NFC");
    return { t: "text", text: joined.length === 1 ? joined : ALONE[dead] + ch };
  }
}
