// Sessions: a 32-byte token in the cookie of its audience or in
// `Authorization: Session <token>`, its SHA-256 in `auth_sessions`, an idle and an absolute expiry,
// the place at sign-in and the last place, a device, and an end reason. An end
// writes its reason and its events in one transaction.
import { and, count, desc, eq, gt, inArray, isNotNull, isNull, lt, ne, or, type SQL, sql } from 'drizzle-orm';
import type { AuditLog } from '@launchwrighthq/audit';
import { type Db, paged, type PageQuery, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import { type RbacService, userRoles } from '@launchwrighthq/rbac';
import { sessionEnded, userActive } from '../events.mts';
import { type Place, sessions, trustedBrowsers, users } from '../schema/index.mts';
import type { AuthActivity } from './activity.mts';
import { type AudienceSettings, DEFAULT_AUDIENCE, unknownAudience } from './audiences.mts';
import type { ConsolePrincipal } from './console-kinds.mts';
import { clearCookie, setCookie } from './cookies.mts';
import { randomToken, sha256Hex } from './crypto.mts';
import type { Surface } from './devices.mts';
import { authError } from './errors.mts';

/**
 * `user`: the user signed in. `impersonation`: an operator acts as the user. `login-as`: an operator
 * acts as the user in a console kind through a console link. A `login-as` session is hidden from the
 * session lists of its user.
 */
export type SessionKind = 'user' | 'impersonation' | 'login-as';

const KINDS: readonly SessionKind[] = ['user', 'impersonation', 'login-as'];

/** How the client sends the token: the session cookie, or `Authorization: Session <token>`. */
export type Transport = 'cookie' | 'bearer';

/**
 * Why a session ended. `signed-out`: the user signed out on this device. `revoked`: the user or an
 * operator ended this one session. `signed-out-elsewhere`: the user ended the other sessions.
 * `ended-all`: the user ended every session. `replaced`: a new sign-in on the same device.
 */
export type EndReason =
  | 'signed-out'
  | 'revoked'
  | 'signed-out-elsewhere'
  | 'ended-all'
  | 'replaced'
  | 'password-changed'
  | 'password-reset'
  | 'operator'
  | 'device-forgotten'
  | 'impersonation-stopped'
  | 'access-removed';

/** A session without its token hash. */
export interface SessionInfo {
  id: string;
  tenantId: string;
  userId: string;
  kind: SessionKind;
  /** The real user of an impersonation session, and the operator of a `login-as` session. */
  impersonatorId: string | null;
  method: string;
  /** The place at sign-in. */
  place: Place;
  /** The place of the last request from another address, or null. */
  lastPlace: Place | null;
  deviceId: string | null;
  surface: string;
  transport: Transport;
  remember: boolean;
  createdAt: Date;
  lastSeenAt: Date;
  /** The absolute expiry. */
  expiresAt: Date;
  /** The idle expiry: `lastSeenAt` plus the idle TTL of the kind. */
  idleExpiresAt: Date;
  /** Set when the session ended. */
  revokedAt: Date | null;
  endedReason: string | null;
  /** True for an impersonation and a `login-as` session: the client shows a banner. */
  banner: boolean;
  /** The session audience: `default`, or a name of `auth.sessions.audiences`. */
  audience: string;
  /** The console kind of a session that a console link opened, else null. */
  consoleKind: string | null;
  /** What the session acts for in its console kind, else null. */
  principalId: string | null;
  /** The idle TTL of this session, or null for the idle TTL of its kind and audience. */
  idleMs: number | null;
}

/**
 * The actor of a session request. It fits `Actor` of `rbac` and `audit` (`userId`, `tenantId`,
 * `via`, `impersonatorId`) and `Actor` of `http` (`id`).
 */
export type SessionActor = {
  id: string;
  userId: string;
  tenantId: string;
  via: 'session';
  impersonatorId?: string;
  sessionId: string;
  kind: SessionKind;
  banner: boolean;
  deviceId?: string;
  transport?: Transport;
  /** Where the session was opened: `browser`, `pwa`, `miniapp`, `ios`, `android` or `console`. */
  surface?: string;
  /** True when `auth.accounts.header` picked the session: the session cookie holds another account. */
  pinned?: boolean;
  /** The audience of the session. */
  audience?: string;
  /** The console kind of the session, and what it acts for there. */
  consoleKind?: string;
  principalId?: string;
  /** The principal that the resolver of the console kind gave for this request. */
  principal?: ConsolePrincipal;
};

export interface SessionSettings {
  cookie: string;
  idleMs: number;
  absoluteMs: number;
  touchMs: number;
  /** The absolute life of a session with `remember: false`. */
  shortMs: number;
  impersonationIdleMs: number;
  impersonationAbsoluteMs: number;
  /** The audiences of `auth.sessions.audiences`. The keys above are the audience `default`. */
  audiences?: Readonly<Record<string, AudienceSettings>>;
}

export interface NewSession {
  tenantId: string;
  userId: string;
  method: string;
  place: Place;
  kind?: SessionKind;
  impersonatorId?: string;
  /** The device of the session. A live session of the same user and device ends as `replaced`. */
  deviceId?: string;
  surface?: Surface;
  transport?: Transport;
  /** False: the session ends after `shortMs`. Default true. */
  remember?: boolean;
  /** The audience of the session. Default `default`. A user session takes its lifetimes. */
  audience?: string;
  /** The console kind and the principal of a session that a console link opens. */
  consoleKind?: string;
  principalId?: string;
  /** The idle TTL of this session in ms, instead of the idle TTL of its kind and audience. */
  idleMs?: number;
}

/** The options of `verify`. */
export interface VerifyOptions {
  /** Where the token came from. A session of the other transport does not count. Default `cookie`. */
  transport?: Transport;
  /** The place of the request. A new address writes `last_place`. */
  place?: Place;
  /** Only a session of this user counts. A session of another user gives null and writes nothing. */
  userId?: string;
  /** Only a session of the user with this email (lower case) counts, as `userId` does. */
  email?: string;
  /** Only a session of this audience counts. Default `default`. */
  audience?: string;
}

/** The query of `SessionService.listTenant` and `listFor`: a page from 1, and `pageSize` from 1 to 200. */
export interface SessionPageQuery extends Partial<PageQuery> {
  userId?: string;
}

/** A session that `endWhere` ended. */
export interface EndedSession {
  id: string;
  userId: string;
  tenantId: string;
  deviceId: string | null;
}

type Row = typeof sessions.$inferSelect;

const DAY_MS = 86_400_000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** The most tokens that one `verifyMany` reads. A longer accounts cookie is cut, not read. */
export const MAX_VERIFIED_TOKENS = 10;

/** A live session that `verifyMany` found, with its token and the place of the token in the input. */
export interface VerifiedToken {
  token: string;
  index: number;
  session: SessionInfo;
}

/** The leaf that lets an actor revoke the sessions of other users. */
export const REVOKE_PERMISSION = 'auth.revoke';

export class SessionService {
  constructor(
    protected readonly db: Db,
    readonly settings: SessionSettings,
    protected readonly deps: { rbac: RbacService; audit: AuditLog; activity: AuthActivity; clock?: Clock },
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The audience names of the app, `default` first. */
  audienceNames(): string[] {
    return [DEFAULT_AUDIENCE, ...Object.keys(this.settings.audiences ?? {})];
  }

  /** The settings of an audience, or undefined for a name that config does not hold. */
  audience(name: string): AudienceSettings | undefined {
    const { cookie, idleMs, absoluteMs, touchMs, shortMs, audiences = {} } = this.settings;
    if (name === DEFAULT_AUDIENCE) return { cookie, idleMs, absoluteMs, touchMs, shortMs, totpRequired: false };
    return Object.hasOwn(audiences, name) ? audiences[name] : undefined;
  }

  /** The settings of an audience. An unknown name throws `auth.audience.unknown`. */
  protected known(name: string): AudienceSettings {
    const found = this.audience(name);
    if (found === undefined) throw unknownAudience(name, this.audienceNames());
    return found;
  }

  /** The idle TTL of a session. A user session of an audience that config does not hold gets 0, so it is not live. */
  idleOf(kind: SessionKind, audience: string = DEFAULT_AUDIENCE): number {
    return kind === 'impersonation' ? this.settings.impersonationIdleMs : (this.audience(audience)?.idleMs ?? 0);
  }

  protected info(row: Row): SessionInfo {
    const kind = KINDS.find((k) => k === row.kind) ?? 'user';
    return {
      id: row.id,
      tenantId: row.tenantId,
      userId: row.userId,
      kind,
      impersonatorId: row.impersonatorId,
      method: row.method,
      place: row.place,
      lastPlace: row.lastPlace,
      deviceId: row.deviceId,
      surface: row.surface,
      transport: row.transport === 'bearer' ? 'bearer' : 'cookie',
      remember: row.remember,
      createdAt: row.createdAt,
      lastSeenAt: row.lastSeenAt,
      expiresAt: row.expiresAt,
      idleExpiresAt: new Date(row.lastSeenAt.getTime() + (row.idleMs ?? this.idleOf(kind, row.audience))),
      revokedAt: row.revokedAt,
      endedReason: row.endedReason,
      banner: kind !== 'user',
      audience: row.audience,
      consoleKind: row.consoleKind,
      principalId: row.principalId,
      idleMs: row.idleMs,
    };
  }

  /**
   * Makes a session and gives its token once. Only the SHA-256 of the token is stored. With a
   * device, the live sessions of the same user, device and audience end as `replaced` in the same
   * transaction. An audience that config does not hold throws `auth.audience.unknown`.
   */
  async create(input: NewSession, tx?: Db): Promise<{ token: string; session: SessionInfo }> {
    if (tx === undefined) return this.db.transaction((t) => this.create(input, t));
    const now = this.now();
    const kind = input.kind ?? 'user';
    const remember = input.remember ?? true;
    const audience = input.audience ?? DEFAULT_AUDIENCE;
    const life = this.known(audience);
    const userAbsolute = remember ? life.absoluteMs : Math.min(life.shortMs, life.absoluteMs);
    const absolute = kind === 'impersonation' ? this.settings.impersonationAbsoluteMs : userAbsolute;
    if (input.deviceId !== undefined && kind === 'user') {
      const old = and(eq(sessions.userId, input.userId), eq(sessions.deviceId, input.deviceId), eq(sessions.kind, 'user'), eq(sessions.audience, audience)) as SQL;
      await this.endWhere(tx, old, 'replaced', { place: input.place });
    }
    const token = randomToken(32);
    const [row] = await tx
      .insert(sessions)
      .values({
        tenantId: input.tenantId,
        userId: input.userId,
        tokenHash: sha256Hex(token),
        kind,
        impersonatorId: input.impersonatorId ?? null,
        method: input.method,
        place: input.place,
        deviceId: input.deviceId ?? null,
        surface: input.surface ?? 'browser',
        transport: input.transport ?? 'cookie',
        remember,
        audience,
        consoleKind: input.consoleKind ?? null,
        principalId: input.principalId ?? null,
        idleMs: input.idleMs ?? null,
        createdAt: now,
        lastSeenAt: now,
        expiresAt: new Date(now.getTime() + absolute),
      })
      .returning();
    return { token, session: this.info(row as Row) };
  }

  /**
   * The live session of a token, or null: unknown, ended, past its absolute or idle expiry, of the
   * other transport, of another audience, or of a user who is not `active`. It writes `last_seen_at` of the session and
   * of the user at most once per `touchMs`, and `last_place` when the address changed.
   */
  async verify(token: string | undefined, opts: VerifyOptions = {}): Promise<SessionInfo | null> {
    const [found] = await this.verifyMany([token], opts);
    return found?.session ?? null;
  }

  /**
   * The live sessions of `tokens`, by the rules of `verify`, in token order, with their tokens and
   * their place in `tokens`. One query reads the first `MAX_VERIFIED_TOKENS` well-formed tokens, so
   * a cookie with many tokens costs no more. Each live session is touched as `verify` touches it.
   */
  async verifyMany(tokens: ReadonlyArray<string | undefined>, opts: VerifyOptions = {}): Promise<VerifiedToken[]> {
    const hashes = new Map<string, { token: string; index: number }>();
    for (const [index, token] of tokens.entries()) {
      if (hashes.size === MAX_VERIFIED_TOKENS) break;
      if (token === undefined || !TOKEN.test(token)) continue;
      const hash = sha256Hex(token);
      if (!hashes.has(hash)) hashes.set(hash, { token, index });
    }
    if (hashes.size === 0) return [];
    const now = this.now();
    const rows = await this.db
      .select({ session: sessions, status: users.status, email: users.email })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(inArray(sessions.tokenHash, [...hashes.keys()]));
    const byHash = new Map(rows.map((r) => [r.session.tokenHash, r]));
    const out: VerifiedToken[] = [];
    for (const [hash, { token, index }] of hashes) {
      const found = byHash.get(hash);
      if (found === undefined || found.status !== 'active') continue;
      if (opts.email !== undefined && found.email !== opts.email) continue;
      const s = this.info(found.session);
      if (!this.counts(s, opts, now)) continue;
      out.push({ token, index, session: await this.touch(s, opts, now) });
    }
    return out;
  }

  /** True when the session is live at `now` and fits the transport, the audience and the user of `opts`. */
  protected counts(s: SessionInfo, opts: VerifyOptions, now: Date): boolean {
    if (s.transport !== (opts.transport ?? 'cookie')) return false;
    if (s.audience !== (opts.audience ?? DEFAULT_AUDIENCE)) return false;
    if (opts.userId !== undefined && s.userId !== opts.userId) return false;
    return s.revokedAt === null && s.expiresAt > now && s.idleExpiresAt > now;
  }

  /**
   * Moves `last_seen_at` of the user to `now`. The move into a new UTC day emits `auth.user_active`:
   * the update that needs an older day matches on one replica only, so a user gets one event a day.
   * An impersonation moves the time and emits nothing.
   */
  protected async seen(s: SessionInfo, now: Date): Promise<void> {
    const day = new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS);
    const moved = await this.db
      .update(users)
      .set({ lastSeenAt: now })
      .where(and(eq(users.id, s.userId), or(isNull(users.lastSeenAt), lt(users.lastSeenAt, day))))
      .returning({ id: users.id });
    if (moved.length === 0) {
      await this.db.update(users).set({ lastSeenAt: now }).where(eq(users.id, s.userId));
      return;
    }
    if (s.kind !== 'user') return;
    await this.deps.activity.emit(this.db, userActive, { userId: s.userId, tenantId: s.tenantId, day: day.toISOString().slice(0, 10), at: now.toISOString() }, s.tenantId);
  }

  /** Writes `last_seen_at` at most once per `touchMs`, and `last_place` when the address changed. */
  protected async touch(s: SessionInfo, opts: VerifyOptions, now: Date): Promise<SessionInfo> {
    const ip = opts.place?.ip;
    const moved = ip !== undefined && ip !== (s.lastPlace ?? s.place).ip;
    const due = now.getTime() - s.lastSeenAt.getTime() >= (this.audience(s.audience)?.touchMs ?? this.settings.touchMs);
    if (!due && !moved) return s;
    const lastPlace = moved ? (opts.place ?? null) : s.lastPlace;
    await this.db
      .update(sessions)
      .set({ ...(due ? { lastSeenAt: now } : {}), ...(moved ? { lastPlace } : {}) })
      .where(eq(sessions.id, s.id));
    if (due) await this.seen(s, now);
    return due ? { ...s, lastPlace, lastSeenAt: now, idleExpiresAt: new Date(now.getTime() + (s.idleMs ?? this.idleOf(s.kind, s.audience))) } : { ...s, lastPlace };
  }

  /** The actor of a live session. */
  actorOf(s: SessionInfo): SessionActor {
    return {
      id: s.userId,
      userId: s.userId,
      tenantId: s.tenantId,
      via: 'session',
      ...(s.impersonatorId !== null ? { impersonatorId: s.impersonatorId } : {}),
      sessionId: s.id,
      kind: s.kind,
      banner: s.banner,
      ...(s.deviceId !== null ? { deviceId: s.deviceId } : {}),
      transport: s.transport,
      surface: s.surface,
      audience: s.audience,
      ...(s.consoleKind !== null ? { consoleKind: s.consoleKind } : {}),
      ...(s.principalId !== null ? { principalId: s.principalId } : {}),
    };
  }

  async get(id: string): Promise<SessionInfo | null> {
    const [row] = await this.db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
    return row === undefined ? null : this.info(row);
  }

  /** The live sessions of a user, newest first. A `login-as` session is not listed. */
  list(tenantId: string, userId: string): Promise<SessionInfo[]> {
    return this.listWhere(and(eq(sessions.tenantId, tenantId), eq(sessions.userId, userId), ne(sessions.kind, 'login-as')) as SQL);
  }

  /** The live sessions that `where` matches, last active first. */
  async listWhere(where: SQL): Promise<SessionInfo[]> {
    const rows = await this.db.select().from(sessions).where(and(where, this.live(this.now()))).orderBy(desc(sessions.lastSeenAt));
    return rows.map((r) => this.info(r));
  }

  /**
   * The SQL filter of a live session at `now`: not ended, before the absolute expiry and before
   * the idle expiry: its own `idle_ms`, else the one of its kind and, for a user session, of its
   * audience.
   */
  protected live(now: Date): SQL {
    const idleSince = (kind: SessionKind, audience?: string): Date => new Date(now.getTime() - this.idleOf(kind, audience));
    const own = and(isNotNull(sessions.idleMs), sql`${sessions.lastSeenAt} + ${sessions.idleMs} * interval '1 millisecond' > ${now.toISOString()}::timestamptz`);
    return and(
      isNull(sessions.revokedAt),
      gt(sessions.expiresAt, now),
      or(
        own,
        and(isNull(sessions.idleMs), eq(sessions.kind, 'impersonation'), gt(sessions.lastSeenAt, idleSince('impersonation'))),
        ...this.audienceNames().map((name) =>
          and(isNull(sessions.idleMs), ne(sessions.kind, 'impersonation'), eq(sessions.audience, name), gt(sessions.lastSeenAt, idleSince('user', name))),
        ),
      ),
    ) as SQL;
  }

  /** A page of the live sessions of a tenant, last active first, with the count. `userId` narrows it to one user. */
  async listTenant(tenantId: string, query: SessionPageQuery): Promise<{ rows: SessionInfo[]; total: number }> {
    const where = and(eq(sessions.tenantId, tenantId), this.live(this.now()), query.userId !== undefined ? eq(sessions.userId, query.userId) : undefined);
    const [rows, counted] = await Promise.all([
      paged(this.db.select().from(sessions).where(where).orderBy(desc(sessions.lastSeenAt), desc(sessions.id)), query),
      this.db.select({ n: count() }).from(sessions).where(where),
    ]);
    return { rows: rows.map((r) => this.info(r)), total: Number(counted[0]?.n ?? 0) };
  }

  /**
   * The live sessions that `actor` may see in their tenant, by the rule of `revoke`: every session
   * with `auth.revoke`, else only the actor's own. Without the leaf, a `userId` of another user
   * gives an empty page.
   */
  async listFor(actor: Actor, query: SessionPageQuery): Promise<{ rows: SessionInfo[]; total: number }> {
    if (await this.deps.rbac.can(actor, REVOKE_PERMISSION, actor.tenantId)) return this.listTenant(actor.tenantId, query);
    if (query.userId !== undefined && query.userId !== actor.userId) return { rows: [], total: 0 };
    return this.listTenant(actor.tenantId, { ...query, userId: actor.userId });
  }

  /**
   * An actor acts on their own sessions, or holds `auth.revoke` in the tenant (else 404, so ids do
   * not leak) and every leaf of the user (else 403 `auth.session.forbidden`, rule of `leavesBeyond`).
   */
  protected async assertMay(actor: Actor, tenantId: string, userId: string): Promise<void> {
    if (actor.tenantId === tenantId && actor.userId === userId) return;
    if (!(await this.deps.rbac.can(actor, REVOKE_PERMISSION, tenantId))) throw authError(404, 'auth.session.unknown', 'The session does not exist');
    if (actor.via === 'system') return;
    const extra = await this.leavesBeyond(actor.userId, userId, tenantId);
    if (extra.length > 0) throw authError(403, 'auth.session.forbidden', `The user holds permissions that you do not hold: ${extra.join(', ')}`);
  }

  /**
   * The leaves that `targetId` holds and `actorId` does not, scope by scope: the global roles,
   * `tenantId`, and each other tenant where the target holds a role. A leaf of the target outside
   * `tenantId` gets the suffix `(global)` or `(another tenant)`, which names no tenant, because the
   * text goes to the client. An act on another user (impersonate,
   * revoke a session) needs an empty list, so it never reaches rights that the actor does not hold.
   */
  async leavesBeyond(actorId: string, targetId: string, tenantId: string): Promise<string[]> {
    const assigned = await this.db.selectDistinct({ tenantId: userRoles.tenantId }).from(userRoles).where(eq(userRoles.userId, targetId));
    const scopes = new Set<string | null>([null, tenantId, ...assigned.map((a) => a.tenantId)]);
    const extra = new Set<string>();
    for (const scope of scopes) {
      const t = scope ?? undefined;
      const [mine, theirs] = await Promise.all([this.deps.rbac.permissionsOf(actorId, t), this.deps.rbac.permissionsOf(targetId, t)]);
      const suffix = scope === tenantId ? '' : scope === null ? ' (global)' : ' (another tenant)';
      for (const p of theirs) if (!mine.has(p)) extra.add(`${p}${suffix}`);
    }
    return [...extra];
  }

  /**
   * Ends the live sessions that `where` matches, in `tx`: `revoked_at`, `ended_reason`, an
   * `auth_events` row and an `auth.session.ended` event per session. Gives the ended sessions.
   */
  async endWhere(tx: Db, where: SQL, reason: EndReason, ctx: { actorId?: string; place?: Place } = {}): Promise<EndedSession[]> {
    const now = this.now();
    const ended = await tx
      .update(sessions)
      .set({ revokedAt: now, endedReason: reason })
      .where(and(where, isNull(sessions.revokedAt)))
      .returning({ id: sessions.id, userId: sessions.userId, tenantId: sessions.tenantId, deviceId: sessions.deviceId });
    for (const e of ended) {
      const byOperator = ctx.actorId !== undefined && ctx.actorId !== e.userId;
      await this.deps.activity.record(tx, {
        tenantId: e.tenantId,
        kind: 'session.ended',
        at: now,
        userId: e.userId,
        sessionId: e.id,
        deviceId: e.deviceId,
        ...(ctx.place !== undefined ? { place: ctx.place } : {}),
        detail: { reason, ...(byOperator ? { by: 'operator' } : {}) },
      });
      await this.deps.activity.emit(tx, sessionEnded, { userId: e.userId, sessionId: e.id, reason, deviceId: e.deviceId }, e.tenantId);
    }
    return ended;
  }

  /** Ends one session with a reason, its `auth_events` row and the audit row `auth.session.revoke`. */
  async end(sessionId: string, reason: EndReason, actor: Actor, opts: WriteOptions = {}): Promise<SessionInfo> {
    if (opts.tx) return withTx(this, opts.tx).end(sessionId, reason, actor);
    const s = await this.get(sessionId);
    if (s === null) throw authError(404, 'auth.session.unknown', 'The session does not exist');
    await this.assertMay(actor, s.tenantId, s.userId);
    const now = this.now();
    await this.db.transaction((tx) => this.endWhere(tx, eq(sessions.id, s.id), reason, { actorId: actor.userId }));
    await this.deps.audit.record({
      actor,
      action: 'auth.session.revoke',
      entity: 'session',
      entityId: s.id,
      before: { revokedAt: null },
      after: { revokedAt: now, reason },
      tenantId: s.tenantId,
      meta: { userId: s.userId, kind: s.kind },
    }, { tx: this.db });
    return s;
  }

  /** Ends one session as `revoked`. */
  revoke(sessionId: string, actor: Actor): Promise<SessionInfo> {
    return this.end(sessionId, 'revoked', actor);
  }

  /**
   * Ends every live session of a user except `except`, with a reason, in one transaction. Without
   * `except`, every trusted browser of the user is revoked too. With it, every trusted browser of
   * another device. Gives the count. Writes the audit row `auth.session.revoke-all`.
   */
  async endAll(tenantId: string, userId: string, reason: EndReason, actor: Actor, except?: string, opts: WriteOptions = {}): Promise<number> {
    if (opts.tx) return withTx(this, opts.tx).endAll(tenantId, userId, reason, actor, except);
    await this.assertMay(actor, tenantId, userId);
    const now = this.now();
    const kept = except === undefined ? null : await this.get(except);
    const where = and(eq(sessions.tenantId, tenantId), eq(sessions.userId, userId), except !== undefined ? ne(sessions.id, except) : undefined) as SQL;
    const done = await this.db.transaction(async (tx) => {
      const ended = await this.endWhere(tx, where, reason, { actorId: actor.userId });
      const keep = kept?.deviceId ?? null;
      const trust = and(
        eq(trustedBrowsers.userId, userId),
        isNull(trustedBrowsers.revokedAt),
        except === undefined ? undefined : keep === null ? undefined : or(isNull(trustedBrowsers.deviceId), ne(trustedBrowsers.deviceId, keep)),
      );
      if (except === undefined || keep !== null) await tx.update(trustedBrowsers).set({ revokedAt: now }).where(trust);
      return ended;
    });
    await this.deps.audit.record({
      actor,
      action: 'auth.session.revoke-all',
      entity: 'user',
      entityId: userId,
      before: null,
      after: { revoked: done.length, reason },
      tenantId,
      ...(except !== undefined ? { meta: { except } } : {}),
    }, { tx: this.db });
    return done.length;
  }

  /** Ends every live session of a user but `except` (`signed-out-elsewhere`), or every one (`ended-all`). Gives the count. */
  revokeAll(tenantId: string, userId: string, actor: Actor, except?: string): Promise<number> {
    return this.endAll(tenantId, userId, except === undefined ? 'ended-all' : 'signed-out-elsewhere', actor, except);
  }

  /** The live sessions of a user on the given devices, last used first. A `login-as` session is not listed. */
  async ofDevices(tenantId: string, userId: string, deviceIds: string[]): Promise<SessionInfo[]> {
    if (deviceIds.length === 0) return [];
    const rows = await this.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.tenantId, tenantId), eq(sessions.userId, userId), ne(sessions.kind, 'login-as'), inArray(sessions.deviceId, deviceIds), this.live(this.now())))
      .orderBy(desc(sessions.lastSeenAt));
    return rows.map((r) => this.info(r));
  }

  /** The name of the session cookie of an audience. An unknown name throws `auth.audience.unknown`. */
  cookieName(audience: string = DEFAULT_AUDIENCE): string {
    return this.known(audience).cookie;
  }

  /** The `Set-Cookie` value for a new session token, in the cookie of its audience. It lives until the absolute expiry. */
  cookie(token: string, session: SessionInfo): string {
    return setCookie(this.cookieName(session.audience), token, { maxAge: (session.expiresAt.getTime() - this.now().getTime()) / 1000 });
  }

  /**
   * The `Set-Cookie` value that removes the session cookie of an audience. Undefined for an
   * audience that config no longer holds: its cookie name is unknown, and its sessions are not live.
   */
  clearCookie(audience: string = DEFAULT_AUDIENCE): string | undefined {
    const found = this.audience(audience);
    return found === undefined ? undefined : clearCookie(found.cookie);
  }
}
