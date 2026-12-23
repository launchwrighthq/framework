// The payouts of a partner. A partner asks for the whole available balance at or above the
// minimum, to the wallet of its terms, with one open request at most. The request writes the
// payout, a settlement line of minus the amount and a `partners.payout` request of the queue in one
// transaction. An operator pays it with a transaction hash, or rejects it, and a rejection gives
// the amount back with a return line. Each step is safe to run twice.
import type { AuditLog } from '@launchwrighthq/audit';
import { type Db, isSqlState, SQLSTATE } from '@launchwrighthq/db';
import { type Actor, type Clock, type EventBus, systemClock, z } from '@launchwrighthq/kernel';
import { and, desc, eq } from 'drizzle-orm';
import { payoutDecided } from '../events.mts';
import { type PartnerRow, partners, payouts, type PayoutRow } from '../schema.mts';
import { partnerError, partnerMissing } from './errors.mts';
import type { LedgerService } from './ledger.mts';
import { balanceOf } from './ledger-read.mts';
import type { RailRegistry } from './rails.mts';
import type { KindContext, PartnerRequestKind, RequestQueue } from './requests.mts';

/** The approval kind of a payout request. */
export const PAYOUT_KIND = 'partners.payout';
/** The newest payouts that the settlements page lists. */
export const PAYOUTS_SHOWN = 200;

export const payoutPayload = z.object({ partnerId: z.uuid(), payoutId: z.uuid() });
export type PayoutPayload = z.infer<typeof payoutPayload>;

/** What an operator gives with an approval: the transaction of the payment and a note. */
export const payoutInput = z.object({ txHash: z.string().trim().min(1).max(200).optional(), note: z.string().trim().max(500).optional() });
export type PayoutInput = z.infer<typeof payoutInput>;

export interface PayoutDeps {
  ledger: LedgerService;
  rails: RailRegistry;
  queue: () => RequestQueue;
  audit: () => AuditLog;
  events?: () => Pick<EventBus, 'emit'>;
  /** The smallest request when the terms of a partner name none, in minor units. */
  minRequestMinor: number;
  clock?: Clock;
}

/** What a request takes now. */
export interface PayoutQuote {
  amountMinor: number;
  currency: string;
  rail: string;
  address: string;
  minimumMinor: number;
}

const refuse = (code: string, message: string, context: Record<string, unknown> = {}): Error => partnerError(409, `partners.payout.${code}`, message, context);

/** The partner may see the payouts: a model is on, money is held, or a request is open. */
export const payoutsVisible = (model: string, balance: { availableMinor: number; pendingMinor: number }, open: boolean): boolean =>
  model !== 'off' || balance.availableMinor !== 0 || balance.pendingMinor !== 0 || open;

/** The audit form of a payout: the address stays out, as it is personal data. */
const auditView = (p: PayoutRow): Record<string, unknown> => ({ amountMinor: p.amountMinor, currency: p.currency, rail: p.rail, state: p.state, txHash: p.txHash });

