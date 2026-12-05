import { z } from '@launchwrighthq/kernel';
import { BufferedMetricsDriver, type Series } from '../../services/aggregate.mts';
import { datadogSite } from '../../services/datadog.mts';
import { type FetchLike, globalFetch, type HttpOptions, httpConfig, post } from '../../services/http.mts';
import type { Tags } from './contract.mts';

export const datadogMetricsConfig = z.strictObject({
  /** The Datadog API key. It goes in the `DD-API-KEY` header and never into a log. */
  apiKey: z.string().min(1),
  /** The Datadog site, for example `datadoghq.com` or `datadoghq.eu`. Only the known sites pass. */
  site: datadogSite,
  /** Tags on every series, such as `env:production`. */
  tags: z.array(z.string().min(1)).default([]),
  /** The host resource of every series. */
  hostname: z.string().min(1).optional(),
  /** Milliseconds between two timed flushes. 0 turns the timer off. */
  intervalMs: z.number().int().nonnegative().default(60_000),
  ...httpConfig,
});
export type DatadogMetricsConfig = z.infer<typeof datadogMetricsConfig>;

/** The metric intake types of the Datadog API v2. */
export const DATADOG_METRIC_TYPE = { count: 1, rate: 2, gauge: 3 } as const;

interface DatadogSeries {
  metric: string;
  type: number;
  points: Array<{ timestamp: number; value: number }>;
  tags: string[];
  interval?: number;
  resources?: Array<{ name: string; type: string }>;
}

/**
 * Sends metrics to the Datadog metrics API v2 (`POST https://api.<site>/api/v2/series`).
 * A counter is a `count` with the sum of the interval, a gauge a `gauge` with the last value.
 * A histogram becomes four series: `<name>.count` and `<name>.sum` as `count`, `<name>.min` and
 * `<name>.max` as `gauge`. A tag is `key:value`.
 */
export class DatadogMetricsDriver extends BufferedMetricsDriver {
  private readonly cfg: DatadogMetricsConfig;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    const parsed = datadogMetricsConfig.parse(cfg);
    super('datadog', ['export'], parsed.intervalMs, undefined, opts.limits);
    this.cfg = parsed;
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  private one(metric: string, type: number, value: number, tags: Tags, end: number): DatadogSeries {
    const out: DatadogSeries = {
      metric,
      type,
      points: [{ timestamp: Math.floor(end / 1000), value }],
      tags: [...Object.entries(tags).map(([k, v]) => `${k}:${v}`), ...this.cfg.tags],
    };
    if (type === DATADOG_METRIC_TYPE.count && this.cfg.intervalMs > 0) out.interval = Math.max(1, Math.round(this.cfg.intervalMs / 1000));
    if (this.cfg.hostname) out.resources = [{ name: this.cfg.hostname, type: 'host' }];
    return out;
  }

  protected async send(series: Series[]): Promise<void> {
    const { count, gauge } = DATADOG_METRIC_TYPE;
    const body = series.flatMap((s): DatadogSeries[] => {
      if (s.type === 'counter') return [this.one(s.name, count, s.value, s.tags, s.end)];
      if (s.type === 'gauge') return [this.one(s.name, gauge, s.value, s.tags, s.end)];
      return [
        this.one(`${s.name}.count`, count, s.count, s.tags, s.end),
        this.one(`${s.name}.sum`, count, s.sum, s.tags, s.end),
        this.one(`${s.name}.min`, gauge, s.min, s.tags, s.end),
        this.one(`${s.name}.max`, gauge, s.max, s.tags, s.end),
      ];
    });
    const headers = { 'content-type': 'application/json', 'DD-API-KEY': this.cfg.apiKey };
    await post(this.fetchFn, 'observe.metrics.send', 'datadog', `https://api.${this.cfg.site}/api/v2/series`, headers, JSON.stringify({ series: body }), this.cfg.timeoutMs);
  }
}
