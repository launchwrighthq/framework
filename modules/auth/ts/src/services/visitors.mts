// Visitors: the person before sign-in. A visitor has a cookie, a first touch, an
// attach at sign-in, the claim in a PWA manifest and the pending user of a Telegram confirm. The table holds the SHA-256 of the cookie.
import { and, eq, isNotNull, isNull, lt, or, type SQL, sql } from 'drizzle-orm';
import { type Db, deleteInChunks, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { devices, type FirstTouch, visitors } from '../schema/index.mts';
import type { AuthActivity } from './activity.mts';
import { DEFAULT_AUDIENCE } from './audiences.mts';
import type { Continuation } from './continuation.mts';
import { readCookie, setCookie } from './cookies.mts';
import { randomToken, sha256Hex, signValue, verifySigned } from './crypto.mts';
import { visitorAttached } from '../events.mts';
import type { FoldHookRegistry } from './fold-hooks.mts';

export type VisitorRow = typeof visitors.$inferSelect;

export interface VisitorSettings {
  cookie: string;
  cookieMs: number;
  retentionDays: number;
  claimMs: number;
  /** `auth.secret`: the key of the visitor claim. */
  secret: string;
}

/** The user that a confirm chose for a visitor, and the continuation of the join. */
export interface PendingJoin {
  userId: string;
  continuation: Continuation | null;
}

const VALUE = /^[A-Za-z0-9_-]{43}$/;

/** The rows whose pending user a confirm of `audience` set. NULL is `default`. */
function pendingIn(audience: string): SQL | undefined {
  const named = eq(visitors.pendingAudience, audience);
  return audience === DEFAULT_AUDIENCE ? or(named, isNull(visitors.pendingAudience)) : named;
}

export class VisitorService {
  constructor(
    protected readonly db: Db,
    readonly settings: VisitorSettings,
    protected readonly deps: { hooks: FoldHookRegistry; activity: AuthActivity; clock?: Clock },
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The visitor cookie value of a request, or undefined. A malformed value counts as none. */
  cookieOf(req: Request): string | undefined {
    const value = readCookie(req, this.settings.cookie);
    return value !== undefined && VALUE.test(value) ? value : undefined;
  }

  /** The visitor cookie of a request, or a new one with its `Set-Cookie` value. It writes no row. */
  ensure(req: Request): { value: string; setCookie?: string } {
    const found = this.cookieOf(req);
    if (found !== undefined) return { value: found };
    const value = randomToken(32);
    return { value, setCookie: setCookie(this.settings.cookie, value, { maxAge: this.settings.cookieMs / 1000 }) };
  }

  /** The visitor row of a cookie value, or undefined. */
  async find(tenantId: string, value: string): Promise<VisitorRow | undefined> {
    const [row] = await this.db
      .select()
      .from(visitors)
      .where(and(eq(visitors.tenantId, tenantId), eq(visitors.cookieHash, sha256Hex(value))))
      .limit(1);
    return row;
  }

  /** The visitor row of an id, or undefined. */
  async get(tenantId: string, id: string): Promise<VisitorRow | undefined> {
    const [row] = await this.db
      .select()
      .from(visitors)
      .where(and(eq(visitors.tenantId, tenantId), eq(visitors.id, id)))
      .limit(1);
    return row;
  }

  /**
   * Reads or writes the row of a cookie value. The first touch with facts wins: a later touch
   * fills only an empty first touch of a visitor with no user, such as the row that a referral
   * capture or a device report wrote first. It never changes a first touch that has facts.
   */
  async touch(tenantId: string, value: string, firstTouch: FirstTouch = {}, opts: WriteOptions = {}): Promise<VisitorRow> {
    if (opts.tx) return withTx(this, opts.tx).touch(tenantId, value, firstTouch);
    const now = this.now();
    const fill = sql`case when coalesce(${visitors.firstTouch}, '{}'::jsonb) = '{}'::jsonb and ${visitors.userId} is null then excluded.first_touch else ${visitors.firstTouch} end`;
    const [row] = await this.db
      .insert(visitors)
      .values({ tenantId, cookieHash: sha256Hex(value), firstTouch, lastSeenAt: now })
      .onConflictDoUpdate({ target: visitors.cookieHash, set: { lastSeenAt: now, firstTouch: fill } })
      .returning();
    return row as VisitorRow;
  }

  /**
   * Gives the visitor to the user who signed in, in one transaction: each `adoptVisitor` hook
   * re-keys the visitor's rows, the visitor's devices move to the user (the user's own row of the
   * same key wins), and the row gets the user. A visitor of another user is left as it is (a
   * shared browser). Gives true when this call attached the visitor.
   */
  async attach(tenantId: string, visitorId: string, userId: string, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).attach(tenantId, visitorId, userId);
    const now = this.now();
    return this.db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(visitors)
        .set({ userId, attachedAt: now, lastSeenAt: now })
        .where(and(eq(visitors.tenantId, tenantId), eq(visitors.id, visitorId), isNull(visitors.userId)))
        .returning({ id: visitors.id });
      if (claimed === undefined) return false;
      for (const hook of this.deps.hooks.list()) await hook.adoptVisitor?.({ tx, tenantId, visitorId, userId, now });
      const own = await tx.select({ deviceKey: devices.deviceKey }).from(devices).where(and(eq(devices.tenantId, tenantId), eq(devices.userId, userId)));
      const keys = new Set(own.map((d) => d.deviceKey));
      const theirs = await tx.select({ id: devices.id, deviceKey: devices.deviceKey }).from(devices).where(and(eq(devices.tenantId, tenantId), eq(devices.visitorId, visitorId), isNull(devices.userId)));
      for (const d of theirs) {
        if (keys.has(d.deviceKey)) await tx.delete(devices).where(eq(devices.id, d.id));
        else await tx.update(devices).set({ userId }).where(eq(devices.id, d.id));
      }
      await this.deps.activity.emit(tx, visitorAttached, { visitorId, userId }, tenantId);
      return true;
    });
  }

  /** The claim of a visitor for the `start_url` of a PWA manifest: `<id>.<expiry>` signed, many reads. */
  claimFor(visitorId: string): string {
    const expires = this.now().getTime() + this.settings.claimMs;
    return signValue(this.settings.secret, `${visitorId}~${expires}`);
  }

  /**
   * Redeems a visitor claim in the installed PWA: the visitor gets a new cookie value, so the
   * PWA and the browser share one visitor. Gives the `Set-Cookie` value, or null for a bad or
   * expired claim.
   */
  async redeemClaim(tenantId: string, claim: string, opts: WriteOptions = {}): Promise<string | null> {
    if (opts.tx) return withTx(this, opts.tx).redeemClaim(tenantId, claim);
    const value = verifySigned(this.settings.secret, claim);
    const [id, expires] = value?.split('~') ?? [];
    if (id === undefined || expires === undefined || Number(expires) <= this.now().getTime()) return null;
    const fresh = randomToken(32);
    const done = await this.db
      .update(visitors)
      .set({ cookieHash: sha256Hex(fresh), lastSeenAt: this.now() })
      .where(and(eq(visitors.tenantId, tenantId), eq(visitors.id, id)))
      .returning({ id: visitors.id });
    if (done.length === 0) return null;
    return setCookie(this.settings.cookie, fresh, { maxAge: this.settings.cookieMs / 1000 });
  }

  /**
   * Sets the user that a Telegram confirm chose for a visitor. `audience` is the session audience
   * of the confirm, default `default`: only a poll of that audience takes the user. `continuation`
   * replaces the one of an earlier confirm.
   */
  async setPending(tenantId: string, visitorId: string, userId: string, opts: WriteOptions & { audience?: string; continuation?: Continuation | null } = {}): Promise<void> {
    await (opts.tx ?? this.db)
      .update(visitors)
      .set({ pendingUserId: userId, pendingAudience: opts.audience ?? DEFAULT_AUDIENCE, pendingContinuation: opts.continuation ?? null })
      .where(and(eq(visitors.tenantId, tenantId), eq(visitors.id, visitorId)));
  }

  /** `takeJoin` without the continuation. */
  async takePending(tenantId: string, visitorId: string, opts: WriteOptions & { audience?: string } = {}): Promise<string | null> {
    return (await this.takeJoin(tenantId, visitorId, opts))?.userId ?? null;
  }

  /**
   * Takes the pending user of a visitor under a row lock, so two polls never both win. A user
   * that a confirm of another session audience than `audience` (default `default`) set stays.
   */
  async takeJoin(tenantId: string, visitorId: string, opts: WriteOptions & { audience?: string } = {}): Promise<PendingJoin | null> {
    const audience = opts.audience ?? DEFAULT_AUDIENCE;
    if (opts.tx) return withTx(this, opts.tx).takeJoin(tenantId, visitorId, { audience });
    return this.db.transaction(async (tx) => {
      const where = and(eq(visitors.tenantId, tenantId), eq(visitors.id, visitorId), isNotNull(visitors.pendingUserId), pendingIn(audience));
      const [row] = await tx.select({ pending: visitors.pendingUserId, continuation: visitors.pendingContinuation }).from(visitors).where(where).limit(1).for('update');
      if (row?.pending == null) return null;
      await tx.update(visitors).set({ pendingUserId: null, pendingAudience: null, pendingContinuation: null }).where(where);
      return { userId: row.pending, continuation: row.continuation };
    });
  }

  /** Deletes the visitors with no user that nobody saw since `before`. Gives the count. */
  async purge(before: Date, opts: WriteOptions = {}): Promise<number> {
    if (opts.tx) return withTx(this, opts.tx).purge(before);
    return deleteInChunks(this.db, visitors, visitors.id, and(isNull(visitors.userId), lt(visitors.lastSeenAt, before)));
  }
}
