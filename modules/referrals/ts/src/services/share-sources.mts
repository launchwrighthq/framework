// Share sources: the facts that give the network a base, such as a payment. A source names the
// reward kinds it gives. A source on the outbox subscribes at boot; a product source can also call
// `RewardService.accrue` in its own transaction. The framework ships `payment`.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { EventEnvelope, Outbox } from '@launchwrighthq/queue';
import type { Db, WriteOptions } from '@launchwrighthq/db';
import type { PaymentRecord } from './payment-recovery.mts';
import type { Named } from './registry.mts';
import type { HoldOptions, RewardService } from './rewards.mts';

/** What a source gets at boot. */
export interface ShareFeed {
  outbox: Pick<Outbox, 'on'>;
  rewards: RewardService;
}

export interface ShareSource extends Named {
  /** The reward kinds of its bases. Boot refuses a kind that `REWARD_KINDS` does not hold. */
  kinds: readonly string[];
  /** Set by a source of the payments in this currency. The recovery job then replays the payment events that it missed. */
  paymentCurrency?: string;
  /** Adds the listeners of the source. Gives the release, which the provider calls at shutdown. */
  subscribe?(feed: ShareFeed): () => void;
}

/** The event names of `payments`. `referrals` reads them by name, so it needs no `payments` package. */
export const PAYMENT_SETTLED_EVENT = 'payments.settled';
export const PAYMENT_REFUNDED_EVENT = 'payments.refunded';
export const PAYMENT_DISPUTED_EVENT = 'payments.disputed';

/** The name of the payment source, and the source kind of its rewards. */
export const PAYMENT_SOURCE = 'payment';

/** The fields of `payments.settled` that the source reads. */
export interface SettledPayment {
  paymentId: string;
  amount: { currency: string; minor: string };
  subject: { type: 'user' | 'org'; id: string };
  /** A second payment of a paid order: the console flags it for a refund, so it earns nothing. */
  duplicate: boolean;
  /** A free trial: its amount is 0. */
  trial: boolean;
  /** The whole payment went back before it settled. An event can lack the field. */
  reversed?: boolean;
}

/** The fields of `payments.refunded` that the source reads. */
export interface RefundedPayment {
  paymentId: string;
  /** What all refunds of the payment took so far. */
  refundedTotal?: { minor: string };
  /** The price of the payment. An event without it counts as a refund of the whole payment. */
  paymentAmount?: { minor: string };
}

/** The fields of `payments.disputed` that the source reads. */
export interface DisputedPayment {
  paymentId: string;
  disputeRef: string;
  state: 'open' | 'won' | 'lost';
}

/**
 * The base of a settled payment in minor units of `currency`: the amount that the payment
 * received. Null for an organisation payment, a duplicate, a trial, a reversed payment,
 * another currency, or 0.
 */
export function paymentBase(p: SettledPayment, currency: string): number | null {
  if (p.subject.type !== 'user' || p.duplicate || p.trial || p.reversed === true || p.amount.currency !== currency) return null;
  const minor = BigInt(p.amount.minor);
  if (minor <= 0n) return null;
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new LaunchwrightError('referrals.payment.amount', `Payment ${p.paymentId} has ${p.amount.minor} minor units, above the safe integer range.`, {
      context: { paymentId: p.paymentId },
    });
  }
  return Number(minor);
}

function tenantOf(env: EventEnvelope): string {
  if (env.tenant_id !== null) return env.tenant_id;
  throw new LaunchwrightError('referrals.payment.tenant', `Event ${env.name} ${env.id} has no tenant.`, { context: { event: env.name, id: env.id } });
}

interface Settlement {
  tenantId: string;
  payload: SettledPayment;
  at: Date;
}

/** The count of the new rewards of a settled payment. */
async function accrue(rewards: RewardService, { tenantId, payload, at }: Settlement, currency: string, opts: WriteOptions = {}): Promise<number> {
  const base = paymentBase(payload, currency);
  if (base === null) return 0;
  const source = { sourceKind: PAYMENT_SOURCE, sourceId: payload.paymentId, sourceUserId: payload.subject.id };
  return (await rewards.accrue({ tenantId, ...source, bases: [{ kind: 'money', amount: base, valueMinor: base, currency }], at }, opts)).length;
}

async function takeBack(rewards: RewardService, tenantId: string, refund: RefundedPayment, opts: WriteOptions = {}): Promise<void> {
  const { paymentId, refundedTotal, paymentAmount } = refund;
  const ofMinor = BigInt(paymentAmount?.minor ?? 0);
  if (refundedTotal === undefined || ofMinor <= 0n) await rewards.cancelSource(tenantId, PAYMENT_SOURCE, paymentId, opts);
  else await rewards.reduceSource(tenantId, PAYMENT_SOURCE, paymentId, { refundedMinor: BigInt(refundedTotal.minor), ofMinor }, opts);
}

async function applyDispute(rewards: RewardService, tenantId: string, { paymentId, disputeRef, state }: DisputedPayment, { tx, newest = false }: HoldOptions = {}): Promise<void> {
  const opts = tx === undefined ? {} : { tx };
  if (state === 'open') await rewards.holdSource(tenantId, PAYMENT_SOURCE, paymentId, disputeRef, { ...opts, newest });
  else if (state === 'won') await rewards.releaseSource(tenantId, PAYMENT_SOURCE, paymentId, disputeRef, { ...opts, newest });
  else await rewards.cancelSource(tenantId, PAYMENT_SOURCE, paymentId, opts);
}

/**
 * Writes what the events of a payment write, from the payment as it is now: what went back, then,
 * with `earn`, its rewards. A payment that gives none is marked, so the next run skips it.
 */
export async function replayPayment(tx: Db, rewards: RewardService, p: PaymentRecord, { currency, earn }: { currency: string; earn: boolean }): Promise<void> {
  for (const { payload } of p.refunds) await takeBack(rewards, p.tenantId, payload, { tx });
  if (p.dispute !== null) await applyDispute(rewards, p.tenantId, p.dispute.payload, { tx, newest: true });
  if (!earn) return;
  const written = await accrue(rewards, { tenantId: p.tenantId, payload: p.settled, at: p.settledAt }, currency, { tx });
  if (written === 0) await rewards.markChecked(p.tenantId, PAYMENT_SOURCE, p.paymentId, { tx });
}

/**
 * `payment`: a settled payment of a user gives its amount as the base of kind `money`. A refund takes
 * the same part of the unclaimed rewards of that payment, an open dispute holds them, a won one frees
 * them, and a lost one cancels them, in any order of the events. Payments in another currency than
 * `currency` give nothing: a product that takes several currencies registers its own source.
 */
export function paymentShareSource(currency: string): ShareSource {
  return {
    name: PAYMENT_SOURCE,
    kinds: ['money'],
    paymentCurrency: currency,
    subscribe({ outbox, rewards }) {
      const held = [
        outbox.on<SettledPayment>(PAYMENT_SETTLED_EVENT, async (env) => void (await accrue(rewards, { tenantId: tenantOf(env), payload: env.payload, at: new Date(env.occurred_at) }, currency)), { name: 'referrals.payment-settled' }),
        outbox.on<RefundedPayment>(PAYMENT_REFUNDED_EVENT, (env) => takeBack(rewards, tenantOf(env), env.payload), { name: 'referrals.payment-refunded' }),
        outbox.on<DisputedPayment>(PAYMENT_DISPUTED_EVENT, (env) => applyDispute(rewards, tenantOf(env), env.payload), { name: 'referrals.payment-disputed' }),
      ];
      return () => {
        for (const release of held) release();
      };
    },
  };
}
