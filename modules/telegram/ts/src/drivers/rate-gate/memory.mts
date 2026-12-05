// Slots in one process, spaced evenly: one slot each `windowMs / limit` ms, with no burst. So no
// window of `windowMs`, aligned or not, holds more than `limit` slots.
import { BaseDriver } from '@launchwrighthq/kernel';
import { RATE_GATE_SPEC_VERSION, type RateGate } from './contract.mts';

export class MemoryRateGate extends BaseDriver implements RateGate {
  /** The next free time of each key (the theoretical arrival time). */
  private readonly next = new Map<string, number>();
  private readonly pauseUntil = new Map<string, number>();
  private readonly now: () => number;

  constructor(_cfg: Record<string, unknown> = {}, deps: { now?: () => number } = {}, name = 'memory') {
    super(name, RATE_GATE_SPEC_VERSION, []);
    this.now = deps.now ?? Date.now;
  }

  async take(key: string, limit: number, windowMs: number): Promise<number> {
    const now = this.now();
    const until = this.pauseUntil.get(key) ?? 0;
    if (until > now) return until - now;
    if (until !== 0) this.pauseUntil.delete(key);
    // Rounded up to a microsecond, so float error never fits one more slot in a window.
    const interval = Math.ceil((windowMs * 1000) / limit) / 1000;
    const free = this.next.get(key) ?? 0;
    if (free > now) return Math.ceil(free - now);
    this.next.set(key, now + interval);
    return 0;
  }

  async paused(key: string): Promise<number> {
    return Math.max(0, (this.pauseUntil.get(key) ?? 0) - this.now());
  }

  async pause(key: string, untilMs: number): Promise<void> {
    if ((this.pauseUntil.get(key) ?? 0) < untilMs) this.pauseUntil.set(key, untilMs);
  }
}
