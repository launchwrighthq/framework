import { token } from '@launchwrighthq/kernel/tokens';
import type { Theme } from './services/theme.mts';

/** Every theme that a theme provider registered, by name. */
export const THEMES = token<Map<string, Theme>>('ui.themes');

/** The active theme: the one that config `ui.theme` names. */
export const THEME = token<Theme>('ui.theme');
