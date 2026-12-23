// The repair of what a merge, an owner change or a currency left behind. It lists the closed
// accounts that rows still name, and the settled payments that earned no share. The two writes are
// apart: `move` runs the fold hooks again, and `pay` adds the missing lines. Both find nothing to
// do on a second run.
import type { AuditLog } from '@launchwrighthq/audit';
import { merges } from '@launchwrighthq/auth/schema';
import type { AccountFoldHook, Db, MergeOrigin } from '@launchwrighthq/db';
import { type Actor, type Clock, LaunchwrightError, token } from '@launchwrighthq/kernel';
import { and, desc, eq, type SQL, sql } from 'drizzle-orm';
import { ledger, unearned } from '../schema.mts';
import { baseOf, type LedgerRates, ratedBase, shareOf } from './ledger-base.mts';
import type { PaymentTables, RecordedPayment, SettledReader } from './ledger-feed.mts';
import { settledPayment } from './ledger-job.mts';
import type { LedgerService, SharePayment } from './ledger.mts';
import { type Bringer, bringersOf, broughtUsers, type StrandedAccount, strandedAccounts } from './merge-repair-rows.mts';
import type { TermsService } from './terms.mts';

/** The modules whose fold hooks the repair runs: they hold the rows that a partner earns from. */
const MODULES = ['referrals', 'partners'];
/** The payments that changed in the last minutes stay with the event handlers. */
const SETTLE_MS = 10 * 60_000;

/**
 * Why a payment earned nothing.
 * - `currency`: the payment and the partner have two currencies.
 * - `owner_change`: the partner changed its owner after the user came.
 * - `merge`: two accounts of the user became one.
 */
export type UnpaidReason = 'currency' | 'owner_change' | 'merge';

export interface UnpaidPayment {
  payment: RecordedPayment;
  share: SharePayment;
  partnerId: string;
  slug: string;
  reason: UnpaidReason;
  /** The payment is older than a merge of its user, and no row says which of the two accounts paid. `pay` takes it only by name. */
  beforeMerge: boolean;
  /** The claim still names a closed account: the payment earns only after `move`. */
  waitsForMove: boolean;
  /** The share before refunds, in minor units of `currency`. Null: no rate exists for its day. */
  shareMinor: number | null;
  /** The currency of the partner. */
  currency: string;
}

export interface UnpaidList {
  payments: UnpaidPayment[];
  /** The payments that miss a share for a reason that is none of `UnpaidReason`. */
  other: number;
}

export interface Failure<T> {
  item: T;
  cause: unknown;
}

export interface MoveResult {
  moved: StrandedAccount[];
  /** The accounts that a hook refuses to merge, with its reason code. */
  blocked: { account: StrandedAccount; reason: string }[];
  failed: Failure<StrandedAccount>[];
}

export interface PayResult {
  /** The payments with a new share line, and the amount of that line. */
  paid: { item: UnpaidPayment; amountMinor: number }[];
  /** The payments that now wait for a rate. The ledger job pays each one when its rate exists. */
  waiting: UnpaidPayment[];
  /** The payments that `pay` left as they are. */
  skipped: UnpaidPayment[];
  failed: Failure<UnpaidPayment>[];
}

export interface PartnerRepairDeps {
  hooks: () => readonly AccountFoldHook<Db>[];
  ledger: () => LedgerService;
  terms: () => TermsService;
  rates: () => LedgerRates | undefined;
  /** The tables and the reader of `payments`, or null in an app without that module. */
  payments: { tables: PaymentTables; reader: () => SettledReader } | null;
  audit: () => AuditLog;
  clock: Clock;
  stamp: (partnerId: string) => Promise<void>;
}

const system = (tenantId: string): Actor => ({ userId: 'system', tenantId, via: 'system' });

/** Nothing of the payment is left to earn from: all of it went back. */
const wentBack = (p: RecordedPayment): boolean => p.settled.reversed === true || p.dispute?.payload.state === 'lost' || p.refunds.some((r) => r.payload.full);

/** The reason of a payment, or null when none of the known ones fits. */
function reasonOf(share: SharePayment, by: Bringer): UnpaidReason | null {
  if (share.currency !== by.currency) return 'currency';
  if (by.inviterId !== by.ownerId) return 'owner_change';
  return by.mergedAt !== null ? 'merge' : null;
}

