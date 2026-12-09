import { BootError } from '@launchwrighthq/kernel/errors';
import { provider } from '@launchwrighthq/kernel/provider';
import { CONFIG } from '@launchwrighthq/kernel/tokens';
import { type UiConfig, uiConfig } from './config.mts';
import type { Theme } from './services/theme.mts';
import { THEME, THEMES } from './tokens.mts';

/**
 * Binds the theme registry (THEMES) at register, so theme providers can add to it. At boot it
 * binds THEME to the theme that config `ui.theme` names, or fails with BootError that names the key.
 */
export const uiProvider = provider({
  name: 'ui',
  requires: ['kernel'],
  config: { section: 'ui', schema: uiConfig },
  register(app) {
    app.instance(THEMES, new Map<string, Theme>());
  },
  boot(app) {
    const cfg = app.get(CONFIG).section<UiConfig>('ui');
    const themes = app.get(THEMES);
    const theme = themes.get(cfg.theme);
    if (theme === undefined) {
      const registered = [...themes.keys()].sort();
      const known = registered.length > 0 ? registered.join(', ') : 'none';
      throw new BootError(
        'ui.theme.unknown',
        `Boot failed in module "ui": key "ui.theme" names theme "${cfg.theme}", which no theme provider registers (registered: ${known}). Add the theme's provider, for example defaultThemeProvider from @launchwrighthq/theme-default.`,
        { context: { module: 'ui', key: 'ui.theme', theme: cfg.theme, registered } },
      );
    }
    app.instance(THEME, theme);
  },
});
