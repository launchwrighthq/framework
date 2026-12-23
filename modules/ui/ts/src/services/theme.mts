// The theme plugin API: a theme is tokens from one seed, a component override map and
// the email and og layouts. A theme package exports defineTheme() and themeProvider() of it.
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel/errors';
import { provider, type Provider } from '@launchwrighthq/kernel/provider';
import { THEMES } from '../tokens.mts';
import type { ThemeAliases } from './aliases.mts';
import type { ComponentOverrides } from './classes.mts';
import { cssHeader, mergeScale, renderCss, type Scale, type ScaleInput, tailwindTheme } from './css.mts';
import { KIT_LAYER, layeredCss } from './css-layers.mts';
import { KIT_CSS } from './kit-css.mts';
import { buildTokens, overrideRoles, type Neutral, type RoleOverrides, type ThemeTokens, type Variant } from './scheme.mts';
import { type SidebarOverrides, type SidebarTokens, sidebarTokens } from './sidebar.mts';

/** The email layout that the `mail` module reads: light colours, since most clients show light. */
export interface MailLayout {
  width: number;
  background: string;
  surface: string;
  text: string;
  muted: string;
  border: string;
  accent: string;
  onAccent: string;
  link: string;
  fontFamily: string;
  radius: string;
}

/** The og card base that the `renderer` module reads. */
export interface OgLayout {
  width: number;
  height: number;
  padding: number;
  background: string;
  foreground: string;
  muted: string;
  accent: string;
  onAccent: string;
  fontFamily: string;
}

export interface ThemeInput {
  /** The theme id that config `ui.theme` names: lower case, digits and `-`. */
  name: string;
  seed: string;
  variant: Variant;
  /** 0 (standard) to 1 (highest). */
  contrast?: number;
  /** `grey` gives the surfaces chroma 0 and keeps the seed in the accent roles. Default `tinted`. */
  neutral?: Neutral;
  /** Exact values for some colour roles, over the roles from the seed, such as a brand `primary`. The contrast check runs on the result. */
  roles?: RoleOverrides;
  /** Some colours of the app sidebar, over the dark default of both modes. */
  sidebar?: SidebarOverrides;
  /** Radii, fonts, motion, stack order, touch size and type sizes, each over its default. */
  scale?: ScaleInput;
  /** Names of the product for the kit variables, such as `{ '--bg': '--lw-color-surface' }`. `aliases` in the `theme.json` of the package adds to them. */
  aliases?: ThemeAliases;
  /** Stylesheets that load the fonts of `scale.font`, such as `@fontsource-variable/inter`. Each becomes one `@import` at the top of the theme CSS. */
  fontImports?: readonly string[];
  components?: ComponentOverrides;
  mail?: Partial<MailLayout>;
  og?: Partial<OgLayout>;
}

export interface Theme {
  readonly name: string;
  readonly tokens: ThemeTokens;
  readonly scale: Scale;
  readonly fontImports: readonly string[];
  /** Absent in a theme object that `defineTheme` did not build: the default colours. */
  readonly sidebar?: SidebarTokens;
  readonly aliases?: ThemeAliases;
  readonly components: ComponentOverrides;
  readonly mail: MailLayout;
  readonly og: OgLayout;
}

const NAME = /^[a-z][a-z0-9-]*$/;

/**
 * Builds a theme: the colour roles from `seed` and `variant` (with the contrast check), the scale,
 * and the mail and og layouts from the light roles, each overridable. Throws LaunchwrightError
 * `ui.theme.invalid` for a bad name, and the errors of buildTokens.
 */
export function defineTheme(input: ThemeInput): Theme {
  if (typeof input.name !== 'string' || !NAME.test(input.name)) {
    throw new LaunchwrightError('ui.theme.invalid', `theme name ${JSON.stringify(input.name)} must match ${NAME}`, {
      context: { name: input.name },
    });
  }
  let tokens: ThemeTokens;
  let sidebar: SidebarTokens;
  try {
    tokens = buildTokens({ seed: input.seed, variant: input.variant, contrast: input.contrast ?? 0, neutral: input.neutral ?? 'tinted' });
    if (input.roles !== undefined) tokens = overrideRoles(tokens, input.roles);
    sidebar = sidebarTokens(input.sidebar);
  } catch (cause) {
    const message = messageOf(cause);
    const code = cause instanceof LaunchwrightError ? cause.code : 'ui.theme.invalid';
    throw new LaunchwrightError(code, `theme "${input.name}": ${message}`, { cause, context: { theme: input.name } });
  }
  const scale = mergeScale(input.scale);
  const fontImports = input.fontImports ?? [];
  const badImport = fontImports.find((i) => typeof i !== 'string' || i.trim() === '' || /[\n\r]/.test(i));
  if (badImport !== undefined) {
    throw new LaunchwrightError('ui.theme.invalid', `theme "${input.name}": font import ${JSON.stringify(badImport)} is not a stylesheet name`, {
      context: { theme: input.name },
    });
  }
  const light = tokens.light;
  const mail: MailLayout = {
    width: 600,
    background: light['surface-container'],
    surface: light['surface-container-lowest'],
    text: light['on-surface'],
    muted: light['on-surface-variant'],
    border: light['outline-variant'],
    accent: light.primary,
    onAccent: light['on-primary'],
    link: light.primary,
    fontFamily: scale.font.sans,
    radius: scale.radius.md,
    ...input.mail,
  };
  const og: OgLayout = {
    width: 1200,
    height: 630,
    padding: 64,
    background: light.surface,
    foreground: light['on-surface'],
    muted: light['on-surface-variant'],
    accent: light.primary,
    onAccent: light['on-primary'],
    fontFamily: scale.font.sans,
    ...input.og,
  };
  return Object.freeze({ name: input.name, tokens, scale, fontImports: Object.freeze([...fontImports]), sidebar, aliases: Object.freeze({ ...input.aliases }), components: input.components ?? {}, mail, og });
}

/** True when `value` has the shape that defineTheme returns. */
export function isTheme(value: unknown): value is Theme {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Partial<Theme>;
  return typeof v.name === 'string' && typeof v.tokens === 'object' && typeof v.mail === 'object' && typeof v.og === 'object';
}

/**
 * The files that `lw theme build` writes for a theme. `css` holds the variables. `kit` holds every
 * kit rule in the kit layer, for a page that imports no component. `tailwind` holds the Tailwind map.
 */
export function themeCss(theme: Theme): { css: string; kit: string; tailwind: string } {
  return {
    css: renderCss(theme.tokens, theme.scale, theme.fontImports, theme.sidebar, theme.aliases),
    kit: `${cssHeader(theme.tokens)}\n${layeredCss(KIT_LAYER, KIT_CSS)}`,
    tailwind: tailwindTheme(theme.tokens),
  };
}

/**
 * A provider that adds `theme` to the theme registry of `ui`, so config `ui.theme` can name it.
 * Its name is `theme-<name>`. Two themes with one name fail boot.
 */
export function themeProvider(theme: Theme): Provider {
  return provider({
    name: `theme-${theme.name}`,
    requires: ['ui'],
    register(app) {
      const themes = app.get(THEMES);
      if (themes.has(theme.name)) {
        throw new LaunchwrightError('ui.theme.duplicate', `two providers register theme "${theme.name}"`, { context: { theme: theme.name } });
      }
      themes.set(theme.name, theme);
    },
  });
}
