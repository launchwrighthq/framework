// The WCAG 2.2 contrast check of the colour roles. A text pair needs 4.5:1 (success criterion
// 1.4.3), a non-text pair such as a field border needs 3:1 (1.4.11).
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import type { ColorRole, ColorRoles, ThemeTokens } from './scheme.mts';
import { STATUS_TONES } from './status.mts';

export type ContrastKind = 'text' | 'non-text';

/** One foreground role on one background role. */
export interface ContrastPair {
  fg: ColorRole;
  bg: ColorRole;
  kind: ContrastKind;
}

/** The WCAG minimum ratio for each kind of pair. */
export const MIN_RATIO: Record<ContrastKind, number> = { text: 4.5, 'non-text': 3 };

const text = (fg: ColorRole, bg: ColorRole): ContrastPair => ({ fg, bg, kind: 'text' });

/** The role pairs that the kits draw: the check runs on each, light and dark. */
export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  text('on-primary', 'primary'),
  text('on-primary-container', 'primary-container'),
  text('on-secondary', 'secondary'),
  text('on-secondary-container', 'secondary-container'),
  text('on-tertiary', 'tertiary'),
  text('on-tertiary-container', 'tertiary-container'),
  text('on-error', 'error'),
  text('on-error-container', 'error-container'),
  text('on-primary-fixed', 'primary-fixed'),
  text('on-secondary-fixed', 'secondary-fixed'),
  text('on-tertiary-fixed', 'tertiary-fixed'),
  text('on-background', 'background'),
  text('on-surface', 'surface'),
  text('on-surface', 'surface-container-lowest'),
  text('on-surface', 'surface-container-low'),
  text('on-surface', 'surface-container'),
  text('on-surface', 'surface-container-high'),
  text('on-surface', 'surface-container-highest'),
  text('on-surface-variant', 'surface'),
  text('on-surface-variant', 'surface-container'),
  text('inverse-on-surface', 'inverse-surface'),
  text('primary', 'surface'),
  text('error', 'surface'),
  { fg: 'outline', bg: 'surface', kind: 'non-text' },
  ...STATUS_TONES.flatMap((tone) => [
    text(`on-${tone}`, tone),
    text(`on-${tone}-container`, `${tone}-container`),
    text(tone, 'surface'),
    text(tone, 'surface-container-low'),
  ]),
];

function luminance(hex: string): number {
  const channel = (offset: number): number => {
    const c = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** The WCAG contrast ratio of two `#rrggbb` colours, from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** A pair that fails its minimum. */
export interface ContrastFinding extends ContrastPair {
  mode: 'light' | 'dark';
  ratio: number;
  min: number;
}

/** Every pair of CONTRAST_PAIRS below its WCAG minimum, in light and in dark. Empty when all pass. */
export function checkContrast(tokens: Pick<ThemeTokens, 'light' | 'dark'>): ContrastFinding[] {
  const findings: ContrastFinding[] = [];
  for (const mode of ['light', 'dark'] as const) {
    const roles: ColorRoles = tokens[mode];
    for (const pair of CONTRAST_PAIRS) {
      const ratio = contrastRatio(roles[pair.fg], roles[pair.bg]);
      const min = MIN_RATIO[pair.kind];
      if (ratio < min) findings.push({ ...pair, mode, ratio, min });
    }
  }
  return findings;
}

/** Throws LaunchwrightError `ui.tokens.contrast` that names each failing pair, its mode and its ratio. */
export function assertContrast(tokens: Pick<ThemeTokens, 'light' | 'dark'> & { source?: ThemeTokens['source'] }): void {
  const findings = checkContrast(tokens);
  if (findings.length === 0) return;
  const list = findings.map((f) => `${f.fg} on ${f.bg} (${f.mode}) is ${f.ratio.toFixed(2)}:1, needs ${f.min}:1`).join('; ');
  throw new LaunchwrightError('ui.tokens.contrast', `colour roles fail the WCAG contrast check: ${list}`, {
    context: { source: tokens.source, findings },
  });
}
