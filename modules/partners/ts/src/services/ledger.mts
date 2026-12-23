// The writers of the partner ledger. A line is inserted once and never deleted, and its money never
// changes: only a merge of accounts moves the user of a line (`account-fold.mts`). The unique keys on (payment, kind, refund), (partner, goal, user) for a CPA line and (payout, kind)
// make a second write of the same fact a no-op. Each earning reads the terms version in force at the
// time of its fact, under a share lock of the partner row that a terms change locks for update.
import type { Db, WriteOptions } from '@launchwrighthq/db';
import { type EventBus, LaunchwrightError, type Logger } from '@launchwrighthq/kernel';
import { claims } from '@launchwrighthq/referrals';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { ledgerLineWritten } from '../events.mts';
import { type BaseKind, ledger, type LedgerKind, type LedgerRow, partners, unearned } from '../schema.mts';
import { attributionOf, claimedBy } from './facts.mts';
import { baseOf, type LedgerRates, type RatedBase, ratedBase, type ShareBase, shareOf } from './ledger-base.mts';
import type { RecordedPayment } from './ledger-feed.mts';
import { type DisputedPayment, earnerOf, endOlderDisputes, lostDisputeOf, markDispute, refundChange, type RefundedPayment } from './ledger-reversals.mts';
import type { CpaRule, TermsService, TermsVersion } from './terms.mts';

const DAY_MS = 86_400_000;

/** A settled payment of a user, in minor units of its currency. */
export interface SharePayment {
  tenantId: string;
  paymentId: string;
  userId: string;
  priceMinor: bigint;
  /** What the provider keeps of the price. Null: nobody named a fee, so the share counts from the price. */
  feeMinor: bigint | null;
  currency: string;
  settledAt: Date;
  /** The whole payment went back before it settled: the ledger writes the share and its refund. */
  reversed?: boolean;
}

/** A goal that a user of a partner met. */
export interface GoalMet {
  tenantId: string;
  partnerId: string;
  goalNumber: number;
  userId: string;
  at: Date;
}

/** Which partner brought a user. */
export interface PartnerAttribution {
  /** The partner that brought `userId`, or null. With `at`: only when it brought the user at that time or before. */
  partnerOf(db: Db, tenantId: string, userId: string, at?: Date): Promise<string | null>;
}

/** The partner of the link that the user claimed: the rule of the facts, so an owner change moves no user. */
export const claimAttribution: PartnerAttribution = {
  async partnerOf(db, tenantId, userId, at) {
    const found = await attributionOf(db, tenantId, userId);
    return found === null || (at !== undefined && !claimedBy(found, at)) ? null : found.partnerId;
  },
};

export interface LedgerDeps {
  terms: TermsService;
  attribution: PartnerAttribution;
  /** The dated rates. Without them, a payment in another currency than the partner's waits. */
  rates?: () => LedgerRates | undefined;
  /** The payment as `payments` holds it now. The ledger calls it outside a transaction. */
  recorded?: (tenantId: string, paymentId: string) => Promise<RecordedPayment | null>;
  events?: () => Pick<EventBus, 'emit'>;
  log?: Pick<Logger, 'warn'>;
  /** Runs after a write, so the cached twin answers of the partner miss. */
  stamp?: (partnerId: string) => Promise<void>;
}

/** What a goal met at `price` pays under `rule`, after what the user earned from the goals of the partner. */
export function payable(rule: CpaRule, price: number, earned: { minor: number; lines: number }): number {
  if (rule === 'first') return earned.lines === 0 ? price : 0;
  if (rule === 'highest') return Math.max(0, price - earned.minor);
  return price;
}

const addDays = (at: Date, days: number): Date => new Date(at.getTime() + days * DAY_MS);

type NewLine = Omit<typeof ledger.$inferInsert, 'id' | 'createdAt'> & { kind: LedgerKind };

interface PayoutMove {
  tenantId: string;
  partnerId: string;
  payoutId: string;
  amountMinor: number;
  currency: string;
  at: Date;
}

