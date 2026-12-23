// The audience of a campaign. A criterion turns its value into one SQL
// condition on the `auth_users` row, so the live count and each page of the
// send read one predicate. The framework gives the core criteria; a product registers its own.
import { identities, users } from '@launchwrighthq/auth/schema';
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { subscriptions } from '@launchwrighthq/notify/schema';
import { roles, userRoles } from '@launchwrighthq/rbac/schema';
import { and, asc, count, eq, gt, gte, inArray, isNotNull, isNull, is, lt, or, SQL, sql } from 'drizzle-orm';
import type { AudienceScope, ScopeRef } from './audience-scope.mts';

/**
 * The criteria of an audience: criterion key to value. An empty object is every active user of the
 * tenant. `scope` limits every criterion; only server code sets it (`audience-scope.mts`).
 */
export interface AudienceSpec {
  criteria: Record<string, unknown>;
  scope?: ScopeRef;
}

export const audienceSchema = z.object({ criteria: z.record(z.string(), z.unknown()).default({}) });

/** What a criterion gets besides its value. */
export interface CriterionContext {
  /** The tenant of the campaign. */
  tenantId: string;
  now: Date;
  /** The reach condition of a channel (core criterion `channels`). */
  reach(channel: string): SQL;
}

/**
 * One criterion. `where` gives a condition on the `auth_users` table (`users` of
 * `@launchwrighthq/auth/schema`), for example an EXISTS over a product table. It may give a promise,
 * for a condition that needs a read first. Each count and each page asks it again.
 */
export interface Criterion<V = unknown> {
  key: string;
  /** One line for the console. */
  label: string;
  schema: z.ZodType<V>;
  where(value: V, ctx: CriterionContext): SQL | Promise<SQL>;
}

const KEY = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)*$/;

/** Checks a criterion and gives it back. Throws `broadcasts.criterion.invalid` for a bad key. */
export function defineCriterion<V>(c: Criterion<V>): Criterion<V> {
  if (!KEY.test(c.key)) throw new LaunchwrightError('broadcasts.criterion.invalid', `Criterion key "${c.key}" is not a camel case name.`, { context: { key: c.key } });
  return c;
}

/** Gives a reach condition of one channel on the `auth_users` row. */
export type ReachCondition = () => SQL;

const DAY = 86_400_000;

const days = z.number().int().min(0).max(36_500);
const span = z
  .object({ minDays: days.optional(), maxDays: days.optional() })
  .refine((v) => v.minDays !== undefined || v.maxDays !== undefined, { message: 'needs minDays or maxDays' });

const ago = (now: Date, n: number): Date => new Date(now.getTime() - n * DAY);

/** The core criteria: locale, channel reach, sign-up age, last seen, tenant and role. */
export const CORE_CRITERIA: readonly Criterion<never>[] = [
  defineCriterion({
    key: 'locales',
    label: 'Locale is one of',
    schema: z.array(z.string().min(2).max(35)).min(1),
    where: (v) => or(inArray(users.locale, v), inArray(sql`split_part(${users.locale}, '-', 1)`, v)) as SQL,
  }),
  defineCriterion({
    key: 'channels',
    label: 'Can be reached on one of the channels',
    schema: z.array(z.string().min(1)).min(1),
    where: (v, ctx) => or(...v.map((c) => ctx.reach(c))) as SQL,
  }),
  defineCriterion({
    key: 'signupAge',
    label: 'Signed up between minDays and maxDays ago',
    schema: span,
    where: (v, ctx) => and(v.minDays === undefined ? undefined : lt(users.createdAt, ago(ctx.now, v.minDays)), v.maxDays === undefined ? undefined : gte(users.createdAt, ago(ctx.now, v.maxDays))) as SQL,
  }),
  defineCriterion({
    key: 'lastSeen',
    label: 'Last seen between minDays and maxDays ago',
    schema: span,
    where: (v, ctx) =>
      and(
        v.minDays === undefined ? undefined : or(isNull(users.lastSeenAt), lt(users.lastSeenAt, ago(ctx.now, v.minDays))),
        v.maxDays === undefined ? undefined : and(isNotNull(users.lastSeenAt), gte(users.lastSeenAt, ago(ctx.now, v.maxDays))),
      ) as SQL,
  }),
  defineCriterion({
    key: 'tenants',
    label: 'Belongs to one of the tenants',
    schema: z.array(z.uuid()).min(1),
    where: (v) => inArray(users.tenantId, v),
  }),
  defineCriterion({
    key: 'roles',
    label: 'Holds one of the roles',
    schema: z.array(z.string().min(1)).min(1),
    where: (v) =>
      sql`exists (select 1 from ${userRoles} join ${roles} on ${roles.id} = ${userRoles.roleId} where ${userRoles.userId} = ${users.id}::text and ${inArray(roles.slug, v)} and (${userRoles.tenantId} is null or ${userRoles.tenantId} = ${users.tenantId}))`,
  }),
] as unknown as readonly Criterion<never>[];

