import { BaseDriver } from '@launchwrighthq/kernel';
import { APP_METRICS_SPEC_VERSION, type AppMetricsDriver, type MetricKind } from './contract.mts';

/**
 * The `observe` driver `otlp`: OTLP with DELTA counters and the resource attribute `service.name`,
 * which VictoriaMetrics stores as `service_name`. With `-opentelemetry.usePrometheusNaming`, each
 * character outside `[a-zA-Z0-9_:]` becomes `_`, a run of `_` becomes one, and a counter (a monotonic
 * sum) gets `_total`. A histogram is stored as `<name>_bucket`, `_sum` and `_count`. The `observe`
 * drivers send no unit, so no unit suffix is added.
 */
export class OtlpAppMetrics extends BaseDriver implements AppMetricsDriver {
  readonly serviceLabel = 'service_name';
  readonly counterFunction = 'sum_over_time';

  constructor() {
    super('otlp', APP_METRICS_SPEC_VERSION, []);
  }

  storedName(name: string, kind: MetricKind): string {
    const base = name.replace(/[^a-zA-Z0-9_:]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
    return kind === 'counter' && !base.endsWith('_total') ? `${base}_total` : base;
  }
}
