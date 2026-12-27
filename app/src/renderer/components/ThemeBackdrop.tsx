import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useThemeState } from "@/lib/theme";
import { THEMES, type ThemeEffect } from "@/lib/themes";
import { isWindowVisible, onWindowVisible } from "@/lib/windowVisible";

/**
 * O fundo vivo de cada pele, num canvas atrás de tudo (z-index -1, sem
 * clique). Leve de propósito: 30 quadros por segundo no máximo, pausa com a
 * janela escondida, e um quadro parado quando o Windows pede menos movimento.
 * O app transmite tela a 60 FPS; o enfeite nunca pode competir com isso.
 * `calm`: na chamada do celular o fundo também fica parado, porque lá a mesma
 * placa de vídeo já desenha e decodifica todos os vídeos.
 */
export function ThemeBackdrop({ calm = false }: { calm?: boolean }) {
  const { active, fx } = useThemeState();
  const effect = THEMES[active].effect;
  if (!fx || effect === "none") return null;
  return createPortal(<BackdropCanvas key={effect} effect={effect} calm={calm} />, document.body);
}

type Size = { w: number; h: number };
type Draw = (ctx: CanvasRenderingContext2D, size: Size, t: number, dt: number) => void;

function BackdropCanvas({ effect, calm }: { effect: Exclude<ThemeEffect, "none">; calm: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const size: Size = { w: 0, h: 0 };
    const make = FACTORIES[effect];
    let draw: Draw = make(size);

    const still = calm || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Alguns passos para o desenho "assentar", e para.
    const settle = () => {
      for (let i = 0; i < 90; i++) draw(ctx, size, i / 30, 1 / 30);
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      size.w = window.innerWidth;
      size.h = window.innerHeight;
      canvas.width = Math.round(size.w * dpr);
      canvas.height = Math.round(size.h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw = make(size);
      // Mudar o tamanho apaga o canvas, e parado ninguém o redesenharia.
      if (still) settle();
    };
    resize();

    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const FRAME = 1000 / 30;

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      acc += now - last;
      const dt = Math.min(now - last, 100);
      last = now;
      if (acc < FRAME) return;
      acc %= FRAME;
      draw(ctx, size, now / 1000, Math.max(dt, FRAME) / 1000);
    };

    // Na bandeja ou minimizada, nem um quadro.
    const run = () => {
      cancelAnimationFrame(raf);
      if (still || !isWindowVisible()) return;
      last = performance.now();
      raf = requestAnimationFrame(loop);
    };
    run();
    const offVisible = onWindowVisible(run);
    setReady(true);
    // Parado, espera o tamanho assentar: o teclado do tablet muda a janela em vários passos.
    let settling: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      if (!still) return resize();
      clearTimeout(settling);
      settling = setTimeout(resize, 300);
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      offVisible();
      clearTimeout(settling);
      window.removeEventListener("resize", onResize);
    };
  }, [effect, calm]);

  return <canvas ref={ref} aria-hidden className="theme-backdrop" data-ready={ready} />;
}

// ---------------------------------------------------------------- utilidades

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

function heartPath(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
  ctx.beginPath();
  ctx.moveTo(x, y + s * 0.3);
  ctx.bezierCurveTo(x, y, x - s * 0.5, y - s * 0.1, x - s * 0.5, y + s * 0.3);
  ctx.bezierCurveTo(x - s * 0.5, y + s * 0.6, x, y + s * 0.8, x, y + s);
  ctx.bezierCurveTo(x, y + s * 0.8, x + s * 0.5, y + s * 0.6, x + s * 0.5, y + s * 0.3);
  ctx.bezierCurveTo(x + s * 0.5, y - s * 0.1, x, y, x, y + s * 0.3);
  ctx.closePath();
}

