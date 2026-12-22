// The hooks that write the framework facts, each fact once:
// - link.clicked: an arrival through the token of a partner link (a capture hook of `referrals`).
// - user.registered: a new user with a claim through a partner link (a user-created hook of `auth`).
//   The offer of the link goes to the user in the same transaction.
// - checkout.started: `payments.checkout_started` of a user of a partner, once per order.
// - user.paid_first, user.paid: `payments.settled` of a user of a partner.
// - user.refunded: `payments.refunded` in full or `payments.disputed` lost, of a payment with a
//   `user.paid` fact, once per payment. A payment that settles after it went back writes both.
// - user.returning: `auth.user_active` on a day after the day of the claim.
// - content.started_first, content.completed: the content events that the product reports.
// After each one, and after an identity, a device or a merge of a user, the goals of the user run.
import type { UserCreatedHook } from '@launchwrighthq/auth';
import { visitors } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { type ArrivalContext, applyLinkParams, type CaptureHook } from '@launchwrighthq/referrals';
import { and, eq } from 'drizzle-orm';
import { facts } from '../schema.mts';
import { attributionOf, claimedBy, type FactService } from './facts.mts';
import type { GoalEvaluator } from './goals-evaluator.mts';
import type { RecordedPayment } from './ledger-feed.mts';
import type { PartnerLinkService } from './links.mts';
import type { OfferService } from './offers.mts';
import type { TargetRef } from './registries.mts';

/** One event of the outbox of `queue`, with the fields that the hooks read. */
export interface FactEnvelope<P> {
  tenant_id: string | null;
  occurred_at: string;
  payload: P;
}

/** The listener part of the outbox of `queue`. */
export interface FactOutbox {
  on<P>(event: string, handler: (env: FactEnvelope<P>) => Promise<void>, opts?: { name?: string }): () => void;
}

/** An amount of a payment event: minor units as a decimal string. */
export interface MoneyLike {
  currency: string;
  minor: string;
}

/** The fields of `payments.settled` that the payment facts and the ledger read. */
export interface SettledLike {
  paymentId: string;
  orderId: string;
  driver: string;
  amount: MoneyLike;
  /** What the provider keeps of `amount`. Absent or null: nobody named a fee. */
  fee?: MoneyLike | null;
  subject: { type: string; id: string };
  mode: string;
  duplicate: boolean;
  renewal: boolean;
  trial: boolean;
  /** The whole payment went back before the settlement. */
  reversed?: boolean;
}

/** The fields of `payments.refunded` that the ledger reads. */
export interface RefundedLike {
  paymentId: string;
  refundRef: string;
  refundedTotal: MoneyLike;
  /** The price of the payment. Absent in an event of an older release. */
  paymentAmount?: MoneyLike;
  full: boolean;
}

/** The fields of `payments.disputed` that the ledger reads. */
export interface DisputedLike {
  paymentId: string;
  disputeRef: string;
  state: 'open' | 'won' | 'lost';
  subject: { type: string; id: string };
}

/** The fields of `payments.checkout_started` that the checkout fact reads. */
export interface CheckoutLike {
  orderId: string;
  paymentId: string;
  driver: string;
  amount: { currency: string; minor: string };
  subject: { type: string; id: string };
  mode: string;
}

export interface ContentEvent {
  tenantId: string;
  userId: string;
  /** `started`: the user started an item. `completed`: the user finished one. */
  event: 'started' | 'completed';
  target: TargetRef;
}

export interface FactHookDeps {
  facts: FactService;
  evaluator: GoalEvaluator;
  links: PartnerLinkService;
  offers: OfferService;
}

const utcDay = (d: Date): string => d.toISOString().slice(0, 10);

export class FactHooks {
  constructor(
    protected readonly db: Db,
    protected readonly deps: FactHookDeps,
  ) {}

  /** The user-created hook: it runs after the claim hook of `referrals` (order 50), in the transaction of the user. */
  userCreatedHook(): UserCreatedHook {
    return { module: 'partners', order: 60, created: (ctx) => this.registered(ctx.tx, ctx.tenantId, ctx.userId, ctx.visitorId) };
  }

  /** The capture hook of `referrals`: the click of a partner link. */
  captureHook(): CaptureHook {
    return { name: 'partners.click', arrived: (ctx) => this.arrived(ctx) };
  }

