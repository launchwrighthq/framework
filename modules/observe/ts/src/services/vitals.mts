// One bounded vitals line per process per interval: requests, errors, a p95 from fixed buckets,
// SQL time by role and statement family, pool gauges, checkout wait, event loop lag, GC pauses and
// heap size. It runs in every process on purpose and never takes a leader lock: one line per
// process answers "one bad process or all of them". It works with the metrics driver `none`.
import { randomUUID } from 'node:crypto';
import { memoryUsage } from 'node:process';
import { constants as perfConstants, monitorEventLoopDelay, PerformanceObserver } from 'node:perf_hooks';
import { type Clock, LaunchwrightError, type Logger } from '@launchwrighthq/kernel';

/** Latency buckets in milliseconds. The line does not grow with traffic. */
export const VITALS_BUCKETS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000] as const;

/** The status class of one answered request, or `aborted` when the client left first. */
export type VitalsStatus = '1xx' | '2xx' | '3xx' | '4xx' | '5xx' | 'aborted';

/**
 * What feeds the vitals line (token `VITALS_SINK`): `http` notes each request, and the Db of `db`
 * notes its SQL time, checkout wait and pool gauges (`watchDbVitals`).
 */
export interface VitalsSink {
  noteRequest(status: VitalsStatus, latencyMs: number): void;
  noteSql(role: ConnectionRole, family: SqlFamily, ms: number): void;
  noteCheckoutWait(role: ConnectionRole, ms: number): void;
  registerPool(role: ConnectionRole, reader: () => PoolGauge): void;
}

export type StatusClass = VitalsStatus;
/** The role of a database connection. `VitalsRole` of `db` has these values. */
export type ConnectionRole = 'primary' | 'replica';
/** The family of a SQL statement. `VitalsSqlFamily` of `db` has these values. */
export type SqlFamily = 'select' | 'insert' | 'update' | 'delete' | 'other';
const ROLES: readonly ConnectionRole[] = ['primary', 'replica'];
const FAMILIES: readonly SqlFamily[] = ['select', 'insert', 'update', 'delete', 'other'];

export interface DurationWindow {
  count: number;
  totalMs: number;
  maxMs: number;
}

/** The live gauges of a connection pool, read when the line is written. */
export interface PoolGauge {
  total: number;
  idle: number;
  waiting: number;
}

/** The runtime readings of the line. Each read closes its window. */
export interface VitalsRuntime {
  /** Event loop lag in milliseconds since the last read. */
  loopLag(): { mean: number; max: number };
  /** Garbage collections since the last read. */
  gc(): { count: number; major: number; totalMs: number; maxMs: number };
  /** The used heap in MB. */
  heapMb(): number;
  /** Stops the runtime observers. */
  close(): void;
}

/** The Node readings: `monitorEventLoopDelay`, a `gc` performance observer and `memoryUsage`. */
export function nodeVitalsRuntime(): VitalsRuntime {
  const delay = monitorEventLoopDelay({ resolution: 20 });
  delay.enable();
  const gc = { count: 0, major: 0, totalMs: 0, maxMs: 0 };
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      gc.count += 1;
      if ((entry as { detail?: { kind?: number } }).detail?.kind === perfConstants.NODE_PERFORMANCE_GC_MAJOR) gc.major += 1;
      gc.totalMs += entry.duration;
      gc.maxMs = Math.max(gc.maxMs, entry.duration);
    }
  });
  observer.observe({ entryTypes: ['gc'] });
  return {
    loopLag() {
      const mean = delay.mean / 1e6;
      const max = delay.max / 1e6;
      delay.reset();
      return { mean: Number.isFinite(mean) ? Math.round(mean * 100) / 100 : 0, max: Number.isFinite(max) ? Math.round(max) : 0 };
    },
    gc() {
      const out = { count: gc.count, major: gc.major, totalMs: Math.round(gc.totalMs), maxMs: Math.round(gc.maxMs) };
      Object.assign(gc, { count: 0, major: 0, totalMs: 0, maxMs: 0 });
      return out;
    },
    heapMb: () => Math.round(memoryUsage().heapUsed / 1024 / 1024),
    close() {
      delay.disable();
      observer.disconnect();
    },
  };
}

interface Window {
  requests: number;
  err4xx: number;
  err5xx: number;
  aborted: number;
  counts: number[];
  over: number;
  sql: Record<ConnectionRole, Record<SqlFamily, DurationWindow>>;
  checkout: Record<ConnectionRole, DurationWindow>;
}

const duration = (): DurationWindow => ({ count: 0, totalMs: 0, maxMs: 0 });

function emptyWindow(): Window {
  return {
    requests: 0,
    err4xx: 0,
    err5xx: 0,
    aborted: 0,
    counts: VITALS_BUCKETS.map(() => 0),
    over: 0,
    sql: Object.fromEntries(ROLES.map((r) => [r, Object.fromEntries(FAMILIES.map((f) => [f, duration()]))])) as Window['sql'],
    checkout: Object.fromEntries(ROLES.map((r) => [r, duration()])) as Window['checkout'],
  };
}

