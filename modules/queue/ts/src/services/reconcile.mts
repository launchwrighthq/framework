// The reconciler: settles uncertain effects with the checks that a project registers.
import { type Clock, defineEvent, LaunchwrightError, type Logger, systemClock } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { errorText } from '../drivers/queue/contract.mts';
import type { EffectStore } from './effect-store.mts';
import { type Effect, effectResultText, type EffectQuota, QUOTA_HOLD_KEY, type ReconcileCheck, type Reconciled, settledEvent } from './effects.mts';
import { backoffMs, DEFAULT_BACKOFF } from './job.mts';

/** The event and log line of an effect that waits for an operator. */
export const EFFECT_ESCALATED = 'queue.effect.escalated';

/** The interval task of the reconcile pass. */
export const RECONCILE_TASK = 'queue.effects.reconcile';

/** How long a pass holds a claimed effect for its check. A pass that stops lets it fall due again after this. */
export const CHECK_LEASE_MS = 300_000;

/** The default of `queue.effects.orphanSeconds`, in milliseconds. */
export const ORPHAN_MS = 600_000;

/** The payload of `queue.effect.escalated`. */
export interface EscalatedEffect {
  id: string;
  name: string;
  key: string;
  jobId: string | null;
  checks: number;
  reason: string;
}

/** The payload of `queue.effect.escalated` on the event bus, with the keys of the Python queue. */
export interface EffectEscalatedEvent {
  id: string;
  name: string;
  key: string;
  job_id: string | null;
  checks: number;
  reason: string;
}

/** The kernel event of an escalation. The outbox transport carries it, though its name starts with `queue.`. */
export const effectEscalated = defineEvent<EffectEscalatedEvent>(EFFECT_ESCALATED);

export function escalatedEvent(e: EscalatedEffect): EffectEscalatedEvent {
  return { id: e.id, name: e.name, key: e.key, job_id: e.jobId, checks: e.checks, reason: e.reason };
}

/**
 * The leader lock of the pass of a process with the checks `names`. The replicas of one app share
 * it, so one of them runs the pass. An app or a runtime with other checks gets its own lock and
 * its own pass, because `due` gives each pass only the effects that it can check.
 */
export function reconcileLock(names: Iterable<string>): string {
  const sorted = [...names].sort().join('\n');
  return `${RECONCILE_TASK}:${sha256(sorted).slice(0, 12)}`;
}

export interface ReconcilerDeps {
  store: EffectStore;
  /** The driver's `resume`: a settled effect wakes the jobs that wait for it. */
  resume: (event: string) => Promise<number>;
  checks: ReadonlyMap<string, ReconcileCheck>;
  log: Logger;
  /** The quota hook, read at each settle, so a hook set after boot counts. */
  quota?: () => EffectQuota | undefined;
  /** Default 10 (`queue.effects.maxChecks`). */
  maxChecks?: number;
  /** An effect with no check in this process escalates when its check is due longer than this. Default `ORPHAN_MS`. */
  orphanMs?: number;
  /** Default `CHECK_LEASE_MS`. */
  checkLeaseMs?: number;
  backoff?: { baseMs: number; maxMs: number };
  batch?: number;
  /** The largest saved result in bytes of JSON. Default `MAX_EFFECT_RESULT_BYTES`. */
  resultMaxBytes?: number;
  clock?: Clock;
  /** Gets each escalation after the log line: the `queue.effect.escalated` handlers and the event bus. */
  escalated?: (e: EscalatedEffect) => Promise<void>;
}

/** An operator's decision on an `uncertain` effect. */
export type EffectDecision = { status: 'done'; result?: unknown } | { status: 'not_done' };

/**
 * One reconcile pass over the due `uncertain` effects whose name has a check in this process.
 * `done` confirms the effect and `not_done` fails it; each resumes the waiting job. `unknown` or an
 * error of the check tries again later with the job backoff. After `maxChecks` checks the effect
 * escalates to an operator. An effect whose check no pass took for `orphanMs` escalates too.
 */
export class Reconciler {
  private readonly clock: Clock;

  constructor(private readonly deps: ReconcilerDeps) {
    this.clock = deps.clock ?? systemClock;
  }

  /** Checks each due effect once, then escalates the orphans. Returns the count of effects handled. */
  async runOnce(): Promise<number> {
    const names = [...this.deps.checks.keys()];
    const batch = this.deps.batch ?? 100;
    const due = await this.deps.store.due(batch, names, this.deps.checkLeaseMs ?? CHECK_LEASE_MS);
    for (const effect of due) await this.check(effect);
    const orphans = await this.deps.store.orphans(names, new Date(this.clock.now() - (this.deps.orphanMs ?? ORPHAN_MS)), batch);
    for (const effect of orphans) await this.report(effect, effect.checks, 'no check is registered for the effect name');
    return due.length + orphans.length;
  }

  private async check(effect: Effect): Promise<void> {
    const check = this.deps.checks.get(effect.name);
    if (!check) return this.escalate(effect, 'no check is registered for the effect name');
    let answer: Reconciled;
    try {
      answer = await check(effect);
    } catch (err) {
      this.deps.log.warn('queue.effect.check_failed', { id: effect.id, name: effect.name, error: errorText(err) });
      answer = { status: 'unknown' };
    }
    if (answer.status === 'done') return this.done(effect, answer.result);
    if (answer.status === 'not_done') return this.notDone(effect);
    const max = this.deps.maxChecks ?? 10;
    if (effect.checks + 1 >= max) return this.escalate(effect, `${max} checks gave no answer`);
    const delay = backoffMs(effect.checks + 1, this.deps.backoff ?? DEFAULT_BACKOFF);
    await this.deps.store.checked(effect.id, new Date(this.clock.now() + delay));
  }

  private async done(effect: Effect, result: unknown): Promise<void> {
    if (await this.deps.store.confirm(effect.id, effectResultText(effect.name, result ?? null, this.deps.resultMaxBytes))) await this.settled(effect, 'commit');
  }

  private async notDone(effect: Effect): Promise<void> {
    if (await this.deps.store.fail(effect.id, 'reconcile: not done', 'uncertain')) await this.settled(effect, 'release');
  }

  private async settled(effect: Effect, action: 'commit' | 'release'): Promise<void> {
    const hold = effect.payload[QUOTA_HOLD_KEY];
    const quota = this.deps.quota?.();
    if (typeof hold === 'string' && quota) await quota[action](hold);
    await this.deps.resume(settledEvent(effect.id));
  }

  private async escalate(effect: Effect, reason: string): Promise<void> {
    if (await this.deps.store.checked(effect.id, null)) await this.report(effect, effect.checks + 1, reason);
  }

  private async report(effect: Effect, checks: number, reason: string): Promise<void> {
    const event: EscalatedEffect = { id: effect.id, name: effect.name, key: effect.key, jobId: effect.jobId, checks, reason };
    this.deps.log.error(EFFECT_ESCALATED, { ...event });
    await this.deps.escalated?.(event);
  }

  /**
   * Settles an `uncertain` effect by an operator decision and resumes its job. The caller writes the
   * audit row with the actor and the reason. Throws `queue.effect.state` when the effect is not `uncertain`.
   */
  async decide(id: string, decision: EffectDecision): Promise<void> {
    const effect = await this.deps.store.row(id);
    if (!effect || effect.state !== 'uncertain') {
      throw new LaunchwrightError('queue.effect.state', `Cannot settle effect ${id}: it is not uncertain.`, { context: { id, state: effect?.state ?? null } });
    }
    if (decision.status === 'done') await this.done(effect, decision.result);
    else await this.notDone(effect);
  }
}
