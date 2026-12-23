// The scope of an audience: a limit that a caller module sets on a campaign, such as "the users of
// one partner". The scope condition joins every criterion with AND, so no criterion reaches a person
// outside it. The API routes and the console take no scope, so only server code sets one.
import type { Db } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { LaunchwrightError, type z } from '@launchwrighthq/kernel';
import type { SQL } from 'drizzle-orm';

/** The scope of one campaign: the key of a registered scope and its value. */
export interface ScopeRef {
  key: string;
  value: unknown;
}

/** What a scope gets besides its value. */
export interface ScopeContext {
  tenantId: string;
  now: Date;
}

/**
 * One scope. `where` gives a condition on the `auth_users` row (`users` of
 * `@launchwrighthq/auth/schema`), or a promise of one. `live` says whether the campaign may still send: each page job
 * asks it, and a false answer cancels the campaign with `last_error` `broadcasts.scope.closed`.
 */
export interface AudienceScope<V = unknown> {
  key: string;
  label: string;
  schema: z.ZodType<V>;
  where(value: V, ctx: ScopeContext): SQL | Promise<SQL>;
  live?(value: V, ctx: { db: Db; tenantId: string }): Promise<boolean>;
}

const KEY = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)*$/;

/** Checks a scope and gives it back. Throws `broadcasts.scope.invalid` for a bad key. */
export function defineScope<V>(s: AudienceScope<V>): AudienceScope<V> {
  if (!KEY.test(s.key)) throw new LaunchwrightError('broadcasts.scope.invalid', `Scope key "${s.key}" is not a dotted camel case name.`, { context: { key: s.key } });
  return s;
}

/**
 * The scope that an update stores. A patch without a scope keeps the stored one, so a change through
 * the API routes or the console never drops it. A patch may change the value of the stored scope,
 * never its key: another key throws 409 `broadcasts.scope.fixed`.
 */
export function keepScope(stored: ScopeRef | undefined, next: ScopeRef | undefined): ScopeRef | undefined {
  if (next === undefined) return stored;
  if (stored?.key !== next.key) {
    throw new HttpError(409, 'broadcasts.scope.fixed', 'The scope of a campaign is set when the campaign is made, and its key never changes.', {
      context: { from: stored?.key ?? null, to: next.key },
    });
  }
  return next;
}
