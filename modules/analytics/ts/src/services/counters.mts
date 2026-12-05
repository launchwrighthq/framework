// Realtime counters on the cache: one key per name, window length and window start.
import type { CacheDriver } from '@launchwrighthq/cache';
import { tenantScope } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { checkEventName } from './tracking.mts';
import type { CounterOptions, Counters, CounterWindow, SeriesPoint } from './types.mts';

export const WINDOW_MS: Record<CounterWindow, number> = { minute: 60_000, hour: 3_600_000, day: 86_400_000 };

export interface CounterSettings {
  windows: CounterWindow[];
  /** How many windows of each length the cache keeps. */
  keep: number;
  now?: () => number;
}

/** Counters in fixed UTC windows. A window key expires `keep` windows after its start. */
export class CacheCounters implements Counters {
  private readonly now: () => number;

  constructor(
    private readonly cache: CacheDriver,
    private readonly opts: CounterSettings,
  ) {
    this.now = opts.now ?? Date.now;
  }

  private key(name: string, window: CounterWindow, start: number, tenantId: string | undefined): string {
    checkEventName(name);
    if (tenantId !== undefined) tenantScope(tenantId);
    return `analytics:counter:${tenantId ?? '_'}:${name}:${window}:${start}`;
  }

  private windowMs(window: CounterWindow): number {
    if (!Object.hasOwn(WINDOW_MS, window)) {
      throw new LaunchwrightError('analytics.counter.window', `Counter window "${String(window)}" is not minute, hour or day.`, { context: { window } });
    }
    return WINDOW_MS[window];
  }

  private startOf(window: CounterWindow, at: number): number {
    const ms = this.windowMs(window);
    return Math.floor(at / ms) * ms;
  }

  async incr(name: string, opts: CounterOptions & { by?: number } = {}): Promise<Partial<Record<CounterWindow, number | null>>> {
    const at = opts.at?.getTime() ?? this.now();
    const out: Partial<Record<CounterWindow, number | null>> = {};
    await Promise.all(
      this.opts.windows.map(async (w) => {
        const start = this.startOf(w, at);
        const ttl = start + this.windowMs(w) * this.opts.keep - this.now();
        out[w] = await this.cache.incr(this.key(name, w, start, opts.tenantId), opts.by ?? 1, Math.max(1, ttl));
      }),
    );
    return out;
  }

  async get(name: string, window: CounterWindow, opts: CounterOptions = {}): Promise<number> {
    const start = this.startOf(window, opts.at?.getTime() ?? this.now());
    return Number((await this.cache.get<number>(this.key(name, window, start, opts.tenantId))) ?? 0);
  }

  async series(name: string, window: CounterWindow, size: number, opts: CounterOptions = {}): Promise<SeriesPoint[]> {
    if (!Number.isInteger(size) || size < 1 || size > this.opts.keep) {
      throw new LaunchwrightError('analytics.counter.size', `A counter series has 1 to ${this.opts.keep} windows (analytics.counters.keep).`, {
        context: { size, keep: this.opts.keep },
      });
    }
    const ms = this.windowMs(window);
    const last = this.startOf(window, opts.at?.getTime() ?? this.now());
    const starts = Array.from({ length: size }, (_, i) => last - (size - 1 - i) * ms);
    const counts = await Promise.all(starts.map((s) => this.cache.get<number>(this.key(name, window, s, opts.tenantId))));
    return starts.map((s, i) => ({ bucketStart: new Date(s), count: Number(counts[i] ?? 0) }));
  }
}
