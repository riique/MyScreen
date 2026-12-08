/**
 * Ícones desenhados em código, a partir da marca em brand/mark.svg.
 * Rasterizado por distância com supersampling 4×4 — sem dependência de imagem.
 *
 * Saída RGBA, linha a linha. Usado pelo processo principal (bandeja, janela,
 * botões da miniatura) e pelo script que gera o `.ico` do instalador.
 */

type Rgba = [number, number, number, number];
type Sdf = (x: number, y: number) => number;
/** Cor fixa ou função da posição, em coordenadas 0..1. */
type Paint = Rgba | ((x: number, y: number) => Rgba);
type Layer = { sdf: Sdf; color: Paint; erase?: boolean };

const LIVE: Rgba = [0xe0, 0x36, 0x2c, 255];
const WHITE: Rgba = [255, 255, 255, 255];
const ALERT: Rgba = LIVE;

function roundRect(cx: number, cy: number, hw: number, hh: number, r: number): Sdf {
  return (x, y) => {
    const qx = Math.abs(x - cx) - hw + r;
    const qy = Math.abs(y - cy) - hh + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
}

function circle(cx: number, cy: number, r: number): Sdf {
  return (x, y) => Math.hypot(x - cx, y - cy) - r;
}

/** Segmento com espessura (cápsula). */
function segment(ax: number, ay: number, bx: number, by: number, r: number): Sdf {
  return (x, y) => {
    const pax = x - ax;
    const pay = y - ay;
    const bax = bx - ax;
    const bay = by - ay;
    const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
    return Math.hypot(pax - bax * h, pay - bay * h) - r;
  };
}

/** Contorno de uma forma, com espessura `w`. */
function stroke(sdf: Sdf, w: number): Sdf {
  return (x, y) => Math.abs(sdf(x, y)) - w / 2;
}

/** Arco inferior (meia-lua) de um anel. */
function lowerArc(cx: number, cy: number, r: number, w: number): Sdf {
  const ring = stroke(circle(cx, cy, r), w);
  const capL = circle(cx - r, cy, w / 2);
  const capR = circle(cx + r, cy, w / 2);
  // Acima do centro, só as pontas arredondadas; abaixo, o anel.
  return (x, y) => (y < cy ? Math.min(capL(x, y), capR(x, y)) : ring(x, y));
}

function rasterize(size: number, layers: Layer[]): Uint8Array {
  const px = new Uint8Array(size * size * 4);
  const S = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          // Coordenadas normalizadas 0..1.
          const u = (x + (sx + 0.5) / S) / size;
          const v = (y + (sy + 0.5) / S) / size;
          // Composição "over", camada a camada, em alfa pré-multiplicado.
          let cr = 0;
          let cg = 0;
          let cb = 0;
          let ca = 0;
          for (const layer of layers) {
            if (layer.sdf(u, v) > 0) continue;
            if (layer.erase) {
              cr = cg = cb = ca = 0;
              continue;
            }
            const c = typeof layer.color === "function" ? layer.color(u, v) : layer.color;
            const la = c[3] / 255;
            cr = c[0] * la + cr * (1 - la);
            cg = c[1] * la + cg * (1 - la);
            cb = c[2] * la + cb * (1 - la);
            ca = la + ca * (1 - la);
          }
          r += cr;
          g += cg;
          b += cb;
          a += ca;
        }
      }
      const k = (y * size + x) * 4;
      const n = S * S;
      if (a > 0) {
        px[k] = Math.round(r / a);
        px[k + 1] = Math.round(g / a);
        px[k + 2] = Math.round(b / a);
      }
      px[k + 3] = Math.round((a / n) * 255);
    }
  }
  return px;
}

/** Distância com sinal até um polígono simples (negativa dentro). */
function polygon(points: [number, number][]): Sdf {
  return (x, y) => {
    let d = Infinity;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [ax, ay] = points[j];
      const [bx, by] = points[i];
      const ex = bx - ax;
      const ey = by - ay;
      const wx = x - ax;
      const wy = y - ay;
      const h = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey)));
      d = Math.min(d, Math.hypot(wx - ex * h, wy - ey * h));
      if (ay > y !== by > y && x < (ex * (y - ay)) / ey + ax) inside = !inside;
    }
    return inside ? -d : d;
  };
}