  /**
   * `user.registered` of a new user with a claim through a partner link, the offer of the link,
   * then the goals of the user. `visitorId` is the visitor that signed up: the landing hold that it
   * claimed as a guest gives the offer of a landing link.
   */
  async registered(tx: Db, tenantId: string, userId: string, visitorId: string | null = null): Promise<void> {
    const found = await attributionOf(tx, tenantId, userId);
    if (found === null) return;
    const payload = { ...(found.clickId !== null ? { clickId: found.clickId } : {}), ...(found.params !== null ? { params: found.params } : {}) };
    await this.deps.facts.record({ tenantId, partnerId: found.partnerId, userId, kind: 'user.registered', linkId: found.linkId, payload }, { tx });
    await this.deps.offers.take(tenantId, userId, found, { tx, visitorId });
    await this.deps.evaluator.evaluate(tx, { tenantId, partnerId: found.partnerId, userId, linkId: found.linkId });
  }

  /**
   * `link.clicked` of an arrival through a partner link: once per click id, else once per person
   * and link. The parameter table of the link gives the click id and the parameters, as in the claim. A user of another partner, or of none, clicks as a visitor with no user.
   */
  async arrived(ctx: ArrivalContext): Promise<void> {
    if (ctx.link.kind !== 'partner' || ctx.link.partnerLinkId === null) return;
    const found = await this.deps.links.ofReferralLink(ctx.link.partnerLinkId);
    if (found === null) return;
    const { link, partner } = found;
    const [visitor] = await this.db
      .select({ userId: visitors.userId })
      .from(visitors)
      .where(and(eq(visitors.tenantId, ctx.tenantId), eq(visitors.id, ctx.visitorId)))
      .limit(1);
    const known = visitor?.userId ?? null;
    const userId = known !== null && (await attributionOf(this.db, ctx.tenantId, known))?.partnerId === partner.id ? known : null;
    const { clickId: click, params } = applyLinkParams(link.params, ctx.referral);
    const subject = click !== null ? `k:${click}` : userId !== null ? `l:${link.id}` : `v:${ctx.visitorId}:${link.id}`;
    const payload = { via: ctx.referral.via, ...(click !== null ? { clickId: click } : {}), ...(params !== null ? { params } : {}) };
    await this.deps.facts.record({ tenantId: ctx.tenantId, partnerId: partner.id, userId, kind: 'link.clicked', subject, linkId: link.id, payload });
  }

  /** `user.paid` per payment and `user.paid_first` once, for a user of a partner. A trial, a duplicate or a payment before the claim gives nothing. */
  async paid(tenantId: string, p: SettledLike, at: Date): Promise<void> {
    if (p.subject.type !== 'user' || p.duplicate || p.trial || BigInt(p.amount.minor) <= 0n) return;
    await this.db.transaction(async (tx) => {
      const found = await attributionOf(tx, tenantId, p.subject.id);
      if (found === null || !claimedBy(found, at)) return;
      const base = { tenantId, partnerId: found.partnerId, userId: p.subject.id, linkId: found.linkId, at };
      const payload = { paymentId: p.paymentId, orderId: p.orderId, driver: p.driver, mode: p.mode, renewal: p.renewal, amountMinor: Number(p.amount.minor), currency: p.amount.currency };
      // The first payment goes first: the deliveries of `user.paid` read it to send one payment once.
      await this.deps.facts.record({ ...base, kind: 'user.paid_first', payload }, { tx });
      await this.deps.facts.record({ ...base, kind: 'user.paid', subject: p.paymentId, payload }, { tx });
      if (p.reversed === true) await this.takenBack(tx, tenantId, p.paymentId, 'refund', at);
      await this.deps.evaluator.evaluate(tx, { tenantId, partnerId: found.partnerId, userId: p.subject.id, linkId: found.linkId });
    });
  }

  /** The payment facts that an event missed, from the payment as it is now. */
  async recover(p: RecordedPayment): Promise<void> {
    await this.paid(p.tenantId, { ...p.settled, reversed: false }, p.settledAt);
    const full = p.refunds.find((r) => r.payload.full);
    if (full !== undefined) await this.refunded(p.tenantId, p.paymentId, 'refund', full.at);
    else if (p.dispute?.payload.state === 'lost') await this.refunded(p.tenantId, p.paymentId, 'dispute', p.dispute.at);
  }

  /**
   * `user.refunded` once per payment that a full refund or a lost dispute took back, with the user,
   * the link and the amount of its `user.paid` fact. A payment with no such fact writes nothing.
   */
  async refunded(tenantId: string, paymentId: string, via: 'refund' | 'dispute', at: Date): Promise<void> {
    await this.db.transaction((tx) => this.takenBack(tx, tenantId, paymentId, via, at));
  }

  private async takenBack(tx: Db, tenantId: string, paymentId: string, via: 'refund' | 'dispute', at: Date): Promise<void> {
    const [paid] = await tx
      .select()
      .from(facts)
      .where(and(eq(facts.tenantId, tenantId), eq(facts.kind, 'user.paid'), eq(facts.subject, paymentId)))
      .limit(1);
    if (paid === undefined) return;
    const payload = { paymentId, via, amountMinor: Number(paid.payload.amountMinor ?? 0), currency: String(paid.payload.currency ?? '') };
    await this.deps.facts.record({ tenantId, partnerId: paid.partnerId, userId: paid.userId, linkId: paid.linkId, kind: 'user.refunded', subject: paymentId, payload, at }, { tx });
  }

