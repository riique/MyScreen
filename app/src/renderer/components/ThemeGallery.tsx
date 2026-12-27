import { Check, Lock, Monitor } from "lucide-react";
import { THEME_LIST, themeSwatch, THEMES, type ThemeChoice, type ThemeDef, type ThemeId } from "@/lib/themes";
import { DDLC_ART, OMORI_ART } from "@/lib/themeArt";
import { SYSTEM_NAME } from "@/lib/device";
import { cn } from "@/lib/utils";

/**
 * A galeria de temas: cada cartão é uma janelinha do MyScreen pintada com o
 * tema (barra, chão, um cartão, o botão principal e um balão de chat), para a
 * pessoa ver o tema antes de escolher.
 */
export function ThemeGallery({
  value,
  onChange,
  includeSystem = false,
  disabled = false,
  lockedTheme,
}: {
  value: ThemeChoice | null;
  onChange: (value: ThemeChoice) => void;
  /** Mostrar "Seguir o Windows" (ou o Android) (só faz sentido para o próprio app). */
  includeSystem?: boolean;
  disabled?: boolean;
  /** O tema travado por outra pessoa, marcado com cadeado. */
  lockedTheme?: ThemeId;
}) {
  return (
    <div role="radiogroup" aria-label="Tema" className="grid grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] gap-3">
      {THEME_LIST.map((t) => (
        <ThemeCard
          key={t.id}
          theme={t}
          selected={value === t.id}
          locked={lockedTheme === t.id}
          disabled={disabled}
          onSelect={() => onChange(t.id)}
        />
      ))}
      {includeSystem ? (
        <button
          type="button"
          role="radio"
          aria-checked={value === "system"}
          disabled={disabled}
          onClick={() => onChange("system")}
          className={cn(
            "theme-card flex min-h-[9.5rem] flex-col items-center justify-center gap-2 border-2 border-dashed bg-sheet p-3 text-center [border-radius:var(--radius-sheet)] disabled:opacity-50",
            value === "system" ? "border-signal-line" : "border-rule-2 hover:border-rule-3",
          )}
        >
          <Monitor aria-hidden size={22} strokeWidth={1.75} className="text-ink-2" />
          <span className="text-[0.875rem] font-semibold text-ink">Seguir o {SYSTEM_NAME}</span>
          <span className="text-[0.75rem] text-ink-3">Claro ou escuro, como o sistema.</span>
        </button>
      ) : null}
    </div>
  );
}

function ThemeCard({
  theme,
  selected,
  locked,
  disabled,
  onSelect,
}: {
  theme: ThemeDef;
  selected: boolean;
  locked: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      title={theme.tagline}
      className={cn(
        "theme-card group relative flex flex-col overflow-hidden border-2 bg-sheet text-left [border-radius:var(--radius-sheet)] disabled:cursor-not-allowed",
        selected ? "border-signal-line shadow-lift" : "border-rule hover:border-rule-3",
        disabled && !selected && "opacity-55",
      )}
    >
      <ThemePreview id={theme.id} />
      <span className="flex items-start justify-between gap-2 px-3 pt-2.5 pb-3">
        <span className="min-w-0">
          <span className="block truncate text-[0.875rem] font-semibold text-ink">{theme.name}</span>
          <span className="mt-0.5 line-clamp-2 block text-[0.75rem] leading-[1.35] text-ink-3">{theme.tagline}</span>
        </span>
        {locked ? (
          <Lock aria-label="Travado" size={15} strokeWidth={2} className="mt-0.5 shrink-0 text-ink-2" />
        ) : selected ? (
          <span className="mt-0.5 flex size-[1.125rem] shrink-0 items-center justify-center rounded-full bg-signal text-on-signal">
            <Check aria-hidden size={12} strokeWidth={3} />
          </span>
        ) : null}
      </span>
    </button>
  );
}