/** The reach of the framework channels: in-app always, email with an address, push with a subscription, telegram with an identity. */
const CORE_REACH: Record<string, ReachCondition> = {
  'in-app': () => sql`true`,
  email: () => isNotNull(users.email),
  webpush: () => sql`exists (select 1 from ${subscriptions} where ${subscriptions.userId} = ${users.id}::text and ${subscriptions.channel} = 'webpush')`,
  expo: () => sql`exists (select 1 from ${subscriptions} where ${subscriptions.userId} = ${users.id}::text and ${subscriptions.channel} = 'expo')`,
  telegram: () => sql`exists (select 1 from ${identities} where ${identities.userId} = ${users.id} and ${identities.provider} = 'telegram')`,
};

/** A criterion as the console lists it. */
export interface CriterionView {
  key: string;
  label: string;
  /** The JSON Schema of the value. */
  schema: unknown;
}

/** One person of a page. */
export interface AudienceMember {
  userId: string;
  locale: string;
}

/**
 * The criteria registry of the app (token `BROADCAST_CRITERIA`). A product adds a criterion with
 * `register(defineCriterion(...))` and the reach of its own channel with `reach(channel, condition)`.
 */
export class AudienceRegistry {
  private readonly criteria = new Map<string, Criterion<never>>();
  private readonly reaches = new Map<string, ReachCondition>(Object.entries(CORE_REACH));
  private readonly scopes = new Map<string, AudienceScope<never>>();

  constructor() {
    for (const c of CORE_CRITERIA) this.criteria.set(c.key, c);
  }

  /** Adds a criterion. A second criterion with a known key throws `broadcasts.criterion.exists`. */
  register<V>(criterion: Criterion<V>): this {
    defineCriterion(criterion);
    if (this.criteria.has(criterion.key)) {
      throw new LaunchwrightError('broadcasts.criterion.exists', `A criterion "${criterion.key}" is registered already.`, { context: { key: criterion.key } });
    }
    this.criteria.set(criterion.key, criterion as unknown as Criterion<never>);
    return this;
  }

  /** Sets the reach condition of a channel for criterion `channels`. */
  reach(channel: string, condition: ReachCondition): this {
    this.reaches.set(channel, condition);
    return this;
  }

  /** Adds a scope. A second scope with a known key throws `broadcasts.scope.exists`. */
  scope<V>(scope: AudienceScope<V>): this {
    if (this.scopes.has(scope.key)) throw new LaunchwrightError('broadcasts.scope.exists', `A scope "${scope.key}" is registered already.`, { context: { key: scope.key } });
    this.scopes.set(scope.key, scope as unknown as AudienceScope<never>);
    return this;
  }

  /** The scope of a ref and its parsed value. An unknown key throws 400 `broadcasts.audience.scope`, a bad value 400 `broadcasts.audience.invalid`. */
  private scopeOf(ref: ScopeRef): { scope: AudienceScope<unknown>; ref: ScopeRef } {
    const scope = this.scopes.get(ref.key) as AudienceScope<unknown> | undefined;
    if (scope === undefined) throw new HttpError(400, 'broadcasts.audience.scope', `No audience scope "${ref.key}" is registered.`, { context: { key: ref.key } });
    const parsed = scope.schema.safeParse(ref.value);
    if (!parsed.success) throw new HttpError(400, 'broadcasts.audience.invalid', `The value of scope "${ref.key}" is not valid: ${parsed.error.message}`, { cause: parsed.error, context: { key: ref.key } });
    return { scope, ref: { key: ref.key, value: parsed.data } };
  }

  /** False when the scope of `spec` says that its campaign may no longer send. A spec without a scope is always live. */
  async live(db: Db, spec: AudienceSpec, tenantId: string): Promise<boolean> {
    if (spec.scope === undefined) return true;
    const { scope, ref } = this.scopeOf(spec.scope);
    return scope.live === undefined ? true : scope.live(ref.value, { db, tenantId });
  }

  list(): CriterionView[] {
    return [...this.criteria.values()].map((c) => ({ key: c.key, label: c.label, schema: z.toJSONSchema(c.schema, { unrepresentable: 'any' }) }));
  }

