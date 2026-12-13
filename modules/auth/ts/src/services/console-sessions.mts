// The sessions of the console kinds: the enter step that spends a console link and opens a session,
// the session list of a console user, and the end of the access of a principal.
import { and, eq, ne, type SQL } from 'drizzle-orm';
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db, WriteOptions } from '@launchwrighthq/db';
import { type Actor, LaunchwrightError } from '@launchwrighthq/kernel';
import { type Place, sessions, users } from '../schema/index.mts';
import type { ConsoleKind, ConsoleKindRegistry, ConsolePrincipal } from './console-kinds.mts';
import { type ConsoleLimit, type ConsoleLinkRow, type ConsoleLinkService, consoleBucket } from './console-links.mts';
import { authError } from './errors.mts';
import type { SessionInfo, SessionService } from './sessions.mts';

/** The facts of one enter request. */
export interface EnterRequest {
  consoleKind: string;
  token: string;
  /** The tenant of the request scope. Unset: the tenant of the link. */
  tenantId?: string | undefined;
  /** The host of the request. A kind with a host refuses another one. */
  host: string;
  ip?: string | undefined;
  place: Place;
}

export interface Entered {
  token: string;
  session: SessionInfo;
  principal?: ConsolePrincipal;
}

/** The sessions that `endAccess` ends: of one console kind, and of a user, a principal or both. */
export interface AccessFilter {
  tenantId: string;
  consoleKind: string;
  userId?: string;
  principalId?: string;
}

/** True when the request host is the host of the kind. A host of the kind without a port matches every port. */
export function kindHost(requestHost: string, kindHost: string): boolean {
  const clean = (h: string): string => h.trim().toLowerCase().replace(/\.$/, '');
  const portless = (h: string): string => (h.startsWith('[') ? h.slice(0, h.indexOf(']') + 1) : (h.split(':')[0] ?? h));
  const configured = clean(kindHost);
  const withPort = /:\d+$/.test(configured) && !configured.endsWith(']');
  return (withPort ? clean(requestHost) : portless(clean(requestHost))) === configured;
}

/** The one answer of every refused enter, so a holder of a link learns nothing from it. The reason goes into the cause. */
function expired(reason: string): Error {
  return authError(410, 'auth.link.expired', 'The link is expired', { cause: new LaunchwrightError('auth.console-link.refused', reason) });
}

