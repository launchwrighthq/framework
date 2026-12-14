// The writers of the partner ledger. A line is inserted once and never changed or deleted: the
// unique keys on (payment, kind), (partner, goal, user) for a CPA line and (payout, kind) make a
// second write of the same fact a no-op. Each earning reads the terms version in force at the time
// of its fact, under a share lock of the partner row that a terms change locks for update.
import type { Db, WriteOptions } from '@launchwrighthq/db';
import { claims } from '@launchwrighthq/referrals';
import { and, count, eq, gte, isNotNull, lte, ne, sum } from 'drizzle-orm';
import { ledger, type LedgerKind, type LedgerRow, partners } from '../schema.mts';
import type { CpaRule, TermsService } from './terms.mts';

const DAY_MS = 86_400_000;

/** A settled payment of a user, in minor units of its currency. */
export interface SharePayment {
  tenantId: string;
  paymentId: string;
  userId: string;
  /** What the payment brought in, in minor units of `currency`. */
  netMinor: number;
  currency: string;
  settledAt: Date;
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
  /** The partner that brought `userId`, or null. */
  partnerOf(db: Db, tenantId: string, userId: string): Promise<string | null>;
}

/**
 * The partner of a user from the referral claim: a claim through a partner link, not rejected,
 * whose inviter owns a live partner that existed at the claim. A product whose partner links name
 * another inviter gives its own attribution.
 */
export const claimAttribution: PartnerAttribution = {
  async partnerOf(db, tenantId, userId) {
    const [row] = await db
      .select({ id: partners.id })
      .from(claims)
      .innerJoin(partners, and(eq(partners.tenantId, claims.tenantId), eq(partners.ownerId, claims.inviterId), gte(claims.claimedAt, partners.createdAt)))
      .where(and(eq(claims.tenantId, tenantId), eq(claims.inviteeId, userId), ne(claims.state, 'rejected'), isNotNull(claims.partnerLinkId), ne(partners.status, 'removed')))
      .limit(1);
    return row?.id ?? null;
  },
};

export interface LedgerDeps {
  terms: TermsService;
  attribution: PartnerAttribution;
  /** Runs after a write, so the cached twin answers of the partner miss. */
  stamp?: (partnerId: string) => Promise<void>;
}

/** What a goal met at `price` pays under `rule`, after what the user earned from the goals of the partner. */
export function payable(rule: CpaRule, price: number, earned: { minor: number; lines: number }): number {
  if (rule === 'first') return earned.lines === 0 ? price : 0;
  if (rule === 'highest') return Math.max(0, price - earned.minor);
  return price;
}

/** The share of a net amount in basis points, rounded down. */
export function shareOf(netMinor: number, bp: number): number {
  return Number((BigInt(netMinor) * BigInt(bp)) / 10_000n);
}

const addDays = (at: Date, days: number): Date => new Date(at.getTime() + days * DAY_MS);

type NewLine = Omit<typeof ledger.$inferInsert, 'id' | 'createdAt'> & { kind: LedgerKind };

