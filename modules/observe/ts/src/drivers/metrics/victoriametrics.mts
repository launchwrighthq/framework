import { z } from '@launchwrighthq/kernel';
import { BufferedMetricsDriver, type Series } from '../../services/aggregate.mts';
import { type FetchLike, globalFetch, type HttpOptions, httpConfig, post } from '../../services/http.mts';
import type { TargetOption } from '../../services/stamp.mts';
import type { Tags } from './contract.mts';

export const victoriaMetricsConfig = z.strictObject({
  /**
   * The VictoriaMetrics base URL, for example `http://victoriametrics:8428`. For a cluster, give the
   * vminsert prefix, for example `http://vminsert:8480/insert/0/prometheus`. `/api/v1/import/prometheus` is added.
   */
  url: z.url(),
  /** True: MetricsManager leaves this driver out when `url` is absent or empty. */
  optional: z.boolean().default(false),
  /** Labels on every series, for example `{ job: 'api', instance: 'api-1' }`. Without `instance`, the instance of the target serves. */
  labels: z.record(z.string(), z.string()).default({}),
  /** The whole `Authorization` header, for example `Bearer <token>`, when a proxy needs one. */
  authorization: z.string().min(1).optional(),
  /** Milliseconds between two timed flushes. 0 turns the timer off. */
  intervalMs: z.number().int().nonnegative().default(60_000),
  ...httpConfig,
});
export type VictoriaMetricsConfig = z.infer<typeof victoriaMetricsConfig>;

/** A metric name keeps letters, digits, `_`, `:` and `.`. VictoriaMetrics accepts a dot in a name. */
export const metricName = (name: string): string => name.replace(/[^A-Za-z0-9_:.]/g, '_').replace(/^(?=[0-9])/, '_');
/** A label name keeps letters, digits and `_`, the Prometheus rule. */
export const labelName = (name: string): string => name.replace(/[^A-Za-z0-9_]/g, '_').replace(/^(?=[0-9])/, '_');
const labelValue = (v: string): string => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

function labels(tags: Tags): string {
  const parts = Object.entries(tags).map(([k, v]) => `${labelName(k)}="${labelValue(v)}"`);
  return parts.length === 0 ? '' : `{${parts.join(',')}}`;
}

/**
 * Sends metrics to VictoriaMetrics in the Prometheus text format
 * (`POST <url>/api/v1/import/prometheus`), with a millisecond timestamp on each sample.
 *
 * The samples follow the Prometheus types, so `rate()` and `increase()` work:
 * - a counter is a running total per name and labels since the process started;
 * - a gauge is the last value of the interval;
 * - a histogram is a summary: `<name>{quantile="0"}` is the minimum and `<name>{quantile="1"}` the
 *   maximum of the interval, `<name>_sum` and `<name>_count` are running totals.
 * The driver sends only the series that changed in the interval. Without an `instance` label in
 * the config, each series takes `<app>@<host>` of `target`, so two hosts of one app write two series.
 */
export class VictoriaMetricsDriver extends BufferedMetricsDriver {
  private readonly cfg: VictoriaMetricsConfig;
  /** The labels on every series: the instance of the target, then `labels` of the config. */
  private readonly labels: Record<string, string>;
  private readonly fetchFn: FetchLike;
  /** Running totals per series key: counters, and the sum and count of summaries. */
  private readonly totals = new Map<string, { value: number; sum: number; count: number }>();

  constructor(cfg: Record<string, unknown>, opts: HttpOptions & TargetOption = {}) {
    const parsed = victoriaMetricsConfig.parse(cfg);
    super('victoriametrics', ['export'], parsed.intervalMs, undefined, opts.limits);
    this.cfg = parsed;
    const instance = opts.target?.instance;
    this.labels = { ...(instance !== undefined ? { instance } : {}), ...parsed.labels };
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  protected async send(series: Series[]): Promise<void> {
    const lines: string[] = [];
    const typed = new Set<string>();
    // Builds the new totals first and keeps them only after a good send, so a failed send loses nothing.
    const next = new Map<string, { value: number; sum: number; count: number }>();
    for (const s of series) {
      const name = metricName(s.name);
      const tags = { ...this.labels, ...s.tags };
      const key = JSON.stringify([s.type, name, labels(tags)]);
      const prev = next.get(key) ?? this.totals.get(key) ?? { value: 0, sum: 0, count: 0 };
      const type = s.type === 'histogram' ? 'summary' : s.type;
      if (!typed.has(name)) {
        lines.push(`# TYPE ${name} ${type}`);
        typed.add(name);
      }
      const ts = String(Math.round(s.end));
      if (s.type === 'counter') {
        const total = { ...prev, value: prev.value + s.value };
        next.set(key, total);
        lines.push(`${name}${labels(tags)} ${total.value} ${ts}`);
      } else if (s.type === 'gauge') {
        lines.push(`${name}${labels(tags)} ${s.value} ${ts}`);
      } else {
        const total = { ...prev, sum: prev.sum + s.sum, count: prev.count + s.count };
        next.set(key, total);
        lines.push(`${name}${labels({ ...tags, quantile: '0' })} ${s.min} ${ts}`);
        lines.push(`${name}${labels({ ...tags, quantile: '1' })} ${s.max} ${ts}`);
        lines.push(`${name}_sum${labels(tags)} ${total.sum} ${ts}`);
        lines.push(`${name}_count${labels(tags)} ${total.count} ${ts}`);
      }
    }
    const url = `${this.cfg.url.replace(/\/+$/, '')}/api/v1/import/prometheus`;
    const headers: Record<string, string> = { 'content-type': 'text/plain; version=0.0.4' };
    if (this.cfg.authorization) headers.authorization = this.cfg.authorization;
    await post(this.fetchFn, 'observe.metrics.send', 'victoriametrics', url, headers, `${lines.join('\n')}\n`, this.cfg.timeoutMs);
    for (const [k, v] of next) this.totals.set(k, v);
  }
}
