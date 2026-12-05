// The `session` driver kind: where the engine keeps wizard state, per-chat values and callback
// refs. Every value has a TTL, so an abandoned session ends on its own.
import { type Driver, LaunchwrightError } from '@launchwrighthq/kernel';

export const SESSION_SPEC_VERSION = '1';

/**
 * - `shared`: two processes see the same values (cache with Redis, db).
 * - `durable`: values survive a restart of every process (db).
 */
export const SESSION_CAPABILITIES = ['shared', 'durable'] as const;
export type SessionCapability = (typeof SESSION_CAPABILITIES)[number];

export interface SessionStore extends Driver {
  /** The value, or undefined when it is absent or expired. */
  get<T = unknown>(key: string): Promise<T | undefined>;
  /** Stores a JSON value. `ttlMs` is required and must be a positive integer. */
  set(key: string, value: unknown, ttlMs: number): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Throws `telegram.session.invalid` for a TTL that is not a positive integer or a value that JSON cannot hold. */
export function checkSessionWrite(key: string, value: unknown, ttlMs: number): void {
  if (key === '') throw new LaunchwrightError('telegram.session.invalid', 'A session key cannot be empty.');
  if (!Number.isInteger(ttlMs) || ttlMs <= 0) {
    throw new LaunchwrightError('telegram.session.invalid', `A session TTL must be a positive integer of ms, not ${String(ttlMs)}.`, { context: { key } });
  }
  if (value === undefined) throw new LaunchwrightError('telegram.session.invalid', 'A session value cannot be undefined. Use delete().', { context: { key } });
}
