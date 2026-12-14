import { type App, BootError, CONFIG, type Container, LaunchwrightError, provider } from '@launchwrighthq/kernel';
import { SECRETS } from '@launchwrighthq/secrets';
import { type MonitoringConfig, monitoringConfig } from './config.mts';
import { AppMetricsManager } from './services/app-metrics.mts';
import { MonitoringService, TargetManager } from './services/monitoring.mts';
import { deployPeer } from './services/peers.mts';
import { type StatusReceiver, statusReceiverOf } from './services/status-receiver.mts';
import { MONITORING, MONITORING_METRICS, MONITORING_TARGETS } from './tokens.mts';

/**
 * When the `deploy` module is installed, gives the `compose-ssh` target its SSH client: `Ssh2Client`
 * with the `sshCredentials` keys of the driver config. `deploy` is an optional peer, so a missing
 * package is not an error. A config that names `compose-ssh` without it fails at boot.
 */
async function bindDeploySsh(app: App): Promise<void> {
  const deploy = await deployPeer();
  if (deploy === undefined) return;
  const targets = app.get(MONITORING_TARGETS);
  targets.ssh ??= (cfg) => new deploy.Ssh2Client(deploy.sshCredentials.parse(cfg));
}

/**
 * The receiver of the status app from config `opsStatus` of the project, which the `ops` module
 * reads. A project without the section has no status app.
 */
function statusReceiver(c: Container): StatusReceiver | undefined {
  try {
    return statusReceiverOf(c.get(CONFIG).section<unknown>('opsStatus'));
  } catch (e) {
    if (e instanceof LaunchwrightError && e.code === 'kernel.config.missing') return undefined;
    throw e;
  }
}

/**
 * Binds `MONITORING`, the deploy target manager and the app metrics manager. boot() builds every
 * configured target and the app metrics driver, and renders the stack once, so a bad key fails at
 * boot and names it.
 */
export const monitoringProvider = provider({
  name: 'monitoring',
  requires: ['kernel'],
  config: { section: 'monitoring', schema: monitoringConfig },
  register(app) {
    const section = (): MonitoringConfig => app.get(CONFIG).section<MonitoringConfig>('monitoring');
    app.singleton(MONITORING_TARGETS, (c) => {
      const t = section().targets;
      return new TargetManager({ default: t.default ?? Object.keys(t.drivers)[0] ?? 'fake', drivers: t.drivers }, c);
    });
    app.singleton(MONITORING_METRICS, (c) => new AppMetricsManager({ default: section().metrics.driver, drivers: {} }, c));
    app.singleton(
      MONITORING,
      (c) =>
        new MonitoringService(section(), {
          targets: c.get(MONITORING_TARGETS),
          appMetrics: () => c.get(MONITORING_METRICS).driver(),
          secrets: () => (c.has(SECRETS) ? c.get(SECRETS).driver() : undefined),
          status: () => statusReceiver(c),
        }),
    );
  },
  async boot(app) {
    await bindDeploySsh(app);
    const cfg = app.get(CONFIG);
    const t = cfg.section<MonitoringConfig>('monitoring').targets;
    if (t.default !== undefined || Object.keys(t.drivers).length > 0) app.get(MONITORING_TARGETS).checkDrivers();
    app.get(MONITORING_METRICS).checkDrivers();
    try {
      app.get(MONITORING).render();
    } catch (e) {
      if (!(e instanceof LaunchwrightError)) throw e;
      const key = typeof e.context.key === 'string' ? e.context.key : 'monitoring';
      throw new BootError('monitoring.render', `Boot failed in module "monitoring": the stack does not render (${e.message}). Check ${cfg.envFile}.`, {
        cause: e,
        context: { module: 'monitoring', key, envFile: cfg.envFile },
      });
    }
  },
});