function note(w: DurationWindow, ms: number): void {
  w.count += 1;
  w.totalMs += ms;
  w.maxMs = Math.max(w.maxMs, ms);
}

/**
 * The bucket bound at or below which 95% of the requests fell, or null when the window has no
 * request. When the 95th percentile is past the top bucket, it is the top bucket: a floor, and
 * `over` says how many requests it is a floor for.
 */
function p95(w: Window): number | null {
  const measured = w.counts.reduce((a, b) => a + b, 0) + w.over;
  if (measured === 0) return null;
  const target = Math.ceil(measured * 0.95);
  let seen = 0;
  for (const [i, bound] of VITALS_BUCKETS.entries()) {
    seen += w.counts[i] ?? 0;
    if (seen >= target) return bound;
  }
  return VITALS_BUCKETS[VITALS_BUCKETS.length - 1] as number;
}

export interface VitalsOptions {
  clock: Clock;
  /** The runtime readings. Default: `nodeVitalsRuntime()`. */
  runtime?: VitalsRuntime;
  /** Tells two processes apart in one stream. Default: 8 random hex characters per process. */
  instanceId?: string;
}

/** The per-process vitals. `http` feeds it through `VITALS_SINK`, the Db of `db` through `watchDbVitals`; `line()` closes the window. */
export class Vitals implements VitalsSink {
  readonly instanceId: string;
  private window = emptyWindow();
  private readonly pools = new Map<ConnectionRole, () => PoolGauge>();
  private readonly startedAt: number;
  private readonly clock: Clock;
  private readonly runtime: VitalsRuntime;
  private ticker: AbortController | undefined;
  private loop: Promise<void> | undefined;

  constructor(opts: VitalsOptions) {
    this.clock = opts.clock;
    this.runtime = opts.runtime ?? nodeVitalsRuntime();
    this.instanceId = opts.instanceId ?? randomUUID().slice(0, 8);
    this.startedAt = this.clock.now();
  }

  /** One finished request. */
  noteRequest(status: StatusClass, latencyMs: number): void {
    const w = this.window;
    w.requests += 1;
    if (status === '4xx') w.err4xx += 1;
    else if (status === '5xx') w.err5xx += 1;
    else if (status === 'aborted') w.aborted += 1;
    const i = VITALS_BUCKETS.findIndex((b) => latencyMs <= b);
    if (i === -1) w.over += 1;
    else w.counts[i] = (w.counts[i] ?? 0) + 1;
  }

  /** One SQL statement, by connection role and statement family. */
  noteSql(role: ConnectionRole, family: SqlFamily, ms: number): void {
    note(this.window.sql[role][family], ms);
  }

  /** The wait for one pool connection. */
  noteCheckoutWait(role: ConnectionRole, ms: number): void {
    note(this.window.checkout[role], ms);
  }

  /** Registers the gauge reader of a pool. The line reads it at write time. */
  registerPool(role: ConnectionRole, reader: () => PoolGauge): void {
    this.pools.set(role, reader);
  }

  /** The vitals line of the window since the last call. Reading it starts a new window. */
  line(): Record<string, unknown> {
    const w = this.window;
    this.window = emptyWindow();
    return {
      vitals: true,
      instanceId: this.instanceId,
      uptimeS: Math.round((this.clock.now() - this.startedAt) / 1000),
      requests: w.requests,
      err4xx: w.err4xx,
      err5xx: w.err5xx,
      aborted: w.aborted,
      over: w.over,
      p95: p95(w),
      sql: w.sql,
      checkoutWaitMs: w.checkout,
      pool: Object.fromEntries([...this.pools].map(([role, read]) => [role, read()])),
      eventLoopLagMs: this.runtime.loopLag(),
      gcMs: this.runtime.gc(),
      heapMb: this.runtime.heapMb(),
    };
  }

  /** Writes `vitals` with the line on `log` every `intervalMs`, until `stop()`. */
  start(log: Logger, intervalMs: number): void {
    if (this.ticker) throw new LaunchwrightError('observe.vitals.started', 'the vitals line is already running');
    const ticker = new AbortController();
    this.ticker = ticker;
    this.loop = (async () => {
      while (!ticker.signal.aborted) {
        try {
          await this.clock.sleep(intervalMs, ticker.signal);
        } catch (error) {
          if (ticker.signal.aborted) return;
          throw error;
        }
        log.info('vitals', this.line());
      }
    })();
  }

  /** Stops the interval and the runtime observers. */
  async stop(): Promise<void> {
    this.ticker?.abort();
    this.ticker = undefined;
    await this.loop;
    this.runtime.close();
  }
}
