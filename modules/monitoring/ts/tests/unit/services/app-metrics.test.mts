// A project adds its own app metrics driver with extend() and names it in config: the rules read
// its names, label and counter function, with no change to the module.
import { BaseDriver, type App, createApp, provider } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_METRICS_SPEC_VERSION, type AppMetricsDriver, appMetricsOf, defaultRules, MONITORING, MONITORING_METRICS, monitoringConfig, monitoringProvider } from '../../../src/index.mts';
import { fullConfig } from '../../support/full-config.mts';

/** A project driver: series that a Prometheus agent sends with the label `service`. */
class AgentMetrics extends BaseDriver implements AppMetricsDriver {
  readonly serviceLabel = 'service';
  readonly counterFunction = 'increase';

  constructor() {
    super('agent', APP_METRICS_SPEC_VERSION, []);
  }

  storedName(name: string): string {
    return `app_${name.replace(/\W/g, '_')}`;
  }
}

const opened: App[] = [];
afterEach(async () => {
  for (const app of opened.splice(0)) await app.shutdown();
});

async function boot(driver: string): Promise<App> {
  const project = provider({ name: 'project', register: (a) => void a.get(MONITORING_METRICS).extend('agent', () => new AgentMetrics()) });
  const app = createApp({ providers: [monitoringProvider, project], config: { monitoring: { ...fullConfig(), metrics: { driver } } } });
  opened.push(app);
  await app.boot();
  return app;
}

const appRule = (files: ReturnType<typeof defaultRules>) => files.flatMap((f) => f.groups.flatMap((g) => g.rules)).find((r) => r.alert === 'HighHttpErrorRate');

describe('AppMetricsManager', () => {
  it('renders the rules with a driver that the project adds', async () => {
    const app = await boot('agent');
    const rules = app.get(MONITORING).render().files['vmalert/rules/app.yml'] ?? '';
    // The YAML writer may quote the expression, so the check reads its parts.
    expect(rules).toContain('sum by (service) (increase(app_http_requests');
  });

  it('gives the default rules the label and the names of the driver it gets', () => {
    const cfg = monitoringConfig.parse(fullConfig());
    expect(appRule(defaultRules(cfg, new AgentMetrics()))?.expr).toContain('sum by (service) (increase(app_http_requests[10m]))');
  });

  it('fails boot with kernel.driver.unknown for a driver that nobody added', async () => {
    const app = createApp({ providers: [monitoringProvider], config: { monitoring: { metrics: { driver: 'agent' } } } });
    opened.push(app);
    await expect(app.boot()).rejects.toMatchObject({ code: 'kernel.driver.unknown', context: expect.objectContaining({ key: 'monitoring.app-metrics.default' }) });
  });

  it('refuses a name outside the built-in drivers in a render without a container', () => {
    expect(() => appMetricsOf('agent')).toThrow(expect.objectContaining({ code: 'monitoring.app-metrics.unknown' }));
  });
});
