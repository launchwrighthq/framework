// The send of a partner broadcast is a request of kind `partners.broadcast` on the queue of
// `approvals`. The partner asks under a cap per UTC day; an operator with `partners.broadcasts`
// approves, which sends the campaign of `broadcasts` in the transaction of the approval, or rejects;
// the partner withdraws an open request, and the broadcast is a draft again.
import type { AuditLog } from '@launchwrighthq/audit';
import { requests } from '@launchwrighthq/approvals/schema';
import type { Db } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock, z } from '@launchwrighthq/kernel';
import { and, count, eq, gte, ne } from 'drizzle-orm';
import { type PartnerBroadcastRow, partnerBroadcasts, type PartnerRow, partners } from '../schema.mts';
import type { PartnerBroadcastService } from './broadcasts.mts';
import { stateError } from './broadcasts.mts';
import { audienceOf, BROADCASTS_PER_DAY } from './broadcasts-rules.mts';
import { partnerError, partnerMissing } from './errors.mts';
import type { KindContext, PartnerRequestKind, RequestQueue } from './requests.mts';

export const BROADCAST_KIND = 'partners.broadcast';

export const broadcastPayload = z.object({ partnerId: z.uuid(), broadcastId: z.uuid() });
export type BroadcastPayload = z.infer<typeof broadcastPayload>;

export interface BroadcastRequestDeps {
  broadcasts: () => PartnerBroadcastService;
  queue: () => RequestQueue;
  audit: () => AuditLog;
  clock?: Clock;
  /** The cap of a partner whose row names none. Default `BROADCASTS_PER_DAY`. */
  perDay?: number;
  stamp?: (partnerId: string) => Promise<void>;
}

const DAY_MS = 86_400_000;

/** The requests of a partner today and its cap. A cap of 0 stops requests. */
export interface BroadcastQuota {
  perDay: number;
  used: number;
}

/** The requests of partner broadcasts (token `PARTNER_BROADCAST_REQUESTS`). */
export class BroadcastRequests {
  private readonly clock: Clock;

  constructor(
    private readonly db: Db,
    private readonly deps: BroadcastRequestDeps,
  ) {
    this.clock = deps.clock ?? systemClock;
  }

  private audit(tx: Db, actor: Actor, row: PartnerBroadcastRow, action: string, after: Record<string, unknown>): Promise<unknown> {
    return this.deps.audit().record({ actor, action: `partners.broadcast.${action}`, entity: 'partners.broadcast', entityId: row.id, before: { state: row.state }, after, tenantId: row.tenantId }, { tx });
  }

  /**
   * The cap and the requests of the partner since the start of the UTC day. Every request counts but
   * a rejected one, so a request and withdraw loop cannot page the operators without end.
   */
  async quota(partner: PartnerRow, db: Db = this.db): Promise<BroadcastQuota> {
    const now = this.clock.now();
    const dayStart = new Date(now - (now % DAY_MS));
    const [n] = await db
      .select({ n: count() })
      .from(requests)
      .where(and(eq(requests.tenantId, partner.tenantId), eq(requests.kind, BROADCAST_KIND), eq(requests.orgId, partner.id), gte(requests.createdAt, dayStart), ne(requests.state, 'rejected')));
    return { perDay: partner.broadcastsPerDay ?? this.deps.perDay ?? BROADCASTS_PER_DAY, used: Number(n?.n ?? 0) };
  }

  /**
   * Asks an operator to send a draft. The draft is checked again, its audience must hold someone, and
   * the partner row is locked, so two requests count against the cap in turn. Over the cap: 409
   * `partners.broadcast.cap`. Writes `partners.broadcast.request`.
   */
  async request(partner: PartnerRow, id: string, actor: Actor): Promise<PartnerBroadcastRow> {
    const service = this.deps.broadcasts();
    const row = await service.get(partner, id);
    if (row.state !== 'draft') throw stateError(row, 'be requested');
    const { draft } = await service.check(partner, row.draft);
    const reach = await service.ports().campaigns.count(partner.tenantId, audienceOf(partner.id, draft));
    if (reach === 0) throw partnerError(409, 'partners.broadcast.empty', 'The audience of the broadcast holds nobody.');
    const out = await this.db.transaction(async (tx) => {
      const [live] = await tx.select().from(partners).where(and(eq(partners.id, partner.id), eq(partners.tenantId, partner.tenantId))).for('update');
      if (live === undefined || live.status !== 'active') throw partnerMissing(partner.slug);
      const quota = await this.quota(live, tx);
      if (quota.used >= quota.perDay) throw partnerError(409, 'partners.broadcast.cap', `The partner may ask for ${quota.perDay} broadcasts per UTC day.`, { ...quota });
      const [asked] = await tx
        .update(partnerBroadcasts)
        .set({ state: 'requested', reach, requestedAt: this.clock.date(), reason: null })
        .where(and(eq(partnerBroadcasts.id, id), eq(partnerBroadcasts.state, 'draft')))
        .returning();
      if (asked === undefined) throw stateError(row, 'be requested');
      const req = await this.deps.queue().request<BroadcastPayload>(BROADCAST_KIND, { partnerId: partner.id, broadcastId: id }, actor, { tx });
      const [filed] = await tx.update(partnerBroadcasts).set({ requestId: req.id }).where(eq(partnerBroadcasts.id, id)).returning();
      await this.audit(tx, actor, row, 'request', { state: 'requested', reach, requestId: req.id });
      return filed as PartnerBroadcastRow;
    });
    await this.deps.stamp?.(partner.id);
    return out;
  }

