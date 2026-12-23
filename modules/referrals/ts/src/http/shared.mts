// What the app routes of `referrals` share: the session user, the input check, the config, the
// person reads, the page cursor and the per-user rate limit.
import { DB, decodeCursor, encodeCursor } from '@launchwrighthq/db';
import { errorBody, HttpError, type Middleware, RATE_POLICIES, type RequestContext, rateLimit } from '@launchwrighthq/http';
import { CONFIG, LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { ReferralsConfig } from '../config.mts';
import { PeopleView } from '../services/people-view.mts';

/** The user and tenant of the session. */
export interface SessionUser {
  userId: string;
  tenantId: string;
}

/** The session user of a route with `auth: 'session'`. The guard of `auth` sets the actor. */
export function sessionUser(ctx: RequestContext): SessionUser {
  const userId = ctx.actor?.userId;
  const tenantId = ctx.actor?.tenantId;
  if (typeof userId !== 'string' || typeof tenantId !== 'string') throw new HttpError(401, 'referrals.unauthenticated', 'Sign in first');
  return { userId, tenantId };
}

/** `input` through `schema`, else 400 `referrals.input.invalid` that names the first bad field. */
export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input ?? {});
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  const field = issue?.path.map(String).join('.') ?? '';
  throw new HttpError(400, 'referrals.input.invalid', field === '' ? 'The input is not valid' : `Field "${field}" ${issue?.message ?? 'is not valid'}`, { cause: r.error });
}

/** A cursor of the previous answer. */
export const cursorField = z.string().min(1).max(200).optional();

export function configOf(ctx: RequestContext): ReferralsConfig {
  return ctx.get(CONFIG).section<ReferralsConfig>('referrals');
}

export function peopleOf(ctx: RequestContext): PeopleView {
  return new PeopleView(ctx.get(DB), configOf(ctx).network.depth);
}

/** The currency of every money value of an answer. */
export const currencyOf = (ctx: RequestContext): string => configOf(ctx).rewards.currency;

/** The rows of one page of people or reward lines. */
export const PAGE = 20;

/** The offset of a cursor of `offsetCursor`, 0 without one. A bad cursor gives 400 `referrals.cursor.invalid`. */
export async function offsetOf(cursor: string | undefined): Promise<number> {
  if (cursor === undefined) return 0;
  const n = Number((await withCursor(async () => decodeCursor(cursor)))[0]);
  if (Number.isInteger(n) && n >= 0) return n;
  throw new HttpError(400, 'referrals.cursor.invalid', 'The cursor is not valid. Pass the cursor of the previous page.');
}

/** The cursor of the page that starts at `offset`. */
export const offsetCursor = (offset: number): string => encodeCursor([String(offset)]);

/** Runs `fn` and turns a bad cursor (`db.page.cursor`) into 400 `referrals.cursor.invalid`. */
export async function withCursor<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'db.page.cursor') throw new HttpError(400, 'referrals.cursor.invalid', err.message, { cause: err });
    throw err;
  }
}

/**
 * The limit `spec` (such as `10/min`) per session user under the name `name`, for example
 * `referrals.claim`. With the `ratelimit` module, a project policy of that name decides, else the
 * built-in policy `referrals:<name>` keyed by user and tenant in its shared store. Without the
 * module, the fixed window of `http` counts per user. Over the limit the answer is 429
 * `referrals.rate.limited` with `Retry-After`.
 */
export function userRate(name: string, spec: string): Middleware {
  const local = rateLimit(spec, { key: (ctx) => `${name}|${String(ctx.actor?.userId ?? ctx.ip ?? 'unknown')}` });
  const builtin = `referrals:${name}`;
  return async (ctx, next) => {
    const policies = ctx.container.has(RATE_POLICIES) ? ctx.get(RATE_POLICIES) : undefined;
    if (policies === undefined || (!policies.has(name) && policies.ensure === undefined)) return local(ctx, next);
    const policy = policies.has(name) ? name : builtin;
    if (policy === builtin) policies.ensure?.(builtin, spec, { by: ['user', 'tenant'] });
    const { userId, tenantId } = sessionUser(ctx);
    const take = await policies.take(policy, { user: userId, tenant: tenantId });
    if (!take.ok) return errorBody(429, 'referrals.rate.limited', 'Too many requests. Try again later', { 'retry-after': String(Math.max(1, Math.ceil(take.retryAfterMs / 1000))) });
    return next();
  };
}
