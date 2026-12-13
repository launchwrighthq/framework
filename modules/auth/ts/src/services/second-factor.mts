// The second-factor drivers of config `auth.secondFactor`, and the step-up check before a
// sensitive action.
import type { CacheManager } from '@launchwrighthq/cache';
import type { RequestContext } from '@launchwrighthq/http';
import { type DriverFactory, Manager } from '@launchwrighthq/kernel';
import type { SecondFactorDriver, SecondFactorProof } from '../drivers/second-factor/contract.mts';
import { FakeSecondFactor } from '../drivers/second-factor/fake.mts';
import { TotpSecondFactor } from '../drivers/second-factor/totp.mts';
import { AUTH, TOTP } from '../tokens.mts';
import { authError } from './errors.mts';
import { requestPlace } from './request.mts';
import type { SessionActor } from './sessions.mts';

/**
 * The second factor of `auth.secondFactor.default` (`totp`). A project adds its own driver with
 * `extend(name, factory)` and names it in `default`.
 */
export class SecondFactorManager extends Manager<SecondFactorDriver> {
  protected readonly kind = 'auth.secondFactor';
  protected readonly drivers: Record<string, DriverFactory<SecondFactorDriver>> = {
    totp: (_cfg, c) => new TotpSecondFactor(() => c.get(TOTP)),
    fake: () => new FakeSecondFactor(),
  };
}

/** The header of the step-up code, and the header that names the factor in a refusal. */
export const STEP_UP_HEADER = 'x-second-factor';
export const STEP_UP_REQUIRED_HEADER = 'x-lw-step-up';

const CODE = /^\d{6}$/;
const RECOVERY = /^[A-Za-z0-9-]{8,40}$/;

/** The options of `requireStepUp`. */
export interface StepUpOptions {
  /** How long a passed step-up holds for the session, in milliseconds. 0 asks each time. */
  holdMs: number;
  /**
   * Reads more of the proof from the request, such as a password in another header. Its fields
   * join the code of `x-second-factor`, and the driver gets them all. Null: a part is missing, so
   * the answer is `auth.step-up.required`. Default: none, the code alone.
   */
  proof?: (ctx: RequestContext) => Promise<StepUpExtra | null> | StepUpExtra | null;
  /** More fields of the `auth.step-up.required` body, such as `{ password: true }`. Default: none. */
  fields?: Record<string, unknown>;
  /**
   * The step-up attempts per user that carry a code, as a rate such as `5/1h`. Past it the answer
   * is 429 `auth.rate.limited` with `Retry-After`, and `locked` is written. Default: no limit.
   */
  limit?: string;
}

/** The part of a step-up proof that `StepUpOptions.proof` reads. */
export type StepUpExtra = Omit<SecondFactorProof, 'code' | 'recoveryCode'>;

/**
 * Requires the second factor of the session user before a sensitive action, such as a password
 * change, TOTP off or an identity unlink. A user without the factor passes at once. Else the
 * request carries a code (or a recovery code) in `x-second-factor`, or a step-up of this session
 * passed less than `holdMs` ago.
 * - No code, or `proof` gives null: 403 `auth.step-up.required` with `x-lw-step-up: <driver name>`
 *   and the `fields`, for a client modal.
 * - Past `limit`: 429 `auth.rate.limited`.
 * - A wrong code: 403 `auth.step-up.invalid`.
 */
export async function requireStepUp(ctx: RequestContext, actor: SessionActor, deps: { factors: SecondFactorManager; cache: () => CacheManager }, opts: StepUpOptions): Promise<void> {
  const driver = deps.factors.driver();
  if (!(await driver.enabled(actor.userId))) return;
  const key = `auth:step-up:${actor.sessionId}`;
  if (opts.holdMs > 0 && (await deps.cache().get<string>(key)) === actor.userId) return;
  const raw = ctx.req.headers.get(STEP_UP_HEADER)?.trim() ?? '';
  const extra = raw === '' ? null : opts.proof === undefined ? {} : await opts.proof(ctx);
  if (extra === null) {
    throw authError(403, 'auth.step-up.required', 'This action needs your second factor', {
      headers: { [STEP_UP_REQUIRED_HEADER]: driver.name },
      ...(opts.fields !== undefined ? { fields: opts.fields } : {}),
    });
  }
  if (opts.limit !== undefined) await ctx.get(AUTH).limitStepUp(actor, requestPlace(ctx), opts.limit);
  const proof = CODE.test(raw) ? { code: raw } : RECOVERY.test(raw) ? { recoveryCode: raw } : undefined;
  const result = proof === undefined ? { ok: false as const } : await driver.verify(actor.userId, { ...extra, ...proof });
  if (!result.ok) throw authError(403, 'auth.step-up.invalid', 'The second-factor code is not valid');
  if (opts.holdMs > 0) await deps.cache().set(key, actor.userId, opts.holdMs);
}
