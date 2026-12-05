import { DB } from '@launchwrighthq/db';
import { type App, CLOCK, CONFIG, provider } from '@launchwrighthq/kernel';
import { bootError } from '@launchwrighthq/kernel/errors';
import { type OpsConfig, opsConfig } from './config.mts';
import { DbAlertStore, MemoryAlertStore } from './services/alert-store.mts';
import { AlertSinkManager, CostManager, StatusManager } from './services/managers.mts';
import { StatusMonitor } from './services/monitor.mts';
import { AlertRelay } from './services/relay.mts';
import { CostReporter } from './services/report.mts';
import { OPS_ALERT_SINKS, OPS_ALERTS, OPS_COST, OPS_MONITOR, OPS_REPORT, OPS_STATUS } from './tokens.mts';

/**
 * Refuses the memory alert store in a deployed environment: without `db`, each replica
 * keeps its own repeat state, so one alert goes out once per replica. The `kernel.allowLocalDrivers`
 * entry `ops.alert-store.memory` accepts it on purpose.
 */
function checkAlertStore(app: App): void {
  if (app.has(DB) || app.allowsDriver('ops.alert-store', 'memory')) return;
  throw bootError('kernel.driver.local', {
    module: 'ops',
    key: 'ops.alerts',
    envFile: app.get(CONFIG).envFile,
    reason: `keeps its repeat state in the memory of one process in the deployed environment "${app.config.env ?? ''}", because no db module is bound. Add the db module, or add "ops.alert-store.memory" to kernel.allowLocalDrivers`,
  });
}

/**
 * Binds the probe, cost source and alert sink managers, the alert relay, the monitor and the cost
 * report. boot() builds every configured driver, so a missing config key fails at boot. With the
 * `db` module, the alert relay keeps its repeat state in table `ops_alert_log`. A deployed
 * environment without `db` fails boot with `kernel.driver.local`.
 */
export const opsProvider = provider({
  name: 'ops',
  requires: ['kernel'],
  config: { section: 'ops', schema: opsConfig },
  register(app) {
    const section = (): OpsConfig => app.get(CONFIG).section<OpsConfig>('ops');
    app.singleton(OPS_STATUS, (c) => new StatusManager(section().status, c));
    app.singleton(OPS_COST, (c) => new CostManager(section().cost, c));
    app.singleton(OPS_ALERT_SINKS, (c) => new AlertSinkManager(section().alerts, c));
    app.singleton(OPS_ALERTS, (c) => {
      const clock = c.get(CLOCK);
      const store = c.has(DB) ? new DbAlertStore(c.get(DB)) : new MemoryAlertStore();
      return new AlertRelay(() => c.get(OPS_ALERT_SINKS).driver(), { windowMs: section().alerts.windowMs, now: () => clock.date(), store });
    });
    app.singleton(OPS_MONITOR, (c) => {
      const { timeoutMs, concurrency } = section().status;
      return new StatusMonitor(c.get(OPS_STATUS), c.get(OPS_ALERTS), { timeoutMs, concurrency, clock: c.get(CLOCK) });
    });
    app.singleton(OPS_REPORT, (c) => {
      const clock = c.get(CLOCK);
      return new CostReporter(c.get(OPS_COST), () => clock.date());
    });
  },
  boot(app) {
    app.get(OPS_STATUS).checkDrivers();
    app.get(OPS_COST).checkDrivers();
    app.get(OPS_ALERT_SINKS).checkDrivers();
    checkAlertStore(app);
  },
});
