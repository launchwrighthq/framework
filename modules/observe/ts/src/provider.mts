import { type App, CLOCK, CONFIG, LaunchwrightError, messageOf, optionalPeer, provider } from '@launchwrighthq/kernel';
import { type ObserveConfig, observeConfig } from './config.mts';
import { ErrorManager, LogManager, MetricsManager, sendLimits } from './services/managers.mts';
import { REDACT_TERMS, useRedactTerms } from './services/redact.mts';
import { Vitals } from './services/vitals.mts';
import { ERRORS, LOGS, METRICS, OBSERVE_REDACT_WORDS, VITALS, VITALS_SINK } from './tokens.mts';

/** The vitals of each app, when a caller resolved VITALS. shutdown() stops only a built one. */
const vitalsOf = new WeakMap<object, () => Vitals | undefined>();

/** A variable specifier, so a browser build that bundles `http` and `observe` gets no `db` chunk. */
const DB_PEER = '@launchwrighthq/db';

/**
 * When the app has the `db` module, notes the SQL of its `DB` on the vitals line. `db` is an
 * optional peer, so a missing package is not an error.
 */
async function watchDb(app: App, vitals: Vitals): Promise<void> {
  const db = await optionalPeer<typeof import('@launchwrighthq/db')>(DB_PEER, () => import(/* @vite-ignore */ DB_PEER));
  if (db === undefined || !app.has(db.DB)) return;
  db.watchDbVitals(app.get(db.DB), vitals, app.get(CLOCK));
}

/**
 * Binds LOGS, METRICS, ERRORS and VITALS, `VITALS_SINK` to VITALS when the vitals line is on, so
 * `http` feeds it, and `OBSERVE_REDACT_WORDS` to `REDACT_TERMS`. boot() makes the default rule of
 * `redact` take the terms bound to `OBSERVE_REDACT_WORDS`. boot() builds every configured driver, so a missing config key fails at
 * boot. A Victoria driver with `optional: true` and no `url` is left out, and boot() writes one
 * `observe.driver.unconfigured` line with its name. With `observe.vitals.intervalMs` set, it starts the vitals line and notes the SQL of the
 * `DB` of `db` there.
 * shutdown() stops the vitals line and flushes every driver that was used: metrics and errors
 * first, logs last.
 */
export const observeProvider = provider({
  name: 'observe',
  requires: ['kernel'],
  config: { section: 'observe', schema: observeConfig },
  register(app) {
    const section = (): ObserveConfig => app.get(CONFIG).section<ObserveConfig>('observe');
    let vitals: Vitals | undefined;
    app.singleton(LOGS, (c) => new LogManager(section().logs, c, sendLimits(c, section().maxPendingBatches)));
    app.singleton(METRICS, (c) => new MetricsManager(section().metrics, c, sendLimits(c, section().maxPendingBatches)));
    app.singleton(ERRORS, (c) => new ErrorManager(section().errors, c, sendLimits(c, section().maxPendingBatches)));
    app.instance(OBSERVE_REDACT_WORDS, REDACT_TERMS);
    app.singleton(VITALS, (c) => (vitals = new Vitals({ clock: c.get(CLOCK) })));
    vitalsOf.set(app, () => vitals);
    if (section().vitals.intervalMs > 0) app.singleton(VITALS_SINK, (c) => c.get(VITALS));
  },
  async boot(app) {
    useRedactTerms(app.get(OBSERVE_REDACT_WORDS));
    app.get(LOGS).checkDrivers();
    app.get(METRICS).checkDrivers();
    app.get(ERRORS).checkDrivers();
    app.get(LOGS).reportUnconfigured();
    app.get(METRICS).reportUnconfigured();
    const { intervalMs } = app.get(CONFIG).section<ObserveConfig>('observe').vitals;
    if (intervalMs === 0) return;
    app.get(VITALS).start(app.get(LOGS).logger(), intervalMs);
    await watchDb(app, app.get(VITALS));
  },
  async shutdown(app) {
    await vitalsOf.get(app)?.()?.stop();
    const results = await Promise.allSettled([app.get(METRICS).flushAll(), app.get(ERRORS).flushAll()]);
    results.push(...(await Promise.allSettled([app.get(LOGS).flushAll()])));
    useRedactTerms(REDACT_TERMS);
    const failed = results.flatMap((r) => (r.status === 'rejected' ? [r.reason as unknown] : []));
    if (failed.length > 0) {
      throw new LaunchwrightError('observe.shutdown', `observe could not flush: ${failed.map(messageOf).join('; ')}`, {
        cause: failed.length === 1 ? failed[0] : new AggregateError(failed),
      });
    }
  },
});