export class ConsoleSessionService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: { kinds: ConsoleKindRegistry; links: ConsoleLinkService; sessions: SessionService; audit: AuditLog; limit: ConsoleLimit },
  ) {}

  /**
   * Spends a console link of the kind and opens a session of its user in the audience of the kind.
   * A link kind with `loginAs` opens a `login-as` session: it acts as the user, keeps the operator
   * in `impersonatorId`, ends after the idle time of the link kind and writes
   * `auth.login-as.start`. A link that an operator minted writes `auth.console-link.spent`. Every
   * refusal throws 410 `auth.link.expired`; the address rate gives 429 `auth.rate.limited`.
   */
  async enter(req: EnterRequest): Promise<Entered> {
    const kind = this.deps.kinds.get(req.consoleKind);
    if (kind.host !== undefined && !kindHost(req.host, kind.host)) throw expired(`host ${req.host} is not ${kind.host}`);
    await this.deps.limit({ tenantId: req.tenantId ?? 'any', ...(req.ip !== undefined ? { ip: req.ip } : {}) }, consoleBucket(kind.name, 'enter'), kind.rates.enter, req.ip ?? 'unknown');
    const row = await this.deps.links.spend(kind.name, req.token, { tenantId: req.tenantId });
    if (row === null) throw expired('the token is malformed, unknown, spent, expired or of another kind');
    const link = kind.links[row.kind];
    if (link === undefined) throw expired(`console kind ${kind.name} no longer accepts link kind ${row.kind}`);
    const actorId = link.loginAs !== undefined ? (row.intent.mintedBy ?? null) : null;
    if (link.loginAs !== undefined && actorId === null) throw expired('a login-as link without its operator');
    if (!(await this.active(row.userId))) throw expired(`user ${row.userId} is not active`);
    const principal = await this.resolve(kind, row, actorId);
    if (principal === null) throw expired(`the resolver of ${kind.name} refused user ${row.userId}`);
    const opened = await this.db.transaction(async (tx) => {
      const created = await this.deps.sessions.create(
        {
          tenantId: row.tenantId,
          userId: row.userId,
          method: `console-link:${row.kind}`,
          place: req.place,
          surface: 'console',
          audience: kind.audience,
          consoleKind: kind.name,
          ...(row.principalId !== null ? { principalId: row.principalId } : {}),
          ...(link.loginAs !== undefined && actorId !== null ? { kind: 'login-as' as const, impersonatorId: actorId, idleMs: link.loginAs.idleMs } : {}),
        },
        tx,
      );
      await this.auditEnter(tx, row, created.session, actorId);
      return created;
    });
    return { ...opened, ...(principal !== undefined ? { principal } : {}) };
  }

  private async active(userId: string): Promise<boolean> {
    const [user] = await this.db.select({ status: users.status }).from(users).where(eq(users.id, userId)).limit(1);
    return user?.status === 'active';
  }

  private resolve(kind: ConsoleKind, row: ConsoleLinkRow, actorId: string | null): Promise<ConsolePrincipal | null | undefined> {
    if (kind.resolve === undefined) return Promise.resolve(undefined);
    return kind.resolve({ tenantId: row.tenantId, userId: row.userId, principalId: row.principalId, actorId, loginAs: actorId !== null });
  }

  private async auditEnter(tx: Db, row: ConsoleLinkRow, session: SessionInfo, actorId: string | null): Promise<void> {
    const operator = actorId ?? row.intent.mintedBy;
    if (operator === undefined) return;
    await this.deps.audit.record(
      {
        actor: { userId: operator, tenantId: row.tenantId, via: 'session' },
        action: actorId !== null ? 'auth.login-as.start' : 'auth.console-link.spent',
        entity: 'user',
        entityId: row.userId,
        before: null,
        after: { sessionId: session.id, consoleKind: row.consoleKind, principalId: row.principalId, link: row.kind },
        tenantId: row.tenantId,
      },
      { tx },
    );
  }

  /**
   * The live sessions of a user in a console kind, last active first. `principalId` narrows them
   * to one principal. A `login-as` session is not listed, so its user does not see the operator.
   */
  list(query: { tenantId: string; consoleKind: string; userId: string; principalId?: string }): Promise<SessionInfo[]> {
    return this.deps.sessions.listWhere(
      and(
        eq(sessions.tenantId, query.tenantId),
        eq(sessions.consoleKind, query.consoleKind),
        eq(sessions.userId, query.userId),
        ne(sessions.kind, 'login-as'),
        query.principalId !== undefined ? eq(sessions.principalId, query.principalId) : undefined,
      ) as SQL,
    );
  }

  /**
   * Ends the access of a user, a principal or both to a console kind: every live session of the
   * filter ends as `access-removed`, and every live console link of it is spent. A module calls it
   * when it removes a member or turns an organisation off. Writes `auth.console.access-end`. A
   * filter with neither `userId` nor `principalId` throws `auth.console.filter`. Gives the count of
   * ended sessions.
   */
  async endAccess(filter: AccessFilter, actor: Actor, opts: WriteOptions = {}): Promise<number> {
    if (filter.userId === undefined && filter.principalId === undefined) {
      throw new LaunchwrightError('auth.console.filter', 'endAccess needs a userId, a principalId or both', { context: { module: 'auth', consoleKind: filter.consoleKind } });
    }
    if (opts.tx === undefined) return this.db.transaction((tx) => this.endAccess(filter, actor, { tx }));
    const where = and(
      eq(sessions.tenantId, filter.tenantId),
      eq(sessions.consoleKind, filter.consoleKind),
      filter.userId !== undefined ? eq(sessions.userId, filter.userId) : undefined,
      filter.principalId !== undefined ? eq(sessions.principalId, filter.principalId) : undefined,
    ) as SQL;
    const ended = await this.deps.sessions.endWhere(opts.tx, where, 'access-removed', { actorId: actor.userId });
    const links = await this.deps.links.revokeOf(filter, opts);
    await this.deps.audit.record(
      {
        actor,
        action: 'auth.console.access-end',
        entity: filter.userId !== undefined ? 'user' : 'principal',
        entityId: filter.userId ?? filter.principalId ?? '',
        before: null,
        after: { sessions: ended.length, links },
        tenantId: filter.tenantId,
        meta: { consoleKind: filter.consoleKind, ...(filter.principalId !== undefined ? { principalId: filter.principalId } : {}) },
      },
      opts,
    );
    return ended.length;
  }
}