export class LedgerService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: LedgerDeps,
  ) {}

  private within<T>(opts: WriteOptions, run: (tx: Db) => Promise<T>): Promise<T> {
    return opts.tx ? run(opts.tx) : this.db.transaction(run);
  }

  /** Holds the partner row against a terms change until the transaction ends. False for a removed partner. */
  private async hold(tx: Db, partnerId: string): Promise<boolean> {
    const [row] = await tx.select({ id: partners.id }).from(partners).where(and(eq(partners.id, partnerId), ne(partners.status, 'removed'))).for('share');
    return row !== undefined;
  }

  /** Inserts a line unless its unique key holds one. Gives the new line, or null. */
  async insert(tx: Db, line: NewLine): Promise<LedgerRow | null> {
    const [row] = await tx.insert(ledger).values(line).onConflictDoNothing().returning();
    return row ?? null;
  }

  /**
   * The share line of a settled payment of a user that a partner brought: net times the share of
   * the terms in force at `settledAt`, available after their payout days. Nothing under another
   * model, a share of 0, another currency, or no partner.
   */
  async earnShare(p: SharePayment, opts: WriteOptions = {}): Promise<LedgerRow | null> {
    const partnerId = await this.deps.attribution.partnerOf(opts.tx ?? this.db, p.tenantId, p.userId);
    if (partnerId === null) return null;
    const line = await this.within(opts, async (tx) => {
      if (!(await this.hold(tx, partnerId))) return null;
      const terms = await this.deps.terms.inForce(tx, partnerId, p.settledAt);
      if (terms === null || terms.model !== 'share' || terms.currency !== p.currency) return null;
      const amount = shareOf(p.netMinor, terms.shareBp);
      if (amount <= 0) return null;
      return this.insert(tx, {
        tenantId: p.tenantId,
        partnerId,
        kind: 'share',
        amountMinor: amount,
        currency: terms.currency,
        paymentId: p.paymentId,
        userId: p.userId,
        earnedAt: p.settledAt,
        availableAt: addDays(p.settledAt, terms.payoutDays),
        termsId: terms.id,
      });
    });
    if (line !== null) await this.deps.stamp?.(partnerId);
    return line;
  }

  /** The refund line of a refunded payment: the negative of its share, available at once. Nothing without a share line. */
  async refundShare(tenantId: string, paymentId: string, at: Date, opts: WriteOptions = {}): Promise<LedgerRow | null> {
    const line = await this.within(opts, async (tx) => {
      const [share] = await tx.select().from(ledger).where(and(eq(ledger.tenantId, tenantId), eq(ledger.paymentId, paymentId), eq(ledger.kind, 'share')));
      if (share === undefined) return null;
      return this.insert(tx, {
        tenantId,
        partnerId: share.partnerId,
        kind: 'refund',
        amountMinor: -share.amountMinor,
        currency: share.currency,
        paymentId,
        userId: share.userId,
        earnedAt: at,
        availableAt: at,
        termsId: share.termsId,
      });
    });
    if (line !== null) await this.deps.stamp?.(line.partnerId);
    return line;
  }

  /**
   * The CPA line of a goal that a user met: the price of the goal in the terms in force at `at`,
   * under the CPA rule of those terms, available after their hold. A goal pays a user once.
   */
  async earnGoal(g: GoalMet, opts: WriteOptions = {}): Promise<LedgerRow | null> {
    const line = await this.within(opts, async (tx) => {
      if (!(await this.hold(tx, g.partnerId))) return null;
      const terms = await this.deps.terms.inForce(tx, g.partnerId, g.at);
      const price = terms?.model === 'cpa' ? (terms.goalPrices[String(g.goalNumber)] ?? 0) : 0;
      if (terms === null || price <= 0) return null;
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

  /** What a user earned a partner from goals so far, and in how many lines. */
  private async goalEarnings(tx: Db, partnerId: string, userId: string): Promise<{ minor: number; lines: number }> {
    const [row] = await tx
      .select({ minor: sum(ledger.amountMinor), lines: count() })
      .from(ledger)
      .where(and(eq(ledger.partnerId, partnerId), eq(ledger.userId, userId), eq(ledger.kind, 'cpa')));
    return { minor: Number(row?.minor ?? 0), lines: row?.lines ?? 0 };
  }

  /** The settlement line of a payout request: the negative of the amount, at once. In the transaction of the request. */
  settle(tx: Db, p: { tenantId: string; partnerId: string; payoutId: string; amountMinor: number; currency: string; at: Date }): Promise<LedgerRow | null> {
    return this.insert(tx, { tenantId: p.tenantId, partnerId: p.partnerId, kind: 'settlement', amountMinor: -p.amountMinor, currency: p.currency, payoutId: p.payoutId, earnedAt: p.at, availableAt: p.at });
  }

  /** The return line of a rejected payout: the amount back, at once. A second call writes nothing. */
  giveBack(tx: Db, p: { tenantId: string; partnerId: string; payoutId: string; amountMinor: number; currency: string; at: Date }): Promise<LedgerRow | null> {
    return this.insert(tx, { tenantId: p.tenantId, partnerId: p.partnerId, kind: 'settlement_return', amountMinor: p.amountMinor, currency: p.currency, payoutId: p.payoutId, earnedAt: p.at, availableAt: p.at });
  }

  /** The sum of the lines that are available at `at`: what a payout request takes. */
  async available(db: Db, partnerId: string, at: Date): Promise<number> {
    const [row] = await db
      .select({ n: sum(ledger.amountMinor) })
      .from(ledger)
      .where(and(eq(ledger.partnerId, partnerId), lte(ledger.availableAt, at)));
    return Number(row?.n ?? 0);
  }
}
