import { BaseDriver } from '@launchwrighthq/kernel';
import { APP_METRICS_SPEC_VERSION, type AppMetricsDriver, type MetricKind } from './contract.mts';

/** An app metrics driver for tests: the label `app`, cumulative counters, and `<kind>:<name>` names with `_` for each other character. */
export class FakeAppMetrics extends BaseDriver implements AppMetricsDriver {
  readonly serviceLabel = 'app';
  readonly counterFunction = 'increase';

  constructor() {
    super('fake', APP_METRICS_SPEC_VERSION, []);
  }

  storedName(name: string, kind: MetricKind): string {
    return `${kind}:${name.replace(/[^A-Za-z0-9_]/g, '_')}`;
  }
}
