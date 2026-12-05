import { DB } from '@launchwrighthq/db';
import { CLOCK, CONFIG, provider } from '@launchwrighthq/kernel';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { type ConsoleConfig, consoleConfig } from './config.mts';
import { CONSOLE_PERMISSION_SETS } from './permissions.mts';
import { PreferenceStore } from './services/preferences.mts';
import { CONSOLE_PREFERENCES } from './tokens.mts';

/**
 * Validates config section `console`, registers the `console.*` leaves and binds
 * `CONSOLE_PREFERENCES`. The console routes come from `consoleRoutes(app)` after boot.
 */
export const consoleProvider = provider({
  name: 'console',
  requires: ['kernel', 'db', 'http', 'rbac', 'audit', 'config', 'api'],
  config: { section: 'console', schema: consoleConfig },
  register(app) {
    const cfg = app.get(CONFIG).section<ConsoleConfig>('console');
    for (const set of CONSOLE_PERMISSION_SETS) app.get(PERMISSIONS).register(set);
    app.singleton(CONSOLE_PREFERENCES, (c) => new PreferenceStore(c.get(DB), cfg.preferences.maxBytes, c.get(CLOCK)));
  },
});
