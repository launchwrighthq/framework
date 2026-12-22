// The sidebar colours of a theme: the default with the values of the theme over it, checked, and
// written as `--lw-sidebar-*` variables. The console sidebar reads them.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { contrastRatio, MIN_RATIO } from './contrast.mts';
import { SIDEBAR_COLORS, SIDEBAR_ROLES, type SidebarColors, type SidebarRole } from './sidebar-colors.mts';

/** The sidebar colours of a theme, light and dark. */
export interface SidebarTokens {
  readonly light: SidebarColors;
  readonly dark: SidebarColors;
}

/** The sidebar roles that a theme sets, per mode. */
export interface SidebarOverrides {
  light?: Partial<SidebarColors>;
  dark?: Partial<SidebarColors>;
}

/** The text and ground pairs that the sidebar draws. */
const TEXT_PAIRS: ReadonlyArray<readonly [SidebarRole, SidebarRole]> = [
  ['foreground', 'background'],
  ['strong', 'background'],
  ['strong', 'hover'],
  ['muted', 'background'],
  ['accent', 'active'],
];

const HEX = /^#[0-9a-f]{6}$/i;

function checkValue(mode: string, role: string, value: unknown): string {
  if (!(SIDEBAR_ROLES as readonly string[]).includes(role)) {
    throw new LaunchwrightError('ui.tokens.invalid', `sidebar role ${JSON.stringify(role)} is not one of ${SIDEBAR_ROLES.join(', ')}`, { context: { role, mode } });
  }
  if (typeof value !== 'string' || value.trim() === '' || /[;{}\n\r]/.test(value)) {
    throw new LaunchwrightError('ui.tokens.invalid', `sidebar role ${role} (${mode}) value ${JSON.stringify(value)} is not one CSS colour`, { context: { role, mode } });
  }
  return value.trim();
}

/** The contrast check reads hex pairs only: the value of an expression is known in the browser. */
function checkPairs(mode: string, colors: SidebarColors): void {
  for (const [fg, bg] of TEXT_PAIRS) {
    if (!HEX.test(colors[fg]) || !HEX.test(colors[bg])) continue;
    const ratio = contrastRatio(colors[fg], colors[bg]);
    if (ratio >= MIN_RATIO.text) continue;
    throw new LaunchwrightError('ui.tokens.contrast', `sidebar ${fg} on ${bg} (${mode}) is ${ratio.toFixed(2)}:1, below ${MIN_RATIO.text}:1`, { context: { fg, bg, mode } });
  }
}

/**
 * The default sidebar colours with those of `overrides` over them. Throws `ui.tokens.invalid` for an
 * unknown role or a value that is not one CSS colour, and `ui.tokens.contrast` when a text pair of
 * two hex values is below the WCAG text minimum.
 */
export function sidebarTokens(overrides: SidebarOverrides = {}): SidebarTokens {
  const build = (mode: 'light' | 'dark'): SidebarColors => {
    const own = Object.fromEntries(Object.entries(overrides[mode] ?? {}).map(([role, value]) => [role, checkValue(mode, role, value)]));
    const colors: SidebarColors = { ...SIDEBAR_COLORS, ...own };
    checkPairs(mode, colors);
    return colors;
  };
  return { light: build('light'), dark: build('dark') };
}

/** One `--lw-sidebar-<role>` declaration per role. A role with two values follows `color-scheme`. */
export function sidebarLines(tokens: SidebarTokens): string[] {
  return SIDEBAR_ROLES.map((role) => {
    const light = tokens.light[role];
    const dark = tokens.dark[role];
    return `--lw-sidebar-${role}: ${light === dark ? light : `light-dark(${light}, ${dark})`};`;
  });
}
