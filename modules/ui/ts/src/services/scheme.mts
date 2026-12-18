// One seed colour and a variant to every Material 3 colour role and every status role, light and
// dark. It has a fixed role list, so a library update cannot add or drop a CSS variable without a
// change here.
import {
  DynamicScheme,
  Hct,
  MaterialDynamicColors,
  SchemeContent,
  SchemeExpressive,
  SchemeFidelity,
  SchemeFruitSalad,
  SchemeMonochrome,
  SchemeNeutral,
  SchemeRainbow,
  SchemeTonalSpot,
  SchemeVibrant,
  TonalPalette,
  argbFromHex,
  hexFromArgb,
  type DynamicColor,
} from '@material/material-color-utilities';
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { camel } from '@launchwrighthq/kernel/text';
import { assertContrast } from './contrast.mts';
import { STATUS_BASES, STATUS_ROLES, STATUS_TONES, type StatusRole, type StatusRoleTone } from './status.mts';

type SchemeClass = new (source: Hct, isDark: boolean, contrastLevel: number) => DynamicScheme;

const SCHEMES = {
  TonalSpot: SchemeTonalSpot,
  Fidelity: SchemeFidelity,
  Content: SchemeContent,
  Vibrant: SchemeVibrant,
  Expressive: SchemeExpressive,
  Neutral: SchemeNeutral,
  Monochrome: SchemeMonochrome,
  Rainbow: SchemeRainbow,
  FruitSalad: SchemeFruitSalad,
} satisfies Record<string, SchemeClass>;

/** The Material 3 scheme variants. Each one maps the seed to the five palettes in its own way. */
export const VARIANTS = Object.keys(SCHEMES) as Variant[];
export type Variant = keyof typeof SCHEMES;

/** Every colour role, as its CSS name. The order is the order of the CSS output. */
export const COLOR_ROLES = [
  'primary',
  'on-primary',
  'primary-container',
  'on-primary-container',
  'inverse-primary',
  'primary-fixed',
  'primary-fixed-dim',
  'on-primary-fixed',
  'on-primary-fixed-variant',
  'secondary',
  'on-secondary',
  'secondary-container',
  'on-secondary-container',
  'secondary-fixed',
  'secondary-fixed-dim',
  'on-secondary-fixed',
  'on-secondary-fixed-variant',
  'tertiary',
  'on-tertiary',
  'tertiary-container',
  'on-tertiary-container',
  'tertiary-fixed',
  'tertiary-fixed-dim',
  'on-tertiary-fixed',
  'on-tertiary-fixed-variant',
  'error',
  'on-error',
  'error-container',
  'on-error-container',
  'background',
  'on-background',
  'surface',
  'on-surface',
  'surface-variant',
  'on-surface-variant',
  'surface-dim',
  'surface-bright',
  'surface-container-lowest',
  'surface-container-low',
  'surface-container',
  'surface-container-high',
  'surface-container-highest',
  'surface-tint',
  'inverse-surface',
  'inverse-on-surface',
  'outline',
  'outline-variant',
  'shadow',
  'scrim',
  ...STATUS_ROLES,
] as const;
export type ColorRole = (typeof COLOR_ROLES)[number];
/** Every colour role as a lowercase `#rrggbb` hex. */
export type ColorRoles = Record<ColorRole, string>;

/**
 * What the colour roles come from. `contrast` runs from 0 (standard) to 1 (highest). Material also
 * has levels below 0, but those fail the WCAG text minimum, so they are refused.
 */
export interface TokenSource {
  seed: string;
  variant: Variant;
  contrast?: number;
  /**
   * `tinted` (the default) keeps the variant's neutral palettes, which carry the seed hue.
   * `grey` gives the surfaces, outlines and text roles chroma 0, and keeps the accent palettes.
   */
  neutral?: Neutral;
}

export const NEUTRALS = ['tinted', 'grey'] as const;
export type Neutral = (typeof NEUTRALS)[number];

/** The colour roles of one seed, light and dark, and the source they came from. */
export interface ThemeTokens {
  source: Required<TokenSource>;
  light: ColorRoles;
  dark: ColorRoles;
}

const HEX = /^#[0-9a-f]{6}$/i;

const isStatusRole = (role: ColorRole): role is StatusRole => (STATUS_ROLES as readonly string[]).includes(role);
const hexOf = (color: DynamicColor, scheme: DynamicScheme): string => hexFromArgb(color.getArgb(scheme));

// The package root does not export the Variant enum, so a TonalSpot scheme names its value.
const TONAL_SPOT = new SchemeTonalSpot(Hct.fromInt(argbFromHex('#000000')), false, 0).variant;

/**
 * The four roles of a status tone. Its base colour takes the primary slot of a TonalSpot scheme
 * with the theme's neutral palettes, mode and contrast level, so the primary tones and contrast
 * curves apply against the theme's own surfaces. The hue stays fixed: a harmonized red turns
 * toward orange and reads as a warning. TonalSpot, because Monochrome makes primary grey and
 * Fidelity and Content take the container tone from the base colour.
 */
