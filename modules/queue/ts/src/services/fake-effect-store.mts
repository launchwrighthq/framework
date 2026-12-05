import type { Clock } from '@launchwrighthq/kernel';
import type { FakeJob } from '../drivers/queue/fake.mts';
import type { Effect } from './effects.mts';
import type { EffectStore, SubmitInput } from './effect-store.mts';

/** The effect ledger of the fake queue driver, in memory, with the guards of `PostgresEffectStore`. */
export class FakeEffectStore implements EffectStore {
  /** Every effect, by id. Tests read it. */
  readonly rows = new Map<string, Effect>();

  constructor(
    private readonly jobs: ReadonlyMap<string, FakeJob>,
    private readonly clock: Clock,
  ) {}

  private copy(e: Effect | undefined): Effect | undefined {
    return e === undefined ? undefined : structuredClone(e);
  }

  async get(name: string, key: string): Promise<Effect | undefined> {
    return this.copy([...this.rows.values()].find((e) => e.name === name && e.key === key));
  }

  async row(id: string): Promise<Effect | undefined> {
    return this.copy(this.rows.get(id));
  }

  async leaseHeld(jobId: string, owner: string): Promise<boolean> {
    const j = this.jobs.get(jobId);
    return j !== undefined && j.state === 'running' && j.leaseOwner === owner && (j.leaseUntil ?? 0) > this.clock.now();
  }

  async submit(i: SubmitInput): Promise<Effect | undefined> {
    if (!(await this.leaseHeld(i.jobId, i.owner))) return undefined;
    const now = this.clock.date();
    const found = [...this.rows.values()].find((e) => e.name === i.name && e.key === i.key);
    if (found && !i.allowed.includes(found.state)) return undefined;
    const base: Effect = found ?? {
      id: i.id,
      jobId: i.jobId,
      name: i.name,
      key: i.key,
      state: 'submitted',
      policy: i.policy,
      payload: {},
      result: null,
      lastError: null,
      calls: 0,
      checks: 0,
      nextCheckAt: null,
      holder: null,
      createdAt: now,
      submittedAt: null,
      settledAt: null,
    };
    const next: Effect = { ...base, state: 'submitted', jobId: i.jobId, policy: i.policy, payload: structuredClone(i.payload), calls: base.calls + 1, holder: i.owner, submittedAt: now, settledAt: null, nextCheckAt: null };
    this.rows.set(next.id, next);
    return this.copy(next);
  }

  private move(id: string, from: readonly string[], change: Partial<Effect>): boolean {
    const e = this.rows.get(id);
    if (!e || !from.includes(e.state)) return false;
    Object.assign(e, change);
    return true;
  }

  async confirm(id: string, result: string): Promise<boolean> {
    return this.move(id, ['submitted', 'uncertain'], { state: 'confirmed', result: JSON.parse(result) as unknown, settledAt: this.clock.date(), nextCheckAt: null });
  }

  async fail(id: string, error: string, source: 'submitted' | 'uncertain'): Promise<boolean> {
    return this.move(id, [source], { state: 'failed', lastError: error, settledAt: this.clock.date(), nextCheckAt: null });
  }

  async uncertain(id: string, error: string): Promise<boolean> {
    const e = this.rows.get(id);
    return this.move(id, ['submitted'], { state: 'uncertain', lastError: error, nextCheckAt: e?.policy === 'reconcile' ? this.clock.date() : null });
  }

  /** The sweep: each `submitted` effect of `jobId` becomes `uncertain`. Returns their ids and policies, by id. */
  expire(jobId: string): Array<Pick<Effect, 'id' | 'policy'>> {
    const moved = [...this.rows.values()].filter((e) => e.jobId === jobId && e.state === 'submitted');
    for (const e of moved) Object.assign(e, { state: 'uncertain', lastError: 'lease expired', nextCheckAt: e.policy === 'reconcile' ? this.clock.date() : null });
    return moved.map((e) => ({ id: e.id, policy: e.policy })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** The `uncertain` effects of policy `reconcile` with a check due at `at` or before, the oldest first. */
  private dueBy(at: number, match: (name: string) => boolean, limit: number): Effect[] {
    return [...this.rows.values()]
      .filter((e) => e.state === 'uncertain' && e.policy === 'reconcile' && e.nextCheckAt !== null && e.nextCheckAt.getTime() <= at && match(e.name))
      .sort((a, b) => (a.nextCheckAt?.getTime() ?? 0) - (b.nextCheckAt?.getTime() ?? 0))
      .slice(0, limit);
  }

  async due(limit: number, names: readonly string[], leaseMs: number): Promise<Effect[]> {
    const claimed = this.dueBy(this.clock.now(), (n) => names.includes(n), limit);
    for (const e of claimed) e.nextCheckAt = new Date(this.clock.now() + leaseMs);
    return claimed.map((e) => structuredClone(e));
  }

  async orphans(names: readonly string[], before: Date, limit: number): Promise<Effect[]> {
    const found = this.dueBy(before.getTime() - 1, (n) => !names.includes(n), limit);
    for (const e of found) Object.assign(e, { nextCheckAt: null, checks: e.checks + 1 });
    return found.map((e) => structuredClone(e));
  }

  async checked(id: string, nextCheckAt: Date | null): Promise<boolean> {
    const e = this.rows.get(id);
    return this.move(id, ['uncertain'], { checks: (e?.checks ?? 0) + 1, nextCheckAt });
  }

  async escalated(limit: number): Promise<Effect[]> {
    return [...this.rows.values()]
      .filter((e) => e.state === 'uncertain' && e.nextCheckAt === null && e.policy !== 'idempotent')
      .slice(0, limit)
      .map((e) => structuredClone(e));
  }

  async prune(before: Date): Promise<number> {
    let n = 0;
    for (const [id, e] of this.rows) {
      const job = e.jobId === null ? undefined : this.jobs.get(e.jobId);
      const live = job !== undefined && !['succeeded', 'dead', 'cancelled'].includes(job.state);
      if ((e.state === 'confirmed' || e.state === 'failed') && e.settledAt !== null && e.settledAt < before && !live) {
        this.rows.delete(id);
        n += 1;
      }
    }
    return n;
  }
}
