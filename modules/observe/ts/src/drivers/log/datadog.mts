import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { Batch, reportToStderr } from '../../services/batch.mts';
import { datadogSite } from '../../services/datadog.mts';
import { type FetchLike, globalFetch, type HttpOptions, httpConfig, post, readJson } from '../../services/http.mts';
import { batchConfig, type LogLine, toLine } from '../../services/records.mts';
import { type DriverStamp, type StampOption, stampOf } from '../../services/stamp.mts';
import { LOG_SPEC_VERSION, type LogDriver, type LogEntry, type LogQuery, type LogRecord } from './contract.mts';

export const datadogConfig = z.strictObject({
  /** The Datadog API key. It goes in the `DD-API-KEY` header and never into a log. */
  apiKey: z.string().min(1),
  /** The Datadog site, for example `datadoghq.com` or `datadoghq.eu`. */
  site: datadogSite,
  service: z.string().min(1).default('app'),
  /** The `ddsource` attribute. */
  source: z.string().min(1).default('launchwright'),
  /** Tags such as `env:production`, sent as `ddtags`. */
  tags: z.array(z.string().min(1)).default([]),
  hostname: z.string().min(1).optional(),
  /** The Datadog application key. Only `query()` needs it, in the `DD-APPLICATION-KEY` header. */
  appKey: z.string().min(1).optional(),
  ...batchConfig,
  ...httpConfig,
  /** The logs intake accepts at most 1000 entries per request. */
  batchSize: z.number().int().positive().max(1000).default(100),
});
export type DatadogConfig = z.infer<typeof datadogConfig>;

const RESERVED = new Set(['message', 'status', 'service', 'ddsource', 'ddtags', 'hostname', 'date']);

/**
 * Sends lines to the Datadog logs intake API (`POST https://http-intake.logs.<site>/api/v2/logs`).
 * Each entry holds `message`, `status`, `date`, `service`, `ddsource`, `ddtags`, `version`, `release`
 * and the redacted fields.
 */
export class DatadogLogDriver extends BaseDriver implements LogDriver {
  private readonly cfg: DatadogConfig;
  private readonly fetchFn: FetchLike;
  private readonly batch: Batch<LogLine>;
  private readonly stamp: DriverStamp;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions & StampOption = {}) {
    super('datadog', LOG_SPEC_VERSION, ['batch', 'query']);
    this.cfg = datadogConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
    this.stamp = stampOf(opts);
    this.batch = new Batch((lines) => this.send(lines), this.cfg.batchSize, this.cfg.flushMs, reportToStderr('datadog'), 'datadog', opts.limits);
  }

  write(record: LogRecord): Promise<void> {
    return this.batch.push(toLine(record, this.stamp));
  }

  flush(): Promise<void> {
    return this.batch.flush();
  }

  /** The batches that wait for a send, the batch in flight included. */
  get pendingBatches(): number {
    return this.batch.pending;
  }

  /**
   * Reads lines with the logs search API (`POST https://api.<site>/api/v2/logs/events/search`),
   * the newest first. It needs `appKey`; without it, it throws `observe.log.query`.
   */
  async query(q: LogQuery): Promise<LogEntry[]> {
    if (!this.cfg.appKey) {
      throw new LaunchwrightError('observe.log.query', 'datadog: query needs observe.logs.drivers.datadog.appKey', {
        context: { key: 'observe.logs.drivers.datadog.appKey' },
      });
    }
    const body = {
      filter: { query: q.text.trim() === '' ? '*' : q.text, from: q.since.toISOString(), to: q.until?.toISOString() ?? 'now' },
      sort: '-timestamp',
      page: { limit: Math.min(q.limit, 1000) },
    };
    const headers = { 'content-type': 'application/json', 'DD-API-KEY': this.cfg.apiKey, 'DD-APPLICATION-KEY': this.cfg.appKey };
    const url = `https://api.${this.cfg.site}/api/v2/logs/events/search`;
    const res = await post(this.fetchFn, 'observe.log.query', 'datadog', url, headers, JSON.stringify(body), this.cfg.timeoutMs);
    const answer = await readJson<{ data?: Array<{ attributes?: { timestamp?: string; status?: string; message?: string; service?: string; attributes?: Record<string, unknown> } }> }>(
      res,
      'observe.log.query',
      'datadog',
    );
    return (answer.data ?? []).map(({ attributes: a = {} }) => ({
      time: a.timestamp ?? '',
      level: a.status ?? '',
      msg: a.message ?? '',
      fields: { ...(a.service ? { service: a.service } : {}), ...a.attributes },
    }));
  }

  private async send(lines: LogLine[]): Promise<void> {
    const entries = lines.map((l) => {
      const entry: Record<string, unknown> = {
        message: l.msg,
        status: l.level,
        date: l.time,
        service: this.cfg.service,
        ddsource: this.cfg.source,
      };
      if (this.cfg.tags.length > 0) entry.ddtags = this.cfg.tags.join(',');
      if (this.cfg.hostname) entry.hostname = this.cfg.hostname;
      for (const [k, v] of Object.entries(l.fields)) if (!RESERVED.has(k)) entry[k] = v;
      return entry;
    });
    const headers = { 'content-type': 'application/json', 'DD-API-KEY': this.cfg.apiKey };
    const url = `https://http-intake.logs.${this.cfg.site}/api/v2/logs`;
    await post(this.fetchFn, 'observe.log.send', 'datadog', url, headers, JSON.stringify(entries), this.cfg.timeoutMs);
  }
}