export class PartnerRepair {
  constructor(
    private readonly db: Db,
    private readonly deps: PartnerRepairDeps,
  ) {}

  /** The closed accounts that rows still name. */
  stranded(tenantId?: string): Promise<StrandedAccount[]> {
    return strandedAccounts(this.db, tenantId);
  }

  private hooks(): AccountFoldHook<Db>[] {
    return this.deps.hooks().filter((h) => MODULES.includes(h.module));
  }

  /** The reason code of the hook that refuses to move the rows of an account, or null. */
  async refusal({ tenantId, from, into }: StrandedAccount): Promise<string | null> {
    for (const hook of this.hooks()) {
      const reason = await hook.refuse({ db: this.db, tenantId, from, into });
      if (reason !== null) return reason;
    }
    return null;
  }

  /** Moves the rows of each account to the kept one, one transaction per account. One failure does not stop the others. */
  async move(accounts: readonly StrandedAccount[]): Promise<MoveResult> {
    const out: MoveResult = { moved: [], blocked: [], failed: [] };
    for (const account of accounts) {
      try {
        const reason = await this.refusal(account);
        if (reason !== null) {
          out.blocked.push({ account, reason });
          continue;
        }
        await this.db.transaction((tx) => this.fold(tx, account));
        out.moved.push(account);
      } catch (cause) {
        out.failed.push({ item: account, cause });
      }
    }
    return out;
  }

  private async fold(tx: Db, { tenantId, from, into, rows }: StrandedAccount): Promise<void> {
    const [merge] = await tx
      .select({ id: merges.id, origin: merges.origin })
      .from(merges)
      .where(and(eq(merges.tenantId, tenantId), eq(merges.fromUserId, from), eq(merges.state, 'done')))
      .orderBy(desc(merges.startedAt))
      .limit(1);
    if (merge === undefined) throw new LaunchwrightError('partners.repair.no_merge', `Account ${from} is closed, and no done merge names it.`, { context: { from, into } });
    const now = this.deps.clock.date();
    for (const hook of this.hooks()) await hook.fold({ tx, tenantId, from, into, origin: merge.origin as MergeOrigin, now, mergeId: merge.id });
    await this.deps.audit().record(
      { actor: system(tenantId), action: 'partners.repair.move', entity: 'auth.user', entityId: into, before: { userId: from }, after: { userId: into }, tenantId, meta: { mergeId: merge.id, rows } },
      { tx },
    );
  }

  /** The settled payments that a partner earned nothing from. Null in an app without `payments`. */
  async unpaid(tenantId?: string): Promise<UnpaidList | null> {
    const source = this.deps.payments;
    if (source === null) return null;
    const out: UnpaidList = { payments: [], other: 0 };
    const to = new Date(this.deps.clock.now() - SETTLE_MS);
    const where = this.missingShare(source.tables, tenantId);
    let after: string | null = null;
    do {
      const page: Awaited<ReturnType<SettledReader['settledAfter']>> = await source.reader().settledAfter({ after, to, where });
      const bringers = await bringersOf(this.db, page.payments.map((p) => p.settled.subject.id));
      for (const payment of page.payments) {
        const by = bringers.get(payment.settled.subject.id);
        const found = by === undefined ? null : await this.judge(payment, by);
        if (found === 'other') out.other += 1;
        else if (found !== null) out.payments.push(found);
      }
      after = page.next;
    } while (after !== null);
    return out;
  }

  private missingShare({ payments: p, orders: o }: PaymentTables, tenantId: string | undefined): SQL {
    const id = sql`${p.id}::text`;
    const inTenant = tenantId === undefined ? sql`true` : sql`${p.tenantId} = ${tenantId}::uuid`;
    return sql`(${inTenant} and ${o.subjectType} = 'user' and ${o.subjectId} in ${broughtUsers()}
      and not exists (select 1 from ${ledger} where ${ledger.paymentId} = ${id} and ${ledger.kind} = 'share')
      and not exists (select 1 from ${unearned} where ${unearned.tenantId} = ${p.tenantId} and ${unearned.paymentId} = ${id}))`;
  }

