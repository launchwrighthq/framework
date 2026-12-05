// The effect ledger types: effect rows, options, quota holds and reconcile answers.
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The effect states of contracts/jobs/effects.json. */
export type EffectState = 'reserved' | 'submitted' | 'confirmed' | 'failed' | 'uncertain';

/** What an unclear call does. */
export type EffectPolicy = 'reconcile' | 'idempotent' | 'manual';

/** `refused`: nothing happened at the provider. `unclear`: the outcome is not known. */
export type Verdict = 'refused' | 'unclear';

export const EFFECT_POLICIES: readonly EffectPolicy[] = ['reconcile', 'idempotent', 'manual'];

/** The most bytes of the JSON result of an effect call. */
export const MAX_EFFECT_RESULT_BYTES = 64 * 1024;

/** The payload key that keeps the quota hold of an effect for the reconciler. */
export const QUOTA_HOLD_KEY = 'quota_hold';

/** One row of the ledger, table `queue.effects`. */
export interface Effect {
  id: string;
  /** Null for an effect that a producer reserved before its job. */
  jobId: string | null;
  name: string;
  key: string;
  state: EffectState;
  policy: EffectPolicy;
  payload: Record<string, unknown>;
  result: unknown;
  lastError: string | null;
  calls: number;
  checks: number;
  nextCheckAt: Date | null;
  holder: string | null;
  createdAt: Date | null;
  submittedAt: Date | null;
  settledAt: Date | null;
}

/** One quota hold of an effect. The shape of `QuotaItem` of the `ratelimit` module. */
export interface EffectQuotaItem {
  readonly policy: string;
  readonly subject: string;
  readonly cost?: number;
  readonly tz?: string;
  readonly vars?: Readonly<Record<string, string>>;
  readonly parentSubjects?: Readonly<Record<string, string>>;
}

/**
 * The quota hook. `quotaHolder()` of the `ratelimit` module returns one. The
 * owner of a hold is the effect id, so the quota sweep keeps a hold of a `submitted` or
 * `uncertain` effect.
 */
export interface EffectQuota {
  reserve(items: readonly EffectQuotaItem[], owner: string): Promise<{ id: string } | { refused: true; retryAfterMs: number }>;
  commit(id: string): Promise<void>;
  release(id: string): Promise<void>;
}

/** The options of `ctx.effect`. */
export interface EffectOptions {
  /** Default `reconcile`. */
  policy?: EffectPolicy;
  /** Maps a call error to `refused` or `unclear`. Default `defaultClassify`. */
  classify?: (err: unknown) => Verdict;
  /** A summary that the reconcile check reads. Never a secret value. */
  payload?: Record<string, unknown>;
  /** Quota holds that live as long as the effect. They need the quota hook of the worker. */
  quota?: readonly EffectQuotaItem[];
}

/** A reconcile answer. `done` saves `result`. `unknown` checks again later. */
export type Reconciled = { status: 'done'; result?: unknown } | { status: 'not_done' } | { status: 'unknown' };

/** The check of one effect name. */
export type ReconcileCheck = (effect: Effect) => Promise<Reconciled>;

/** The resume event of a job that waits for effect `id`. */
export function settledEvent(id: string): string {
  return `effect.settled:${id}`;
}

/** The HTTP status of an error: `status` or `statusCode`, of the error or of its `response`. */
export function statusOf(err: unknown): number | undefined {
  const owners = [err, (err as { response?: unknown } | null)?.response];
  for (const owner of owners) {
    if (typeof owner !== 'object' || owner === null) continue;
    for (const name of ['status', 'statusCode']) {
      const value = (owner as Record<string, unknown>)[name];
      if (typeof value === 'number' && Number.isInteger(value)) return value;
    }
  }
  return undefined;
}

/** HTTP 400 to 499 except 408 is `refused`. A timeout, a connection error, 408, 500 to 599 and any other error is `unclear`. */
export function defaultClassify(err: unknown): Verdict {
  const status = statusOf(err);
  return status !== undefined && status >= 400 && status <= 499 && status !== 408 ? 'refused' : 'unclear';
}

/** Throws `queue.effect.policy` for a policy that is not `reconcile`, `idempotent` or `manual`. */
export function checkPolicy(policy: string): EffectPolicy {
  if (!EFFECT_POLICIES.includes(policy as EffectPolicy)) {
    throw new LaunchwrightError('queue.effect.policy', `Effect policy "${policy}" is invalid. Use reconcile, idempotent or manual.`, { context: { policy } });
  }
  return policy as EffectPolicy;
}

/**
 * The JSON text of an effect result. Throws `queue.effect.result` for no JSON value or more than
 * `maxBytes` (config `queue.effects.resultMaxBytes`).
 */
export function effectResultText(name: string, result: unknown, maxBytes: number = MAX_EFFECT_RESULT_BYTES): string {
  let text: string | undefined;
  try {
    text = JSON.stringify(result ?? null);
  } catch (cause) {
    throw new LaunchwrightError('queue.effect.result', `The result of effect "${name}" is not a JSON value.`, { cause, context: { name } });
  }
  if (text === undefined) throw new LaunchwrightError('queue.effect.result', `The result of effect "${name}" is not a JSON value.`, { context: { name } });
  if (Buffer.byteLength(text) > maxBytes) {
    throw new LaunchwrightError('queue.effect.result', `The result of effect "${name}" is larger than ${maxBytes} bytes.`, { context: { name } });
  }
  return text;
}

/** The error of a worker that lost its lease before a call. */
export function leaseLost(jobId: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('queue.lease.lost', `Job ${jobId} lost its lease. The effect call did not run.`, { cause, context: { id: jobId } });
}
