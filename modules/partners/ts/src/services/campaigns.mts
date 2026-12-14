// The campaigns of a partner: create, edit, archive, the spend import and its preview, and the
// imported campaigns that the ad tooling of a product feeds. Every write converts its spend to USD
// at the rate of each day and stores the rate it took. Archive is final.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, asc, eq } from 'drizzle-orm';
import { campaignAds, campaignLinks, type CampaignRow, campaigns, campaignSpendDays, type CampaignSpendDayRow, type PartnerRow } from '../schema.mts';
import { type CampaignRates, daysFrom, evenSpread, type RatedDay, rateDays, rateSpan, type SpendEntry, utcDay } from './campaign-spend.mts';
import { CAMPAIGN_NAME_MAX, type CampaignDays, type CampaignDraft, campaignRefusal, checkDays, checkDraft, checkEntries, checkLinks, refuseOverlap, spendDayOf } from './campaigns-rules.mts';
import { partnerError } from './errors.mts';
import { lockPartner } from './links-rules.mts';
import type { TagService } from './tags.mts';

/** The shared cache that keeps one backfill of a span for an hour, on every replica. */
export interface BackfillMemo {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown, ttlMs?: number): Promise<void>;
}

/** How long a backfill of one span stands before the next preview asks the sources again. */
const BACKFILL_MEMO_MS = 3_600_000;

export interface CampaignDeps {
  audit: () => AuditLog;
  /** The dated rates; undefined while the app binds none, so only USD converts. */
  rates: () => CampaignRates | undefined;
  /** Without it, every preview and save over days without a rate asks the sources. */
  memo?: () => BackfillMemo;
  tags?: () => TagService;
  clock?: Clock;
}

/** Where a day of a preview falls against the days of the campaign. */
export type DayState = 'inside' | 'before' | 'after' | 'future';

export interface PreviewDay extends RatedDay {
  state: DayState;
}

/** One ad of an imported campaign at its network. */
export interface CampaignAd {
  externalAdsetId: string;
  externalAdId: string;
  linkId?: string | null;
}

export interface ImportedCampaignInput {
  name: string;
  network: string;
  externalId: string;
  startsOn: string;
  endsOn: string | null;
  ads: CampaignAd[];
}

/** A spend day that converted. */
export type Rated = RatedDay & { usdMinor: number; rate: string; rateQuoted: string; rateDay: string };

export function dayState(day: string, d: CampaignDays, today: string): DayState {
  if (day > today) return 'future';
  if (day < d.startsOn) return 'before';
  if (d.endsOn !== null && day > d.endsOn) return 'after';
  return 'inside';
}

const snapshot = (c: CampaignRow, linkIds: readonly string[]): Record<string, unknown> => ({
  name: c.name,
  startsOn: c.startsOn,
  endsOn: c.endsOn,
  split: c.spendSplit,
  currency: c.currency,
  amountMinor: c.amountMinor,
  linkIds: [...linkIds].sort(),
  archived: c.archivedAt !== null,
});

