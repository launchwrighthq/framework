// The `SecondFactorDriver` kind. The second factor of a sign-in and of a step-up goes through one
// driver, so a project can keep the factor in its own store, for example in another service. The
// built-in `totp` driver reads `auth_totp` and `auth_recovery_codes`.
import type { Driver } from '@launchwrighthq/kernel';

/** The version of the SecondFactorDriver interface. A breaking change bumps it. */
export const SECOND_FACTOR_SPEC_VERSION = '1';

/**
 * Optional abilities of a driver.
 * - `recovery-codes`: `verify` also takes a one-time recovery code.
 */
export type SecondFactorCapability = 'recovery-codes';

/** A proof of the second factor. `code` or `recoveryCode` is set. */
export interface SecondFactorProof {
  /** A 6-digit code of an authenticator app. */
  code?: string;
  /** A one-time recovery code. */
  recoveryCode?: string;
  /**
   * The account password, for a store that checks the code only together with the password. Only
   * a step-up with `StepUpOptions.proof` sets it.
   */
  password?: string;
}

/** What `verify` gives: the proof matched, and how. */
export type SecondFactorResult = { ok: true; via: 'code' | 'recovery-code' } | { ok: false };

export interface SecondFactorDriver extends Driver {
  /** True when the user has the factor on, so a sign-in and a step-up ask for it. */
  enabled(userId: string): Promise<boolean>;
  /**
   * Checks a proof and uses it up: the same code never passes twice, a recovery code works once.
   * A wrong or reused proof gives `{ ok: false }`. A store outage throws.
   */
  verify(userId: string, proof: SecondFactorProof): Promise<SecondFactorResult>;
}
