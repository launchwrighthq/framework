import { DB } from '@launchwrighthq/db';
import { type App, BootError, CLOCK, CONFIG, type Container, LaunchwrightError, LOGGER, provider } from '@launchwrighthq/kernel';
import { schedule, unschedule } from '@launchwrighthq/queue';
import { SECRETS } from '@launchwrighthq/secrets';
import { OPS_ALERTS, OPS_MONITOR, OPS_STATUS } from '../tokens.mts';
import { type OpsStatusConfig, opsStatusConfig } from './config.mts';
import { statusAppJob } from './jobs/status.job.mts';
import { StatusApp, type StatusAppDeps } from './services/app.mts';
import { DbStatusStore } from './services/store.mts';
import { OPS_STATUS_APP, OPS_STATUS_STORE } from './tokens.mts';

/** The schedule name of the status app. */
export const STATUS_SCHEDULE = 'ops.status_app';

function failure(app: App, key: string, reason: string, cause?: unknown): BootError {
  const envFile = app.config.envFile;
  return new BootError('ops.status.config', `Boot failed in module "opsStatus": key "${key}" ${reason}. Check ${envFile}.`, {
    ...(cause === undefined ? {} : { cause }),
    context: { module: 'opsStatus', key, envFile },
  });
}

/**
 * Builds the status app from the container: config `opsStatus`, the ops monitor and alert relay,
 * the store, the logger, and the bot token from the secrets store. `overrides` replaces a part,
 * for example the Bot API transport in a test.
 */
export function statusAppFrom(c: Container, overrides: Partial<StatusAppDeps> = {}): StatusApp {
  const cfg = c.get(CONFIG).section<OpsStatusConfig>('opsStatus');
  const clock = c.get(CLOCK);
  return new StatusApp({
    config: cfg,
    monitor: c.get(OPS_MONITOR),
    relay: c.get(OPS_ALERTS),
    store: c.get(OPS_STATUS_STORE),
    log: c.get(LOGGER).child({ module: 'ops.status' }),
    token: async () => {
      const { secret, driver } = cfg.botToken;
      const value = await c.get(SECRETS).driver(driver).get(secret);
      if (!value) {
        throw new LaunchwrightError('ops.status.token', `the bot token secret "${secret}" is not in the secrets store`, {
          context: { secret, driver: driver ?? 'default' },
        });
      }
      return value;
    },
    now: () => clock.date(),
    ...overrides,
  });
}

/**
 * The status app of the `status` submodule. It binds OPS_STATUS_APP and schedules the job
 * `ops.status_app` on `opsStatus.cron`. Boot checks that every supplier in `suppliers` and
 * `thresholds` has a probe under `ops.status.drivers`, that the secrets driver exists, and that
 * the cron is valid. The bot token is read from the secrets store at each run.
 */
export const opsStatusProvider = provider({
  name: 'opsStatus',
  requires: ['ops', 'db', 'queue', 'secrets'],
  config: { section: 'opsStatus', schema: opsStatusConfig },
  register(app) {
    app.singleton(OPS_STATUS_STORE, (c) => new DbStatusStore(c.get(DB), c.get(CLOCK)));
    app.singleton(OPS_STATUS_APP, (c) => statusAppFrom(c));
  },
  boot(app) {
    const cfg = app.get(CONFIG).section<OpsStatusConfig>('opsStatus');
    const known = new Set(app.get(OPS_STATUS).configured());
    for (const name of cfg.suppliers ?? []) {
      if (!known.has(name)) throw failure(app, 'opsStatus.suppliers', `names "${name}", which has no probe under ops.status.drivers`);
    }
    for (const name of Object.keys(cfg.thresholds)) {
      if (!known.has(name)) throw failure(app, `opsStatus.thresholds.${name}`, 'names a supplier with no probe under ops.status.drivers');
    }
    try {
      app.get(SECRETS).driver(cfg.botToken.driver);
    } catch (cause) {
      if (cause instanceof BootError) throw cause;
      throw failure(app, 'opsStatus.botToken.driver', 'names no secrets driver', cause);
    }
    try {
      schedule(STATUS_SCHEDULE, cfg.cron, statusAppJob);
    } catch (cause) {
      throw failure(app, 'opsStatus.cron', 'is not a valid cron', cause);
    }
  },
  shutdown() {
    unschedule(STATUS_SCHEDULE);
  },
});
