import type { Driver } from '@launchwrighthq/kernel/driver';

/** The version of the CaptchaVerifier interface. A breaking change bumps it. */
export const CAPTCHA_SPEC_VERSION = '1';

/**
 * Optional abilities of a captcha verifier.
 * - `remote-ip`: the driver sends the client address to the provider.
 * - `hostname`: the driver checks the hostname of the solved challenge against `hostnames`.
 * - `action`: the driver checks the action name of the widget against `action`.
 */
export type CaptchaCapability = 'remote-ip' | 'hostname' | 'action';

/**
 * Why a token did not pass. A driver maps the error codes of its provider to these values.
 * - `missing-token`: the token is empty. The driver does not call the provider.
 * - `invalid-token`: the provider does not know the token, or the token is malformed or too long.
 * - `expired-or-duplicate`: the token is older than the provider allows, or was verified before.
 * - `hostname-mismatch`, `action-mismatch`: the token passed, but for another site or widget.
 * - `config`: the provider refused the secret or the site key. Fix the driver config.
 * - `unavailable`: no answer, a timeout, a 5xx, or a body that is not the expected JSON.
 */
export type CaptchaReason =
  | 'missing-token'
  | 'invalid-token'
  | 'expired-or-duplicate'
  | 'hostname-mismatch'
  | 'action-mismatch'
  | 'config'
  | 'unavailable';

export const CAPTCHA_REASONS: readonly CaptchaReason[] = [
  'missing-token',
  'invalid-token',
  'expired-or-duplicate',
  'hostname-mismatch',
  'action-mismatch',
  'config',
  'unavailable',
];

/** The outcome of one verification. `reason` is set when `ok` is false. */
export interface CaptchaResult {
  ok: boolean;
  reason?: CaptchaReason;
  /** The error codes of the provider, as it sent them. They never hold the secret. */
  codes?: string[];
  /** The hostname of the page where the user solved the challenge, when the provider tells it. */
  hostname?: string;
}

/** The longest token that a driver sends to its provider (the Turnstile limit). */
export const MAX_TOKEN_LENGTH = 2048;

/** A captcha provider's server check. */
export interface CaptchaVerifier extends Driver {
  /**
   * Checks one widget token. `ip` is the client address, for example `ctx.ip` of `http`.
   * A driver never throws for an answer of the provider or for a network failure: it gives
   * `{ ok: false, reason: 'unavailable' }`. The caller decides to fail open or closed.
   */
  verify(token: string, ip?: string): Promise<CaptchaResult>;
}