/** Faixas de "defeito" na imagem: o susto de um segundo. */
function glitchBars(ctx: CanvasRenderingContext2D, { w, h }: Size, colors: readonly string[]) {
  const n = 3 + Math.floor(Math.random() * 5);
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = pick(colors);
    ctx.globalAlpha = rand(0.08, 0.22);
    ctx.fillRect(rand(-w * 0.2, w * 0.6), rand(0, h), rand(w * 0.2, w * 0.9), rand(2, 18));
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- efeitos

const FACTORIES: Record<Exclude<ThemeEffect, "none">, (size: Size) => Draw> = {
  /** Cyberpunk: grade em perspectiva, pacotes de dados em neon, scanlines. */
  neon(size) {
    const streaks = Array.from({ length: 14 }, () => ({
      y: rand(0, size.h * 0.62),
      x: rand(-size.w, size.w),
      len: rand(60, 260),
      v: rand(240, 900),
      c: pick(["#00f0ff", "#ff008c", "#fcee0a"]),
    }));
    const scanCanvas = document.createElement("canvas");
    scanCanvas.width = 1;
    scanCanvas.height = 3;
    const scanCtx = scanCanvas.getContext("2d");
    if (scanCtx) {
      scanCtx.fillStyle = "rgba(0,0,0,0.18)";
      scanCtx.fillRect(0, 0, 1, 1);
    }
    let scanPattern: CanvasPattern | null | undefined;
    let nextGlitch = rand(5, 10);
    let glitchUntil = 0;
    return (ctx, { w, h }, t, dt) => {
      ctx.clearRect(0, 0, w, h);
      const horizon = h * 0.64;

      // Grade do chão.
      ctx.lineWidth = 1;
      const g = ctx.createLinearGradient(0, horizon, 0, h);
      g.addColorStop(0, "rgba(255,0,140,0)");
      g.addColorStop(1, "rgba(255,0,140,0.42)");
      ctx.strokeStyle = g;
      ctx.beginPath();
      const cx = w / 2;
      for (let i = -16; i <= 16; i++) {
        ctx.moveTo(cx + i * 18, horizon);
        ctx.lineTo(cx + i * w * 0.16, h);
      }
      const phase = (t * 0.5) % 1;
      for (let i = 0; i < 14; i++) {
        const p = (i + phase) / 14;
        const y = horizon + (h - horizon) * p * p;
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();

      // Linha do horizonte (brilho em camadas, sem shadowBlur por quadro).
      ctx.beginPath();
      ctx.moveTo(0, horizon);
      ctx.lineTo(w, horizon);
      ctx.strokeStyle = "rgba(0,240,255,0.16)";
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.strokeStyle = "rgba(0,240,255,0.6)";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Pacotes de dados.
      for (const s of streaks) {
        s.x += s.v * dt;
        if (s.x - s.len > w) {
          s.x = -rand(0, w * 0.5);
          s.y = rand(0, horizon - 20);
        }
        const sg = ctx.createLinearGradient(s.x - s.len, 0, s.x, 0);
        sg.addColorStop(0, "rgba(0,0,0,0)");
        sg.addColorStop(1, s.c);
        ctx.strokeStyle = sg;
        ctx.beginPath();
        ctx.moveTo(s.x - s.len, s.y);
        ctx.lineTo(s.x, s.y);
        ctx.globalAlpha = 0.2;
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.globalAlpha = 0.58;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1;

      // Scanlines (padrão 1×3 pré-renderizado uma vez por redimensionamento).
      if (scanPattern === undefined) scanPattern = ctx.createPattern(scanCanvas, "repeat");
      if (scanPattern) {
        ctx.fillStyle = scanPattern;
        ctx.fillRect(0, 0, w, h);
      }

      if (t > nextGlitch) {
        glitchUntil = t + 0.14;
        nextGlitch = t + rand(6, 14);
      }
      if (t < glitchUntil) glitchBars(ctx, { w, h }, ["#00f0ff", "#ff008c", "#fcee0a"]);
    };
  },

  /** Doki Doki: corações e pétalas subindo... e, raramente, um defeito. */
  hearts(size) {
    const count = Math.round(Math.min(60, Math.max(28, (size.w * size.h) / 30000)));
    const items = Array.from({ length: count }, () => ({
      x: rand(0, size.w),
      y: rand(0, size.h),
      s: rand(10, 28),
      v: rand(12, 30),
      sway: rand(0.4, 1.2),
      ph: rand(0, Math.PI * 2),
      rot: rand(-0.5, 0.5),
      petal: Math.random() < 0.4,
      c: pick(["#ff8cc6", "#ffb3d9", "#ff5fa2", "#ffc7e1", "#f9a8d4"]),
      a: rand(0.45, 0.8),
    }));
    let nextGlitch = rand(40, 80);
    let glitchUntil = 0;
    return (ctx, { w, h }, t, dt) => {
      ctx.clearRect(0, 0, w, h);
      for (const p of items) {
        p.y -= p.v * dt;
        if (p.y < -30) {
          p.y = h + rand(10, 60);
          p.x = rand(0, w);
        }
        const x = p.x + Math.sin(t * p.sway + p.ph) * 18;
        ctx.save();
        ctx.translate(x, p.y);
        ctx.rotate(p.rot + Math.sin(t * p.sway + p.ph) * 0.25);
        ctx.globalAlpha = p.a;
        ctx.fillStyle = p.c;
        if (p.petal) {
          ctx.beginPath();
          ctx.ellipse(0, 0, p.s * 0.32, p.s * 0.55, 0, 0, Math.PI * 2);
          ctx.fill();
        } else {
          heartPath(ctx, 0, -p.s / 2, p.s);
          ctx.fill();
        }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      if (t > nextGlitch) {
        glitchUntil = t + 0.18;
        nextGlitch = t + rand(45, 110);
      }
      if (t < glitchUntil) glitchBars(ctx, { w, h }, ["#000000", "#ff5fa2", "#4d0026", "#ffffff"]);
    };
  },

  /** Omori: rabiscos a giz que "fervem" (o traço treme como desenho à mão). */
  doodles(size) {
    const kinds = ["star", "circle", "squiggle", "sparkle", "cloud"] as const;
    const count = Math.round(Math.min(30, Math.max(16, (size.w * size.h) / 50000)));
    const items = Array.from({ length: count }, () => ({
      kind: pick(kinds),
      x: rand(0, size.w),
      y: rand(0, size.h),
      s: rand(18, 42),
      vx: rand(-6, 6),
      vy: rand(-5, 5),
      rot: rand(0, Math.PI * 2),
      vr: rand(-0.15, 0.15),
      c: pick(["#000000", "#000000", "#b9a6ff", "#ffb3d6", "#9fd8ff", "#ffe08a", "#a8e6b8"]),
    }));
    let seed = 0;
    let boilAt = 0;
    const jitter = (i: number) => {
      const v = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
      return (v - Math.floor(v) - 0.5) * 2.2;
    };
    return (ctx, { w, h }, t, dt) => {
      // O traço muda 8 vezes por segundo, como animação desenhada.
      if (t - boilAt > 0.125) {
        seed = (seed + 1) % 3;
        boilAt = t;
      }
      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      items.forEach((d, n) => {
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.rot += d.vr * dt;
        if (d.x < -50) d.x = w + 40;
        if (d.x > w + 50) d.x = -40;
        if (d.y < -50) d.y = h + 40;
        if (d.y > h + 50) d.y = -40;
        ctx.save();
        ctx.translate(d.x, d.y);
        ctx.rotate(d.rot);
        ctx.strokeStyle = d.c;
        ctx.globalAlpha = d.c === "#000000" ? 0.4 : 0.8;
        ctx.lineWidth = d.c === "#000000" ? 2.5 : 3.5;
        ctx.beginPath();
        const s = d.s;
        const j = (k: number) => jitter(n * 31 + k);
        if (d.kind === "star") {
          for (let i = 0; i <= 10; i++) {
            const r = i % 2 === 0 ? s : s * 0.45;
            const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
            const px = Math.cos(a) * r + j(i);
            const py = Math.sin(a) * r + j(i + 20);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
        } else if (d.kind === "circle") {
          for (let i = 0; i <= 24; i++) {
            const a = (i / 22) * Math.PI * 2;
            const px = Math.cos(a) * (s * 0.7 + j(i));
            const py = Math.sin(a) * (s * 0.7 + j(i + 40));
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
        } else if (d.kind === "squiggle") {
          for (let i = 0; i <= 16; i++) {
            const px = -s + (i / 16) * s * 2;
            const py = Math.sin(i * 0.9) * s * 0.25 + j(i);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
        } else if (d.kind === "sparkle") {
          for (let i = 0; i < 4; i++) {
            const a = (i / 4) * Math.PI;
            ctx.moveTo(Math.cos(a) * s * 0.6 + j(i), Math.sin(a) * s * 0.6 + j(i + 9));
            ctx.lineTo(-Math.cos(a) * s * 0.6 + j(i + 3), -Math.sin(a) * s * 0.6 + j(i + 12));
          }
        } else {
          // Nuvem: três arcos tremidos.
          for (let k = 0; k < 3; k++) {
            const ox = (k - 1) * s * 0.55;
            const oy = k === 1 ? -s * 0.25 : 0;
            ctx.moveTo(ox + s * 0.45, oy);
            for (let i = 0; i <= 12; i++) {
              const a = (i / 12) * Math.PI;
              ctx.lineTo(ox + Math.cos(a) * s * 0.45 + j(i + k * 13), oy - Math.sin(a) * s * 0.45 + j(i + k * 17));
            }
          }
          ctx.moveTo(-s, j(70));
          ctx.lineTo(s, j(71));
        }
        ctx.stroke();
        ctx.restore();
      });
      ctx.globalAlpha = 1;
    };
  },

  /** Shadow: brasas subindo e, de vez em quando, um rastro de velocidade. */
  embers(size) {
    const colors = ["#ff2a3d", "#ff5a2a", "#e0182b", "#ffb347"] as const;
    const SPRITE_SIZE = 32;
    const BASE_R = 3;
    const sprites = new Map<string, HTMLCanvasElement>();
    for (const color of colors) {
      const c = document.createElement("canvas");
      c.width = SPRITE_SIZE;
      c.height = SPRITE_SIZE;
      const sctx = c.getContext("2d");
      if (sctx) {
        sctx.fillStyle = color;
        sctx.shadowColor = color;
        sctx.shadowBlur = 8;
        sctx.beginPath();
        sctx.arc(SPRITE_SIZE / 2, SPRITE_SIZE / 2, BASE_R, 0, Math.PI * 2);
        sctx.fill();
      }
      sprites.set(color, c);
    }

    const count = Math.round(Math.min(120, Math.max(50, (size.w * size.h) / 16000)));
    const spawn = (anywhere: boolean) => {
      const c = pick(colors);
      return {
        x: rand(0, size.w),
        y: anywhere ? rand(0, size.h) : size.h + rand(0, 40),
        r: rand(1.2, 3.4),
        vy: rand(18, 60),
        vx: rand(-8, 8),
        life: rand(0.5, 1),
        ph: rand(0, 10),
        sprite: sprites.get(c)!,
      };
    };
    const embers = Array.from({ length: count }, () => spawn(true));
    let dash: { x: number; y: number; t0: number; angle: number } | null = null;
    let nextDash = rand(4, 8);
    return (ctx, { w, h }, t, dt) => {
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";
      for (let i = 0; i < embers.length; i++) {
        const e = embers[i];
        e.y -= e.vy * dt;
        e.x += (e.vx + Math.sin(t * 2 + e.ph) * 10) * dt;
        const fade = Math.max(0, Math.min(1, e.y / h));
        if (e.y < -10) embers[i] = spawn(false);
        const flicker = 0.6 + 0.4 * Math.sin(t * 9 + e.ph);
        ctx.globalAlpha = Math.min(1, (0.25 + fade) * e.life * flicker);
        const s = (SPRITE_SIZE * e.r) / BASE_R;
        ctx.drawImage(e.sprite, e.x - s / 2, e.y - s / 2, s, s);
      }

      // Rastro de velocidade: uma lâmina vermelha cruzando a tela.
      if (!dash && t > nextDash) {
        dash = { x: -200, y: rand(h * 0.15, h * 0.85), t0: t, angle: rand(-0.18, 0.08) };
        nextDash = t + rand(6, 12);
      }
      if (dash) {
        const p = (t - dash.t0) / 0.55;
        if (p > 1.4) dash = null;
        else {
          const head = -200 + (w + 600) * Math.min(p, 1);
          const tail = head - 520;
          const fadeOut = p > 1 ? 1 - (p - 1) / 0.4 : 1;
          ctx.save();
          ctx.translate(0, dash.y);
          ctx.rotate(dash.angle);
          for (const [off, width, color, a] of [
            [0, 3, "#ffffff", 0.7],
            [6, 2, "#ff2a3d", 0.6],
            [-7, 1.5, "#e0182b", 0.45],
          ] as const) {
            const g = ctx.createLinearGradient(tail, 0, head, 0);
            g.addColorStop(0, "rgba(0,0,0,0)");
            g.addColorStop(1, color);
            ctx.strokeStyle = g;
            ctx.lineWidth = width;
            ctx.globalAlpha = a * fadeOut;
            ctx.beginPath();
            ctx.moveTo(tail, off);
            ctx.lineTo(head, off);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    };
  },

  /** Matrix: colunas de caracteres caindo, com a ponta mais clara. */
  rain(size) {
    const glyphs = [..."ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789<>*+=:"];
    const fs = 16;
    const cols = Math.ceil(size.w / fs);
    const drops = Array.from({ length: cols }, () => ({ y: rand(-size.h * 0.5, size.h) / fs, v: rand(8, 20) }));
    let primed = false;
    return (ctx, { w, h }, _t, dt) => {
      if (!primed) {
        ctx.fillStyle = "#010502";
        ctx.fillRect(0, 0, w, h);
        primed = true;
      }
      ctx.fillStyle = "rgba(1,5,2,0.16)";
      ctx.fillRect(0, 0, w, h);
      ctx.font = `${fs}px "Geist Mono Variable", "Cascadia Mono", monospace`;
      for (let i = 0; i < drops.length; i++) {
        const d = drops[i];
        const prev = Math.floor(d.y);
        d.y += d.v * dt;
        const row = Math.floor(d.y);
        if (row === prev) continue;
        const x = i * fs;
        // Com poucos quadros por segundo a gota anda várias linhas: escreve
        // todas, para a coluna não sair pontilhada.
        ctx.fillStyle = "rgba(0,255,102,0.6)";
        for (let r = Math.max(prev, row - 6); r < row; r++) ctx.fillText(pick(glyphs), x, r * fs);
        ctx.fillStyle = "rgba(200,255,220,0.9)";
        ctx.fillText(pick(glyphs), x, row * fs);
        const y = row * fs;
        if (y > h && Math.random() > 0.96) {
          d.y = rand(-20, 0);
          d.v = rand(8, 20);
        }
      }
    };
  },

  /** Vaporwave: sol listrado, estrelas e a grade sem fim. */
  sunset(size) {
    const stars = Array.from({ length: 80 }, () => ({
      x: rand(0, size.w),
      y: rand(0, size.h * 0.5),
      r: rand(0.4, 1.4),
      ph: rand(0, 10),
    }));

    // Sol brilhante pré-renderizado uma vez por redimensionamento (sem shadowBlur por quadro).
    const r = Math.min(size.w, size.h) * 0.2;
    const pad = Math.ceil(r + 64);
    const sunSize = r > 0 ? pad * 2 : 0;
    let sunSprite: HTMLCanvasElement | null = null;
    let sunWork: HTMLCanvasElement | null = null;
    let sunWorkCtx: CanvasRenderingContext2D | null = null;
    if (sunSize > 0) {
      sunSprite = document.createElement("canvas");
      sunSprite.width = sunSize;
      sunSprite.height = sunSize;
      const sctx = sunSprite.getContext("2d");
      if (sctx) {
        const sun = sctx.createLinearGradient(0, pad - r, 0, pad + r);
        sun.addColorStop(0, "#fffb96");
        sun.addColorStop(0.5, "#ff71ce");
        sun.addColorStop(1, "#b967ff");
        sctx.shadowColor = "#ff71ce";
        sctx.shadowBlur = 50;
        sctx.globalAlpha = 0.85;
        sctx.fillStyle = sun;
        sctx.beginPath();
        sctx.arc(pad, pad, r, 0, Math.PI * 2);
        sctx.fill();
      }
      sunWork = document.createElement("canvas");
      sunWork.width = sunSize;
      sunWork.height = sunSize;
      sunWorkCtx = sunWork.getContext("2d");
    }

    return (ctx, { w, h }, t) => {
      ctx.clearRect(0, 0, w, h);
      const horizon = h * 0.6;

      for (const s of stars) {
        ctx.globalAlpha = 0.35 + 0.35 * Math.sin(t * 1.5 + s.ph);
        ctx.fillStyle = "#fff0fb";
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Sol com faixas recortadas que descem devagar.
      const cx = w / 2;
      const cy = horizon - r * 0.35;
      if (sunSprite && sunWork && sunWorkCtx) {
        sunWorkCtx.globalCompositeOperation = "source-over";
        sunWorkCtx.clearRect(0, 0, sunSize, sunSize);
        sunWorkCtx.drawImage(sunSprite, 0, 0);
        sunWorkCtx.globalCompositeOperation = "destination-out";
        const shift = (t * 6) % 14;
        for (let i = 0; i < 9; i++) {
          const y = pad + i * 14 + shift - 10;
          const th = 1 + i * 0.9;
          sunWorkCtx.fillRect(pad - r, y, r * 2, th);
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, w, horizon);
        ctx.clip();
        ctx.drawImage(sunWork, cx - pad, cy - pad);
        ctx.restore();
      }

      // Grade (brilho em duas passagens, sem shadowBlur por quadro).
      ctx.beginPath();
      for (let i = -20; i <= 20; i++) {
        ctx.moveTo(cx + i * 22, horizon);
        ctx.lineTo(cx + i * w * 0.14, h);
      }
      const phase = (t * 0.35) % 1;
      for (let i = 0; i < 16; i++) {
        const p = (i + phase) / 16;
        const y = horizon + (h - horizon) * p * p;
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.moveTo(0, horizon);
      ctx.lineTo(w, horizon);
      ctx.strokeStyle = "rgba(1,205,254,0.16)";
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.strokeStyle = "rgba(1,205,254,0.48)";
      ctx.lineWidth = 1;
      ctx.stroke();
    };
  },
};
