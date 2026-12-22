// The brand of an og template: the name, the seed colour, the logos and the fonts. The shape is the
// part of `brand.json` that a card needs, so a `brand.json` of the `brand` or `tenancy` module
// passes as it is. Unknown keys are dropped, so they do not change the image hash.
import { LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import { pascal } from '@launchwrighthq/kernel/text';
import { type ColorRoles, type Variant } from '@launchwrighthq/ui';
import { buildTokens, VARIANTS } from '@launchwrighthq/ui/theme';
import { refuseExternalImages } from '../../drivers/raster/contract.mts';
import type { FontSpec } from '../fonts.mts';

const HEX = /^#[0-9a-fA-F]{6}$/;

/** `tonal-spot` and `TonalSpot` name the same Material 3 variant. */
export function variantOf(name: string): Variant {
  const joined = pascal(name);
  const found = VARIANTS.find((v) => v === name || v === joined || v.toLowerCase() === name.toLowerCase());
  if (found === undefined) {
    throw new LaunchwrightError('renderer.og.brand', `Brand colour variant "${name}" is not one of ${VARIANTS.join(', ')}`, { context: { variant: name } });
  }
  return found;
}

const DATA_SVG = /data:image\/svg\+xml(;base64)?,([^"')\s]*)/gi;

/**
 * Throws `renderer.svg.dtd` or `renderer.svg.external_image` when an SVG, or an SVG that it embeds
 * as a `data:` URI, has a DTD or names an image outside itself. resvg would read such a file.
 */
export function assertSafeSvg(svg: string, depth = 0): void {
  if (depth > 4) throw new LaunchwrightError('renderer.svg.external_image', 'An SVG embeds SVG images more than 4 levels deep');
  refuseExternalImages(svg);
  for (const m of svg.matchAll(DATA_SVG)) {
    const body = m[2] ?? '';
    const inner = m[1] === undefined ? decodeURIComponent(body) : Buffer.from(body, 'base64').toString('utf8');
    assertSafeSvg(inner, depth + 1);
  }
}

/** An SVG document as text: one root `<svg>`, no DTD, no image outside itself. */
export const svgText = z
  .string()
  .max(200_000)
  .refine((s) => /^\s*(<\?xml[^>]*\?>\s*)?<svg[\s>]/.test(s), 'must be an SVG document that starts with <svg')
  .superRefine((s, ctx) => {
    try {
      assertSafeSvg(s);
    } catch (err) {
      ctx.addIssue({ code: 'custom', message: messageOf(err) });
    }
  });

/** The brand of a card. A `brand.json` passes as it is; the other keys are dropped. */
export const ogBrandSchema = z.object({
  name: z.string().min(1).max(64),
  colors: z.object({
    seed: z.string().regex(HEX, 'must be a #rrggbb colour'),
    variant: z
      .string()
      .default('tonal-spot')
      .refine((v) => VARIANTS.some((x) => x === v || x.toLowerCase() === v.replaceAll(/[-_\s]/g, '').toLowerCase()), {
        message: `must be one of ${VARIANTS.join(', ')} (or the kebab-case name, for example tonal-spot)`,
      }),
  }),
  /** SVG text of each logo. `light` sits on a light background, `dark` on a dark one, `mark` is the square symbol. */
  logo: z.object({ light: svgText.optional(), dark: svgText.optional(), mark: svgText.optional() }).optional(),
  /** The brand faces. Register them with `brandFontSpecs()`; a template names them before the built-in font. */
  fonts: z.array(z.object({ family: z.string().min(1).max(64), path: z.string().min(1) })).max(4).optional(),
});
export type OgBrand = z.output<typeof ogBrandSchema>;
export type OgBrandInput = z.input<typeof ogBrandSchema>;

/** The brand of a card that names none: a neutral indigo. */
export const DEFAULT_BRAND: OgBrand = { name: 'Launchwright', colors: { seed: '#4f46e5', variant: 'tonal-spot' } };

/** The light or dark scheme of a card. */
export type OgMode = 'light' | 'dark';

/** The colours of a card, from the Material 3 roles of the brand seed. */
export interface OgPalette {
  readonly mode: OgMode;
  /** The canvas. */
  readonly bg: string;
  /** A card or a panel on the canvas. */
  readonly surface: string;
  /** A raised card. */
  readonly surfaceHigh: string;
  /** The text on `bg` and `surface`. */
  readonly text: string;
  /** The second text: meta lines, labels. */
  readonly muted: string;
  /** Rules and borders. */
  readonly line: string;
  readonly primary: string;
  readonly onPrimary: string;
  readonly primaryContainer: string;
  readonly onPrimaryContainer: string;
  readonly secondaryContainer: string;
  readonly onSecondaryContainer: string;
  readonly tertiary: string;
  readonly tertiaryContainer: string;
  readonly onTertiaryContainer: string;
  readonly error: string;
  readonly errorContainer: string;
  readonly onErrorContainer: string;
}

const TOKENS = new Map<string, { light: ColorRoles; dark: ColorRoles }>();

/** The palette of a brand in a mode. The Material roles pass the `ui` contrast check (WCAG 4.5:1 for text). */
export function ogPalette(brand: OgBrand, mode: OgMode): OgPalette {
  const variant = variantOf(brand.colors.variant);
  const key = `${brand.colors.seed.toLowerCase()}|${variant}`;
  let tokens = TOKENS.get(key);
  if (tokens === undefined) {
    tokens = buildTokens({ seed: brand.colors.seed.toLowerCase(), variant });
    TOKENS.set(key, tokens);
  }
  const r = tokens[mode];
  return {
    mode,
    bg: r.surface,
    surface: r['surface-container'],
    surfaceHigh: r['surface-container-high'],
    text: r['on-surface'],
    muted: r['on-surface-variant'],
    line: r['outline-variant'],
    primary: r.primary,
    onPrimary: r['on-primary'],
    primaryContainer: r['primary-container'],
    onPrimaryContainer: r['on-primary-container'],
    secondaryContainer: r['secondary-container'],
    onSecondaryContainer: r['on-secondary-container'],
    tertiary: r.tertiary,
    tertiaryContainer: r['tertiary-container'],
    onTertiaryContainer: r['on-tertiary-container'],
    error: r.error,
    errorContainer: r['error-container'],
    onErrorContainer: r['on-error-container'],
  };
}

/** The font specs of the brand faces, for `renderer.fonts.register()`. They draw Latin unless `scripts` says more. */
export function brandFontSpecs(brand: Pick<OgBrand, 'fonts'>, scripts: readonly string[] = ['latin']): FontSpec[] {
  return (brand.fonts ?? []).map((f) => ({ family: f.family, path: f.path, scripts }));
}
