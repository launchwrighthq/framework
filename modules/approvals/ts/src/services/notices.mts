// The staff notice of a new request: each holder of the kind's review leaf gets one notice through
// one channel. `noticesSent` of the request records each user in the transaction of the send, so a
// replay of `approvals.request_created` sends nothing twice, and two replicas cannot both send.
import type { Db } from '@launchwrighthq/db';
import type { Logger } from '@launchwrighthq/kernel';
import { rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { and, asc, eq, isNull, or, sql } from 'drizzle-orm';
import type { RequestChangedPayload } from '../events.mts';
import { requests } from '../schema.mts';
import { summaryOf } from './approvals.mts';
import type { ApprovalKind } from './types.mts';

/** One notice to one staff user. */
export interface RequestNotice {
  requestId: string;
  tenantId: string;
  kind: string;
  /** The review leaf of the kind, which the recipient holds. */
  permission: string;
  orgId: string | null;
  requestedBy: string;
  /** The recipient. */
  userId: string;
}

/**
 * Where a notice goes. `send` runs in the transaction that records the recipient: a channel that
 * queues (such as `notify`) writes through `tx`. It gives false when it has no address for the user,
 * and the record of that user goes back.
 */
export interface NoticeChannel {
  readonly name: string;
  send(notice: RequestNotice, opts: { tx: Db }): Promise<boolean>;
}

/** The most characters of the error summary in the log line of a failed send. */
const ERROR_MAX = 300;

/** The channel that `RequestNotices` uses when several are set: `notify` first, then `telegram`. */
export const CHANNEL_ORDER = ['notify', 'telegram'] as const;

export interface RequestNoticesDeps {
  db: Db;
  kind(name: string): ApprovalKind | undefined;
  log?: Logger;
}

/** The plain text of a notice, for a channel that sends text. */
export function noticeText(n: RequestNotice): string {
  const org = n.orgId !== null ? ` of ${n.orgId}` : '';
  return `New request ${n.kind}${org} waits for review (request ${n.requestId}). Open Requests in the console.`;
}

export class RequestNotices {
  private readonly channels = new Map<string, NoticeChannel>();

  constructor(private readonly deps: RequestNoticesDeps) {}

  /** Adds a channel. A second channel of one name replaces the first. */
  use(channel: NoticeChannel): this {
    this.channels.set(channel.name, channel);
    return this;
  }

  /** The channel of the notices: `notify`, else `telegram`, else the first one set, else none. */
  channel(): NoticeChannel | undefined {
    for (const name of CHANNEL_ORDER) {
      const found = this.channels.get(name);
      if (found !== undefined) return found;
    }
    return this.channels.values().next().value;
  }

  /** The users who hold `permission` in the tenant through a role of the tenant or a global role, sorted. */
  async holders(tenantId: string, permission: string): Promise<string[]> {
    const inTenant = (column: typeof roles.tenantId | typeof userRoles.tenantId) => or(isNull(column), eq(column, tenantId));
    const rows = await this.deps.db
      .selectDistinct({ userId: userRoles.userId })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
      .where(and(eq(rolePermissions.permission, permission), inTenant(roles.tenantId), inTenant(userRoles.tenantId)))
      .orderBy(asc(userRoles.userId));
    return rows.map((r) => r.userId);
  }

  /**
   * Sends the notice of a new request to each holder of its review leaf but the requester, once per
   * user. Gives the users that got it now. A failed send is logged as `approvals.notice.failed` with
   * the request and the user, and its record goes back, so the next run tries that user again.
   */
  async send(created: Pick<RequestChangedPayload, 'requestId' | 'tenantId' | 'kind' | 'requestedBy'>): Promise<string[]> {
    const channel = this.channel();
    const kind = this.deps.kind(created.kind);
    if (channel === undefined || kind === undefined) return [];
    const [row] = await this.deps.db.select({ orgId: requests.orgId }).from(requests).where(and(eq(requests.id, created.requestId), eq(requests.tenantId, created.tenantId)));
    if (row === undefined) return [];
    const sent: string[] = [];
    for (const userId of await this.holders(created.tenantId, kind.permission)) {
      if (userId === created.requestedBy) continue;
      const notice: RequestNotice = { ...created, permission: kind.permission, orgId: row.orgId, userId };
      try {
        if (await this.once(channel, notice)) sent.push(userId);
      } catch (err) {
        this.deps.log?.error('approvals.notice.failed', { requestId: created.requestId, userId, channel: channel.name, error: summaryOf(err, ERROR_MAX) });
      }
    }
    return sent;
  }

  /** Records the user on the pending request and sends in one transaction. False: recorded before, decided, or no address. */
  private async once(channel: NoticeChannel, n: RequestNotice): Promise<boolean> {
    const mark = JSON.stringify([n.userId]);
    return this.deps.db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(requests)
        .set({ noticesSent: sql`${requests.noticesSent} || ${mark}::jsonb` })
        .where(and(eq(requests.id, n.requestId), eq(requests.tenantId, n.tenantId), eq(requests.state, 'pending'), sql`not (${requests.noticesSent} @> ${mark}::jsonb)`))
        .returning({ id: requests.id });
      if (claimed === undefined) return false;
      if (await channel.send(n, { tx })) return true;
      await tx
        .update(requests)
        .set({ noticesSent: sql`${requests.noticesSent} - ${n.userId}::text` })
        .where(and(eq(requests.id, n.requestId), eq(requests.tenantId, n.tenantId)));
      return false;
    });
  }
}
