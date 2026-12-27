import ddlcChibiMonika from "@/assets/themes/ddlc-chibi-monika.webp";
import ddlcChibiNatsuki from "@/assets/themes/ddlc-chibi-natsuki.webp";
import ddlcChibiSayori from "@/assets/themes/ddlc-chibi-sayori.webp";
import ddlcChibiYuri from "@/assets/themes/ddlc-chibi-yuri.webp";
import ddlcMonika from "@/assets/themes/ddlc-monika.webp";
import ddlcNatsuki from "@/assets/themes/ddlc-natsuki.webp";
import ddlcSayori from "@/assets/themes/ddlc-sayori.webp";
import ddlcYuri from "@/assets/themes/ddlc-yuri.webp";
import omoriAubrey from "@/assets/themes/omori-aubrey.webp";
import omoriBasil from "@/assets/themes/omori-basil.webp";
import omoriHero from "@/assets/themes/omori-hero.webp";
import omoriKel from "@/assets/themes/omori-kel.webp";
import omoriMari from "@/assets/themes/omori-mari.webp";
import omoriWhitespace from "@/assets/themes/omori-whitespace.webp";

/**
 * Ilustrações empacotadas offline para as peles Doki Doki Literature Club e
 * Omori. Carregadas sob demanda quando o respectivo tema fica ativo.
 */
export const DDLC_ART = {
  monika: ddlcMonika,
  sayori: ddlcSayori,
  natsuki: ddlcNatsuki,
  yuri: ddlcYuri,
  chibis: [ddlcChibiSayori, ddlcChibiNatsuki, ddlcChibiYuri, ddlcChibiMonika] as const,
} as const;

export const OMORI_ART = {
  whitespace: omoriWhitespace,
  aubrey: omoriAubrey,
  kel: omoriKel,
  hero: omoriHero,
  basil: omoriBasil,
  mari: omoriMari,
} as const;

const imageCache = new Map<string, HTMLImageElement>();

/**
 * Devolve uma `HTMLImageElement` em cache para uso em canvas. Chama `onLoad`
 * assim que a imagem estiver decodificada (importante no modo parado / mobile).
 */
export function loadThemeImage(src: string, onLoad?: () => void): HTMLImageElement {
  let img = imageCache.get(src);
  if (!img) {
    img = new Image();
    img.decoding = "async";
    img.src = src;
    imageCache.set(src, img);
  }
  if (onLoad) {
    if (img.complete && img.naturalWidth > 0) queueMicrotask(onLoad);
    else img.addEventListener("load", onLoad, { once: true });
  }
  return img;
}