function statusRoles(tone: StatusRoleTone, theme: DynamicScheme, out: ColorRoles): void {
  const base = argbFromHex(STATUS_BASES[tone]);
  const scheme = new DynamicScheme({
    sourceColorArgb: base,
    variant: TONAL_SPOT,
    contrastLevel: theme.contrastLevel,
    isDark: theme.isDark,
    primaryPalette: TonalPalette.fromInt(base),
    secondaryPalette: theme.secondaryPalette,
    tertiaryPalette: theme.tertiaryPalette,
    neutralPalette: theme.neutralPalette,
    neutralVariantPalette: theme.neutralVariantPalette,
  });
  out[tone] = hexOf(MaterialDynamicColors.primary, scheme);
  out[`on-${tone}`] = hexOf(MaterialDynamicColors.onPrimary, scheme);
  out[`${tone}-container`] = hexOf(MaterialDynamicColors.primaryContainer, scheme);
  out[`on-${tone}-container`] = hexOf(MaterialDynamicColors.onPrimaryContainer, scheme);
}

/** `scheme` with both neutral palettes at chroma 0 and the same hue, variant and accent palettes. */
function greyed(scheme: DynamicScheme): DynamicScheme {
  const grey = TonalPalette.fromHueAndChroma(scheme.neutralPalette.hue, 0);
  return new DynamicScheme({
    sourceColorArgb: scheme.sourceColorArgb,
    variant: scheme.variant,
    contrastLevel: scheme.contrastLevel,
    isDark: scheme.isDark,
    primaryPalette: scheme.primaryPalette,
    secondaryPalette: scheme.secondaryPalette,
    tertiaryPalette: scheme.tertiaryPalette,
    neutralPalette: grey,
    neutralVariantPalette: grey,
  });
}

function roles(Scheme: SchemeClass, seed: string, dark: boolean, contrast: number, neutral: Neutral): ColorRoles {
  const base = new Scheme(Hct.fromInt(argbFromHex(seed)), dark, contrast);
  const scheme = neutral === 'grey' ? greyed(base) : base;
  const out = {} as ColorRoles;
  for (const role of COLOR_ROLES) {
    if (!isStatusRole(role)) out[role] = hexOf(MaterialDynamicColors[camel(role) as keyof typeof MaterialDynamicColors] as DynamicColor, scheme);
  }
  for (const tone of STATUS_TONES) statusRoles(tone, scheme, out);
  return out;
}

/**
 * Builds every colour role, light and dark, from one seed colour and a variant. Throws
 * LaunchwrightError `ui.tokens.invalid` for a bad seed, variant or contrast level, and
 * `ui.tokens.contrast` when a role pair fails its WCAG minimum (see CONTRAST_PAIRS).
 */
export function buildTokens(input: TokenSource): ThemeTokens {
  const contrast = input.contrast ?? 0;
  if (typeof input.seed !== 'string' || !HEX.test(input.seed)) {
    throw new LaunchwrightError('ui.tokens.invalid', `seed ${JSON.stringify(input.seed)} is not a #rrggbb hex colour`, {
      context: { seed: input.seed },
    });
  }
  const Scheme: SchemeClass | undefined = Object.hasOwn(SCHEMES, input.variant) ? SCHEMES[input.variant] : undefined;
  if (Scheme === undefined) {
    throw new LaunchwrightError('ui.tokens.invalid', `variant ${JSON.stringify(input.variant)} is not one of ${VARIANTS.join(', ')}`, {
      context: { variant: input.variant },
    });
  }
  if (!Number.isFinite(contrast) || contrast < 0 || contrast > 1) {
    throw new LaunchwrightError('ui.tokens.invalid', `contrast ${contrast} is not a number from 0 to 1`, { context: { contrast } });
  }
  const neutral = input.neutral ?? 'tinted';
  if (!(NEUTRALS as readonly string[]).includes(neutral)) {
    throw new LaunchwrightError('ui.tokens.invalid', `neutral ${JSON.stringify(neutral)} is not one of ${NEUTRALS.join(', ')}`, { context: { neutral } });
  }
  const seed = input.seed.toLowerCase();
  const tokens: ThemeTokens = {
    source: { seed, variant: input.variant, contrast, neutral },
    light: roles(Scheme, seed, false, contrast, neutral),
    dark: roles(Scheme, seed, true, contrast, neutral),
  };
  assertContrast(tokens);
  return tokens;
}

/** Exact `#rrggbb` values for some colour roles, per mode. */
export interface RoleOverrides {
  light?: Partial<ColorRoles>;
  dark?: Partial<ColorRoles>;
}

/**
 * `tokens` with the roles of `roles` set to their exact values, then the contrast check again.
 * Throws LaunchwrightError `ui.tokens.invalid` for an unknown role or a value that is not a
 * `#rrggbb` hex, and `ui.tokens.contrast` when a pair fails after the change.
 */
export function overrideRoles(tokens: ThemeTokens, roles: RoleOverrides): ThemeTokens {
  const apply = (mode: 'light' | 'dark'): ColorRoles => {
    const out = { ...tokens[mode] };
    for (const [role, value] of Object.entries(roles[mode] ?? {})) {
      if (!(COLOR_ROLES as readonly string[]).includes(role)) {
        throw new LaunchwrightError('ui.tokens.invalid', `role ${JSON.stringify(role)} is not a colour role`, { context: { role, mode } });
      }
      if (typeof value !== 'string' || !HEX.test(value)) {
        throw new LaunchwrightError('ui.tokens.invalid', `role ${role} (${mode}) value ${JSON.stringify(value)} is not a #rrggbb hex colour`, { context: { role, mode } });
      }
      out[role as ColorRole] = value.toLowerCase();
    }
    return out;
  };
  const next: ThemeTokens = { source: tokens.source, light: apply('light'), dark: apply('dark') };
  assertContrast(next);
  return next;
}
