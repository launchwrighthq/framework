import { uuidv7 } from '@launchwrighthq/db';
import { BaseDriver, type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { checkEnqueue } from '../../services/checks.mts';
import { kindMatches } from '../../services/lanes.mts';
import {
  type ClaimedJob,
  checkEvent,
  type DeadJob,
  DEFAULT_LEASE_LOSS,
  type EnqueueInput,
  enqueueTrace,
  jobDedupeKey,
  type JobState,
  type KindStats,
  type LeaseLossPolicy,
  type LeaseLostHook,
  type LostLease,
  QUEUE_SPEC_VERSION,
  type QueueDriver,
} from './contract.mts';
import { FakeEffectStore } from '../../services/fake-effect-store.mts';

/** One job of the fake driver, with the columns of contracts/jobs/table.json. */
export interface FakeJob extends ClaimedJob {
  state: JobState;
  leaseOwner: string | null;
  leaseUntil: number | null;
  updatedAt: number;
  leaseLosses: number;
  generation: number;
  cancelRequestedAt: number | null;
  pausedFrom: 'queued' | 'failed' | 'waiting' | null;
  result: unknown;
  /** The wait event that the end of the job resumes. */
  notify: string | null;
}

const LIVE: JobState[] = ['queued', 'running', 'failed', 'waiting', 'paused'];
const ENDED: JobState[] = ['succeeded', 'dead', 'cancelled'];

/**
 * An in-memory queue for tests. It keeps the state machine of contracts/jobs/states.json, the
 * lease loss rules, waits, operator controls and the effect ledger, as the `postgres` driver does.
 */
export class FakeQueueDriver extends BaseDriver implements QueueDriver {
  /** Every job, by id. Tests read it. */
  readonly jobs = new Map<string, FakeJob>();
  /** Paused kind patterns, with the actor and reason. */
  readonly pauses = new Map<string, { actorId: string; reason: string }>();
  readonly effects: FakeEffectStore;
  readonly clock: Clock;
  /** Resume events that came before their suspend. */
  private readonly early = new Set<string>();

  constructor(deps: { clock?: Clock | undefined } = {}) {
    super('fake', QUEUE_SPEC_VERSION, ['delay', 'priority', 'deadLetter', 'dedupe', 'notify']);
    this.clock = deps.clock ?? systemClock;
    this.effects = new FakeEffectStore(this.jobs, this.clock);
  }

  async enqueue(j: EnqueueInput): Promise<string> {
    checkEnqueue(this, j);
    const dedupeKey = j.dedupeKey === undefined ? null : jobDedupeKey(j.tenantId, j.dedupeKey);
    if (dedupeKey !== null) {
      for (const job of this.jobs.values()) {
        if (job.kind === j.kind && job.dedupeKey === dedupeKey && LIVE.includes(job.state)) return job.id;
      }
    }
    const id = uuidv7();
    const trace = enqueueTrace(j);
    this.jobs.set(id, {
      id,
      kind: j.kind,
      payload: structuredClone(j.payload ?? {}),
      tenantId: j.tenantId,
      priority: j.priority ?? 0,
      runAt: j.runAt ?? this.clock.date(),
      attempts: 0,
      maxAttempts: j.maxAttempts ?? 5,
      lastError: null,
      dedupeKey,
      state: 'queued',
      leaseOwner: null,
      leaseUntil: null,
      updatedAt: this.clock.now(),
      leaseLosses: 0,
      generation: 0,
      cancelRequestedAt: null,
      pausedFrom: null,
      result: null,
      notify: j.notify ?? null,
      ...(trace !== null ? { trace } : {}),
    });
    return id;
  }

  private paused(kind: string): boolean {
    return [...this.pauses.keys()].some((p) => kindMatches(p, kind));
  }

  async claim(kinds: string[], owner: string, leaseMs: number, limit: number): Promise<ClaimedJob[]> {
    const now = this.clock.now();
    const due = [...this.jobs.values()]
      .filter((j) => (j.state === 'queued' || j.state === 'failed') && j.runAt.getTime() <= now && (kinds.length === 0 || kinds.includes(j.kind)) && !this.paused(j.kind))
      .sort((a, b) => b.priority - a.priority || a.runAt.getTime() - b.runAt.getTime())
      .slice(0, Math.max(0, limit));
    return due.map((j) => {
      Object.assign(j, { state: 'running', leaseOwner: owner, leaseUntil: now + leaseMs, attempts: j.attempts + 1, updatedAt: now });
      return this.copy(j);
    });
  }

  private copy(j: FakeJob): ClaimedJob {
    return {
      id: j.id,
      kind: j.kind,
      payload: structuredClone(j.payload),
      tenantId: j.tenantId,
      priority: j.priority,
      runAt: new Date(j.runAt),
      attempts: j.attempts,
      maxAttempts: j.maxAttempts,
      lastError: j.lastError,
      dedupeKey: j.dedupeKey,
      leaseLosses: j.leaseLosses,
      generation: j.generation,
      ...(j.trace ? { trace: j.trace } : {}),
    };
  }

  private running(id: string, owner: string | undefined, action: string): FakeJob {
    const j = this.jobs.get(id);
    if (!j || j.state !== 'running' || (owner !== undefined && j.leaseOwner !== owner)) {
      throw new LaunchwrightError('queue.job.state', `Cannot ${action} job ${id}: it is not running under this lease. It was cancelled, or its lease ended.`, {
        context: { id, action },
      });
    }
    return j;
  }

  /** Changes a job. A move to an end state resumes the `notify` event of the job. */
  private set(j: FakeJob, change: Partial<FakeJob>): void {
    const was = j.state;
    Object.assign(j, change, { updatedAt: this.clock.now() });
    if (j.notify !== null && ENDED.includes(j.state) && !ENDED.includes(was)) this.wake(j.notify);
  }

  async complete(id: string, owner?: string, result?: string | null): Promise<void> {
    const parsed = result === undefined || result === null ? null : (JSON.parse(result) as unknown);
    this.set(this.running(id, owner, 'complete'), { state: 'succeeded', leaseOwner: null, leaseUntil: null, cancelRequestedAt: null, result: parsed });
  }

  async fail(id: string, error: string, retryAt?: Date, owner?: string): Promise<void> {
    const j = this.running(id, owner, 'fail');
    const retry = retryAt !== undefined && j.attempts < j.maxAttempts;
    this.set(j, {
      state: retry ? 'failed' : 'dead',
      runAt: retry ? new Date(retryAt) : j.runAt,
      generation: retry ? j.generation + 1 : j.generation,
      lastError: error,
      leaseOwner: null,
      leaseUntil: null,
    });
  }

  async heartbeat(id: string, leaseMs: number, owner?: string): Promise<boolean> {
    const j = this.running(id, owner, 'heartbeat');
    j.leaseUntil = this.clock.now() + leaseMs;
    return j.cancelRequestedAt !== null;
  }

  async sweep(policies?: ReadonlyMap<string, LeaseLossPolicy>, onLeaseLost?: LeaseLostHook): Promise<number> {
    const now = this.clock.now();
    const lost: LostLease[] = [];
    let n = 0;
    for (const j of this.jobs.values()) {
      const ended = j.leaseUntil !== null && j.leaseUntil < now;
      if (j.state === 'paused' && j.pausedFrom === 'waiting' && ended) this.set(j, { pausedFrom: 'queued', leaseOwner: null, leaseUntil: null });
      if (j.state === 'waiting' && ended) {
        this.queue(j);
        n += 1;
      }
      // With policies, a kind that they do not name belongs to another worker's sweep.
      const policy = policies === undefined ? DEFAULT_LEASE_LOSS : policies.get(j.kind);
      if (j.state === 'running' && ended && policy !== undefined) {
        const owner = j.leaseOwner;
        this.loseLease(j, policy);
        lost.push({ id: j.id, kind: j.kind, payload: structuredClone(j.payload), tenantId: j.tenantId, state: j.state, leaseLosses: j.leaseLosses, owner });
        n += 1;
      }
    }
    if (onLeaseLost) for (const job of lost) await onLeaseLost(job);
    return n;
  }

  private queue(j: FakeJob): void {
    this.set(j, { state: 'queued', runAt: this.clock.date(), leaseOwner: null, leaseUntil: null, generation: j.generation + 1 });
  }

  /** The lease loss rules of contracts/jobs/states.json for one expired running job. */
  private loseLease(j: FakeJob, policy: LeaseLossPolicy): void {
    const losses = j.leaseLosses + 1;
    const [effect] = this.effects.expire(j.id).filter((e) => e.policy !== 'idempotent').map((e) => e.id);
    const base = { leaseLosses: losses, leaseOwner: null, leaseUntil: null, lastError: 'lease expired' };
    if (losses >= policy.maxLosses) return this.set(j, { ...base, state: 'dead', lastError: `lease lost ${losses} times` });
    if (effect !== undefined) return this.set(j, { ...base, state: 'waiting', attempts: j.attempts - 1, leaseOwner: `effect.settled:${effect}` });
    if (policy.mode === 'hold') return this.set(j, { ...base, state: 'waiting', attempts: j.attempts - 1, leaseOwner: `job.held:${j.id}` });
    if (policy.mode === 'fail') return this.set(j, { ...base, state: 'dead' });
    this.set(j, { ...base, attempts: j.attempts - 1 });
    this.queue(j);
  }

  async suspend(id: string, event: string, until: Date | null, owner?: string): Promise<void> {
    checkEvent(event);
    const j = this.running(id, owner, 'suspend');
    j.attempts -= 1;
    if (this.early.delete(event)) return this.queue(j);
    this.set(j, { state: 'waiting', leaseOwner: event, leaseUntil: until === null ? null : until.getTime() });
  }

  async resume(event: string): Promise<number> {
    return this.wake(checkEvent(event));
  }

  /** Queues the jobs that wait for `event`. With none, keeps the event for the next `suspend`. */
  private wake(event: string): number {
    let woken = 0;
    let held = 0;
    for (const j of this.jobs.values()) {
      if (j.leaseOwner !== event) continue;
      if (j.state === 'waiting') {
        this.queue(j);
        woken += 1;
      } else if (j.state === 'paused' && j.pausedFrom === 'waiting') {
        this.set(j, { pausedFrom: 'queued', leaseOwner: null, leaseUntil: null });
        held += 1;
      }
    }
    if (woken + held === 0) this.early.add(event);
    return woken;
  }

  async stopCancelled(id: string, owner?: string): Promise<void> {
    this.set(this.running(id, owner, 'stop'), { state: 'cancelled', leaseOwner: null, leaseUntil: null });
  }

  private find(id: string, states: JobState[], action: string): FakeJob {
    const j = this.jobs.get(id);
    if (!j || !states.includes(j.state)) throw new LaunchwrightError('queue.job.state', `Cannot ${action} job ${id} in its state.`, { context: { id, action } });
    return j;
  }

  /** Operator action: cancels a job that is not running, or asks a running one to stop at its next heartbeat. */
  async cancel(id: string): Promise<'cancelled' | 'requested'> {
    const j = this.find(id, LIVE, 'cancel');
    if (j.state === 'running') {
      j.cancelRequestedAt ??= this.clock.now();
      return 'requested';
    }
    this.set(j, { state: 'cancelled', pausedFrom: null, leaseOwner: null, leaseUntil: null });
    return 'cancelled';
  }

  /** Operator action: pauses a queued, failed or waiting job. */
  async pause(id: string): Promise<void> {
    const j = this.find(id, ['queued', 'failed', 'waiting'], 'pause');
    this.set(j, { pausedFrom: j.state as 'queued' | 'failed' | 'waiting', state: 'paused' });
  }

  /** Operator action: returns a paused job to the state in `paused_from`. */
  async unpause(id: string): Promise<void> {
    const j = this.find(id, ['paused'], 'resume');
    const to = j.pausedFrom ?? 'queued';
    if (to === 'queued') this.queue(j);
    else this.set(j, { state: to, generation: to === 'failed' ? j.generation + 1 : j.generation });
    j.pausedFrom = null;
  }

  async pauseKind(pattern: string, actorId: string, reason: string): Promise<void> {
    this.pauses.set(pattern, { actorId, reason });
  }

  async unpauseKind(pattern: string): Promise<boolean> {
    return this.pauses.delete(pattern);
  }

  /** Operator action: moves a dead job back to `queued` with `attempts = 0` and `lease_losses = 0`. */
  async replay(id: string): Promise<void> {
    const j = this.find(id, ['dead'], 'replay');
    this.set(j, { attempts: 0, leaseLosses: 0, lastError: null });
    this.queue(j);
  }

  async deadLetters(limit: number): Promise<DeadJob[]> {
    return [...this.jobs.values()]
      .filter((j) => j.state === 'dead')
      .sort((a, b) => a.updatedAt - b.updatedAt)
      .slice(0, limit)
      .map((j) => ({ id: j.id, kind: j.kind, payload: structuredClone(j.payload), tenantId: j.tenantId, attempts: j.attempts, lastError: j.lastError }));
  }

  async stats(): Promise<KindStats[]> {
    const now = this.clock.now();
    const out = new Map<string, KindStats>();
    for (const j of this.jobs.values()) {
      const ready = (j.state === 'queued' || j.state === 'failed') && j.runAt.getTime() <= now;
      if (!ready && j.state !== 'dead') continue;
      const s = out.get(j.kind) ?? { kind: j.kind, depth: 0, oldestAgeSeconds: 0, dead: 0 };
      if (ready) {
        s.depth += 1;
        s.oldestAgeSeconds = Math.max(s.oldestAgeSeconds, (now - j.runAt.getTime()) / 1000);
      } else s.dead += 1;
      out.set(j.kind, s);
    }
    return [...out.values()].sort((a, b) => (a.kind < b.kind ? -1 : 1));
  }

  async prune(before: Date): Promise<number> {
    let n = 0;
    for (const [id, j] of this.jobs) {
      if (!LIVE.includes(j.state) && j.updatedAt < before.getTime()) {
        this.jobs.delete(id);
        n += 1;
      }
    }
    return n;
  }
}
