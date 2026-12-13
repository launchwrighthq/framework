import { DB } from '@launchwrighthq/db';
import { type App, BootError, CLOCK, CONFIG, type Container, LaunchwrightError, LOGGER, provider, RUNNING_APP } from '@launchwrighthq/kernel';
import { QUEUE, registerJob, schedule, unschedule } from '@launchwrighthq/queue';
import { SECRETS } from '@launchwrighthq/secrets';
import { OPS_ALERT_SINKS, OPS_MONITOR, OPS_STATUS } from '../tokens.mts';
import { type OpsStatusConfig, opsStatusConfig } from './config.mts';
import { statusAppJob } from './jobs/status.job.mts';
import { StatusApp, type StatusAppDeps } from './services/app.mts';
import { DbStatusStore } from './services/store.mts';
import { StatusChatStore, StatusMuteStore } from './services/chats.mts';
import { StatusEventStore } from './services/events.mts';
import { StatusRouter, type StatusRouterDeps } from './services/router.mts';
import { StatusAlertSink } from './services/sink.mts';
import { statusEventJob } from './jobs/event.job.mts';
import { statusRetentionJob } from './jobs/retention.job.mts';
import {
  OPS_STATUS_APP,
  OPS_STATUS_CHATS,
  OPS_STATUS_EVENTS,
  OPS_STATUS_MUTES,
  OPS_STATUS_ROUTER,
  OPS_STATUS_STORE,
} from './tokens.mts';

/** The schedule name of the status app. */
export const STATUS_SCHEDULE = 'ops.status_app';
/** The schedule name of the daily delete of old `ops_status_event` rows. */
export const STATUS_RETENTION_SCHEDULE = 'ops.status.retention';
/** The cron of the retention schedule, in UTC. */
const RETENTION_CRON = '23 3 * * *';

function failure(app: App, key: string, reason: string, cause?: unknown): BootError {
  const envFile = app.config.envFile;
  return new BootError('ops.status.config', `Boot failed in module "opsStatus": key "${key}" ${reason}. Check ${envFile}.`, {
    ...(cause === undefined ? {} : { cause }),
    context: { module: 'opsStatus', key, envFile },
  });
}

/** Reads the bot token from the secrets store at each call, so a rotated token needs no restart. */
async function readBotToken(c: Container, cfg: OpsStatusConfig): Promise<string> {
  const { secret, driver } = cfg.botToken;
  const value = await c.get(SECRETS).driver(driver).get(secret);
  if (!value) {
    throw new LaunchwrightError('ops.status.token', `the bot token secret "${secret}" is not in the secrets store`, {
      context: { secret, driver: driver ?? 'default' },
    });
  }
  return value;
}

/**
 * Builds the event router from the container: config `opsStatus`, the database, the event, chat
 * and mute stores, the logger, the clock and the bot token. `overrides` replaces a part, for
 * example the Bot API transport in a test.
 */
export function statusRouterFrom(c: Container, overrides: Partial<StatusRouterDeps> = {}): StatusRouter {
  const config = c.get(CONFIG).section<OpsStatusConfig>('opsStatus');
  return new StatusRouter({
    config,
    db: c.get(DB),
    events: c.get(OPS_STATUS_EVENTS),
    chats: c.get(OPS_STATUS_CHATS),
    mutes: c.get(OPS_STATUS_MUTES),
    token: () => readBotToken(c, config),
    log: c.get(LOGGER).child({ module: 'ops.status' }),
    clock: c.get(CLOCK),
    ...overrides,
  });
}

/**
 * Builds the status app from the container: config `opsStatus`, the ops monitor, the event router,
 * the store, the logger, and the bot token from the secrets store. `overrides` replaces a part,
 * for example the Bot API transport in a test.
 */
export function statusAppFrom(c: Container, overrides: Partial<StatusAppDeps> = {}): StatusApp {
  const cfg = c.get(CONFIG).section<OpsStatusConfig>('opsStatus');
  const clock = c.get(CLOCK);
  return new StatusApp({
    config: cfg,
    monitor: c.get(OPS_MONITOR),
    // Resolved at each send, so the app builds before the router binds.
    router: { route: (e) => c.get(OPS_STATUS_ROUTER).route(e), routeMany: (es) => c.get(OPS_STATUS_ROUTER).routeMany(es) },
    store: c.get(OPS_STATUS_STORE),
    log: c.get(LOGGER).child({ module: 'ops.status' }),
    token: () => readBotToken(c, cfg),
    now: () => clock.date(),
    ...overrides,
  });
}

/**
 * The status app of the `status` submodule. It binds OPS_STATUS_APP and schedules the job
 * `ops.status_app` on `opsStatus.cron`. Boot checks that every supplier in `suppliers` and
 * `thresholds` has a probe under `ops.status.drivers`, that the secrets driver exists, and that
 * the cron is valid. The bot token is read from the secrets store at each run. It also binds the
 * event router and its stores, takes the job `ops.status.event`, and schedules the daily delete
 * of event rows older than `opsStatus.retentionDays`.
 */
export const opsStatusProvider = provider({
  name: 'opsStatus',
  requires: ['ops', 'db', 'queue', 'secrets'],
  config: { section: 'opsStatus', schema: opsStatusConfig },
  register(app) {
    app.singleton(OPS_STATUS_STORE, (c) => new DbStatusStore(c.get(DB), c.get(CLOCK)));
    app.singleton(OPS_STATUS_APP, (c) => statusAppFrom(c));
    app.singleton(OPS_STATUS_EVENTS, (c) => new StatusEventStore(c.get(DB), c.get(CLOCK)));
    app.singleton(OPS_STATUS_CHATS, (c) => new StatusChatStore(c.get(DB), c.get(CLOCK)));
    app.singleton(OPS_STATUS_MUTES, (c) => new StatusMuteStore(c.get(DB)));
    app.singleton(OPS_STATUS_ROUTER, (c) => statusRouterFrom(c));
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
    const refs = { botToken: cfg.botToken, 'alertmanager.token': cfg.alertmanager?.token, 'edge.secret': cfg.edge?.secret };
    for (const [key, ref] of Object.entries(refs)) {
      if (ref === undefined) continue;
      try {
        app.get(SECRETS).driver(ref.driver);
      } catch (cause) {
        if (cause instanceof BootError) throw cause;
        throw failure(app, `opsStatus.${key}.driver`, 'names no secrets driver', cause);
      }
    }
    try {
      schedule(STATUS_SCHEDULE, cfg.cron, statusAppJob);
    } catch (cause) {
      throw failure(app, 'opsStatus.cron', 'is not a valid cron', cause);
    }
    registerJob(statusEventJob);
    schedule(STATUS_RETENTION_SCHEDULE, RETENTION_CRON, statusRetentionJob);
  },
  shutdown() {
    unschedule(STATUS_SCHEDULE);
    unschedule(STATUS_RETENTION_SCHEDULE);
  },
});

/**
 * Adds the alert sink `status` to the ops sink manager. Set `ops.alerts.default` to `status` in
 * an app that loads it, and OPS_ALERTS.raise() there dispatches the queue job `ops.status.event`,
 * which the status app takes. clear() dispatches the resolved event.
 */
export const opsStatusSinkProvider = provider({
  name: 'opsStatusSink',
  requires: ['ops', 'queue'],
  register(app) {
    app.decorate(OPS_ALERT_SINKS, (sinks, c) =>
      sinks.extend('status', () => new StatusAlertSink((event) => c.get(QUEUE).dispatch(statusEventJob, event), c.get(RUNNING_APP).name)),
    );
  },
});