/** A janelinha pintada com as cores do tema (independente do tema atual). */
export function ThemePreview({ id, className }: { id: ThemeId; className?: string }) {
  const s = themeSwatch(id);
  const def = THEMES[id];
  const radius = id === "omori" ? 0 : id === "doki" ? 7 : id === "shadow" ? 3 : id === "matrix" || id === "cyberpunk" ? 1 : 6;
  const cardShadow =
    id === "omori"
      ? "0 0 0 1.5px #000, 0 0 0 3px #fff, 0 0 0 4px #000"
      : id === "doki"
        ? "inset 0 0 0 1px rgba(255,255,255,0.85), 0 3px 8px -3px rgba(184,50,122,0.32)"
        : "none";
  const cardBorder = id === "omori" ? "none" : id === "doki" ? "1.5px solid #f7a6d0" : `1px solid ${s.rule}`;
  const cardBg = id === "omori" ? "#ffffff" : s.sheet;
  return (
    <span
      aria-hidden
      className={cn("relative block aspect-[16/9] w-full overflow-hidden", className)}
      style={{ background: id === "doki" ? "#ffffff" : (def.backdrop ?? s.paper) }}
    >
      <PreviewOrnament id={id} />
      <span
        className="absolute inset-x-0 top-0 flex h-[14%] items-center gap-1 px-2"
        style={{
          background: id === "omori" ? "#ffffff" : s.bar,
          borderBottom: id === "omori" ? "1.5px solid #000000" : id === "doki" ? "1.5px solid #f4a4ce" : "none",
        }}
      >
        {id === "doki" ? (
          <span className="flex items-center gap-0.5">
            <span className="size-1 rounded-full" style={{ background: "#ff85c0" }} />
            <span className="size-1 rounded-full" style={{ background: "#6ecbff" }} />
            <span className="size-1 rounded-full" style={{ background: "#b380e6" }} />
            <span className="size-1 rounded-full" style={{ background: "#4ec97b" }} />
          </span>
        ) : (
          <span className="size-1.5" style={{ background: s.brand, borderRadius: id === "omori" ? 0 : 9999 }} />
        )}
        <span className="h-1 w-8 rounded-full opacity-60" style={{ background: s.ink }} />
        <span className="ml-auto flex gap-1">
          <span className="h-1 w-1.5 opacity-50" style={{ background: s.ink }} />
          <span className="h-1 w-1.5 opacity-50" style={{ background: s.ink }} />
        </span>
      </span>
      {/* Um cartão de sala. */}
      <span
        className="absolute top-[22%] left-[7%] flex h-[41%] w-[50%] flex-col justify-between p-2"
        style={{ background: cardBg, borderRadius: radius, boxShadow: cardShadow, border: cardBorder }}
      >
        <span className="block h-1.5 w-[70%] rounded-full" style={{ background: id === "doki" ? "#8f1f5e" : s.ink }} />
        <span className="block h-1 w-[45%] rounded-full" style={{ background: s.ink3 }} />
        <span
          className="relative block h-[26%] w-[58%]"
          style={{
            background: id === "vaporwave" ? "linear-gradient(90deg,#ff71ce,#b967ff)" : s.signal,
            borderRadius: radius,
            border: id === "doki" ? "1px solid #ffbde1" : "none",
            boxShadow:
              id === "omori"
                ? "inset 0 0 0 1px #ffffff, 0 0 0 1px #000000"
                : id === "cyberpunk" || id === "shadow" || id === "matrix"
                  ? `0 0 10px -1px ${s.signal}`
                  : "none",
          }}
        >
          {id === "omori" ? (
            <span className="absolute top-1/2 -left-2 h-1.5 w-1.5 -translate-y-1/2 bg-[#d61f2c]" />
          ) : null}
        </span>
      </span>
      {/* Balões de chat. */}
      <span
        className={cn(
          "absolute top-[23%] flex w-[20%] flex-col items-end gap-1.5",
          id === "doki" ? "right-[25%]" : id === "omori" ? "right-[18%]" : "right-[7%] w-[30%]",
        )}
      >
        <span
          className="block h-2.5 w-full"
          style={{
            background: cardBg,
            borderRadius: radius,
            border: id === "omori" ? "1.25px solid #000" : id === "doki" ? "1.25px solid #f7a6d0" : `1px solid ${s.rule}`,
          }}
        />
        <span className="block h-2.5 w-[72%]" style={{ background: s.signal, opacity: 0.9, borderRadius: radius }} />
        <span
          className="block h-2.5 w-[86%]"
          style={{
            background: cardBg,
            borderRadius: radius,
            border: id === "omori" ? "1.25px solid #000" : id === "doki" ? "1.25px solid #f7a6d0" : `1px solid ${s.rule}`,
          }}
        />
      </span>
    </span>
  );
}

