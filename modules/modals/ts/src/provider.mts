import { AUTH_FOLD_HOOKS } from '@launchwrighthq/auth';
import { DB } from '@launchwrighthq/db';
import { parseRate } from '@launchwrighthq/http';
import { type App, CLOCK, CONFIG, optionalPeer, provider, type QueuePeer, z } from '@launchwrighthq/kernel';
import { RATELIMIT } from '@launchwrighthq/ratelimit';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { type ModalsConfig, modalsConfig } from './config.mts';
import { modalsPermissions } from './permissions.mts';
import { ModalEvents } from './services/events.mts';
import { modalsFoldHook } from './services/fold-hook.mts';
import { importQueue } from './services/peer-imports.mjs';
import { analyticsPeer } from './services/peers.mts';
import { MODAL_EVENTS, MODALS_PROOF_CHECK } from './tokens.mts';

const QUEUE_PEER = '@launchwrighthq/queue';

/** The schedule name of job `modals.prune`: daily at 03:41. */
const PRUNE_SCHEDULE = 'modals.prune';
const PRUNE_CRON = '41 3 * * *';

/** The schedule of job `modals.prune` per app, removed at the shutdown of that app. */
const unschedulePrune = new WeakMap<App, () => void>();

const cfgOf = (app: App): ModalsConfig => app.get(CONFIG).section<ModalsConfig>('modals');

/**
 * Registers the leaf `modals.read`, binds `MODAL_EVENTS` and adds the modals fold hook to
 * `AUTH_FOLD_HOOKS` of `auth`. Boot defines the rate limit policy `modals.events.policy` from
 * `modals.events.rate` unless `ratelimit.policies` has it, sends the records to `analytics` when it
 * is installed, and schedules job `modals.prune` when the app has the queue.
 */
export const modalsProvider = provider({
  name: 'modals',
  requires: ['kernel', 'db', 'rbac', 'auth', 'ratelimit'],
  config: { section: 'modals', schema: modalsConfig },
  register(app) {
    const cfg = cfgOf(app);
    app.get(PERMISSIONS).register(modalsPermissions);
    app.singleton(
      MODAL_EVENTS,
      (c) =>
        new ModalEvents(c.get(DB), {
          ids: cfg.ids,
          clock: c.get(CLOCK),
          proofCheck: () => (c.has(MODALS_PROOF_CHECK) ? c.get(MODALS_PROOF_CHECK) : undefined),
        }),
    );
    app.get(AUTH_FOLD_HOOKS).register(modalsFoldHook);
  },
  async boot(app) {
    const cfg = cfgOf(app);
    const limiter = app.get(RATELIMIT);
    if (!limiter.has(cfg.events.policy)) {
      const { limit, windowMs } = parseRate(cfg.events.rate);
      limiter.define(cfg.events.policy, { limit, window: windowMs, algorithm: 'fixed-window', by: ['subject'], onMissing: 'throw', hash: true, anchor: 'clock' });
    }
    await bindAnalytics(app);
    await bindQueue(app);
  },
  shutdown(app) {
    unschedulePrune.get(app)?.();
    unschedulePrune.delete(app);
  },
});

/** With `analytics` and its `ANALYTICS`, each new record also goes to `analytics` as `modal.shown` or `modal.closed`. */
async function bindAnalytics(app: App): Promise<void> {
  const analytics = await analyticsPeer();
  if (analytics === undefined || !app.has(analytics.ANALYTICS)) return;
  const service = app.get(analytics.ANALYTICS);
  const shown = service.defineTrackedEvent('modal.shown', z.object({ modal: z.string(), surface: z.string(), variant: z.string().optional() }), { dims: ['modal'] });
  const closed = service.defineTrackedEvent(
    'modal.closed',
    z.object({ modal: z.string(), surface: z.string(), outcome: z.string(), variant: z.string().optional(), face: z.string().optional() }),
    { dims: ['modal', 'outcome'] },
  );
  app.get(MODAL_EVENTS).useTracker((name, props, actor) => (name === 'modal.shown' ? shown : closed).track(props as never, actor));
}

/** With the `queue` module, job `modals.prune` runs daily. */
async function bindQueue(app: App): Promise<void> {
  const queue = await optionalPeer<QueuePeer>(QUEUE_PEER, importQueue);
  if (queue === undefined || !app.has(queue.QUEUE)) return;
  const { pruneJob } = await import('./jobs/prune.job.mts');
  unschedulePrune.set(app, queue.schedule(PRUNE_SCHEDULE, PRUNE_CRON, pruneJob));
}
