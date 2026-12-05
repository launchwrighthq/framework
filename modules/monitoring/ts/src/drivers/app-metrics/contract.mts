import type { Driver } from '@launchwrighthq/kernel';

/** The version of the app metrics driver interface. A breaking change bumps it. */
export const APP_METRICS_SPEC_VERSION = '1';

/** The kind of an app metric, as the `observe` METRICS driver records it. */
export type MetricKind = 'counter' | 'gauge' | 'histogram';

/**
 * How the apps send their metrics to VictoriaMetrics: config `monitoring.metrics.driver` names it.
 * The default rules read the series names, the label of the app and the counter function from it.
 */
export interface AppMetricsDriver extends Driver {
  /** The label that names the app of a series, for example `job`. */
  readonly serviceLabel: string;
  /**
   * The PromQL function that reads the count of a counter in a window: `increase` for a running
   * total per process, `sum_over_time` for DELTA samples that the store keeps as they are.
   */
  readonly counterFunction: 'increase' | 'sum_over_time';
  /** The series name that VictoriaMetrics stores for the `observe` metric `name` of `kind`. */
  storedName(name: string, kind: MetricKind): string;
}
