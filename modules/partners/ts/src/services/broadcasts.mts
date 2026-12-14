// The broadcasts of a partner: drafts over campaigns of `broadcasts`, kept inside the users of the
// partner by the partner scope. A draft and its campaign change together in one transaction. The
// send is a request (`broadcast-requests.mts`); nothing here sends.
import type { AuditLog } from '@launchwrighthq/audit';
import { type Db, pageWindow } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { and, count, desc, eq, inArray } from 'drizzle-orm';
import { type BroadcastDraft, type PartnerBroadcastRow, type PartnerBroadcastState, partnerBroadcasts, type PartnerRow } from '../schema.mts';
import type { BroadcastArtSource, BroadcastDestination, BroadcastsPorts, BroadcastWords } from './broadcasts-registries.mts';
import { type AudienceInput, audienceFields, audienceOf, campaignName, checkAudience, checkDraft, type DraftInput, draftSchema, type Resolved, type RuleDeps, wordsOf } from './broadcasts-rules.mts';
import { partnerError } from './errors.mts';
import type { OfferKind } from './registries.mts';

/** The states in which a partner changes a broadcast. A change of a rejected one makes it a draft again. */
export const EDITABLE_BROADCAST: readonly PartnerBroadcastState[] = ['draft', 'rejected'];

export interface PartnerBroadcastDeps {
  ports: () => BroadcastsPorts | undefined;
  destinations: NamedRegistry<BroadcastDestination>;
  art: NamedRegistry<BroadcastArtSource>;
  offers: NamedRegistry<OfferKind>;
  audit: () => AuditLog;
  clock?: Clock;
  /** Marks a write to the partner for the twin answer cache. */
  stamp?: (partnerId: string) => Promise<void>;
}

/** A draft checked for a partner: the stored fields, what they resolved to, and the words. */
export interface CheckedDraft {
  draft: BroadcastDraft;
  resolved: Resolved;
  words: BroadcastWords;
}

const unknownBroadcast = (id: string) => partnerError(404, 'partners.broadcast.unknown', `No broadcast ${id}.`, { id });

/** The stored form of a parsed draft: no undefined field, so the JSON round trip is exact. */
const storedDraft = (input: DraftInput | BroadcastDraft): BroadcastDraft => JSON.parse(JSON.stringify(draftSchema.parse(input))) as BroadcastDraft;

/** The partner broadcasts of the app (token `PARTNER_BROADCASTS`). */
export class PartnerBroadcastService {
  readonly clock: Clock;

  constructor(
    readonly db: Db,
    readonly deps: PartnerBroadcastDeps,
  ) {
    this.clock = deps.clock ?? systemClock;
  }

  /** The parts of `broadcasts`. Throws 501 `partners.broadcasts.unavailable` without that module. */
  ports(): BroadcastsPorts {
    const ports = this.deps.ports();
    if (ports === undefined) throw partnerError(501, 'partners.broadcasts.unavailable', 'Partner broadcasts need the broadcasts module.');
    return ports;
  }

  private rules(db: Db = this.db): RuleDeps {
    return { db, channels: this.ports().campaigns.channels, destinations: this.deps.destinations, art: this.deps.art, offers: this.deps.offers };
  }

  /** Parses and checks a draft of the partner. Throws 400 `partners.broadcast.*` for a refusal. */
  async check(partner: PartnerRow, input: DraftInput | BroadcastDraft, db: Db = this.db): Promise<CheckedDraft> {
    const draft = storedDraft(input);
    const resolved = await checkDraft(this.rules(db), partner, draft);
    return { draft, resolved, words: wordsOf(draft, resolved) };
  }

  /** The people that the audience of a draft reaches now: the live count of the composer. */
  async count(partner: PartnerRow, input: AudienceInput): Promise<number> {
    const audience = audienceFields.parse(input);
    await checkAudience(this.rules(), partner, audience);
    return this.ports().campaigns.count(partner.tenantId, audienceOf(partner.id, audience));
  }

