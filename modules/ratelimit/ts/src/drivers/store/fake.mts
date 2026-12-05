import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { BucketState, Step, StepResult } from '../../services/algorithm.mts';
import type { StoredBucket } from './contract.mts';
import { MemoryRateStoreDriver } from './memory.mts';

/** One recorded call of the fake store. */
export interface FakeRateCall {
  op: 'take' | 'peek' | 'reset' | 'list' | 'refund';
  key: string;
}

/**
 * A memory store for tests. It records each call. Set `down = true` to simulate an outage: every
 * call then throws, so a test sees the `onStoreError` rule of a policy.
 */
export class FakeRateStoreDriver extends MemoryRateStoreDriver {
  readonly calls: FakeRateCall[] = [];
  down = false;

  constructor() {
    super('fake');
  }

  override async take(key: string, s: Step, now: number): Promise<StepResult> {
    this.record('take', key);
    return super.take(key, s, now);
  }

  override async peek(key: string, s: Step, now: number): Promise<BucketState | undefined> {
    this.record('peek', key);
    return super.peek(key, s, now);
  }

  override async refund(key: string, s: Step, start: number, now: number): Promise<boolean> {
    this.record('refund', key);
    return super.refund(key, s, start, now);
  }

  override async reset(key: string): Promise<void> {
    this.record('reset', key);
    return super.reset(key);
  }

  override async list(prefix: string, limit: number, now: number): Promise<StoredBucket[]> {
    this.record('list', prefix);
    return super.list(prefix, limit, now);
  }

  private record(op: FakeRateCall['op'], key: string): void {
    this.calls.push({ op, key });
    if (this.down) throw new LaunchwrightError('ratelimit.store.down', 'fake rate store is down');
  }
}