  /** Withdraws the open request of a broadcast: the broadcast is a draft again. 409 `partners.broadcast.state` without one. */
  async cancel(partner: PartnerRow, id: string, actor: Actor): Promise<PartnerBroadcastRow> {
    const row = await this.deps.broadcasts().get(partner, id);
    if (row.state !== 'requested' || row.requestId === null) throw stateError(row, 'be withdrawn');
    await this.deps.queue().withdraw(row.requestId, actor, { org: partner.id });
    await this.deps.stamp?.(partner.id);
    return this.deps.broadcasts().get(partner, id);
  }

  /**
   * The approval, in its transaction: the broadcast moves to `approved` and its campaign is sent at
   * the time of the draft, or now. Both commit together, so an approved broadcast has sent its
   * campaign, and a second run sends nothing. Writes `partners.broadcast.approve`.
   */
  async approve(tx: Db, p: BroadcastPayload, actor: Actor): Promise<void> {
    const row = await this.deps.broadcasts().locked(tx, { id: p.partnerId }, p.broadcastId);
    if (row.state === 'approved') return;
    if (row.state !== 'requested') throw stateError(row, 'be approved');
    await tx.update(partnerBroadcasts).set({ state: 'approved', decidedAt: this.clock.date() }).where(eq(partnerBroadcasts.id, row.id));
    await this.audit(tx, actor, row, 'approve', { state: 'approved' });
    const at = row.draft.sendAt === undefined ? undefined : new Date(row.draft.sendAt);
    await this.deps.broadcasts().ports().campaigns.send(row.tenantId, row.campaignId, { ...(at !== undefined ? { at } : {}), tx });
  }

  /** The rejection, in its transaction: the broadcast keeps its draft and the reason. Writes `partners.broadcast.reject`. */
  async reject(tx: Db, p: BroadcastPayload, reason: string | null, actor: Actor): Promise<void> {
    const row = await this.deps.broadcasts().locked(tx, { id: p.partnerId }, p.broadcastId);
    if (row.state !== 'requested') throw stateError(row, 'be rejected');
    await tx.update(partnerBroadcasts).set({ state: 'rejected', reason, decidedAt: this.clock.date() }).where(eq(partnerBroadcasts.id, row.id));
    await this.audit(tx, actor, row, 'reject', { state: 'rejected', reason });
  }

  /** The withdrawal, in its transaction: the broadcast is a draft again. Writes `partners.broadcast.withdraw`. */
  async withdraw(tx: Db, p: BroadcastPayload, actor: Actor): Promise<void> {
    const row = await this.deps.broadcasts().locked(tx, { id: p.partnerId }, p.broadcastId);
    if (row.state !== 'requested') throw stateError(row, 'be withdrawn');
    await tx.update(partnerBroadcasts).set({ state: 'draft', requestedAt: null }).where(eq(partnerBroadcasts.id, row.id));
    await this.audit(tx, actor, row, 'withdraw', { state: 'draft' });
  }

  /** The review detail: the draft, the words of the campaign, the reach at the request and now. */
  async detail(db: Db, p: BroadcastPayload): Promise<Record<string, unknown> | null> {
    const [row] = await db.select().from(partnerBroadcasts).where(and(eq(partnerBroadcasts.id, p.broadcastId), eq(partnerBroadcasts.partnerId, p.partnerId)));
    if (row === undefined) return null;
    const campaigns = this.deps.broadcasts().ports().campaigns;
    const campaign = await campaigns.get(row.tenantId, row.campaignId);
    const reachNow = await campaigns.count(row.tenantId, campaign.audience);
    return { broadcast: { id: row.id, state: row.state, draft: row.draft, reach: row.reach }, words: campaign.words, sender: campaign.sender, reachNow };
  }
}

/** The `partners.broadcast` kind: operator leaf `partners.broadcasts`, partner leaf `broadcasts.write`, one open request per broadcast. */
export function broadcastKind(service: () => BroadcastRequests): PartnerRequestKind<BroadcastPayload> {
  return Object.freeze({
    kind: BROADCAST_KIND,
    schema: broadcastPayload,
    permission: 'partners.broadcasts',
    orgLeaf: 'broadcasts.write',
    org: (p: BroadcastPayload) => p.partnerId,
    subject: (p: BroadcastPayload) => p.broadcastId,
    apply: (p: BroadcastPayload, ctx: KindContext) => service().approve(ctx.db, p, ctx.actor),
    reject: (p: BroadcastPayload, ctx: KindContext) => service().reject(ctx.db, p, ctx.request.reason, ctx.actor),
    withdraw: (p: BroadcastPayload, ctx: KindContext) => service().withdraw(ctx.db, p, ctx.actor),
    load: (p: BroadcastPayload, ctx: Omit<KindContext, 'actor'>) => service().detail(ctx.db, p),
  });
}
