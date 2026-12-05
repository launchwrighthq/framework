import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { LockHolder, RunLock, RunLog, RunRecord, RunStore } from '../services/run-record.mts';

/** A lock per environment in memory, with the rules of the origin ref lock. */
export class MemoryRunLock implements RunLock {
  readonly holders = new Map<string, LockHolder>();
  /** Every call in order: `acquire <env> <run>`, `release <env> <run>`, `break <env>`. */
  readonly calls: string[] = [];

  async acquire(environment: string, holder: LockHolder): Promise<void> {
    this.calls.push(`acquire ${environment} ${holder.run}`);
    const held = this.holders.get(environment);
    if (held !== undefined) {
      throw new LaunchwrightError('deploy.run.locked', `environment ${environment} is locked by run ${held.run} on ${held.host} since ${held.startedAt}`, { context: { environment, ...held } });
    }
    this.holders.set(environment, holder);
  }

  async release(environment: string, run: string): Promise<void> {
    this.calls.push(`release ${environment} ${run}`);
    if (this.holders.get(environment)?.run === run) this.holders.delete(environment);
  }

  async break(environment: string, olderThanMs: number, now: Date): Promise<LockHolder | null> {
    this.calls.push(`break ${environment}`);
    const held = this.holders.get(environment);
    if (held === undefined) return null;
    if (now.getTime() - Date.parse(held.startedAt) < olderThanMs) {
      throw new LaunchwrightError('deploy.run.lock-young', `the lock of ${environment} by run ${held.run} is younger than ${olderThanMs / 60_000} minutes`, { context: { environment, ...held } });
    }
    this.holders.delete(environment);
    return held;
  }
}

/** The run log per environment in memory. */
export class MemoryRunLog implements RunLog {
  readonly records = new Map<string, RunRecord[]>();

  async append(environment: string, record: RunRecord): Promise<void> {
    this.records.set(environment, [...(this.records.get(environment) ?? []), record]);
  }

  async read(environment: string): Promise<RunRecord[]> {
    return [...(this.records.get(environment) ?? [])];
  }
}

/** A lock and a log in memory. */
export function memoryRunStore(): RunStore & { lock: MemoryRunLock; log: MemoryRunLog } {
  return { lock: new MemoryRunLock(), log: new MemoryRunLog() };
}