  /** Null: the payment earns nothing by its terms, by its kind, or because its user came later. */
  private async judge(payment: RecordedPayment, by: Bringer): Promise<UnpaidPayment | 'other' | null> {
    const { tenantId, paymentId, settledAt } = payment;
    const share = settledPayment({ id: `repair:${paymentId}`, name: 'payments.settled', tenant_id: tenantId, occurred_at: settledAt.toISOString(), payload: payment.settled });
    if (share === null || wentBack(payment) || by.claimedAt > settledAt) return null;
    const terms = await this.deps.terms().inForce(this.db, by.partnerId, settledAt);
    const base = baseOf(share);
    if (terms === null || terms.model !== 'share' || terms.shareBp <= 0 || base.minor <= 0n) return null;
    const rated = await ratedBase(this.deps.rates(), base, by.currency, settledAt, this.db);
    const shareMinor = rated === null ? null : shareOf(rated.minor, terms.shareBp);
    if (shareMinor === 0) return null;
    const reason = reasonOf(share, by);
    if (reason === null) return 'other';
    return { payment, share, partnerId: by.partnerId, slug: by.slug, reason, beforeMerge: by.mergedAt !== null && settledAt < by.mergedAt, waitsForMove: by.inviteeId !== share.userId, shareMinor, currency: by.currency };
  }

  /**
   * Adds the share line of each payment, with the lines of its refunds and its dispute, one
   * transaction per payment. A payment older than a merge stays, unless `named` holds its id.
   */
  async pay(items: readonly UnpaidPayment[], { named = new Set() }: { named?: ReadonlySet<string> } = {}): Promise<PayResult> {
    const out: PayResult = { paid: [], waiting: [], skipped: [], failed: [] };
    for (const item of items) {
      if (item.waitsForMove || (item.beforeMerge && !named.has(item.share.paymentId))) {
        out.skipped.push(item);
        continue;
      }
      try {
        const amount = await this.db.transaction((tx) => this.earn(tx, item));
        if (amount === 'waiting') out.waiting.push(item);
        else if (amount === null) out.skipped.push(item);
        else out.paid.push({ item, amountMinor: amount });
        if (amount !== null) await this.deps.stamp(item.partnerId);
      } catch (cause) {
        out.failed.push({ item, cause });
      }
    }
    return out;
  }

  /** The amount of the new share line, `waiting` without a rate, or null when another writer was first. */
  private async earn(tx: Db, { payment, share, reason, beforeMerge }: UnpaidPayment): Promise<number | 'waiting' | null> {
    const { tenantId, paymentId } = share;
    const waits = async (): Promise<boolean> =>
      (await tx.select({ id: unearned.id }).from(unearned).where(and(eq(unearned.tenantId, tenantId), eq(unearned.paymentId, paymentId)))).length > 0;
    if (await waits()) return null;
    const book = this.deps.ledger();
    const line = await book.earnShare(share, { tx });
    if (line === null && !(await waits())) return null;
    for (const { at, payload } of payment.refunds) {
      const back = { refundedMinor: BigInt(payload.refundedTotal.minor), priceMinor: share.priceMinor };
      await book.refundShare({ tenantId, paymentId, refundRef: payload.refundRef, at, back }, { tx });
    }
    if (payment.dispute !== null) {
      const { at, payload } = payment.dispute;
      await book.dispute({ tenantId, paymentId, disputeRef: payload.disputeRef, state: payload.state, userId: share.userId, at }, { tx, newest: true });
    }
    const after = line === null ? { state: 'waiting' } : { lineId: line.id, partnerId: line.partnerId, amountMinor: line.amountMinor, currency: line.currency };
    await this.deps.audit().record(
      { actor: system(tenantId), action: 'partners.repair.pay', entity: 'payments.payment', entityId: paymentId, before: null, after, tenantId, meta: { reason, beforeMerge, userId: share.userId } },
      { tx },
    );
    return line === null ? 'waiting' : line.amountMinor;
  }
}

/** The repair of old merges. `lw partners repair` runs it. */
export const PARTNER_REPAIR = token<PartnerRepair>('partners.repair');
