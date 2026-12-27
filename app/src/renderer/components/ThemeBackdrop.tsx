import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useThemeState } from "@/lib/theme";
import { DDLC_ART, OMORI_ART, loadThemeImage } from "@/lib/themeArt";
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
type Factory = (size: Size, onAsset?: () => void) => Draw;

function BackdropCanvas({ effect, calm }: { effect: Exclude<ThemeEffect, "none">; calm: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const size: Size = { w: 0, h: 0 };
    const make = FACTORIES[effect];
    let draw: Draw;

    const still = calm || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Alguns passos para o desenho "assentar", e para.
    const settle = () => {
      for (let i = 0; i < 90; i++) draw(ctx, size, i / 30, 1 / 30);
    };
    let assetRaf = 0;
    const onAsset = () => {
      if (!still || assetRaf) return;
      assetRaf = requestAnimationFrame(() => {
        assetRaf = 0;
        if (size.w > 0 && size.h > 0) draw(ctx, size, 3, 1 / 30);
      });
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      size.w = window.innerWidth;
      size.h = window.innerHeight;
      canvas.width = Math.round(size.w * dpr);
      canvas.height = Math.round(size.h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw = make(size, onAsset);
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
      cancelAnimationFrame(assetRaf);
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
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function drawSpriteByHeight(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  centerX: number,
  bottomY: number,
  targetH: number,
  opts?: { alpha?: number; rot?: number; flipX?: boolean },
): { w: number; h: number } | null {
  if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null;
  const w = (img.naturalWidth / img.naturalHeight) * targetH;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  if (opts?.alpha !== undefined) ctx.globalAlpha = opts.alpha;
  ctx.translate(centerX, bottomY);
  if (opts?.rot) ctx.rotate(opts.rot);
  if (opts?.flipX) ctx.scale(-1, 1);
  ctx.drawImage(img, -w / 2, -targetH, w, targetH);
  ctx.restore();
  return { w, h: targetH };
}

/** Pétala de sakura recortada (Doki Doki Literature Club). */
function sakuraPetalPath(ctx: CanvasRenderingContext2D, s: number) {
  ctx.beginPath();
  ctx.moveTo(0, -s * 0.55);
  ctx.bezierCurveTo(s * 0.45, -s * 0.45, s * 0.52, s * 0.15, 0, s * 0.55);
  ctx.bezierCurveTo(-s * 0.52, s * 0.15, -s * 0.45, -s * 0.45, 0, -s * 0.55);
  ctx.closePath();
}

/** Traço de desenho à mão com tremor determinístico (3 quadros por ciclo). */
function boil(seed: number, id: number, amp = 1.15): number {
  const v = Math.sin(id * 12.9898 + seed * 78.233) * 43758.5453;
  return (v - Math.floor(v) - 0.5) * 2 * amp;
}

/** Linha segmentada a nanquim que "ferve" como os desenhos do OMORI. */
function inkLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  seed: number,
  id: number,
  steps = 4,
  amp = 0.95,
) {
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const px = x1 + (x2 - x1) * u + boil(seed, id + i * 7, amp);
    const py = y1 + (y2 - y1) * u + boil(seed, id + i * 11 + 3, amp);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
}

/** Mão Vermelha estilizada nas bordas do Espaço Branco. */
function drawRedHand(
  ctx: CanvasRenderingContext2D,
  seed: number,
  id: number,
  reach: number,
  scale: number,
) {
  const j = (k: number) => boil(seed, id + k * 13, 1.1);
  ctx.save();
  ctx.scale(scale, scale);
  ctx.beginPath();
  // Pulso vindo da borda esquerda (+x entra na tela).
  ctx.moveTo(-18, -7 + j(1));
  ctx.lineTo(reach * 0.42 + j(2), -9 + j(3));
  // 5 dedos finos e inquietos.
  const fingers = [
    [reach * 0.84, -18, reach * 0.48, -6],
    [reach * 1.0, -9, reach * 0.56, -2],
    [reach * 1.04, 0, reach * 0.56, 3],
    [reach * 0.95, 9, reach * 0.52, 7],
    [reach * 0.72, 17, reach * 0.4, 9],
  ] as const;
  for (let i = 0; i < fingers.length; i++) {
    const [tx, ty, bx, by] = fingers[i];
    ctx.quadraticCurveTo(bx + j(10 + i), ty * 0.7 + j(20 + i), tx + j(30 + i), ty + j(40 + i));
    ctx.quadraticCurveTo(bx + 4 + j(50 + i), by + j(60 + i), bx + j(70 + i), by + j(80 + i));
  }
  ctx.lineTo(-18, 9 + j(90));
  ctx.closePath();
  ctx.fillStyle = "#cc1420";
  ctx.fill();
  ctx.strokeStyle = "#000000";
  ctx.lineWidth = 1.65 / scale;
  ctx.stroke();
  ctx.restore();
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

const FACTORIES: Record<Exclude<ThemeEffect, "none">, Factory> = {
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

  /**
   * Doki Doki Literature Club: bolinhas rosas em diagonal correndo no fundo
   * branco (igual aos menus do Ren'Py), Monika, Sayori, Natsuki e Yuri nas
   * margens, os 4 chibis saltitantes do minigame de poemas no rodapé, folhas
   * de poema, pétalas de sakura e, raramente, um glitch do Ato 2.
   */
  hearts(size, onAsset) {
    const monikaImg = loadThemeImage(DDLC_ART.monika, onAsset);
    const sayoriImg = loadThemeImage(DDLC_ART.sayori, onAsset);
    const natsukiImg = loadThemeImage(DDLC_ART.natsuki, onAsset);
    const yuriImg = loadThemeImage(DDLC_ART.yuri, onAsset);
    const chibiImgs = DDLC_ART.chibis.map((src) => loadThemeImage(src, onAsset));

    // Padrão pré-renderizado de bolinhas rosas diagonais (zero custo por quadro).
    const TILE = 76;
    const tileCanvas = document.createElement("canvas");
    tileCanvas.width = TILE;
    tileCanvas.height = TILE;
    const tctx = tileCanvas.getContext("2d");
    if (tctx) {
      tctx.fillStyle = "#ffffff";
      tctx.fillRect(0, 0, TILE, TILE);
      tctx.fillStyle = "#ffe6f3";
      tctx.beginPath();
      tctx.arc(TILE * 0.25, TILE * 0.25, 16, 0, Math.PI * 2);
      tctx.fill();
      tctx.fillStyle = "#ffdced";
      tctx.beginPath();
      tctx.arc(TILE * 0.75, TILE * 0.75, 16, 0, Math.PI * 2);
      tctx.fill();
    }
    let dotPattern: CanvasPattern | null | undefined;

    const petalCount = Math.round(Math.min(20, Math.max(10, (size.w * size.h) / 75000)));
    const petals = Array.from({ length: petalCount }, () => ({
      x: rand(0, size.w),
      y: rand(0, size.h),
      s: rand(9, 17),
      vy: rand(12, 24),
      vx: rand(-10, -4),
      sway: rand(0.6, 1.3),
      ph: rand(0, Math.PI * 2),
      rot: rand(0, Math.PI * 2),
      vr: rand(-0.4, 0.4),
      c: pick(["#ffb7da", "#ffcce6", "#ffa3d0", "#ff94c8"]),
      a: rand(0.45, 0.78),
    }));

    // Folhas de poema pautadas nas margens superiores.
    const pages = Array.from({ length: 4 }, (_, i) => ({
      x: i % 2 === 0 ? rand(size.w * 0.03, size.w * 0.14) : rand(size.w * 0.85, size.w * 0.95),
      y: rand(size.h * 0.08, size.h * 0.55),
      vy: rand(6, 11),
      sway: rand(0.4, 0.8),
      ph: rand(0, Math.PI * 2),
      rot: rand(-0.24, 0.24),
      s: rand(0.85, 1.1),
    }));

    // Brilhos sutis nas 4 cores do clube: Natsuki, Sayori, Yuri e Monika.
    const clubColors = ["#ff85c0", "#6ecbff", "#b380e6", "#52c97e"] as const;
    const sparkles = Array.from({ length: 12 }, (_, i) => ({
      x: rand(0, size.w),
      y: rand(0, size.h),
      s: rand(4, 7.5),
      ph: rand(0, Math.PI * 2),
      spd: rand(1.1, 2.2),
      c: clubColors[i % clubColors.length],
    }));

    const whispers = ["Just Monika.", "monika.chr", "traceback.txt", "hxppy thxughts"] as const;
    let nextGlitch = rand(42, 82);
    let glitchUntil = 0;
    let glitchText: string = whispers[0];
    let glitchX = 0;
    let glitchY = 0;

    return (ctx, { w, h }, t, dt) => {
      // 1) Fundo de bolinhas rosas correndo na diagonal para cima e para a esquerda.
      if (dotPattern === undefined) dotPattern = ctx.createPattern(tileCanvas, "repeat");
      const scroll = (t * 16) % TILE;
      ctx.save();
      ctx.translate(-scroll, -scroll);
      if (dotPattern) {
        ctx.fillStyle = dotPattern;
        ctx.fillRect(0, 0, w + TILE * 2, h + TILE * 2);
      } else {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w + TILE * 2, h + TILE * 2);
      }
      ctx.restore();

      // 2) Brilhos discretos das 4 integrantes do clube.
      for (const sp of sparkles) {
        const pulse = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * sp.spd + sp.ph));
        const r = sp.s;
        ctx.save();
        ctx.translate(sp.x, sp.y);
        ctx.globalAlpha = pulse;
        ctx.fillStyle = sp.c;
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.quadraticCurveTo(0, 0, r, 0);
        ctx.quadraticCurveTo(0, 0, 0, r);
        ctx.quadraticCurveTo(0, 0, -r, 0);
        ctx.quadraticCurveTo(0, 0, 0, -r);
        ctx.fill();
        ctx.restore();
      }

      // 3) Folhas de poema pautadas flutuando devagar nas laterais.
      for (const pg of pages) {
        pg.y -= pg.vy * dt;
        if (pg.y < -48) {
          pg.y = h * 0.58 + rand(10, 60);
          pg.x = pg.x < w * 0.5 ? rand(w * 0.03, w * 0.14) : rand(w * 0.85, w * 0.95);
        }
        const x = pg.x + Math.sin(t * pg.sway + pg.ph) * 10;
        ctx.save();
        ctx.translate(x, pg.y);
        ctx.rotate(pg.rot + Math.sin(t * pg.sway + pg.ph) * 0.08);
        ctx.scale(pg.s, pg.s);
        ctx.globalAlpha = 0.72;
        ctx.fillStyle = "#fffdf9";
        ctx.strokeStyle = "#eab2cf";
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.roundRect(-13, -17, 26, 34, 2.5);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = "#f4b9d6";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(-8, -17);
        ctx.lineTo(-8, 17);
        ctx.stroke();
        ctx.strokeStyle = "#dec4d3";
        ctx.lineWidth = 0.9;
        for (let ly = -10; ly <= 11; ly += 5.2) {
          ctx.beginPath();
          ctx.moveTo(-10, ly);
          ctx.lineTo(9.5, ly);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4) As 4 integrantes do Clube de Literatura (estilo tela inicial do DDLC) nas margens.
      const wide = w >= 1060;
      const glitching = t < glitchUntil;
      if (wide) {
        const marginW = Math.max(180, (w - 840) / 2);
        const scale = clamp(marginW / 245, 0.76, 1.15);
        const baseH = clamp(h * 0.41, 250, 355) * scale;
        const bob = (ph: number) => Math.sin(t * 1.15 + ph) * 2.2;

        // Margem esquerda: Sayori atrás + Natsuki com cupcake na frente.
        drawSpriteByHeight(ctx, sayoriImg, marginW * 0.66, h + 10 + bob(0.4), baseH * 0.96, { alpha: 0.96 });
        drawSpriteByHeight(ctx, natsukiImg, marginW * 0.28, h + 12 + bob(1.9), baseH * 0.88, { alpha: 0.98 });

        // Margem direita: Yuri com livro atrás + Monika em destaque na frente.
        const rightStart = w - marginW;
        drawSpriteByHeight(ctx, yuriImg, rightStart + marginW * 0.3, h + 10 + bob(3.1), baseH * 1.0, { alpha: 0.96 });
        const monikaShift = glitching ? rand(-8, 8) : 0;
        drawSpriteByHeight(ctx, monikaImg, rightStart + marginW * 0.72 + monikaShift, h + 10 + bob(4.6), baseH * 1.04, {
          alpha: 0.99,
        });
      }

      // 5) Os 4 chibis do minigame de poemas no rodapé (pulando alegremente um por vez!).
      const chibiH = wide ? clamp(h * 0.13, 86, 112) : clamp(w * 0.21, 66, 90);
      const chibiGap = wide ? chibiH * 0.84 : Math.min(w * 0.23, chibiH * 0.86);
      const chibiCenterX = wide ? w * 0.56 : w * 0.5;
      const cycle = 2.8;
      const activeIdx = Math.floor(t / cycle) % 4;
      const localPhase = (t % cycle) / 0.44;
      for (let i = 0; i < chibiImgs.length; i++) {
        const cx = chibiCenterX + (i - 1.5) * chibiGap;
        let hop = 0;
        let tilt = 0;
        // No quadro parado (settle, t <= 3), todos ficam quietinhos no chão.
        if (t > 3.1 && i === activeIdx && localPhase >= 0 && localPhase <= 1) {
          hop = 4 * localPhase * (1 - localPhase) * (chibiH * 0.18);
          tilt = Math.sin(localPhase * Math.PI * 2) * 0.07;
        }
        const idleBob = t > 3.1 ? Math.sin(t * 1.8 + i * 1.3) * 1.5 : 0;
        drawSpriteByHeight(ctx, chibiImgs[i], cx, h - 6 - hop + idleBob, chibiH, {
          alpha: wide ? 0.96 : 0.88,
          rot: tilt,
        });
      }

      // 6) Pétalas de sakura caindo em diagonal.
      for (const p of petals) {
        p.y += p.vy * dt;
        p.x += (p.vx + Math.sin(t * p.sway + p.ph) * 14) * dt;
        p.rot += p.vr * dt;
        if (p.y > h + 24) {
          p.y = -rand(16, 50);
          p.x = rand(0, w * 1.15);
        }
        if (p.x < -24) p.x = w + 18;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = p.a;
        ctx.fillStyle = p.c;
        sakuraPetalPath(ctx, p.s);
        ctx.fill();
        ctx.restore();
      }
      ctx.globalAlpha = 1;

      // 7) Raro glitch do Ato 2 (nunca dispara no quadro parado de settle, onde t <= 3).
      if (t > nextGlitch) {
        glitchUntil = t + 0.28;
        nextGlitch = t + rand(48, 96);
        glitchText = pick(whispers);
        glitchX = Math.random() < 0.5 ? rand(w * 0.04, w * 0.14) : rand(w * 0.78, w * 0.88);
        glitchY = rand(h * 0.16, h * 0.45);
      }
      if (t < glitchUntil) {
        glitchBars(ctx, { w, h }, ["#00f5ff", "#ff1f8e", "#2b061d", "#ffffff"]);
        ctx.save();
        ctx.font = '600 13px "Geist Mono Variable", "Cascadia Mono", monospace';
        ctx.globalAlpha = 0.58;
        ctx.fillStyle = "#00e5ff";
        ctx.fillText(glitchText, glitchX + 2, glitchY);
        ctx.fillStyle = "#ff1f8e";
        ctx.fillText(glitchText, glitchX - 2, glitchY);
        ctx.globalAlpha = 0.78;
        ctx.fillStyle = "#2b061d";
        ctx.fillText(glitchText, glitchX, glitchY);
        ctx.restore();
      }
    };
  },

  /**
   * Omori: o Espaço Branco e Headspace — lâmpada negra pendurada no topo,
   * porta branca com sombra rabiscada, Omori no cobertor com Mewo/laptop/lenços,
   * Aubrey, Kel, Hero, Basil e Mari com a cesta de piquenique, Mãos Vermelhas
   * nas bordas e a aparição rara de SOMETHING. Tudo "ferve" em 3 quadros.
   */
  doodles(size, onAsset) {
    const wsImg = loadThemeImage(OMORI_ART.whitespace, onAsset);
    const aubreyImg = loadThemeImage(OMORI_ART.aubrey, onAsset);
    const kelImg = loadThemeImage(OMORI_ART.kel, onAsset);
    const heroImg = loadThemeImage(OMORI_ART.hero, onAsset);
    const basilImg = loadThemeImage(OMORI_ART.basil, onAsset);
    const mariImg = loadThemeImage(OMORI_ART.mari, onAsset);

    const motes = Array.from({ length: 12 }, () => ({
      x: rand(0, size.w),
      y: rand(0, size.h),
      vx: rand(-3, 3),
      vy: rand(-2.5, 2.5),
      s: rand(2.5, 5),
      cross: Math.random() < 0.5,
    }));

    let seed = 0;
    let boilAt = 0;
    let nextSomething = rand(46, 88);
    let somethingUntil = 0;

    return (ctx, { w, h }, t, dt) => {
      // Animação clássica de 3 quadros (~6,6 fps) do traço desenhado à mão.
      if (t - boilAt > 0.15) {
        seed = (seed + 1) % 3;
        boilAt = t;
      }

      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      // Poeira sutil de grafite no Espaço Branco.
      ctx.strokeStyle = "rgba(0,0,0,0.2)";
      ctx.fillStyle = "rgba(0,0,0,0.2)";
      ctx.lineWidth = 1.25;
      for (let i = 0; i < motes.length; i++) {
        const m = motes[i];
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        if (m.x < -10) m.x = w + 10;
        if (m.x > w + 10) m.x = -10;
        if (m.y < -10) m.y = h + 10;
        if (m.y > h + 10) m.y = -10;
        if (m.cross) {
          const r = m.s;
          ctx.beginPath();
          ctx.moveTo(m.x - r, m.y + boil(seed, i * 17, 0.5));
          ctx.lineTo(m.x + r, m.y + boil(seed, i * 19, 0.5));
          ctx.moveTo(m.x + boil(seed, i * 23, 0.5), m.y - r);
          ctx.lineTo(m.x + boil(seed, i * 29, 0.5), m.y + r);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(m.x, m.y, m.s * 0.35, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      const wide = w >= 1060;
      const marginW = Math.max(180, (w - 840) / 2);

      // 1) A LÂMPADA NEGRA pendurada no Espaço Branco (sempre visível).
      const bulbX = wide ? Math.min(w - 86, w - marginW * 0.44) : w - 42;
      const cordLen = Math.min(Math.max(h * 0.19, 105), 178);
      const sway = Math.sin(t * 0.85) * 0.042;
      ctx.save();
      ctx.translate(bulbX, 0);
      ctx.rotate(sway);
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = 2.1;
      inkLine(ctx, 0, -4, 0, cordLen, seed, 100, 6, 0.75);
      ctx.fillStyle = "#000000";
      ctx.fillRect(-7 + boil(seed, 120, 0.5), cordLen - 1, 14, 11);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.2;
      inkLine(ctx, -5, cordLen + 3, 5, cordLen + 3, seed, 125, 2, 0.4);
      inkLine(ctx, -5, cordLen + 7, 5, cordLen + 7, seed, 128, 2, 0.4);
      const by = cordLen + 10;
      ctx.beginPath();
      ctx.moveTo(-7 + boil(seed, 130, 0.6), by);
      ctx.bezierCurveTo(
        -22 + boil(seed, 131, 1.1),
        by + 11,
        -23 + boil(seed, 132, 1.1),
        by + 37,
        boil(seed, 133, 0.8),
        by + 42,
      );
      ctx.bezierCurveTo(
        23 + boil(seed, 134, 1.1),
        by + 37,
        22 + boil(seed, 135, 1.1),
        by + 11,
        7 + boil(seed, 136, 0.6),
        by,
      );
      ctx.closePath();
      ctx.fillStyle = "#000000";
      ctx.fill();
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.45;
      ctx.beginPath();
      const coil: [number, number][] = [
        [-2, by + 11],
        [-7, by + 20],
        [6, by + 16],
        [-8, by + 27],
        [7, by + 24],
        [-3, by + 33],
        [4, by + 29],
        [-1, by + 21],
      ];
      coil.forEach(([cx, cy], idx) => {
        const px = cx + boil(seed, 150 + idx * 5, 1.5);
        const py = cy + boil(seed, 170 + idx * 7, 1.5);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.strokeStyle = "rgba(0,0,0,0.22)";
      ctx.lineWidth = 1.3;
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + 0.35;
        const r1 = 27 + boil(seed, 200 + i, 1.2);
        const r2 = 34 + boil(seed, 210 + i, 1.6);
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r1, by + 22 + Math.sin(a) * r1);
        ctx.lineTo(Math.cos(a) * r2, by + 22 + Math.sin(a) * r2);
        ctx.stroke();
      }
      ctx.restore();

      // 2) PORTA DO ESPAÇO BRANCO na margem superior esquerda (telas largas).
      if (wide) {
        const dx = Math.max(40, marginW * 0.34);
        const dy = 86;
        const dw = 44;
        const dh = 82;
        ctx.save();
        ctx.strokeStyle = "rgba(0,0,0,0.15)";
        ctx.lineWidth = 1.35;
        for (let i = 0; i < 10; i++) {
          const u = i / 9;
          inkLine(ctx, dx + u * dw, dy + dh, dx + dw * 0.6 + u * (dw * 1.2), dy + dh + 36, seed, 300 + i * 9, 3, 0.75);
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(dx, dy, dw, dh);
        ctx.strokeStyle = "#000000";
        ctx.lineWidth = 2;
        inkLine(ctx, dx, dy, dx + dw, dy, seed, 340, 3, 0.75);
        inkLine(ctx, dx + dw, dy, dx + dw, dy + dh, seed, 350, 4, 0.75);
        inkLine(ctx, dx + dw, dy + dh, dx, dy + dh, seed, 360, 3, 0.75);
        inkLine(ctx, dx, dy + dh, dx, dy, seed, 370, 4, 0.75);
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = "rgba(0,0,0,0.58)";
        inkLine(ctx, dx + 7, dy + 9, dx + dw - 7, dy + 9, seed, 380, 2, 0.45);
        inkLine(ctx, dx + dw - 7, dy + 9, dx + dw - 7, dy + 35, seed, 385, 2, 0.45);
        inkLine(ctx, dx + dw - 7, dy + 35, dx + 7, dy + 35, seed, 390, 2, 0.45);
        inkLine(ctx, dx + 7, dy + 35, dx + 7, dy + 9, seed, 395, 2, 0.45);
        inkLine(ctx, dx + 7, dy + 44, dx + dw - 7, dy + 44, seed, 400, 2, 0.45);
        inkLine(ctx, dx + dw - 7, dy + 44, dx + dw - 7, dy + 72, seed, 405, 2, 0.45);
        inkLine(ctx, dx + dw - 7, dy + 72, dx + 7, dy + 72, seed, 410, 2, 0.45);
        inkLine(ctx, dx + 7, dy + 72, dx + 7, dy + 44, seed, 415, 2, 0.45);
        ctx.fillStyle = "#000000";
        ctx.beginPath();
        ctx.arc(dx + dw - 8.5, dy + dh * 0.52, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 3) OS PERSONAGENS DE OMORI (fervendo suavemente em 3 quadros como sprites desenhados à mão!).
      const charJitter = (id: number) => ({
        dx: boil(seed, id, 0.55),
        dy: boil(seed, id + 5, 0.55),
        rot: boil(seed, id + 11, 0.006),
      });

      if (wide) {
        const chH = clamp(h * 0.24, 155, 215);

        // Margem esquerda: Aubrey (com Mr. Plantegg) e Kel (com a bola de basquete).
        const jA = charJitter(901);
        drawSpriteByHeight(ctx, aubreyImg, marginW * 0.48 + jA.dx, h * 0.62 + jA.dy, chH * 0.98, {
          rot: jA.rot,
          alpha: 0.96,
        });
        const jK = charJitter(921);
        drawSpriteByHeight(ctx, kelImg, marginW * 0.5 + jK.dx, h - 14 + jK.dy, chH * 0.98, {
          rot: jK.rot,
          alpha: 0.96,
        });

        // Chão do Espaço Branco / Headspace (parte inferior central, abaixo dos cartões):
        // Hero acenando, Basil com câmera Polaroid e Mari com a cesta de piquenique!
        const floorH = clamp(h * 0.225, 148, 198);
        const jH = charJitter(941);
        drawSpriteByHeight(ctx, heroImg, w * 0.36 + jH.dx, h - 10 + jH.dy, floorH * 1.02, {
          rot: jH.rot,
          alpha: 0.95,
        });
        const jB = charJitter(961);
        drawSpriteByHeight(ctx, basilImg, w * 0.47 + jB.dx, h - 10 + jB.dy, floorH * 0.96, {
          rot: jB.rot,
          alpha: 0.95,
        });
        const jM = charJitter(981);
        drawSpriteByHeight(ctx, mariImg, w * 0.62 + jM.dx, h - 10 + jM.dy, floorH * 0.94, {
          rot: jM.rot,
          alpha: 0.96,
        });

        // Canto inferior direito, direto sob a Lâmpada Negra:
        // OMORI no cobertor do Espaço Branco com Mewo, laptop, lenços e caderno!
        const wsH = clamp(h * 0.27, 175, 240);
        const jO = charJitter(991);
        const wsCenterX = w - clamp(marginW * 0.72, 130, 200);
        drawSpriteByHeight(ctx, wsImg, wsCenterX + jO.dx, h - 12 + jO.dy, wsH, {
          rot: jO.rot * 0.5,
          alpha: 0.98,
        });
      } else {
        // Telas estreitas / celular: Omori no canto inferior direito + Basil/Aubrey discretos à esquerda.
        const wsH = clamp(w * 0.34, 112, 155);
        const jO = charJitter(991);
        drawSpriteByHeight(ctx, wsImg, w - wsH * 0.72 + jO.dx, h - 8 + jO.dy, wsH, { alpha: 0.94 });
        const miniH = clamp(w * 0.28, 92, 128);
        const jB = charJitter(961);
        drawSpriteByHeight(ctx, basilImg, miniH * 0.42 + jB.dx, h - 8 + jB.dy, miniH, { alpha: 0.9 });
      }

      // 4) MÃOS VERMELHAS nas bordas extremas do Espaço Branco.
      const handSpecs: { x: number; y: number; rot: number; scale: number; phase: number; id: number }[] = [
        { x: 0, y: h * 0.88, rot: -0.22, scale: 0.95, phase: 0.4, id: 600 },
        { x: 0, y: h * 0.32, rot: 0.14, scale: 0.82, phase: 2.1, id: 660 },
        { x: w, y: h * 0.54, rot: Math.PI - 0.16, scale: 0.9, phase: 3.7, id: 720 },
      ];
      ctx.save();
      ctx.globalAlpha = 0.9;
      for (const hs of handSpecs) {
        if (!wide && hs.id === 660) continue;
        const breathe = Math.sin(t * 1.1 + hs.phase) * 5;
        ctx.save();
        ctx.translate(hs.x, hs.y);
        ctx.rotate(hs.rot + Math.sin(t * 0.7 + hs.phase) * 0.06);
        drawRedHand(ctx, seed, hs.id, 42 + breathe, hs.scale);
        ctx.restore();
      }
      ctx.restore();

      // 5) APARIÇÃO RARA DE "SOMETHING" (nunca aparece no quadro parado).
      if (t > nextSomething) {
        somethingUntil = t + 0.5;
        nextSomething = t + rand(52, 98);
      }
      if (t < somethingUntil && wide) {
        const p = (somethingUntil - t) / 0.5;
        const alpha = Math.sin(Math.min(1, Math.max(0, p)) * Math.PI) * 0.82;
        const ox = Math.max(124, marginW * 0.78);
        const oy = 128;
        ctx.save();
        ctx.translate(ox, oy);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = "#000000";
        ctx.beginPath();
        ctx.moveTo(boil(seed, 801, 1.2), -34);
        ctx.bezierCurveTo(-18, -14, -22, 10, -14 + boil(seed, 802, 1.4), 34);
        ctx.lineTo(-7, 22);
        ctx.lineTo(-1 + boil(seed, 803, 1.4), 38);
        ctx.lineTo(6, 23);
        ctx.lineTo(14 + boil(seed, 804, 1.4), 34);
        ctx.bezierCurveTo(22, 10, 18, -14, boil(seed, 805, 1.2), -34);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.ellipse(0, -4, 10.5, 5.8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#000000";
        ctx.beginPath();
        ctx.arc(boil(seed, 810, 0.7), -4 + boil(seed, 811, 0.5), 3.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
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