/** A payment with its base in the currency of the partner, ready for its share line. */
interface RatedShare {
  tenantId: string;
  partnerId: string;
  paymentId: string;
  userId: string;
  settledAt: Date;
  /** The currency of the partner. */
  currency: string;
  base: ShareBase;
  rated: RatedBase;
  terms: TermsVersion;
}

export class LedgerService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: LedgerDeps,
  ) {}

  private within<T>(opts: WriteOptions, run: (tx: Db) => Promise<T>): Promise<T> {
    return opts.tx ? run(opts.tx) : this.db.transaction(run);
  }

  /** Holds the partner row against a terms change until the transaction ends. Null for a removed partner. */
  private async hold(tx: Db, partnerId: string): Promise<{ currency: string } | null> {
    const [row] = await tx.select({ currency: partners.currency }).from(partners).where(and(eq(partners.id, partnerId), ne(partners.status, 'removed'))).for('share');
    return row ?? null;
  }

  /** Inserts a line unless its unique key holds one, and emits `partners.ledger_line` with it. Gives the new line, or null. */
  async insert(tx: Db, line: NewLine): Promise<LedgerRow | null> {
    const [row] = await tx.insert(ledger).values(line).onConflictDoNothing().returning();
    if (row === undefined) return null;
    const { id, partnerId, tenantId, amountMinor, currency, paymentId, goalNumber, userId, payoutId } = row;
    const times = { earnedAt: row.earnedAt.toISOString(), availableAt: row.availableAt.toISOString() };
    await this.deps.events?.().emit(ledgerLineWritten, { lineId: id, partnerId, tenantId, kind: line.kind, amountMinor, currency, paymentId, goalNumber, userId, payoutId, ...times }, { tx });
    return row;
  }

  /**
   * The share line of a settled payment of a user that a partner brought: its base times the share
   * of the terms in force at `settledAt`, in the currency of the partner, available after the
   * payout days. A payment with no rate waits in `partners.unearned`. A payment that went back
   * already gets its refund line too. Nothing under another model, a share of 0, no partner, or a
   * payment that settled before the user claimed the link.
   */
  async earnShare(p: SharePayment, opts: WriteOptions = {}): Promise<LedgerRow | null> {
    const partnerId = await this.deps.attribution.partnerOf(opts.tx ?? this.db, p.tenantId, p.userId, p.settledAt);
    if (partnerId === null) return null;
    const out = await this.within(opts, async (tx) => {
      const partner = await this.hold(tx, partnerId);
      if (partner === null) return null;
      const terms = await this.deps.terms.inForce(tx, partnerId, p.settledAt);
      if (terms === null || terms.model !== 'share' || terms.shareBp <= 0) return null;
      const base = baseOf(p);
      if (base.minor <= 0n || (await earnerOf(tx, p.tenantId, p.paymentId)) !== null) return null;
      const rated = await ratedBase(this.deps.rates?.(), base, partner.currency, p.settledAt, tx);
      const line = rated === null ? null : await this.writeShare(tx, { ...p, partnerId, currency: partner.currency, base, rated, terms });
      if (rated === null) await this.wait(tx, p, partnerId, base);
      const lost = await lostDisputeOf(tx, p.tenantId, p.paymentId);
      if (lost !== null || p.reversed === true) {
        await this.takeBack(tx, { tenantId: p.tenantId, paymentId: p.paymentId, refundRef: lost?.disputeRef ?? 'reversed', back: 'whole', at: p.settledAt });
      }
      return { line, waits: rated === null };
    });
    if (out === null) return null;
    if (out.waits) this.deps.log?.warn('partners.ledger.no_rate', { partnerId, paymentId: p.paymentId, currency: p.currency });
    await this.deps.stamp?.(partnerId);
    return out.line;
  }

  private async writeShare(tx: Db, s: RatedShare): Promise<LedgerRow | null> {
    const amount = shareOf(s.rated.minor, s.terms.shareBp);
    if (amount <= 0) return null;
    return this.insert(tx, {
      tenantId: s.tenantId,
      partnerId: s.partnerId,
      kind: 'share',
      amountMinor: amount,
      currency: s.currency,
      paymentId: s.paymentId,
      baseMinor: s.base.minor,
      baseCurrency: s.base.currency,
      baseKind: s.base.kind,
      rate: s.rated.rate,
      rateDay: s.rated.rateDay,
      rateSource: s.rated.rateSource,
      userId: s.userId,
      earnedAt: s.settledAt,
      availableAt: addDays(s.settledAt, s.terms.payoutDays),
      termsId: s.terms.id,
    });
  }

  private async wait(tx: Db, p: SharePayment, partnerId: string, base: ShareBase): Promise<void> {
    const { tenantId, userId, paymentId, priceMinor, settledAt } = p;
    await tx
      .insert(unearned)
      .values({ tenantId, partnerId, userId, paymentId, amountMinor: base.minor, currency: base.currency, baseKind: base.kind, priceMinor, reason: 'no_rate', settledAt })
      .onConflictDoNothing();
  }

  /**
   * Pays one waiting payment when its rate exists now: the share line, then the refund line of what
   * went back while it waited. False: it still has no rate.
   */
  async earnWaiting(tenantId: string, id: string, now: Date): Promise<boolean> {
    const out = await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(unearned).where(and(eq(unearned.tenantId, tenantId), eq(unearned.id, id), eq(unearned.state, 'waiting'))).for('update');
      if (row === undefined) return 'gone';
      const partner = await this.hold(tx, row.partnerId);
      const terms = await this.deps.terms.inForce(tx, row.partnerId, row.settledAt);
      if (partner === null || terms === null) return 'gone';
      const base: ShareBase = { minor: row.amountMinor, currency: row.currency, kind: row.baseKind as BaseKind };
      const rated = await ratedBase(this.deps.rates?.(), base, partner.currency, row.settledAt, tx);
      if (rated === null) return 'no_rate';
      const line = await this.writeShare(tx, { ...row, currency: partner.currency, base, rated, terms });
      await tx.update(unearned).set({ state: line === null ? 'closed' : 'earned', resolvedAt: now }).where(and(eq(unearned.tenantId, tenantId), eq(unearned.id, id)));
      if (row.refundedMinor > 0n) {
        const back = { refundedMinor: row.refundedMinor, priceMinor: row.priceMinor };
        await this.takeBack(tx, { tenantId: row.tenantId, paymentId: row.paymentId, refundRef: `${row.paymentId}:waiting`, back, at: now });
      }
      return { partnerId: row.partnerId };
    });
    if (typeof out === 'object') await this.deps.stamp?.(out.partnerId);
    return out !== 'no_rate';
  }

  /**
   * The refund line of a refund: what the refunds of the payment take of its share so far, less the
   * refund lines that exist. So a replay writes nothing, a late earlier refund adds nothing, and the
   * lines never pass the share. A payment that waits for a rate keeps the refunded sum.
   */
  async refundShare(r: RefundedPayment, opts: WriteOptions = {}): Promise<LedgerRow | null> {
    const out = await this.within(opts, (tx) => this.takeBack(tx, r));
    if (out !== null) await this.deps.stamp?.(out.partnerId);
    return out?.line ?? null;
  }

  private async takeBack(tx: Db, r: RefundedPayment): Promise<{ partnerId: string; line: LedgerRow | null } | null> {
    const change = await refundChange(tx, r);
    return change === null ? null : { partnerId: change.partnerId, line: change.line === null ? null : await this.insert(tx, change.line) };
  }

  /**
   * Records a dispute of a user of a partner. While it is open, the lines of the payment are
   * pending. A lost one also takes the rest of the share back, as a full refund does. With `newest`,
   * the payment has no newer dispute, so each older one that is still open ends.
   */
  async dispute(d: DisputedPayment, opts: WriteOptions & { newest?: boolean } = {}): Promise<void> {
    const partnerId = await this.within(opts, async (tx) => {
      const earner = (await earnerOf(tx, d.tenantId, d.paymentId)) ?? (d.userId === null ? null : await this.deps.attribution.partnerOf(tx, d.tenantId, d.userId));
      if (earner === null) return null;
      await markDispute(tx, d);
      if (opts.newest === true) await endOlderDisputes(tx, d);
      if (d.state === 'lost') await this.takeBack(tx, { tenantId: d.tenantId, paymentId: d.paymentId, refundRef: d.disputeRef, back: 'whole', at: d.at });
      return earner;
    });
    if (partnerId !== null) await this.deps.stamp?.(partnerId);
  }

  /** The payment as `payments` holds it now, when the ledger earns from it. Null without a payment feed. */
  async recorded(tenantId: string, paymentId: string): Promise<RecordedPayment | null> {
    if (this.deps.recorded === undefined || (await earnerOf(this.db, tenantId, paymentId)) === null) return null;
    return this.deps.recorded(tenantId, paymentId);
  }

  /**
   * The CPA line of a goal that a user met: the price of the goal in the terms in force at `at`,
   * under the CPA rule of those terms, available after their hold. A goal pays a user once.
   */
  async earnGoal(g: GoalMet, opts: WriteOptions = {}): Promise<LedgerRow | null> {
    const line = await this.within(opts, async (tx) => {
      if ((await this.hold(tx, g.partnerId)) === null) return null;
      const terms = await this.deps.terms.inForce(tx, g.partnerId, g.at);
      const price = terms?.model === 'cpa' ? (terms.goalPrices[String(g.goalNumber)] ?? 0) : 0;
      if (terms === null || price <= 0) return null;
      // A user has one claim, so its row is the lock of the user: a second goal waits here and then reads the line of the first.
      const [claim] = await tx.select({ id: claims.id }).from(claims).where(and(eq(claims.tenantId, g.tenantId), eq(claims.inviteeId, g.userId))).for('update');
      if (claim === undefined) {
        throw new LaunchwrightError('partners.ledger.claim_moved', `User ${g.userId} met goal ${g.goalNumber} and has no claim now: a merge of accounts moved it. The merge event runs the goals of the kept account.`, {
          context: { userId: g.userId, partnerId: g.partnerId, goalNumber: g.goalNumber },
        });
      }
      const amount = payable(terms.cpaRule, price, await this.goalEarnings(tx, g.partnerId, g.userId));
      if (amount <= 0) return null;
      return this.insert(tx, {
        tenantId: g.tenantId,
        partnerId: g.partnerId,
        kind: 'cpa',
        amountMinor: amount,
        currency: terms.currency,
        goalNumber: g.goalNumber,
        userId: g.userId,
        earnedAt: g.at,
        availableAt: addDays(g.at, terms.cpaHoldDays),
        termsId: terms.id,
      });
    });
    if (line !== null) await this.deps.stamp?.(g.partnerId);
    return line;
  }

  /** What a user earned a partner from goals so far, and in how many lines, less the reversed ones. */
  private async goalEarnings(tx: Db, partnerId: string, userId: string): Promise<{ minor: number; lines: number }> {
    const [row] = await tx
      .select({ minor: sql<string>`coalesce(sum(${ledger.amountMinor}), 0)`, lines: sql<string>`coalesce(sum(case when ${ledger.kind} = 'cpa' then 1 else -1 end), 0)` })
      .from(ledger)
      .where(and(eq(ledger.partnerId, partnerId), eq(ledger.userId, userId), inArray(ledger.kind, ['cpa', 'cpa_reversal'])));
    return { minor: Number(row?.minor ?? 0), lines: Number(row?.lines ?? 0) };
  }

  /** The settlement line of a payout request: the negative of the amount, at once. In the transaction of the request. */
  settle(tx: Db, { at, amountMinor, ...p }: PayoutMove): Promise<LedgerRow | null> {
    return this.insert(tx, { ...p, kind: 'settlement', amountMinor: -amountMinor, earnedAt: at, availableAt: at });
  }

  /** The return line of a rejected payout: the amount back, at once. A second call writes nothing. */
  giveBack(tx: Db, { at, ...p }: PayoutMove): Promise<LedgerRow | null> {
    return this.insert(tx, { ...p, kind: 'settlement_return', earnedAt: at, availableAt: at });
  }
}
