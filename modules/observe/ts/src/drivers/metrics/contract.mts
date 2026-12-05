import type { Driver } from '@launchwrighthq/kernel';

/** The version of the metrics driver interface. A breaking change bumps it. */
export const METRICS_SPEC_VERSION = '1';

/**
 * Capabilities of a metrics driver.
 * `export`: flush() sends the series somewhere. The `none` driver lacks it.
 */
export const METRICS_CAPABILITIES = ['export'] as const;

/** Tag names and values. A tag with a secret key name is redacted. */
export type Tags = Record<string, string>;

/**
 * A metrics sink. The calls only record. flush() aggregates per name and tags,
 * then sends: a counter as the sum, a gauge as the last value, a histogram as count, sum, min and max.
 * A name that is empty or a value that is not a finite number throws LaunchwrightError
 * `observe.metrics.invalid`.
 */
export interface MetricsDriver extends Driver {
  counter(name: string, value?: number, tags?: Tags): void;
  gauge(name: string, value: number, tags?: Tags): void;
  histogram(name: string, value: number, tags?: Tags): void;
  flush(): Promise<void>;
}