  /** Makes a draft and its campaign. Writes `partners.broadcast.create`. */
  async create(partner: PartnerRow, input: DraftInput, actor: Actor): Promise<PartnerBroadcastRow> {
    const checked = await this.check(partner, input);
    const campaigns = this.ports().campaigns;
    const row = await this.db.transaction(async (tx) => {
      const campaign = await campaigns.create(
        partner.tenantId,
        { name: campaignName(partner, checked.draft), channels: [checked.draft.channel], audience: audienceOf(partner.id, checked.draft), words: checked.words, sender: checked.resolved.sender, createdBy: actor.userId },
        { tx },
      );
      const [made] = await tx.insert(partnerBroadcasts).values({ tenantId: partner.tenantId, partnerId: partner.id, campaignId: campaign.id, draft: checked.draft, createdBy: actor.userId }).returning();
      const out = made as PartnerBroadcastRow;
      await this.deps.audit().record({ actor, action: 'partners.broadcast.create', entity: 'partners.broadcast', entityId: out.id, before: null, after: { draft: out.draft }, tenantId: partner.tenantId }, { tx });
      return out;
    });
    await this.deps.stamp?.(partner.id);
    return row;
  }

  /**
   * Replaces the draft of a broadcast in `draft` or `rejected`, and its campaign. A rejected one
   * becomes a draft again with no reason. Another state throws 409 `partners.broadcast.state`.
   * Writes `partners.broadcast.update`.
   */
  async update(partner: PartnerRow, id: string, input: DraftInput, actor: Actor): Promise<PartnerBroadcastRow> {
    const checked = await this.check(partner, input);
    const campaigns = this.ports().campaigns;
    const row = await this.db.transaction(async (tx) => {
      const before = await this.locked(tx, partner, id);
      if (!EDITABLE_BROADCAST.includes(before.state as PartnerBroadcastState)) throw stateError(before, 'change');
      await campaigns.update(
        partner.tenantId,
        before.campaignId,
        { name: campaignName(partner, checked.draft), channels: [checked.draft.channel], audience: audienceOf(partner.id, checked.draft), words: checked.words, sender: checked.resolved.sender },
        { tx },
      );
      const [after] = await tx.update(partnerBroadcasts).set({ draft: checked.draft, state: 'draft', reason: null, updatedAt: this.clock.date() }).where(eq(partnerBroadcasts.id, id)).returning();
      const out = after as PartnerBroadcastRow;
      await this.deps.audit().record({ actor, action: 'partners.broadcast.update', entity: 'partners.broadcast', entityId: id, before: { state: before.state, draft: before.draft }, after: { state: out.state, draft: out.draft }, tenantId: partner.tenantId }, { tx });
      return out;
    });
    await this.deps.stamp?.(partner.id);
    return row;
  }

  /** The broadcast of the partner, locked in `tx`. 404 `partners.broadcast.unknown` for another partner. */
  async locked(tx: Db, partner: Pick<PartnerRow, 'id'>, id: string): Promise<PartnerBroadcastRow> {
    const [row] = await tx
      .select()
      .from(partnerBroadcasts)
      .where(and(eq(partnerBroadcasts.id, id), eq(partnerBroadcasts.partnerId, partner.id)))
      .for('update');
    if (row === undefined) throw unknownBroadcast(id);
    return row;
  }

  /** One broadcast of the partner. 404 `partners.broadcast.unknown` for another partner. */
  async get(partner: Pick<PartnerRow, 'id'>, id: string): Promise<PartnerBroadcastRow> {
    const [row] = await this.db
      .select()
      .from(partnerBroadcasts)
      .where(and(eq(partnerBroadcasts.id, id), eq(partnerBroadcasts.partnerId, partner.id)));
    if (row === undefined) throw unknownBroadcast(id);
    return row;
  }

  /** The broadcasts of the partner, newest first, one page at a time. */
  async list(partner: Pick<PartnerRow, 'id'>, q: { states?: PartnerBroadcastState[]; page?: number; pageSize?: number } = {}): Promise<{ rows: PartnerBroadcastRow[]; total: number }> {
    const where = and(eq(partnerBroadcasts.partnerId, partner.id), q.states === undefined ? undefined : inArray(partnerBroadcasts.state, q.states));
    const { limit, offset } = pageWindow(q, { max: 100 });
    const [rows, [n]] = await Promise.all([
      this.db.select().from(partnerBroadcasts).where(where).orderBy(desc(partnerBroadcasts.createdAt), desc(partnerBroadcasts.id)).limit(limit).offset(offset),
      this.db.select({ n: count() }).from(partnerBroadcasts).where(where),
    ]);
    return { rows, total: Number(n?.n ?? 0) };
  }
}

/** 409 `partners.broadcast.state`: the state of the broadcast does not allow the action. */
export function stateError(row: PartnerBroadcastRow, action: string) {
  return partnerError(409, 'partners.broadcast.state', `Broadcast ${row.id} is ${row.state}; it cannot ${action}.`, { id: row.id, state: row.state });
}
