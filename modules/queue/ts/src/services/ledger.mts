// The ctx.effect algorithm, in two halves around the external call.
import { uuidv7 } from '@launchwrighthq/db';
import { LaunchwrightError, type Logger } from '@launchwrighthq/kernel';
import { errorText } from '../drivers/queue/contract.mts';
import type { EffectStore } from './effect-store.mts';
import { defaultClassify, type Effect, effectResultText, type EffectOptions, type EffectQuota, type EffectState, leaseLost, QUOTA_HOLD_KEY, settledEvent } from './effects.mts';
import { PermanentJobError } from './job.mts';
import { WaitFor } from './wait.mts';

/** `begin` decided to call: the row is `submitted` and committed. */
interface Call {
  effect: Effect;
  hold: string | null;
}

/**
 * The quota hold of a `submitted` or `uncertain` row, which a call again with the same key keeps.
 * A `failed` row released its hold, so its next call reserves a new one.
 */
function keptHold(row: Effect | undefined): string | null {
  const hold = row?.payload[QUOTA_HOLD_KEY];
  return (row?.state === 'submitted' || row?.state === 'uncertain') && typeof hold === 'string' ? hold : null;
}

/**
 * The effects of the jobs of one worker. `resume` is the driver's `resume`: a settled effect
 * wakes the jobs that wait for it. `quota` is the hook of `options.quota`.
 */
export class EffectLedger {
  constructor(
    private readonly store: EffectStore,
    private readonly resume: (event: string) => Promise<number>,
    private readonly log: Logger,
    private readonly quota?: EffectQuota | undefined,
    /** The largest saved result in bytes of JSON (config `queue.effects.resultMaxBytes`). */
    private readonly resultMaxBytes?: number | undefined,
  ) {}

  /**
   * Runs `call(key)` at most once for the pair (`name`, `key`) of job `jobId` under the lease of
   * `owner`, and returns its result. A confirmed effect returns its saved result with no call.
   */
  async run<T>(jobId: string, owner: string, name: string, key: string, call: (key: string) => Promise<T>, opts: EffectOptions = {}): Promise<T> {
    const begun = await this.begin(jobId, owner, name, key, opts);
    if ('saved' in begun) return begun.saved as T;
    let result: T;
    try {
      result = await call(key);
    } catch (err) {
      return this.failed(begun, err, opts);
    }
    return (await this.succeeded(begun, result)) as T;
  }

  /** Reads the row and decides. Throws `WaitFor` when the job must wait, and `queue.lease.lost` when the lease ended. */
  private async begin(jobId: string, owner: string, name: string, key: string, opts: EffectOptions): Promise<Call | { saved: unknown }> {
    const policy = opts.policy ?? 'reconcile';
    for (let i = 0; i < 3; i++) {
      const row = await this.store.get(name, key);
      if (row?.state === 'confirmed') return { saved: row.result };
      if (row && (row.state === 'submitted' || row.state === 'uncertain') && policy !== 'idempotent') throw new WaitFor(settledEvent(row.id));
      const id = row?.id ?? uuidv7();
      const kept = keptHold(row);
      const hold = kept ?? (await this.hold(id, name, key, opts));
      const payload = { ...(opts.payload ?? {}), ...(hold === null ? {} : { [QUOTA_HOLD_KEY]: hold }) };
      const allowed: EffectState[] = policy === 'idempotent' ? ['reserved', 'failed', 'submitted', 'uncertain'] : ['reserved', 'failed'];
      const effect = await this.store.submit({ id, jobId, owner, name, key, policy, payload, allowed });
      if (effect) return { effect, hold };
      // A kept hold belongs to the row, and whoever moved the row settles it.
      if (kept === null) await this.settleHold(hold, 'release');
      if (!(await this.store.leaseHeld(jobId, owner))) throw leaseLost(jobId);
    }
    throw new LaunchwrightError('queue.effect.busy', `Effect "${name}" changed three times during one submit.`, { context: { name } });
  }

  private async hold(id: string, name: string, key: string, opts: EffectOptions): Promise<string | null> {
    if (!opts.quota || opts.quota.length === 0) return null;
    if (!this.quota) {
      throw new LaunchwrightError('queue.effect.quota', `Effect "${name}" holds a quota, and the worker has no quota hook. Call QUEUE.useQuota().`, { context: { name } });
    }
    const held = await this.quota.reserve(opts.quota, id);
    if ('refused' in held) throw new WaitFor(`effect.quota:${name}:${key}`.slice(0, 200), { afterMs: held.retryAfterMs });
    return held.id;
  }

  private async settleHold(hold: string | null, action: 'commit' | 'release'): Promise<void> {
    if (hold !== null && this.quota) await this.quota[action](hold);
  }

  /** Records a call that returned. The result comes back as JSON gives it, so a first run and a later run see equal values. */
  private async succeeded(c: Call, result: unknown): Promise<unknown> {
    let text: string;
    try {
      text = effectResultText(c.effect.name, result, this.resultMaxBytes);
    } catch (err) {
      await this.settle(c, () => this.store.confirm(c.effect.id, 'null'), 'commit');
      throw new PermanentJobError((err as LaunchwrightError).message, { cause: err, context: { name: c.effect.name } });
    }
    await this.settle(c, () => this.store.confirm(c.effect.id, text), 'commit');
    return JSON.parse(text) as unknown;
  }

  /**
   * Records a call that threw, then throws: the error itself when nothing happened at the provider
   * or the policy calls again, else `WaitFor` on the settled event.
   */
  private async failed(c: Call, err: unknown, opts: EffectOptions): Promise<never> {
    const text = errorText(err);
    if ((opts.classify ?? defaultClassify)(err) === 'refused') {
      await this.settle(c, () => this.store.fail(c.effect.id, text, 'submitted'), 'release');
      throw err;
    }
    await this.store.uncertain(c.effect.id, text);
    this.log.warn('queue.effect.uncertain', { name: c.effect.name, id: c.effect.id, error: text });
    if ((opts.policy ?? 'reconcile') === 'idempotent') throw err;
    throw new WaitFor(settledEvent(c.effect.id), { cause: err });
  }

  /** Writes the outcome, moves the quota hold, and wakes the jobs that wait for the effect. A late result still counts. */
  private async settle(c: Call, write: () => Promise<boolean>, action: 'commit' | 'release'): Promise<void> {
    if (!(await write())) return;
    await this.settleHold(c.hold, action);
    await this.resume(settledEvent(c.effect.id));
  }
}
