// The variables of a theme that hold no colour and no shape: motion, stack order, touch size, safe
// areas and the type scale. A client app and the kit read the same ones.

export interface ClientScale {
  /** CSS times of a transition. Each is 0 under `prefers-reduced-motion: reduce`. */
  motion: { fast: string; base: string; slow: string };
  /** Timing functions: `both` for a change in place, `out` for a part that comes in. */
  ease: { both: string; out: string };
  /** The stack order of the fixed layers. */
  layer: { nav: number; sheet: number; toast: number };
  /** The smallest side of a touch target. */
  hit: string;
  /** The type scale. */
  text: { xs: string; sm: string; md: string; lg: string; xl: string; display: string };
}

export const DEFAULT_CLIENT_SCALE: ClientScale = {
  motion: { fast: '120ms', base: '200ms', slow: '320ms' },
  ease: { both: 'cubic-bezier(0.2, 0, 0, 1)', out: 'cubic-bezier(0, 0, 0, 1)' },
  layer: { nav: 40, sheet: 50, toast: 60 },
  hit: '44px',
  text: { xs: '11px', sm: '12px', md: '14px', lg: '18px', xl: '24px', display: 'clamp(28px, 8vw, 40px)' },
};

/** The declarations of the client variables, one per line. */
export function clientLines({ motion, ease, layer, hit, text }: ClientScale): string[] {
  return [
    `--lw-motion-fast: ${motion.fast};`,
    `--lw-motion: ${motion.base};`,
    `--lw-motion-slow: ${motion.slow};`,
    `--lw-ease: ${ease.both};`,
    `--lw-ease-out: ${ease.out};`,
    ...Object.entries(layer).map(([name, order]) => `--lw-layer-${name}: ${order};`),
    `--lw-hit: ${hit};`,
    '--lw-inset-top: env(safe-area-inset-top, 0px);',
    '--lw-inset-bottom: env(safe-area-inset-bottom, 0px);',
    ...Object.entries(text).map(([name, size]) => `--lw-text-${name}: ${size};`),
  ];
}

/** The block that takes the motion out. It comes after the declarations. */
export const STILL_BLOCK = `@media (prefers-reduced-motion: reduce) {
  :root { --lw-motion-fast: 0ms; --lw-motion: 0ms; --lw-motion-slow: 0ms; }
}
`;
