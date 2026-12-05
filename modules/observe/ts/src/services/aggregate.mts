import { BaseDriver, type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { METRICS_SPEC_VERSION, type MetricsDriver, type Tags } from '../drivers/metrics/contract.mts';
import { reportToStderr } from './batch.mts';
import { DEFAULT_SEND_LIMITS, type SendLimits, SendQueue } from './send-queue.mts';
import { redact } from './redact.mts';

export type MetricType = 'counter' | 'gauge' | 'histogram';

interface SeriesBase {
  name: string;
  tags: Tags;
  /** Epoch milliseconds of the first value in this interval. */
  start: number;
  /** Epoch milliseconds of the flush. */
  end: number;
}

/** One aggregated series of one flush interval. */
export type Series =
  | (SeriesBase & { type: 'counter'; value: number })
  | (SeriesBase & { type: 'gauge'; value: number })
  | (SeriesBase & { type: 'histogram'; values: number[]; count: number; sum: number; min: number; max: number });

function check(name: string, value: number): void {
  if (typeof name !== 'string' || name.length === 0 || !Number.isFinite(value)) {
    throw new LaunchwrightError('observe.metrics.invalid', `metric "${String(name)}" needs a name and a finite value`, {
      context: { name, value: String(value) },
    });
  }
}

function seriesKey(type: MetricType, name: string, tags: Tags): string {
  return JSON.stringify([type, name, Object.entries(tags).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))]);
}

/** Collects values between two flushes, one series per type, name and tags. */
export class MetricBuffer {
  private series = new Map<string, Series>();

  /** `clock` gives the `start` and `end` of each series. */
  constructor(private readonly clock: Clock = systemClock) {}

  record(type: MetricType, name: string, value: number, tags: Tags = {}): void {
    check(name, value);
    const clean = redact({ ...tags });
    const key = seriesKey(type, name, clean);
    const now = this.clock.now();
    const s = this.series.get(key);
    if (!s) {
      const base = { name, tags: clean, start: now, end: now };
      this.series.set(
        key,
        type === 'histogram'
          ? { ...base, type, values: [value], count: 1, sum: value, min: value, max: value }
          : { ...base, type, value },
      );
      return;
    }
    if (s.type === 'counter') s.value += value;
    else if (s.type === 'gauge') s.value = value;
    else {
      s.values.push(value);
      s.count += 1;
      s.sum += value;
      s.min = Math.min(s.min, value);
      s.max = Math.max(s.max, value);
    }
  }

  /** Returns the series of this interval and starts a new interval. */
  drain(): Series[] {
    const end = this.clock.now();
    const out = [...this.series.values()].map((s) => ({ ...s, end }));
    this.series = new Map();
    return out;
  }
}

/**
 * The base of the metrics drivers: it records into a MetricBuffer, and flush() hands the
 * aggregated series to `send`. A driver implements only `send`.
 */
export abstract class BufferedMetricsDriver extends BaseDriver implements MetricsDriver {
  private readonly buffer: MetricBuffer;
  private readonly queue: SendQueue<Series[]>;

  /**
   * With `intervalMs` above 0, a timer flushes at that interval. The timer does not keep the process
   * alive. `clock` gives the times of the series. `limits` caps the flushes that wait for a send.
   */
  constructor(name: string, capabilities: string[], intervalMs = 0, clock: Clock = systemClock, limits: SendLimits = DEFAULT_SEND_LIMITS) {
    super(name, METRICS_SPEC_VERSION, capabilities);
    this.buffer = new MetricBuffer(clock);
    this.queue = new SendQueue(name, (series) => this.send(series), limits);
    if (intervalMs > 0) {
      const report = reportToStderr(name, clock);
      setInterval(() => {
        this.flush().catch(report);
      }, intervalMs).unref();
    }
  }

  counter(name: string, value = 1, tags?: Tags): void {
    this.buffer.record('counter', name, value, tags);
  }

  gauge(name: string, value: number, tags?: Tags): void {
    this.buffer.record('gauge', name, value, tags);
  }

  histogram(name: string, value: number, tags?: Tags): void {
    this.buffer.record('histogram', name, value, tags);
  }

  /** Sends the series of this interval. Sends run one after the other. With no series, waits for the queue. */
  flush(): Promise<void> {
    const series = this.buffer.drain();
    return series.length === 0 ? this.queue.idle() : this.queue.enqueue(series);
  }

  /** The flushes that wait for a send, the one in flight included. */
  get pendingBatches(): number {
    return this.queue.pending;
  }

  protected abstract send(series: Series[]): Promise<void>;
}
