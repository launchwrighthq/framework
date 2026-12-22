import { DB } from '@launchwrighthq/db';
import { type App, BootError, CLOCK, CONFIG, type Container, EVENTS, LOGGER, provider } from '@launchwrighthq/kernel';
import { schedule } from '@launchwrighthq/queue';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { SEALED_BOX } from '@launchwrighthq/secrets';
import { type UserbotsConfig, userbotsConfig } from './config.mts';
import { sweepJob } from './jobs/sweep.job.mts';
import { userbotsPermissions } from './permissions.mts';
import { UserbotAccounts } from './services/accounts.mts';
import type { UserbotsDeps } from './services/deps.mts';
import { Exits, proxyPeer } from './services/exits.mts';
import { Userbots } from './services/pool.mts';
import { UserbotSignIn } from './services/sign-in.mts';
import { USERBOT_ACCOUNTS, USERBOT_SIGN_IN, USERBOTS, USERBOTS_EXITS, USERBOTS_TRANSPORT } from './tokens.mts';

const SWEEP_CRON = '0 * * * *';

/** The schedule release of each app, called at the shutdown of that app. */
const releases = new WeakMap<App, () => void>();

const cfgOf = (app: App): UserbotsConfig => app.get(CONFIG).section<UserbotsConfig>('userbots');

function depsOf(c: Container, settings: UserbotsConfig): UserbotsDeps {
  return {
    db: () => c.get(DB),
    box: () => c.get(SEALED_BOX),
    settings,
    transport: () => c.get(USERBOTS_TRANSPORT),
    exits: () => c.get(USERBOTS_EXITS),
    events: c.get(EVENTS),
    clock: c.get(CLOCK),
    ...(c.has(LOGGER) ? { log: c.get(LOGGER) } : {}),
  };
}

const refusal = (code: string, key: string, reason: string): BootError =>
  new BootError(code, `Boot failed in module "userbots": key "${key}" ${reason}. Check launchwright.config.ts.`, { context: { module: 'userbots', key } });

/**
 * Binds `USERBOTS`, `USERBOT_ACCOUNTS` and `USERBOT_SIGN_IN`, and schedules job `userbots.sweep`.
 * Boot fails when a Telegram app is set and config `secrets.sealed` is not, and when config
 * `userbots.proxy` is on without the `proxy` module.
 */
export const userbotsProvider = provider({
  name: 'userbots',
  requires: ['kernel', 'db', 'secrets', 'queue', 'rbac'],
  config: { section: 'userbots', schema: userbotsConfig },
  register(app) {
    const cfg = cfgOf(app);
    app.get(PERMISSIONS).register(userbotsPermissions);
    app.singleton(USERBOTS_TRANSPORT, () => ({}));
    app.singleton(USERBOTS_EXITS, () => new Exits('off', undefined));
    app.singleton(USERBOTS, (c) => new Userbots(depsOf(c, cfg)));
    app.singleton(USERBOT_ACCOUNTS, (c) => new UserbotAccounts(depsOf(c, cfg)));
    app.singleton(USERBOT_SIGN_IN, (c) => new UserbotSignIn(depsOf(c, cfg)));
  },
  async boot(app) {
    const cfg = cfgOf(app);
    const { sealed } = app.get(CONFIG).section<{ sealed?: unknown }>('secrets');
    if (Object.keys(cfg.apps).length > 0 && sealed === undefined) throw refusal('userbots.boot.sealed', 'secrets.sealed', 'is not set, and a session is stored sealed only');
    if (cfg.proxy !== 'off') {
      const peer = await proxyPeer();
      if (peer === undefined || !app.has(peer.PROXY)) throw refusal('userbots.boot.proxy', 'userbots.proxy', `is "${cfg.proxy}", and the proxy module is not in the app`);
      app.singleton(USERBOTS_EXITS, (c) => new Exits(cfg.proxy, c.get(peer.PROXY)));
    }
    releases.set(app, schedule('userbots.sweep', SWEEP_CRON, sweepJob));
  },
  shutdown(app) {
    releases.get(app)?.();
    releases.delete(app);
  },
});
