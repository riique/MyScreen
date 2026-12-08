import { cn } from "@/lib/utils";

/**
 * A marca (brand/mark.svg): o quadrado violeta com uma tela de canto aberto e
 * um cursor saindo por ele — compartilhar a tela e controlar a de outra
 * pessoa. `live` acende o ponto vermelho de "no ar" no canto, respirando,
 * enquanto você transmite.
 */
export function LogoMark({ className, live = false }: { className?: string; live?: boolean }) {
  return (
    <span className={cn("relative inline-flex size-6 shrink-0", className)}>
      <svg viewBox="0 0 24 24" aria-hidden className="size-full">
        <rect width="24" height="24" rx="5.4" fill="var(--color-brand)" />
        <g transform="translate(3.6 3.6) scale(0.7)" fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10 17.5H5.5A3.5 3.5 0 0 1 2 14V6.5A3.5 3.5 0 0 1 5.5 3h13A3.5 3.5 0 0 1 22 6.5V11" strokeWidth="2.4" />
          <path d="M13 9.6v11.2l2.9-2.7 2 4.3 2.2-1-2-4.3h4.1Z" fill="#fff" strokeWidth="1.2" />
        </g>
      </svg>
      {live ? (
        <span
          aria-hidden
          data-on="true"
          className="live-dot absolute -top-0.5 -right-0.5 !size-2.5 ring-2 ring-sheet"
        />
      ) : null}
    </span>
  );
}

export function Logo({ className, live = false }: { className?: string; live?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LogoMark live={live} />
      <span className="text-[0.9375rem] font-bold tracking-[-0.01em] text-ink">MyScreen</span>
    </span>
  );
}
