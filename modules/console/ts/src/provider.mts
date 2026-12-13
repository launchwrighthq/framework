import { DB } from '@launchwrighthq/db';
import { HTTP_MIDDLEWARE } from '@launchwrighthq/http';
import { CLOCK, CONFIG, provider } from '@launchwrighthq/kernel';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { type ConsoleConfig, consoleConfig } from './config.mts';
import { CONSOLE_PERMISSION_SETS } from './permissions.mts';
import { ConsoleKinds } from './services/console-kinds.mts';
import { consoleHostGate } from './services/host-gate.mts';
import { PreferenceStore } from './services/preferences.mts';
import { CONSOLE_KINDS, CONSOLE_PREFERENCES } from './tokens.mts';

/**
 * Validates config section `console`, registers the `console.*` leaves and binds
 * `CONSOLE_PREFERENCES` and `CONSOLE_KINDS`. It adds the host rule of the console kinds to
 * `HTTP_MIDDLEWARE`. The console routes come from `consoleRoutes(app)` after boot.
 */
export const consoleProvider = provider({
  name: 'console',
  requires: ['kernel', 'db', 'http', 'rbac', 'audit', 'config', 'api'],
  config: { section: 'console', schema: consoleConfig },
  register(app) {
    const cfg = app.get(CONFIG).section<ConsoleConfig>('console');
    for (const set of CONSOLE_PERMISSION_SETS) app.get(PERMISSIONS).register(set);
    app.singleton(CONSOLE_PREFERENCES, (c) => new PreferenceStore(c.get(DB), cfg.preferences.maxBytes, c.get(CLOCK)));
    const kinds = new ConsoleKinds(cfg.host);
    app.instance(CONSOLE_KINDS, kinds);
    app.instance(HTTP_MIDDLEWARE, [...(app.has(HTTP_MIDDLEWARE) ? app.get(HTTP_MIDDLEWARE) : []), consoleHostGate(kinds)]);
  },
});
