// The browser ids of the visitors, and the identity that a pixel event takes from them: the ids of
// the newest browser of the user, the hashes of the verified email, and the address, the country and
// the browser of the newest device. Two replicas write one row per visitor through its unique key.
import { devices, identities, visitors } from '@launchwrighthq/auth/schema';
import { type Db, deleteInChunks } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { type PixelIdentity, sha256 } from '../drivers/pixel/contract.mts';
import { googleEmail } from '../drivers/pixel/google-data-manager.mts';
import { browserIds, type BrowserIds, type FactRow } from '../schema.mts';

/** The browser ids of a visitor with no user go after this many days without a write. */
export const GUEST_IDS_DAYS = 90;

/** The visitor of a click with no click id: its subject is `v:<visitor>:<link>`. */
const VISITOR_SUBJECT = /^v:([0-9a-f-]{36}):/;

export class BrowserIdService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: { clock?: Clock } = {},
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /**
   * Adds the ids to the row of the visitor. An id that the call leaves out stays, so a page without
   * a click id keeps the one of the landing page. Another user on the same browser starts afresh.
   */
  async record(tenantId: string, visitorId: string, userId: string | null, ids: BrowserIds): Promise<void> {
    if (Object.keys(ids).length === 0) return;
    const sameUser = sql`(${browserIds.ids} is not null and (${browserIds.userId} is null or excluded.user_id is null or ${browserIds.userId} = excluded.user_id))`;
    await this.db
      .insert(browserIds)
      .values({ tenantId, visitorId, userId, ids })
      .onConflictDoUpdate({
        target: [browserIds.tenantId, browserIds.visitorId],
        set: {
          ids: sql`case when ${sameUser} then ${browserIds.ids} || excluded.ids else excluded.ids end`,
          userId: sql`case when ${sameUser} then coalesce(excluded.user_id, ${browserIds.userId}) else excluded.user_id end`,
          updatedAt: this.now(),
        },
      });
  }

  /** What the app knows about the person of a fact. A field that nothing gives is absent. */
  async identityOf(fact: Pick<FactRow, 'tenantId' | 'userId' | 'subject'>): Promise<Partial<PixelIdentity>> {
    if (fact.userId === null) {
      const visitor = VISITOR_SUBJECT.exec(fact.subject)?.[1];
      return visitor === undefined ? {} : { clickIds: await this.idsOfVisitor(fact.tenantId, visitor) };
    }
    const [clickIds, email, device] = await Promise.all([this.idsOfUser(fact.tenantId, fact.userId), this.emailOf(fact.tenantId, fact.userId), this.deviceOf(fact.tenantId, fact.userId)]);
    return { clickIds, ...(email === null ? {} : { emailHash: sha256(email.trim().toLowerCase()), googleEmailHash: sha256(googleEmail(email)) }), ...device };
  }

  /** Deletes the ids of the visitors with no user that nobody wrote for `days` days. Gives the count. */
  async clearGuests(days = GUEST_IDS_DAYS): Promise<number> {
    const before = new Date(this.now().getTime() - days * 86_400_000);
    return deleteInChunks(this.db, browserIds, browserIds.id, and(isNull(browserIds.userId), lt(browserIds.updatedAt, before)));
  }

  private async idsOfVisitor(tenantId: string, visitorId: string): Promise<BrowserIds> {
    const [row] = await this.db.select({ ids: browserIds.ids }).from(browserIds).where(and(eq(browserIds.tenantId, tenantId), eq(browserIds.visitorId, visitorId)));
    return row?.ids ?? {};
  }

  /** The ids of the newest browser of a user: a row of the user, or a row that the visitor wrote before it signed in. */
  private async idsOfUser(tenantId: string, userId: string): Promise<BrowserIds> {
    const own = (await this.db.select({ id: visitors.id }).from(visitors).where(and(eq(visitors.tenantId, tenantId), eq(visitors.userId, userId)))).map((v) => v.id);
    const guest = own.length === 0 ? undefined : and(isNull(browserIds.userId), inArray(browserIds.visitorId, own));
    const [row] = await this.db
      .select({ ids: browserIds.ids })
      .from(browserIds)
      .where(and(eq(browserIds.tenantId, tenantId), isNotNull(browserIds.ids), or(eq(browserIds.userId, userId), guest)))
      .orderBy(desc(browserIds.updatedAt), desc(browserIds.id))
      .limit(1);
    return row?.ids ?? {};
  }

  private async emailOf(tenantId: string, userId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ email: identities.email })
      .from(identities)
      .where(and(eq(identities.tenantId, tenantId), eq(identities.userId, userId), eq(identities.emailVerified, true), isNotNull(identities.email)))
      .orderBy(sql`${identities.lastUsedAt} desc nulls last`, desc(identities.createdAt))
      .limit(1);
    return row?.email ?? null;
  }

  private async deviceOf(tenantId: string, userId: string): Promise<Pick<PixelIdentity, 'userAgent' | 'ip' | 'country'>> {
    const [row] = await this.db
      .select({ userAgent: devices.userAgent, place: devices.lastPlace })
      .from(devices)
      .where(and(eq(devices.tenantId, tenantId), eq(devices.userId, userId), isNull(devices.forgottenAt)))
      .orderBy(desc(devices.lastSeenAt))
      .limit(1);
    if (row === undefined) return {};
    const userAgent = row.userAgent ?? row.place.userAgent;
    const country = /^[A-Za-z]{2}$/.test(row.place.country ?? '') ? row.place.country?.toLowerCase() : undefined;
    return { ...(userAgent !== undefined ? { userAgent } : {}), ...(row.place.ip !== undefined ? { ip: row.place.ip } : {}), ...(country !== undefined ? { country } : {}) };
  }
}