  /**
   * Checks the criteria of `spec` for a campaign of `tenantId`. An unknown key throws
   * `broadcasts.audience.unknown`, a bad value `broadcasts.audience.invalid`. Criterion `tenants`
   * other than the own tenant needs a campaign of the platform tenant (`DEFAULT_TENANT_ID`):
   * else `broadcasts.audience.tenant`. Gives the parsed spec.
   */
  check(spec: AudienceSpec, tenantId: string): AudienceSpec {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(spec.criteria)) {
      const c = this.criteria.get(key);
      if (c === undefined) throw new HttpError(400, 'broadcasts.audience.unknown', `No audience criterion "${key}" is registered.`, { context: { key } });
      const parsed = c.schema.safeParse(value);
      if (!parsed.success) throw new HttpError(400, 'broadcasts.audience.invalid', `The value of criterion "${key}" is not valid: ${parsed.error.message}`, { cause: parsed.error, context: { key } });
      out[key] = parsed.data;
    }
    const tenants = out.tenants as string[] | undefined;
    if (tenants !== undefined && tenantId !== DEFAULT_TENANT_ID && tenants.some((t) => t !== tenantId)) {
      throw new HttpError(400, 'broadcasts.audience.tenant', 'Only a campaign of the platform tenant may reach another tenant.', { context: { tenantId } });
    }
    const channels = out.channels as string[] | undefined;
    for (const channel of channels ?? []) {
      if (!this.reaches.has(channel)) throw new HttpError(400, 'broadcasts.audience.invalid', `Channel "${channel}" has no reach condition. Register one with reach(channel, condition).`, { context: { key: 'channels' } });
    }
    return { criteria: out, ...(spec.scope !== undefined ? { scope: this.scopeOf(spec.scope).ref } : {}) };
  }

  /**
   * The condition of the whole audience: active users of the tenant (or of `tenants`), and every
   * criterion. A criterion or a scope that gives a promise throws `broadcasts.audience.async`: use
   * `condition`.
   */
  where(spec: AudienceSpec, tenantId: string, now: Date): SQL {
    const parts = this.limits(spec, tenantId, now);
    const ready = parts.filter((p) => is(p, SQL));
    if (ready.length < parts.length) {
      // Nobody reads the promises after the throw below, so a refusal of one is no unhandled rejection.
      void Promise.allSettled(parts);
      throw new LaunchwrightError('broadcasts.audience.async', 'A criterion or the scope of this audience gives a promise. Call condition() of the audience registry.');
    }
    return and(this.people(spec, tenantId), ...ready) as SQL;
  }

  /** The condition of `where`, also with a criterion or a scope that gives a promise. */
  async condition(spec: AudienceSpec, tenantId: string, now: Date): Promise<SQL> {
    const limits = await Promise.all(this.limits(spec, tenantId, now));
    return and(this.people(spec, tenantId), ...limits) as SQL;
  }

  /** The active users of the tenant. With criterion `tenants`, which `check` allows only to the platform tenant, of every tenant. */
  private people(spec: AudienceSpec, tenantId: string): SQL {
    return and(eq(users.status, 'active'), spec.criteria.tenants === undefined ? eq(users.tenantId, tenantId) : undefined) as SQL;
  }

  /** The conditions of the scope and of each criterion of a checked spec. */
  private limits(spec: AudienceSpec, tenantId: string, now: Date): Array<SQL | Promise<SQL>> {
    const checked = this.check(spec, tenantId);
    const ctx: CriterionContext = {
      tenantId,
      now,
      reach: (channel) => {
        const r = this.reaches.get(channel);
        if (r === undefined) throw new HttpError(400, 'broadcasts.audience.invalid', `Channel "${channel}" has no reach condition.`, { context: { key: 'channels' } });
        return r();
      },
    };
    const parts: Array<SQL | Promise<SQL>> = [];
    if (checked.scope !== undefined) parts.push((this.scopes.get(checked.scope.key) as AudienceScope<unknown>).where(checked.scope.value, { tenantId, now }));
    for (const [key, value] of Object.entries(checked.criteria)) {
      parts.push((this.criteria.get(key) as Criterion<unknown>).where(value, ctx));
    }
    return parts;
  }

  /** The number of people in the audience now. The composer shows it as the live count. */
  async count(db: Db, spec: AudienceSpec, tenantId: string, now: Date): Promise<number> {
    const limits = await Promise.all(this.limits(spec, tenantId, now));
    const [row] = await db
      .select({ n: count() })
      .from(users)
      .where(and(this.people(spec, tenantId), ...limits));
    return Number(row?.n ?? 0);
  }

  /** The people after user id `after` (null: from the start), in user id order, at most `limit`. */
  async page(db: Db, spec: AudienceSpec, tenantId: string, after: string | null, limit: number, now: Date): Promise<AudienceMember[]> {
    const limits = await Promise.all(this.limits(spec, tenantId, now));
    const rows = await db
      .select({ userId: users.id, locale: users.locale })
      .from(users)
      .where(and(this.people(spec, tenantId), ...limits, after === null ? undefined : gt(users.id, after)))
      .orderBy(asc(users.id))
      .limit(limit);
    return rows.map((r) => ({ userId: r.userId, locale: r.locale }));
  }
}
