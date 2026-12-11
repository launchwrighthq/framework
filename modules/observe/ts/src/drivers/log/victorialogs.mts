import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { Batch, reportToStderr } from '../../services/batch.mts';
import { type FetchLike, globalFetch, type HttpOptions, httpConfig, post, request } from '../../services/http.mts';
import { batchConfig, type LogLine, toLine } from '../../services/records.mts';
import { type DriverStamp, type StampOption, stampOf, type TargetOption } from '../../services/stamp.mts';
import { LOG_SPEC_VERSION, type LogDriver, type LogEntry, type LogQuery, type LogRecord } from './contract.mts';

export const victoriaLogsConfig = z.strictObject({
  /** The VictoriaLogs base URL, for example `http://victorialogs:9428`. */
  url: z.url(),
  /** True: LogManager leaves this driver out when `url` is absent or empty. */
  optional: z.boolean().default(false),
  /** The value of the `service` field of each line. Default: the app of the target, else `app`. */
  service: z.string().min(1).default('app'),
  /** Fields that name the log stream (`_stream_fields`). */
  streamFields: z.array(z.string().min(1)).default(['service']),
  /** The whole `Authorization` header, for example `Bearer <token>`, when a proxy needs one. */
  authorization: z.string().min(1).optional(),
  /** The tenant of a VictoriaLogs cluster: headers `AccountID` and `ProjectID`. */
  accountId: z.string().optional(),
  projectId: z.string().optional(),
  ...batchConfig,
  ...httpConfig,
});
export type VictoriaLogsConfig = z.infer<typeof victoriaLogsConfig>;

const RESERVED = new Set(['_msg', '_time', 'level', 'service']);
/** The keys of a query row that are not fields of the line. */
const QUERY_RESERVED = new Set(['_msg', '_time', 'level', '_stream', '_stream_id']);

/**
 * Sends lines to the VictoriaLogs JSON line ingest API (`POST /insert/jsonline`).
 * Each line holds `_msg`, `_time`, `level`, `service`, `version`, `release` and the redacted fields.
 * Without a `service` in the config, `service` is the app of `target`, else `app`.
 */
export class VictoriaLogsDriver extends BaseDriver implements LogDriver {
  private readonly cfg: VictoriaLogsConfig;
  private readonly fetchFn: FetchLike;
  private readonly batch: Batch<LogLine>;
  private readonly stamp: DriverStamp;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions & StampOption & TargetOption = {}) {
    super('victorialogs', LOG_SPEC_VERSION, ['batch', 'query']);
    const app = opts.target?.app;
    this.cfg = victoriaLogsConfig.parse(app === undefined ? cfg : { service: app, ...cfg });
    this.fetchFn = opts.fetch ?? globalFetch;
    this.stamp = stampOf(opts);
    this.batch = new Batch((lines) => this.send(lines), this.cfg.batchSize, this.cfg.flushMs, reportToStderr('victorialogs'), 'victorialogs', opts.limits);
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

  /** Reads lines with LogsQL (`GET /select/logsql/query`), the newest line first. */
  async query(q: LogQuery): Promise<LogEntry[]> {
    const url = new URL(`${this.cfg.url.replace(/\/+$/, '')}/select/logsql/query`);
    url.searchParams.set('query', q.text.trim() === '' ? '*' : q.text);
    url.searchParams.set('start', q.since.toISOString());
    if (q.until) url.searchParams.set('end', q.until.toISOString());
    url.searchParams.set('limit', String(q.limit));
    const res = await request(this.fetchFn, 'observe.log.query', 'victorialogs', 'GET', url.toString(), this.authHeaders(), undefined, this.cfg.timeoutMs);
    const entries: LogEntry[] = [];
    for (const line of (await res.text()).split('\n')) {
      if (line.trim() === '') continue;
      let row: Record<string, unknown>;
      try {
        row = JSON.parse(line) as Record<string, unknown>;
      } catch (cause) {
        throw new LaunchwrightError('observe.log.query', `victorialogs: a query line is not JSON: ${line.slice(0, 80)}`, { cause });
      }
      const fields: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(row)) if (!QUERY_RESERVED.has(k)) fields[k] = v;
      entries.push({ time: String(row._time ?? ''), level: String(row.level ?? ''), msg: String(row._msg ?? ''), fields });
    }
    return entries.sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));
  }

  private authHeaders(): Record<string, string> {
    const headers: Record<string, string> = {};
    if (this.cfg.authorization) headers.authorization = this.cfg.authorization;
    if (this.cfg.accountId) headers.AccountID = this.cfg.accountId;
    if (this.cfg.projectId) headers.ProjectID = this.cfg.projectId;
    return headers;
  }

  private async send(lines: LogLine[]): Promise<void> {
    // Keeps a path prefix of the base URL, for an instance behind a proxy path.
    const url = new URL(`${this.cfg.url.replace(/\/+$/, '')}/insert/jsonline`);
    url.searchParams.set('_stream_fields', this.cfg.streamFields.join(','));
    url.searchParams.set('_msg_field', '_msg');
    url.searchParams.set('_time_field', '_time');
    const headers: Record<string, string> = { 'content-type': 'application/stream+json', ...this.authHeaders() };
    const body = lines
      .map((l) => {
        const row: Record<string, unknown> = { _msg: l.msg, _time: l.time, level: l.level, service: this.cfg.service };
        for (const [k, v] of Object.entries(l.fields)) if (!RESERVED.has(k)) row[k] = v;
        return `${JSON.stringify(row)}\n`;
      })
      .join('');
    await post(this.fetchFn, 'observe.log.send', 'victorialogs', url.toString(), headers, body, this.cfg.timeoutMs);
  }
}
