import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import type { LogDriver, LogRecord } from '../drivers/log/contract.mts';
import { reportToStderr } from './batch.mts';
import { redactText } from './redact.mts';

export interface LogBudgetOptions {
  /** The most lines per key in one window. */
  perKey: number;
  /** The window length in milliseconds. A window starts at the first line of its key. */
  windowMs: number;
  /** The budget key of a record. The default is the message. */
  key?: (record: LogRecord) => string;
  /** The time source of the windows. Default: `systemClock`. */
  clock?: Clock;
}

interface Window {
  start: number;
  count: number;
  suppressed: number;
  timer: NodeJS.Timeout | undefined;
}

/** Above this many open windows, write() drops the windows that ended without suppressed lines. */
const SWEEP_AT = 1000;

class BudgetLogDriver implements LogDriver {
  readonly name: string;
  readonly specVersion: string;
  readonly capabilities: ReadonlySet<string>;
  private readonly windows = new Map<string, Window>();
  private readonly keyOf: (record: LogRecord) => string;
  private readonly report: (err: unknown) => void;
  private readonly clock: Clock;

  constructor(
    private readonly inner: LogDriver,
    private readonly opts: LogBudgetOptions,
  ) {
    this.name = inner.name;
    this.specVersion = inner.specVersion;
    this.capabilities = inner.capabilities;
    this.keyOf = opts.key ?? ((r) => r.msg);
    this.clock = opts.clock ?? systemClock;
    this.report = reportToStderr('logBudget', this.clock);
  }

  supports(cap: string): boolean {
    return this.inner.supports(cap);
  }

  async write(record: LogRecord): Promise<void> {
    const key = this.keyOf(record);
    const now = this.clock.now();
    let w = this.windows.get(key);
    if (w && now - w.start >= this.opts.windowMs) {
      await this.close(key, w);
      w = undefined;
    }
    if (!w) {
      if (this.windows.size >= SWEEP_AT) this.sweep(now);
      w = { start: now, count: 0, suppressed: 0, timer: undefined };
      this.windows.set(key, w);
    }
    if (w.count < this.opts.perKey) {
      w.count += 1;
      return this.inner.write(record);
    }
    w.suppressed += 1;
    if (!w.timer) {
      const open = w;
      open.timer = setTimeout(() => {
        this.close(key, open).catch(this.report);
      }, open.start + this.opts.windowMs - now);
      open.timer.unref();
    }
  }

  /**
   * Writes a summary of each key with suppressed lines so far, then flushes the inner driver. It
   * stops the window timers: a line that the window suppresses later starts a new one.
   */
  async flush(): Promise<void> {
    for (const [key, w] of this.windows) {
      if (w.timer) clearTimeout(w.timer);
      w.timer = undefined;
      await this.summarize(key, w);
    }
    await this.inner.flush();
  }

  /** Ends a window: drops it and writes its summary line. */
  private async close(key: string, w: Window): Promise<void> {
    if (w.timer) clearTimeout(w.timer);
    w.timer = undefined;
    if (this.windows.get(key) === w) this.windows.delete(key);
    await this.summarize(key, w);
  }

  private async summarize(key: string, w: Window): Promise<void> {
    if (w.suppressed === 0) return;
    const n = w.suppressed;
    w.suppressed = 0;
    await this.inner.write({ level: 'warn', msg: `${key} suppressed ${n} lines`, fields: { budgetKey: redactText(key), suppressed: n } });
  }

  private sweep(now: number): void {
    for (const [key, w] of this.windows) {
      if (w.suppressed === 0 && now - w.start >= this.opts.windowMs) this.windows.delete(key);
    }
  }
}

/**
 * Wraps a log driver with a budget: at most `perKey` lines per key in each window of `windowMs`.
 * Each further line of the key is dropped. When the window ends, the wrapper writes one line
 * `"<key> suppressed <n> lines"` at level `warn`. flush() writes the counts so far.
 */
export function logBudget(driver: LogDriver, opts: LogBudgetOptions): LogDriver {
  if (!Number.isInteger(opts.perKey) || opts.perKey < 1 || !Number.isInteger(opts.windowMs) || opts.windowMs < 1) {
    throw new LaunchwrightError('observe.budget.invalid', 'logBudget needs a positive integer perKey and windowMs', {
      context: { perKey: opts.perKey, windowMs: opts.windowMs },
    });
  }
  return new BudgetLogDriver(driver, opts);
}
