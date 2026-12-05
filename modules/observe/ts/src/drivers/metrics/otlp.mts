import { z } from '@launchwrighthq/kernel';
import { BufferedMetricsDriver, type Series } from '../../services/aggregate.mts';
import { type FetchLike, globalFetch, type HttpOptions, httpConfig, post } from '../../services/http.mts';
import { PACKAGE_VERSION } from '../../services/package.mts';
import type { Tags } from './contract.mts';

/** The default explicit bucket bounds of the OpenTelemetry SDKs. */
export const OTEL_DEFAULT_BOUNDS = [0, 5, 10, 25, 50, 75, 100, 250, 500, 750, 1000, 2500, 5000, 7500, 10000];

export const otlpConfig = z.strictObject({
  /** The OTLP/HTTP base URL, for example `http://otel-collector:4318`. `/v1/metrics` is added. */
  endpoint: z.url(),
  /** The `service.name` resource attribute. */
  serviceName: z.string().min(1).default('app'),
  /** Extra request headers, for example an API key of a hosted collector. Values are never logged. */
  headers: z.record(z.string(), z.string()).default({}),
  /** Histogram bucket bounds, in ascending order. */
  buckets: z.array(z.number()).default(OTEL_DEFAULT_BOUNDS),
  /** Milliseconds between two timed flushes. 0 turns the timer off. */
  intervalMs: z.number().int().nonnegative().default(60_000),
  ...httpConfig,
});
export type OtlpConfig = z.infer<typeof otlpConfig>;

/** OTLP AggregationTemporality DELTA: each flush sends the values since the previous flush. */
const DELTA = 1;
const SCOPE = { name: '@launchwrighthq/observe', version: PACKAGE_VERSION };

const nanos = (ms: number): string => (BigInt(Math.round(ms)) * 1_000_000n).toString();
const attributes = (tags: Tags): Array<{ key: string; value: { stringValue: string } }> =>
  Object.entries(tags).map(([key, v]) => ({ key, value: { stringValue: v } }));

function bucketCounts(values: number[], bounds: number[]): string[] {
  const counts = new Array<number>(bounds.length + 1).fill(0);
  for (const v of values) {
    let i = bounds.findIndex((b) => v <= b);
    if (i === -1) i = bounds.length;
    counts[i] = (counts[i] ?? 0) + 1;
  }
  return counts.map(String);
}

/**
 * Sends metrics with OTLP/HTTP in the JSON encoding (`POST <endpoint>/v1/metrics`).
 * A counter is a monotonic delta sum, a gauge a gauge, a histogram an explicit-bucket delta histogram.
 */
export class OtlpMetricsDriver extends BufferedMetricsDriver {
  private readonly cfg: OtlpConfig;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    const parsed = otlpConfig.parse(cfg);
    super('otlp', ['export'], parsed.intervalMs, undefined, opts.limits);
    this.cfg = parsed;
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  protected async send(series: Series[]): Promise<void> {
    const byName = new Map<string, Series[]>();
    for (const s of series) {
      const key = `${s.type}\u0000${s.name}`;
      byName.set(key, [...(byName.get(key) ?? []), s]);
    }
    const metrics = [...byName.values()].map((group) => {
      const first = group[0] as Series;
      if (first.type === 'counter') {
        const dataPoints = group.map((s) => ({
          attributes: attributes(s.tags),
          startTimeUnixNano: nanos(s.start),
          timeUnixNano: nanos(s.end),
          asDouble: s.type === 'counter' ? s.value : 0,
        }));
        return { name: first.name, sum: { aggregationTemporality: DELTA, isMonotonic: true, dataPoints } };
      }
      if (first.type === 'gauge') {
        const dataPoints = group.map((s) => ({
          attributes: attributes(s.tags),
          timeUnixNano: nanos(s.end),
          asDouble: s.type === 'gauge' ? s.value : 0,
        }));
        return { name: first.name, gauge: { dataPoints } };
      }
      const dataPoints = group.flatMap((s) =>
        s.type === 'histogram'
          ? [
              {
                attributes: attributes(s.tags),
                startTimeUnixNano: nanos(s.start),
                timeUnixNano: nanos(s.end),
                count: String(s.count),
                sum: s.sum,
                min: s.min,
                max: s.max,
                bucketCounts: bucketCounts(s.values, this.cfg.buckets),
                explicitBounds: this.cfg.buckets,
              },
            ]
          : [],
      );
      return { name: first.name, histogram: { aggregationTemporality: DELTA, dataPoints } };
    });
    const body = {
      resourceMetrics: [
        {
          resource: { attributes: attributes({ 'service.name': this.cfg.serviceName }) },
          scopeMetrics: [{ scope: SCOPE, metrics }],
        },
      ],
    };
    const base = this.cfg.endpoint.replace(/\/+$/, '');
    const url = base.endsWith('/v1/metrics') ? base : `${base}/v1/metrics`;
    await post(this.fetchFn, 'observe.metrics.send', 'otlp', url, { ...this.cfg.headers, 'content-type': 'application/json' }, JSON.stringify(body), this.cfg.timeoutMs);
  }
}
