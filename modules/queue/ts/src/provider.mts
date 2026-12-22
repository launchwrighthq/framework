import { DB } from '@launchwrighthq/db';
import { type App, CLOCK, CONFIG, EVENTS, LOGGER, type ObservePeer, optionalPeer, provider } from '@launchwrighthq/kernel';
import { type QueueConfig, queueConfig } from './config.mts';
import { outboxRelayJob } from './jobs/relay.job.mts';
import { retentionJob } from './jobs/retention.job.mts';
import { IntervalRunner } from './services/interval.mts';
import { QueueManager } from './services/manager.mts';
import { bindOutbox, Outbox, relayEventHandlers, releaseOutbox } from './services/outbox.mts';
import { RECONCILE_TASK, reconcileLock } from './services/reconcile.mts';
import { schedule } from './services/schedule.mts';
import { INTERVALS, OUTBOX, QUEUE } from './tokens.mts';

/** What boot bound for each app: its outbox and the releases of its schedules. Shutdown undoes only these. */
const booted = new WeakMap<App, { box: Outbox; releases: Array<() => void> }>();

/** A variable specifier, so `tsc` of a project without `observe` does not resolve it. */
const OBSERVE_PEER = '@launchwrighthq/observe';

/**
 * When the `observe` module is installed and bound, the workers send the `queue.*` gauges to its
 * METRICS default driver. `observe` is an optional peer, so a missing package is not an error.
 */
async function bindObserveMetrics(app: App): Promise<void> {
  const observe = await optionalPeer<ObservePeer>(OBSERVE_PEER, () => import(/* @vite-ignore */ OBSERVE_PEER));
  if (observe === undefined || !app.has(observe.METRICS)) return;
  const metrics = app.get(observe.METRICS);
  app.get(QUEUE).useMetrics(() => metrics.driver());
}

/**
 * Binds `QUEUE` and `OUTBOX`. Boot builds every configured driver (a missing key fails with the key
 * named), fails when a registered job needs a capability that the default driver lacks, binds the
 * outbox, sets the kernel event bus transport to it, registers the relay and retention schedules,
 * and gives the workers the `observe` METRICS driver for the queue gauges when the app has it.
 * With a driver that has an effect ledger, it runs the reconcile pass every
 * `queue.effects.reconcileSeconds` under the leader lock of its checks (`reconcileLock`), so each
 * app and runtime checks the effects that it registered checks for.
 * With `queue.outbox.transport`, register() also routes `app.events.on` handlers to the relay.
 */
export const queueProvider = provider({
  name: 'queue',
  requires: ['kernel', 'db'],
  config: { section: 'queue', schema: queueConfig },
  register(app) {
    const cfg = app.get(CONFIG).section<QueueConfig>('queue');
    app.singleton(QUEUE, (c) => new QueueManager(cfg, c));
    app.singleton(
      OUTBOX,
      (c) =>
        new Outbox(c.get(DB), {
          app: c,
          batch: cfg.outbox.batch,
          maxAttempts: cfg.outbox.maxAttempts,
          backoff: cfg.backoff,
          leaseMs: cfg.outbox.leaseMs,
          log: c.get(LOGGER),
          quota: () => c.get(QUEUE).quotaHook(),
          clock: c.get(CLOCK),
          effectResultMaxBytes: cfg.effects.resultMaxBytes,
        }),
    );
    app.singleton(
      INTERVALS,
      (c) => new IntervalRunner({ db: c.get(DB), clock: c.get(CLOCK), log: c.get(LOGGER), lifecycle: app.lifecycle, enabled: app.runs('jobs') }),
    );
    // Before any boot(): every app.events.on() handler of a boot() runs from the relay, after the commit.
    if (cfg.outbox.transport) relayEventHandlers(app.events, app, () => app.get(OUTBOX));
  },
  async boot(app) {
    const cfg = app.get(CONFIG).section<QueueConfig>('queue');
    const queue = app.get(QUEUE);
    queue.checkDrivers();
    queue.checkJobs();
    const box = app.get(OUTBOX);
    bindOutbox(box);
    queue.listen(box);
    if (cfg.outbox.transport) app.get(EVENTS).setTransport((name, payload, tx) => box.publish(name, payload, tx));
    const releases: Array<() => void> = [];
    booted.set(app, { box, releases });
    if (cfg.outbox.relay) releases.push(schedule('queue.outbox_relay', cfg.outbox.relayCron, outboxRelayJob));
    if (cfg.retention.enabled) releases.push(schedule('queue.retention', cfg.retention.cron, retentionJob));
    await bindObserveMetrics(app);
    const pass = queue.reconcilePass();
    if (pass) {
      const work = async (): Promise<void> => {
        await pass.runOnce();
      };
      app.get(INTERVALS).every(RECONCILE_TASK, cfg.effects.reconcileSeconds * 1000, work, { lock: () => reconcileLock(queue.checkNames()) });
    }
    // The tasks wait for the readiness gate, so they start after the last boot().
    app.get(INTERVALS).start();
  },
  async shutdown(app) {
    const own = booted.get(app);
    booted.delete(app);
    for (const release of own?.releases ?? []) release();
    if (own) releaseOutbox(own.box);
    await app.get(INTERVALS).stop();
    await app.get(QUEUE).close();
  },
});