export class PayoutService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: PayoutDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The open payout of a partner, or null. */
  async open(db: Db, partnerId: string): Promise<PayoutRow | null> {
    const [row] = await db
      .select()
      .from(payouts)
      .where(and(eq(payouts.partnerId, partnerId), eq(payouts.state, 'pending')));
    return row ?? null;
  }

  /** The newest payouts of a partner. */
  list(partnerId: string, limit = PAYOUTS_SHOWN): Promise<PayoutRow[]> {
    return this.db.select().from(payouts).where(eq(payouts.partnerId, partnerId)).orderBy(desc(payouts.requestedAt), desc(payouts.id)).limit(limit);
  }

  /** The smallest request of a partner. */
  minimumOf(p: Pick<PartnerRow, 'minRequestMinor'>): number {
    return p.minRequestMinor ?? this.deps.minRequestMinor;
  }

  /** What a request would take now, or the 409 that it would meet. Writes nothing. */
  async quote(p: PartnerRow, db: Db = this.db): Promise<PayoutQuote> {
    const now = this.now();
    const [balance, open] = await Promise.all([balanceOf(db, p.id, now), this.open(db, p.id)]);
    if (!payoutsVisible(p.payoutModel, balance, open !== null)) throw refuse('off', 'Payouts are off for this partner.');
    if (p.payoutRail === null || p.payoutAddress === null) throw refuse('no_wallet', 'The partner has no wallet. A manager sets it.');
    if (open !== null) throw refuse('open', 'A payout request is open already.', { payoutId: open.id });
    const minimum = this.minimumOf(p);
    const amount = balance.availableMinor;
    if (amount <= 0 || amount < minimum) throw refuse('minimum', 'The available balance is below the minimum request.', { availableMinor: amount, minimumMinor: minimum });
    return { amountMinor: amount, currency: p.currency, rail: p.payoutRail, address: p.payoutAddress, minimumMinor: minimum };
  }

  /**
   * Files a payout request for the whole available balance. The partner row is locked, so a second
   * request waits and then meets the open one. With `expectedMinor`, another balance throws 409
   * `partners.payout.balance_changed`. Writes `partners.payout.request`.
   */
  async request(p: PartnerRow, actor: Actor, opts: { expectedMinor?: number } = {}): Promise<PayoutRow> {
    return this.db.transaction(async (tx) => {
      const [live] = await tx.select().from(partners).where(and(eq(partners.id, p.id), eq(partners.tenantId, p.tenantId))).for('update');
      if (live === undefined || live.status === 'removed') throw partnerMissing(p.slug);
      const quote = await this.quote(live, tx);
      if (opts.expectedMinor !== undefined && opts.expectedMinor !== quote.amountMinor) throw refuse('balance_changed', 'The available balance changed. Read it again.', { availableMinor: quote.amountMinor });
      const now = this.now();
      const [made] = await tx
        .insert(payouts)
        .values({ tenantId: p.tenantId, partnerId: p.id, amountMinor: quote.amountMinor, currency: quote.currency, rail: quote.rail, address: quote.address, requestedBy: actor.userId, requestedAt: now })
        .returning()
        .catch((cause: unknown) => {
          if (isSqlState(cause, SQLSTATE.uniqueViolation)) throw refuse('open', 'A payout request is open already.');
          throw cause;
        });
      const payout = made as PayoutRow;
      await this.deps.ledger.settle(tx, { tenantId: p.tenantId, partnerId: p.id, payoutId: payout.id, amountMinor: payout.amountMinor, currency: payout.currency, at: now });
      const req = await this.deps.queue().request<PayoutPayload>(PAYOUT_KIND, { partnerId: p.id, payoutId: payout.id }, actor, { tx });
      const [filed] = await tx.update(payouts).set({ requestId: req.id }).where(eq(payouts.id, payout.id)).returning();
      await this.deps.audit().record({ actor, action: 'partners.payout.request', entity: 'partners.payout', entityId: payout.id, before: null, after: auditView(payout), tenantId: p.tenantId }, { tx });
      return filed as PayoutRow;
    });
  }

  /** The pending payout of a request, locked. 409 `partners.payout.decided` once it left `pending`. */
  private async pending(tx: Db, payload: PayoutPayload): Promise<PayoutRow> {
    const [row] = await tx
      .select()
      .from(payouts)
      .where(and(eq(payouts.id, payload.payoutId), eq(payouts.partnerId, payload.partnerId)))
      .for('update');
    if (row === undefined) throw partnerError(404, 'partners.payout.unknown', `No payout ${payload.payoutId}.`, { payoutId: payload.payoutId });
    if (row.state !== 'pending') throw refuse('decided', `The payout is ${row.state} already.`, { payoutId: row.id, state: row.state });
    return row;
  }

  /**
   * Records a paid payout: the transaction hash, checked against the rail, and the note. A hash
   * that the rail already recorded throws 409 `partners.payout.tx_used`. Writes `partners.payout.pay`.
   */
  async pay(tx: Db, payload: PayoutPayload, input: PayoutInput, actor: Actor): Promise<PayoutRow> {
    const before = await this.pending(tx, payload);
    const rail = this.deps.rails.get(before.rail);
    const txHash = input.txHash ?? null;
    if (txHash === null && rail.txRequired) throw partnerError(400, 'partners.payout.tx_required', `A payout on ${rail.label} needs its transaction hash.`, { rail: rail.name });
    if (txHash !== null && !rail.validTx(txHash)) throw partnerError(400, 'partners.payout.tx_invalid', `The transaction hash is not a valid hash on ${rail.label}.`, { rail: rail.name });
    const [after] = await tx
      .update(payouts)
      .set({ state: 'paid', txHash, note: input.note ?? null, decidedBy: actor.userId, decidedAt: this.now() })
      .where(and(eq(payouts.id, before.id), eq(payouts.state, 'pending')))
      .returning()
      .catch((cause: unknown) => {
        if (isSqlState(cause, SQLSTATE.uniqueViolation)) throw refuse('tx_used', 'Another payout holds this transaction hash.', { rail: rail.name });
        throw cause;
      });
    const paid = after as PayoutRow;
    await this.decided(tx, paid, 'paid', actor);
    await this.deps.audit().record({ actor, action: 'partners.payout.pay', entity: 'partners.payout', entityId: paid.id, before: auditView(before), after: auditView(paid), tenantId: paid.tenantId }, { tx });
    return paid;
  }

  /** Rejects a payout and gives its amount back with a return line. Writes `partners.payout.reject`. */
  async reject(tx: Db, payload: PayoutPayload, reason: string | null, actor: Actor): Promise<PayoutRow> {
    const before = await this.pending(tx, payload);
    const now = this.now();
    const [after] = await tx
      .update(payouts)
      .set({ state: 'rejected', reason, decidedBy: actor.userId, decidedAt: now })
      .where(and(eq(payouts.id, before.id), eq(payouts.state, 'pending')))
      .returning();
    const rejected = after as PayoutRow;
    await this.decided(tx, rejected, 'rejected', actor);
    await this.deps.ledger.giveBack(tx, { tenantId: rejected.tenantId, partnerId: rejected.partnerId, payoutId: rejected.id, amountMinor: rejected.amountMinor, currency: rejected.currency, at: now });
    await this.deps.audit().record({ actor, action: 'partners.payout.reject', entity: 'partners.payout', entityId: rejected.id, before: auditView(before), after: { ...auditView(rejected), reason }, tenantId: rejected.tenantId }, { tx });
    return rejected;
  }

  /** Emits `partners.payout_decided` in the transaction of the decision. */
  private async decided(tx: Db, p: PayoutRow, state: 'paid' | 'rejected', actor: Actor): Promise<void> {
    const { id: payoutId, partnerId, tenantId, amountMinor, currency, rail, txHash } = p;
    await this.deps.events?.().emit(payoutDecided, { payoutId, partnerId, tenantId, state, amountMinor, currency, rail, txHash, actorId: actor.userId }, { tx });
  }

  /** The review detail of a payout request: the payout and the balance it leaves. */
  async detail(db: Db, payload: PayoutPayload): Promise<{ payout: PayoutRow; balanceMinor: number } | null> {
    const [row] = await db.select().from(payouts).where(eq(payouts.id, payload.payoutId));
    if (row === undefined) return null;
    const balance = await balanceOf(db, row.partnerId, this.now());
    return { payout: row, balanceMinor: balance.availableMinor + balance.pendingMinor };
  }
}

/**
 * The `partners.payout` kind of the request queue. The operator leaf is `partners.settlement`, the
 * partner leaf `settlements.write`; the subject is the partner, so one request is open per
 * partner. An approval records the hash, a rejection returns the amount, and a partner cannot
 * withdraw a payout request.
 */
export function payoutKind(service: () => PayoutService): PartnerRequestKind<PayoutPayload> {
  return Object.freeze({
    kind: PAYOUT_KIND,
    schema: payoutPayload,
    permission: 'partners.settlement',
    orgLeaf: 'settlements.write',
    org: (p: PayoutPayload) => p.partnerId,
    subject: (p: PayoutPayload) => p.partnerId,
    input: payoutInput,
    async apply(p: PayoutPayload, ctx: KindContext) {
      await service().pay(ctx.db, p, payoutInput.parse(ctx.input ?? {}), ctx.actor);
    },
    async reject(p: PayoutPayload, ctx: KindContext) {
      await service().reject(ctx.db, p, ctx.request.reason, ctx.actor);
    },
    load: (p: PayoutPayload, ctx: Omit<KindContext, 'actor'>) => service().detail(ctx.db, p),
  });
}
