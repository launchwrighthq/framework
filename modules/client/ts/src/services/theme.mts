// The theme tokens of `ui` for client code with no CSS: the Telegram chrome colours and a plain
// object per mode for a React Native theme, from one token source.
import { camel } from '@launchwrighthq/kernel/text';
import type { ThemeTokens } from '@launchwrighthq/ui';
import type { ChromeColors } from './telegram.mts';

/** The colour roles of each mode with camelCase keys, for a React Native `StyleSheet`. */
export function nativeTheme(tokens: Pick<ThemeTokens, 'light' | 'dark'>): { light: Record<string, string>; dark: Record<string, string> } {
  const mode = (roles: Readonly<Record<string, string>>): Record<string, string> =>
    Object.fromEntries(Object.entries(roles).map(([role, hex]) => [camel(role), hex]));
  return { light: mode(tokens.light), dark: mode(tokens.dark) };
}

/** The Telegram header and background colours of each mode: the `surface` and `background` roles. */
export function chromeColors(tokens: Pick<ThemeTokens, 'light' | 'dark'>): ChromeColors {
  return {
    light: { header: tokens.light.surface, background: tokens.light.background },
    dark: { header: tokens.dark.surface, background: tokens.dark.background },
  };
}
