// The data palette of every theme: eight series colours for charts, one set per mode, as
// `--lw-data-1` to `--lw-data-8`. The first is the primary of the theme, so a chart with one series
// wears the brand colour. The others come from a fixed hue order that keeps neighbours apart for
// colour-blind readers. Each fixed hue keeps 3:1 contrast on the light (#ffffff, #f9f9f9) and dark
// (#0e0e0e, #131313) surfaces, and the contrast check of the theme covers the primary.

/** The eight fixed hues. A theme takes seven of them, without the one nearest its primary. */
export const DATA_HUES: Readonly<Record<'light' | 'dark', readonly string[]>> = {
  light: ['#2370cd', '#d2580f', '#00866b', '#9a6b00', '#c93d80', '#1f8a2e', '#6a4ce2', '#d42e30'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
};

/** The least hue distance in degrees between the primary and the second series colour. */
const APART = 90;

/** The HSL hue of a `#rrggbb` colour in degrees. A grey gives 0. */
function hueOf(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b);
  if (span === 0) return 0;
  const sector = max === r ? (g - b) / span : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return (sector * 60 + 360) % 360;
}

function hueDistance(a: string, b: string): number {
  const d = Math.abs(hueOf(a) - hueOf(b));
  return Math.min(d, 360 - d);
}

/**
 * The seven colours that follow the primary, without the hue nearest to it. The first one is
 * clearly apart from the primary. `primary` is the light primary in both modes, so a series keeps
 * its hue when the mode changes.
 */
export function dataPalette(mode: 'light' | 'dark', primary: string): string[] {
  const far = DATA_HUES.light.map((hue) => hueDistance(hue, primary));
  const nearest = far.indexOf(Math.min(...far));
  const start = far.findIndex((d) => d >= APART);
  const order = far.map((_, i) => (start + i) % far.length).filter((i) => i !== nearest);
  return order.map((i) => DATA_HUES[mode][i] as string);
}

/** The `--lw-data-N` declarations of one mode, one per line with `indent`. */
export function dataLines(mode: 'light' | 'dark', primary: string, indent: string): string {
  return ['var(--lw-color-primary)', ...dataPalette(mode, primary)].map((color, i) => `${indent}--lw-data-${i + 1}: ${color};`).join('\n');
}
