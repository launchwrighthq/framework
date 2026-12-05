// The second-factor drivers of config `auth.secondFactor`, and the step-up check before a
// sensitive action.
import type { CacheManager } from '@launchwrighthq/cache';
import type { RequestContext } from '@launchwrighthq/http';
import { type DriverFactory, Manager } from '@launchwrighthq/kernel';
import type { SecondFactorDriver } from '../drivers/second-factor/contract.mts';
import { FakeSecondFactor } from '../drivers/second-factor/fake.mts';
import { TotpSecondFactor } from '../drivers/second-factor/totp.mts';
import { TOTP } from '../tokens.mts';
import { authError } from './errors.mts';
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
}

/**
 * Requires the second factor of the session user before a sensitive action, such as a password
 * change, TOTP off or an identity unlink. A user without the factor passes at once. Else the
 * request carries a code (or a recovery code) in `x-second-factor`, or a step-up of this session
 * passed less than `holdMs` ago.
 * - No code: 403 `auth.step-up.required` with `x-lw-step-up: <driver name>`, for a client modal.
 * - A wrong code: 403 `auth.step-up.invalid`.
 */
export async function requireStepUp(ctx: RequestContext, actor: SessionActor, deps: { factors: SecondFactorManager; cache: () => CacheManager }, opts: StepUpOptions): Promise<void> {
  const driver = deps.factors.driver();
  if (!(await driver.enabled(actor.userId))) return;
  const key = `auth:step-up:${actor.sessionId}`;
  if (opts.holdMs > 0 && (await deps.cache().get<string>(key)) === actor.userId) return;
  const raw = ctx.req.headers.get(STEP_UP_HEADER)?.trim();
  if (raw === undefined || raw === '') {
    throw authError(403, 'auth.step-up.required', 'This action needs your second factor', { headers: { [STEP_UP_REQUIRED_HEADER]: driver.name } });
  }
  const proof = CODE.test(raw) ? { code: raw } : RECOVERY.test(raw) ? { recoveryCode: raw } : undefined;
  const result = proof === undefined ? { ok: false as const } : await driver.verify(actor.userId, proof);
  if (!result.ok) throw authError(403, 'auth.step-up.invalid', 'The second-factor code is not valid');
  if (opts.holdMs > 0) await deps.cache().set(key, actor.userId, opts.holdMs);
}
