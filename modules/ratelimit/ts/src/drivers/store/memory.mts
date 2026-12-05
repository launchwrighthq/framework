import { BaseDriver } from '@launchwrighthq/kernel';
import { type BucketState, keepMs, type Step, step, type StepResult } from '../../services/algorithm.mts';
import { RATE_STORE_SPEC_VERSION, type RateStoreDriver, type StoredBucket } from './contract.mts';

interface Entry {
  state: BucketState;
  expiresAt: number;
}

/** Buckets in process memory. One process only. A bucket goes after its keep time. */
export class MemoryRateStoreDriver extends BaseDriver implements RateStoreDriver {
  protected readonly buckets = new Map<string, Entry>();
  private lastSweep = 0;

  constructor(name = 'memory') {
    super(name, RATE_STORE_SPEC_VERSION, ['fixed-window', 'sliding-window', 'token-bucket', 'list', 'anchored', 'refund']);
  }

  /** The number of buckets that the store holds, expired ones included until the next sweep. */
  get size(): number {
    return this.buckets.size;
  }

  async take(key: string, s: Step, now: number): Promise<StepResult> {
    const result = step(s, this.live(key, now), now);
    this.buckets.set(key, { state: { ...result.state }, expiresAt: now + keepMs(s, now, result.state.start) });
    if (now - this.lastSweep >= 1_000) this.dropExpired(now);
    return { ok: result.ok, state: { ...result.state } };
  }

  async refund(key: string, s: Step, start: number, now: number): Promise<boolean> {
    const state = this.live(key, now);
    const e = this.buckets.get(key);
    if (state === undefined || e === undefined) return false;
    if (s.algorithm === 'token-bucket') {
      const current = step({ ...s, cost: 0 }, state, now).state;
      e.state = { ...current, count: Math.min(s.capacity, current.count + s.cost) };
      return true;
    }
    if (state.start !== start) return false;
    e.state = { ...state, count: Math.max(0, state.count - s.cost) };
    return true;
  }

  async peek(key: string, _s: Step, now: number): Promise<BucketState | undefined> {
    const state = this.live(key, now);
    return state === undefined ? undefined : { ...state };
  }

  async reset(key: string): Promise<void> {
    this.buckets.delete(key);
  }

  async list(prefix: string, limit: number, now: number): Promise<StoredBucket[]> {
    const out: StoredBucket[] = [];
    for (const [key, e] of this.buckets) {
      if (out.length >= limit) break;
      if (key.startsWith(prefix) && e.expiresAt > now) out.push({ key, state: { ...e.state } });
    }
    return out.sort((a, b) => a.key.localeCompare(b.key));
  }

  private live(key: string, now: number): BucketState | undefined {
    const e = this.buckets.get(key);
    if (e === undefined) return undefined;
    if (e.expiresAt <= now) {
      this.buckets.delete(key);
      return undefined;
    }
    return e.state;
  }

  private dropExpired(now: number): void {
    this.lastSweep = now;
    for (const [key, e] of this.buckets) if (e.expiresAt <= now) this.buckets.delete(key);
  }
}