  /** `checkout.started` once per order of a user of a partner. */
  async checkout(tenantId: string, c: CheckoutLike, at: Date): Promise<void> {
    if (c.subject.type !== 'user') return;
    await this.db.transaction(async (tx) => {
      const found = await attributionOf(tx, tenantId, c.subject.id);
      if (found === null) return;
      const payload = { orderId: c.orderId, paymentId: c.paymentId, driver: c.driver, mode: c.mode, amountMinor: Number(c.amount.minor), currency: c.amount.currency };
      await this.deps.facts.record({ tenantId, partnerId: found.partnerId, userId: c.subject.id, linkId: found.linkId, kind: 'checkout.started', subject: c.orderId, payload, at }, { tx });
    });
  }

  /** `user.returning` on the first active day after the day of the claim. */
  async active(tenantId: string, userId: string, day: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const found = await attributionOf(tx, tenantId, userId);
      if (found === null || utcDay(found.claimedAt) === day) return;
      await this.deps.facts.record({ tenantId, partnerId: found.partnerId, userId, kind: 'user.returning', linkId: found.linkId, payload: { day } }, { tx });
      await this.deps.evaluator.evaluate(tx, { tenantId, partnerId: found.partnerId, userId, linkId: found.linkId });
    });
  }

  /** A content event of the product: the first start once per user, each completed item once. */
  async content(e: ContentEvent): Promise<void> {
    await this.db.transaction(async (tx) => {
      const found = await attributionOf(tx, e.tenantId, e.userId);
      if (found === null) return;
      const target = { kind: e.target.kind, key: e.target.key };
      const base = { tenantId: e.tenantId, partnerId: found.partnerId, userId: e.userId, linkId: found.linkId, payload: { target } };
      if (e.event === 'started') await this.deps.facts.record({ ...base, kind: 'content.started_first' }, { tx });
      else await this.deps.facts.record({ ...base, kind: 'content.completed', subject: `${target.kind}:${target.key}` }, { tx });
      await this.deps.evaluator.evaluate(tx, { tenantId: e.tenantId, partnerId: found.partnerId, userId: e.userId, linkId: found.linkId });
    });
  }

  /** Adds the outbox listeners. Gives the release. */
  listen(outbox: FactOutbox): () => void {
    const tenant = (env: FactEnvelope<unknown>): string | null => env.tenant_id;
    const evaluate = async (env: FactEnvelope<{ userId: string }>): Promise<void> => {
      const t = tenant(env);
      if (t !== null) await this.deps.evaluator.evaluateUser(t, env.payload.userId);
    };
    const releases = [
      outbox.on<SettledLike>('payments.settled', async (env) => {
        const t = tenant(env);
        if (t !== null) await this.paid(t, env.payload, new Date(env.occurred_at));
      }, { name: 'partners.facts.paid' }),
      outbox.on<{ paymentId: string; full: boolean }>('payments.refunded', async (env) => {
        const t = tenant(env);
        if (t !== null && env.payload.full) await this.refunded(t, env.payload.paymentId, 'refund', new Date(env.occurred_at));
      }, { name: 'partners.facts.refunded' }),
      outbox.on<{ paymentId: string; state: string }>('payments.disputed', async (env) => {
        const t = tenant(env);
        if (t !== null && env.payload.state === 'lost') await this.refunded(t, env.payload.paymentId, 'dispute', new Date(env.occurred_at));
      }, { name: 'partners.facts.dispute-lost' }),
      outbox.on<CheckoutLike>('payments.checkout_started', async (env) => {
        const t = tenant(env);
        if (t !== null) await this.checkout(t, env.payload, new Date(env.occurred_at));
      }, { name: 'partners.facts.checkout' }),
      outbox.on<{ userId: string; day: string }>('auth.user_active', async (env) => {
        const t = tenant(env);
        if (t !== null) await this.active(t, env.payload.userId, env.payload.day);
      }, { name: 'partners.facts.active' }),
      outbox.on<{ userId: string }>('auth.identity_linked', evaluate, { name: 'partners.goals.identity' }),
      outbox.on<{ userId: string }>('auth.device_new', evaluate, { name: 'partners.goals.device' }),
      outbox.on<{ intoUserId: string }>('auth.account_merged', (env) => evaluate({ ...env, payload: { userId: env.payload.intoUserId } }), { name: 'partners.goals.merge' }),
    ];
    return () => {
      for (const release of releases) release();
    };
  }
}
