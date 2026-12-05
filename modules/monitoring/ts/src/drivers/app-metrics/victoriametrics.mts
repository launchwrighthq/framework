import { BaseDriver } from '@launchwrighthq/kernel';
import { APP_METRICS_SPEC_VERSION, type AppMetricsDriver } from './contract.mts';

/**
 * The `observe` driver `victoriametrics`: the Prometheus text format with cumulative counters, and
 * the config `labels` of the driver. Give each app `job`. A name keeps its dots. Each character
 * outside `[A-Za-z0-9_:.]` becomes `_`, and a leading digit gets a `_` before it. A histogram is a
 * summary: `<name>`, `<name>_sum` and `<name>_count`.
 */
export class VictoriaMetricsAppMetrics extends BaseDriver implements AppMetricsDriver {
  readonly serviceLabel = 'job';
  readonly counterFunction = 'increase';

  constructor() {
    super('victoriametrics', APP_METRICS_SPEC_VERSION, []);
  }

  storedName(name: string): string {
    return name.replace(/[^A-Za-z0-9_:.]/g, '_').replace(/^(?=[0-9])/, '_');
  }
}
