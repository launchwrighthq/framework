import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type LockHolder, newestRuns, type RunRecord } from '../../services/run-record.mts';
import { lockedError, refuseYoungLock, RUN_STORE_SPEC_VERSION, type RunLock, type RunLog, type RunStore, storeError, storeName } from './contract.mts';

export const fakeRunStoreConfig = z.strictObject({
  /** The run keys that requires() names. */
  requires: z.array(z.string().min(1)).default([]),
  /** When set, acquire fails with `deploy.run.store` and this reason, as a store out of reach does. */
  unreachable: z.string().min(1).optional(),
});

/** A lock per environment in memory, with the rules of the git ref lock. */
export class MemoryRunLock implements RunLock {
  readonly holders = new Map<string, LockHolder>();
  /** Every call in order: `acquire <env> <run>`, `release <env> <run>`, `break <env>`. */
  readonly calls: string[] = [];

  constructor(private readonly unreachable?: string) {}

  async acquire(environment: string, holder: LockHolder): Promise<void> {
    this.calls.push(`acquire ${environment} ${holder.run}`);
    if (this.unreachable !== undefined) throw storeError('fake', this.unreachable, { context: { environment } });
    const held = this.holders.get(environment);
    if (held !== undefined) throw lockedError(environment, held);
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
    refuseYoungLock(environment, held, olderThanMs, now);
    this.holders.delete(environment);
    return held;
  }
}

/** The run log per environment in memory. */
export class MemoryRunLog implements RunLog {
  readonly records = new Map<string, RunRecord[]>();

  async append(environment: string, record: RunRecord): Promise<void> {
    this.records.set(environment, [...(this.records.get(environment) ?? []), structuredClone(record)]);
  }

  async read(environment: string): Promise<RunRecord[]> {
    return structuredClone(this.records.get(environment) ?? []);
  }
}

/**
 * A run store in memory. Tests read `writes` and `logWrites` in call order, and set `failWrites`
 * to make `write` and `writeLog` fail with `deploy.run.store` and that reason.
 */
export class FakeRunStore extends BaseDriver implements RunStore {
  readonly lock: MemoryRunLock;
  readonly log = new MemoryRunLog();
  /** The live record of each run, by environment, then by run id. */
  readonly live = new Map<string, Map<string, RunRecord>>();
  /** The step logs, by `<environment>/<run>/<step>`. */
  readonly stepLogs = new Map<string, string>();
  /** Every write, in call order. */
  readonly writes: Array<{ environment: string; record: RunRecord }> = [];
  /** Every writeLog, in call order. */
  readonly logWrites: Array<{ environment: string; run: string; step: string; text: string }> = [];
  failWrites: string | null = null;
  private readonly keys: string[];

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', RUN_STORE_SPEC_VERSION, []);
    const c = fakeRunStoreConfig.parse(cfg);
    this.keys = c.requires;
    this.lock = new MemoryRunLock(c.unreachable);
  }

  requires(): string[] {
    return [...this.keys];
  }

  async write(environment: string, record: RunRecord): Promise<void> {
    this.refuseWrite(environment, record.run);
    const copy = structuredClone(record);
    this.writes.push({ environment, record: copy });
    this.runsOf(environment).set(record.run, copy);
  }

  async writeLog(environment: string, run: string, step: string, text: string): Promise<void> {
    this.refuseWrite(environment, run);
    storeName('step', step);
    this.logWrites.push({ environment, run, step, text });
    this.stepLogs.set(`${environment}/${run}/${step}`, text);
  }

  async runs(environment: string, limit: number): Promise<RunRecord[]> {
    return structuredClone(newestRuns([...this.runsOf(environment).values()], await this.log.read(environment), limit));
  }

  async stepLog(environment: string, run: string, step: string): Promise<string | null> {
    const key = [storeName('environment', environment), storeName('run', run), storeName('step', step)].join('/');
    return this.stepLogs.get(key) ?? null;
  }

  async environments(): Promise<string[]> {
    const withLive = [...this.live].filter(([, runs]) => runs.size > 0).map(([env]) => env);
    const withLog = [...this.log.records].filter(([, records]) => records.length > 0).map(([env]) => env);
    return [...new Set([...withLive, ...withLog])].sort();
  }

  async prune(environment: string, keep: number): Promise<string[]> {
    const runs = this.runsOf(environment);
    const old = [...runs.keys()].sort((a, b) => b.localeCompare(a)).slice(Math.max(0, keep));
    for (const run of old) {
      runs.delete(run);
      for (const key of [...this.stepLogs.keys()]) if (key.startsWith(`${environment}/${run}/`)) this.stepLogs.delete(key);
    }
    return old;
  }

  private refuseWrite(environment: string, run: string): void {
    storeName('environment', environment);
    storeName('run', run);
    if (this.failWrites !== null) throw storeError('fake', this.failWrites, { context: { environment, run } });
  }

  private runsOf(environment: string): Map<string, RunRecord> {
    const known = this.live.get(environment);
    if (known !== undefined) return known;
    const made = new Map<string, RunRecord>();
    this.live.set(environment, made);
    return made;
  }
}