/** Violeta da marca (o mesmo `--color-signal` do tema). */
const BRAND: Rgba = [0x6a, 0x5a, 0xf9, 255];

/**
 * O desenho da marca na grade de 24 do brand/mark.svg: uma tela com o canto de
 * baixo à direita aberto e um cursor saindo por ele — compartilhar a tela e
 * controlar a de outra pessoa. `scale` é a fração do quadrado que o desenho
 * ocupa.
 */
function markGlyph(scale: number, color: Rgba): Layer[] {
  const k = scale / 24;
  const o = (1 - scale) / 2;
  const p = (n: number) => o + n * k;
  const w = 2.2 * k;
  // Moldura: contorno do retângulo, sem o canto de baixo à direita.
  const frame = stroke(roundRect(p(12), p(10.25), 10 * k, 7.25 * k, 3.5 * k), w);
  const capA = circle(p(10), p(17.5), w / 2);
  const capB = circle(p(22), p(11), w / 2);
  const openFrame: Sdf = (x, y) => {
    const f = x > p(10) && y > p(11) ? Infinity : frame(x, y);
    return Math.min(f, capA(x, y), capB(x, y));
  };
  const arrow = polygon(
    (
      [
        [13, 9.6],
        [13, 20.8],
        [15.9, 18.1],
        [17.9, 22.4],
        [20.1, 21.4],
        [18.1, 17.1],
        [22.2, 17.1],
      ] as [number, number][]
    ).map(([x, y]) => [p(x), p(y)] as [number, number]),
  );
  return [
    { sdf: openFrame, color },
    { sdf: (x, y) => arrow(x, y) - 0.6 * k, color },
  ];
}

/**
 * O ícone do app: o quadrado violeta da marca com a tela e o cursor em branco.
 * Cor chapada, sem gradiente. Em 16–24 px o desenho cresce um pouco para a
 * moldura não sumir.
 */
export function appIcon(size: number): Uint8Array {
  const tile = roundRect(0.5, 0.5, 0.5, 0.5, 230 / 1024);
  return rasterize(size, [{ sdf: tile, color: BRAND }, ...markGlyph(size <= 24 ? 0.84 : 0.7, WHITE)]);
}

export type Glyph = "mic" | "mic-off" | "cam" | "cam-off" | "leave";

/** Pictogramas brancos para os botões da miniatura da barra de tarefas. */
export function glyph(kind: Glyph, size: number): Uint8Array {
  const layers: Layer[] = [];
  const slash = (): void => {
    layers.push({ sdf: segment(0.15, 0.15, 0.85, 0.85, 0.11), color: WHITE, erase: true });
    layers.push({ sdf: segment(0.15, 0.15, 0.85, 0.85, 0.05), color: WHITE });
  };
  if (kind === "mic" || kind === "mic-off") {
    layers.push({ sdf: roundRect(0.5, 0.36, 0.13, 0.24, 0.13), color: WHITE });
    layers.push({ sdf: lowerArc(0.5, 0.45, 0.25, 0.07), color: WHITE });
    layers.push({ sdf: segment(0.5, 0.72, 0.5, 0.86, 0.035), color: WHITE });
    layers.push({ sdf: segment(0.36, 0.88, 0.64, 0.88, 0.035), color: WHITE });
    if (kind === "mic-off") slash();
  } else if (kind === "cam" || kind === "cam-off") {
    layers.push({ sdf: roundRect(0.4, 0.5, 0.28, 0.2, 0.06), color: WHITE });
    layers.push({
      sdf: (x, y) => Math.max(0.68 - x, Math.abs(y - 0.5) - (x - 0.68) * 0.9 - 0.06, x - 0.92),
      color: WHITE,
    });
    if (kind === "cam-off") slash();
  } else {
    layers.push({ sdf: circle(0.5, 0.5, 0.46), color: ALERT });
    layers.push({ sdf: segment(0.34, 0.34, 0.66, 0.66, 0.06), color: WHITE });
    layers.push({ sdf: segment(0.66, 0.34, 0.34, 0.66, 0.06), color: WHITE });
  }
  return rasterize(size, layers);
}

/** RGBA → BGRA, o formato do `nativeImage.createFromBitmap` no Windows. */
export function rgbaToBgra(rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = rgba[i + 2];
    out[i + 1] = rgba[i + 1];
    out[i + 2] = rgba[i];
    out[i + 3] = rgba[i + 3];
  }
  return out;
}