export class CampaignService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: CampaignDeps,
  ) {}

  protected today(): string {
    return utcDay((this.deps.clock ?? systemClock).date());
  }

  /** One campaign of the partner, archived or not, or 404 `partners.campaign.unknown`. */
  async get(partner: PartnerRow, id: string, tx: Db = this.db): Promise<CampaignRow> {
    const [row] = await tx
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.partnerId, partner.id), eq(campaigns.id, id)))
      .limit(1);
    if (row === undefined) throw partnerError(404, 'partners.campaign.unknown', 'No such campaign.', { campaign: id });
    return row;
  }

  /** The stored spend days of a campaign, oldest first. */
  spendDays(campaignId: string, tx: Db = this.db): Promise<CampaignSpendDayRow[]> {
    return tx.select().from(campaignSpendDays).where(eq(campaignSpendDays.campaignId, campaignId)).orderBy(asc(campaignSpendDays.day));
  }

  /** The days of a draft in its own currency: an even figure over its days through the end, or today while it runs open. */
  entriesOf(d: CampaignDraft, kept: readonly CampaignSpendDayRow[] = []): SpendEntry[] {
    if (d.split === 'even') {
      const last = d.endsOn ?? (this.today() > d.startsOn ? this.today() : d.startsOn);
      return evenSpread(d.amountMinor ?? 0n, daysFrom(d.startsOn, last)).map((r) => ({ ...r, currency: d.currency }));
    }
    if (d.days !== undefined) return d.days.map((r) => ({ ...r, currency: d.currency }));
    return kept.filter((r) => spendDayOf(d, r.day, this.today())).map((r) => ({ day: r.day, currency: r.currency, amountMinor: BigInt(r.amountMinor), impressions: r.impressions, clicks: r.clicks }));
  }

  /**
   * Asks the rates to store the past days of `entries` that have no rate, before a conversion: the
   * hourly refresh stores only the newest rate. A source without the day leaves it to the nearest
   * earlier day. The memo keeps one ask per span for an hour.
   */
  protected async fillRates(entries: readonly SpendEntry[]): Promise<void> {
    const rates = this.deps.rates();
    const span = rateSpan(entries, this.today());
    if (rates?.backfillGaps === undefined || span === null) return;
    const key = `partners.fx.backfill:${span.currencies.join(',')}:${span.from}:${span.to}`;
    const memo = this.deps.memo?.();
    if (memo !== undefined && (await memo.get(key)) !== undefined) return;
    await rates.backfillGaps(span.currencies, span.from, span.to);
    await memo?.set(key, true, BACKFILL_MEMO_MS);
  }

  /** Each entry in USD; any day without a rate on it or before it refuses the write with 422 `partners.campaign.no_rate`. */
  async rated(entries: readonly SpendEntry[]): Promise<Rated[]> {
    await this.fillRates(entries);
    const out = await rateDays(this.deps.rates(), entries, this.today());
    const missing = out.filter((d) => d.usdMinor === null).map((d) => d.day);
    if (missing.length > 0) throw partnerError(422, 'partners.campaign.no_rate', 'No exchange rate on or before these days.', { days: missing });
    return out as Rated[];
  }

  /** A new manual campaign with its links and spend days, audited. */
  async create(partner: PartnerRow, draft: CampaignDraft, actor: Actor, tags?: readonly string[]): Promise<CampaignRow> {
    const name = checkDraft(draft, this.today());
    const days = await this.rated(this.entriesOf(draft));
    return this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const linkIds = await checkLinks(tx, partner.id, draft.linkIds, new Set());
      await refuseOverlap(tx, partner.id, linkIds, draft);
      const [made] = await tx
        .insert(campaigns)
        .values({ ...this.fields(draft, name), tenantId: partner.tenantId, partnerId: partner.id, spendSource: 'manual', createdBy: actor.userId })
        .returning();
      const row = made as CampaignRow;
      await this.putLinks(tx, row, linkIds);
      await this.putDays(tx, row, days);
      if (tags !== undefined) await this.deps.tags?.().setRow(partner, 'campaigns', row.id, tags, actor, { tx });
      await this.audit(tx, actor, 'partners.campaign.create', row, null, snapshot(row, linkIds));
      return row;
    });
  }

  /** Replaces every field of a live manual campaign, audited with the values before and after. */
  async update(partner: PartnerRow, id: string, draft: CampaignDraft, actor: Actor, tags?: readonly string[]): Promise<CampaignRow> {
    const name = checkDraft(draft, this.today());
    const days = await this.rated(this.entriesOf(draft, await this.spendDays((await this.get(partner, id)).id)));
    return this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const before = await this.live(partner, id, tx);
      if (before.spendSource === 'imported') throw partnerError(409, 'partners.campaign.imported', 'The network feeds the spend of this campaign.', { campaign: id });
      const held = await this.linkIds(tx, id);
      const linkIds = await checkLinks(tx, partner.id, draft.linkIds, new Set(held));
      await refuseOverlap(tx, partner.id, linkIds, draft, id);
      const [after] = await tx.update(campaigns).set(this.fields(draft, name)).where(eq(campaigns.id, id)).returning();
      const row = after as CampaignRow;
      await this.putLinks(tx, row, linkIds);
      await this.putDays(tx, row, days);
      if (tags !== undefined) await this.deps.tags?.().setRow(partner, 'campaigns', row.id, tags, actor, { tx });
      await this.audit(tx, actor, 'partners.campaign.update', row, snapshot(before, held), snapshot(row, linkIds));
      return row;
    });
  }

  /** Archives a campaign for good: it leaves the list and keeps its figures. A second archive changes nothing. */
  async archive(partner: PartnerRow, id: string, actor: Actor): Promise<CampaignRow> {
    return this.db.transaction(async (tx) => {
      const before = await this.get(partner, id, tx);
      if (before.archivedAt !== null) return before;
      const [after] = await tx
        .update(campaigns)
        .set({ archivedAt: (this.deps.clock ?? systemClock).date() })
        .where(eq(campaigns.id, id))
        .returning();
      const row = after as CampaignRow;
      const linkIds = await this.linkIds(tx, id);
      await this.audit(tx, actor, 'partners.campaign.archive', row, snapshot(before, linkIds), snapshot(row, linkIds));
      return row;
    });
  }

  /**
   * What a spend write would store, and where each day falls against the campaign, or against
   * `days` for a draft. It writes nothing.
   */
  async preview(entries: readonly SpendEntry[], days: CampaignDays): Promise<PreviewDay[]> {
    checkEntries(entries);
    checkDays(days, this.today());
    const today = this.today();
    await this.fillRates(entries);
    return (await rateDays(this.deps.rates(), entries, today)).map((d) => ({ ...d, state: dayState(d.day, days, today) }));
  }

  /**
   * The Save of a spend import: the campaign becomes `daily` with exactly `entries`, its start and
   * end moved to hold them. A future day or a day without a rate refuses the whole write.
   */
  async saveSpend(partner: PartnerRow, id: string, entries: readonly SpendEntry[], actor: Actor): Promise<CampaignRow> {
    checkEntries(entries);
    const future = entries.filter((e) => e.day > this.today()).map((e) => e.day);
    if (future.length > 0) throw campaignRefusal('days', 'A spend day is after today.', { days: future });
    const days = await this.rated(entries);
    return this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const before = await this.live(partner, id, tx);
      if (before.spendSource === 'imported') throw partnerError(409, 'partners.campaign.imported', 'The network feeds the spend of this campaign.', { campaign: id });
      const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day));
      const first = sorted[0]?.day ?? before.startsOn;
      const last = sorted.at(-1)?.day ?? before.startsOn;
      const span = { startsOn: first < before.startsOn ? first : before.startsOn, endsOn: before.endsOn === null || last <= before.endsOn ? before.endsOn : last };
      checkDays(span, this.today());
      const linkIds = await this.linkIds(tx, id);
      await refuseOverlap(tx, partner.id, linkIds, span, id);
      const currency = sorted[0]?.currency ?? before.currency;
      const [after] = await tx
        .update(campaigns)
        .set({ ...span, spendSplit: 'daily', currency, amountMinor: '0' })
        .where(eq(campaigns.id, id))
        .returning();
      const row = after as CampaignRow;
      await this.putDays(tx, row, sorted);
      await this.audit(tx, actor, 'partners.campaign.spend', row, snapshot(before, linkIds), { ...snapshot(row, linkIds), days: sorted.length });
      return row;
    });
  }

  /** An imported campaign that the ad tooling of a product launched, with its ads. Its links are the links of its ads. */
  async createImported(partner: PartnerRow, input: ImportedCampaignInput, actor: Actor): Promise<CampaignRow> {
    checkDays(input, this.today());
    const name = input.name.trim();
    if (name.length < 1 || name.length > CAMPAIGN_NAME_MAX) throw campaignRefusal('name', `A campaign name has 1 to ${CAMPAIGN_NAME_MAX} characters.`);
    return this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const linkIds = await checkLinks(tx, partner.id, input.ads.flatMap((a) => (a.linkId ? [a.linkId] : [])), new Set());
      if (linkIds.length > 0) await refuseOverlap(tx, partner.id, linkIds, input);
      const [made] = await tx
        .insert(campaigns)
        .values({
          tenantId: partner.tenantId,
          partnerId: partner.id,
          name,
          startsOn: input.startsOn,
          endsOn: input.endsOn,
          spendSource: 'imported',
          spendSplit: 'daily',
          network: input.network,
          externalId: input.externalId,
          createdBy: actor.userId,
        })
        .returning();
      const row = made as CampaignRow;
      await this.putLinks(tx, row, linkIds);
      if (input.ads.length > 0) await tx.insert(campaignAds).values(input.ads.map((a) => ({ tenantId: partner.tenantId, campaignId: row.id, network: input.network, externalAdsetId: a.externalAdsetId, externalAdId: a.externalAdId, linkId: a.linkId ?? null })));
      await this.audit(tx, actor, 'partners.campaign.create', row, null, { ...snapshot(row, linkIds), network: input.network, ads: input.ads.length });
      return row;
    });
  }

  /** The network days of an imported campaign, replacing the stored ones of those days. A day without a rate refuses the write. */
  async putNetworkDays(partner: PartnerRow, id: string, entries: readonly SpendEntry[]): Promise<void> {
    checkEntries(entries);
    const days = await this.rated(entries);
    await this.db.transaction(async (tx) => {
      const row = await this.get(partner, id, tx);
      if (row.spendSource !== 'imported') throw partnerError(409, 'partners.campaign.manual', 'The partner types the spend of this campaign.', { campaign: id });
      const kept = (await this.spendDays(id, tx)).filter((r) => !days.some((d) => d.day === r.day)).map((r) => ({ ...r, amountMinor: BigInt(r.amountMinor) }));
      await this.putDays(tx, row, [...kept, ...days].sort((a, b) => a.day.localeCompare(b.day)));
    });
  }

  private async live(partner: PartnerRow, id: string, tx: Db): Promise<CampaignRow> {
    const row = await this.get(partner, id, tx);
    if (row.archivedAt !== null) throw partnerError(409, 'partners.campaign.archived', 'An archived campaign changes no more.', { campaign: id });
    return row;
  }

  private fields(d: CampaignDraft, name: string) {
    return { name, startsOn: d.startsOn, endsOn: d.endsOn, spendSplit: d.split, currency: d.currency, amountMinor: d.split === 'even' ? String(d.amountMinor ?? 0n) : '0' };
  }

  private async linkIds(tx: Db, campaignId: string): Promise<string[]> {
    const rows = await tx.select({ linkId: campaignLinks.linkId }).from(campaignLinks).where(eq(campaignLinks.campaignId, campaignId));
    return rows.map((r) => r.linkId);
  }

  private async putLinks(tx: Db, c: CampaignRow, linkIds: readonly string[]): Promise<void> {
    await tx.delete(campaignLinks).where(eq(campaignLinks.campaignId, c.id));
    if (linkIds.length > 0) await tx.insert(campaignLinks).values(linkIds.map((linkId) => ({ tenantId: c.tenantId, campaignId: c.id, linkId })));
  }

  private async putDays(tx: Db, c: CampaignRow, days: readonly Rated[]): Promise<void> {
    await tx.delete(campaignSpendDays).where(eq(campaignSpendDays.campaignId, c.id));
    if (days.length === 0) return;
    await tx.insert(campaignSpendDays).values(
      days.map((d) => ({
        tenantId: c.tenantId,
        campaignId: c.id,
        day: d.day,
        usdMinor: d.usdMinor,
        currency: d.currency,
        amountMinor: String(d.amountMinor),
        rate: d.rate,
        rateQuoted: d.rateQuoted,
        rateDay: d.rateDay,
        impressions: d.impressions ?? null,
        clicks: d.clicks ?? null,
      })),
    );
  }

  private async audit(tx: Db, actor: Actor, action: string, c: CampaignRow, before: Record<string, unknown> | null, after: Record<string, unknown> | null): Promise<void> {
    await this.deps.audit().record({ actor, action, entity: 'partners.campaign', entityId: c.id, before, after, tenantId: c.tenantId }, { tx });
  }
}