/** O enfeite de cada pele, parado, só para a prévia. */
function PreviewOrnament({ id }: { id: ThemeId }) {
  if (id === "cyberpunk") {
    return (
      <svg className="absolute inset-0 size-full" viewBox="0 0 160 90" preserveAspectRatio="none">
        <g stroke="#ff008c" strokeOpacity="0.55" strokeWidth="0.5">
          {[-60, -40, -20, 0, 20, 40, 60].map((x) => (
            <line key={x} x1={80 + x * 0.3} y1="62" x2={80 + x * 2.2} y2="90" />
          ))}
          {[66, 71, 78, 87].map((y) => (
            <line key={y} x1="0" y1={y} x2="160" y2={y} />
          ))}
        </g>
        <line x1="0" y1="62" x2="160" y2="62" stroke="#00f0ff" strokeWidth="0.7" />
        <line x1="96" y1="18" x2="150" y2="18" stroke="#fcee0a" strokeWidth="0.6" />
        <line x1="20" y1="80" x2="60" y2="80" stroke="#00f0ff" strokeWidth="0.6" />
      </svg>
    );
  }
  if (id === "doki") {
    const dots: [number, number][] = [];
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 8; col++) {
        dots.push([col * 22 + (row % 2 ? 11 : 0), 18 + row * 18]);
      }
    }
    return (
      <>
        <svg className="absolute inset-0 size-full" viewBox="0 0 160 90">
          {/* Bolinhas rosas diagonais clássicas do menu do DDLC. */}
          {dots.map(([cx, cy], i) => (
            <circle key={i} cx={cx} cy={cy} r="5.5" fill={i % 2 === 0 ? "#ffe6f3" : "#ffdced"} />
          ))}
        </svg>
        {/* Os chibis + Monika em destaque na prévia do Clube de Literatura. */}
        <img src={DDLC_ART.chibis[0]} alt="" className="pointer-events-none absolute bottom-0 left-[5%] h-[32%] w-auto object-contain" />
        <img src={DDLC_ART.chibis[1]} alt="" className="pointer-events-none absolute bottom-0 left-[22%] h-[32%] w-auto object-contain" />
        <img src={DDLC_ART.chibis[2]} alt="" className="pointer-events-none absolute bottom-0 left-[39%] h-[32%] w-auto object-contain" />
        <img src={DDLC_ART.monika} alt="" className="pointer-events-none absolute right-0 bottom-0 z-10 h-[66%] w-auto object-contain" />
      </>
    );
  }
  if (id === "omori") {
    return (
      <>
        <svg className="absolute inset-0 size-full" viewBox="0 0 160 90" fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* A lâmpada negra pendurada no Espaço Branco. */}
          <line x1="146" y1="12" x2="146" y2="30" stroke="#000000" strokeWidth="1.2" />
          <rect x="143.5" y="30" width="5" height="3" fill="#000000" />
          <path d="M143.5 33c-2.3 1.7-3.6 4.2-3.2 7.1.4 3.2 2.6 5.2 5.7 5.2s5.3-2 5.7-5.2c.4-2.9-.9-5.4-3.2-7.1Z" fill="#000000" />
          <path d="M144.3 38l1.6 3 1.7-2.6-1 3.4 2 .7-2.4.5" stroke="#ffffff" strokeWidth="0.9" />
          {/* Sutil Mão Vermelha na margem inferior esquerda. */}
          <path
            d="M3 90l1.5-5.5 2 3.2 1-5 1.8 4 1.4-4.2 1.2 4.5 1.8-2.6-.4 5.6Z"
            fill="#cc1420"
            fillOpacity="0.88"
          />
        </svg>
        {/* Aubrey, Basil e Omori no cobertor do Espaço Branco na prévia. */}
        <img src={OMORI_ART.aubrey} alt="" className="pointer-events-none absolute bottom-0 left-[12%] h-[31%] w-auto object-contain" />
        <img src={OMORI_ART.basil} alt="" className="pointer-events-none absolute bottom-0 left-[27%] h-[30%] w-auto object-contain" />
        <img src={OMORI_ART.whitespace} alt="" className="pointer-events-none absolute right-[2%] bottom-[1%] z-10 h-[40%] w-auto object-contain" />
      </>
    );
  }
  if (id === "shadow") {
    return (
      <svg className="absolute inset-0 size-full" viewBox="0 0 160 90">
        <line x1="0" y1="82" x2="160" y2="70" stroke="#e0182b" strokeWidth="1.2" strokeOpacity="0.8" />
        <line x1="20" y1="86" x2="160" y2="76" stroke="#ffffff" strokeWidth="0.5" strokeOpacity="0.5" />
        {[
          [30, 60],
          [120, 50],
          [90, 72],
          [148, 30],
        ].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="1" fill="#ff5a2a" />
        ))}
      </svg>
    );
  }
  if (id === "matrix") {
    return (
      <svg className="absolute inset-0 size-full" viewBox="0 0 160 90" fontFamily="monospace" fontSize="6">
        {[8, 22, 70, 100, 150].map((x, i) => (
          <text key={x} x={x} y={20 + i * 11} fill="#00ff66" fillOpacity="0.45" style={{ writingMode: "vertical-rl" }}>
            ｱ1ｶ0ﾂ
          </text>
        ))}
      </svg>
    );
  }
  if (id === "vaporwave") {
    return (
      <svg className="absolute inset-0 size-full" viewBox="0 0 160 90" preserveAspectRatio="none">
        <defs>
          <linearGradient id="vw-sun" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fffb96" />
            <stop offset="1" stopColor="#ff71ce" />
          </linearGradient>
        </defs>
        <circle cx="80" cy="62" r="16" fill="url(#vw-sun)" fillOpacity="0.7" />
        <g stroke="#01cdfe" strokeOpacity="0.6" strokeWidth="0.5">
          <line x1="0" y1="66" x2="160" y2="66" />
          {[-3, -2, -1, 0, 1, 2, 3].map((i) => (
            <line key={i} x1={80 + i * 8} y1="66" x2={80 + i * 40} y2="90" />
          ))}
          {[70, 76, 85].map((y) => (
            <line key={y} x1="0" y1={y} x2="160" y2={y} />
          ))}
        </g>
      </svg>
    );
  }
  return null;
}
