// Share sources: the facts that give the network a base, such as a payment. A source names the
// reward kinds it gives. A source on the outbox subscribes at boot; a product source can also call
// `RewardService.accrue` in its own transaction. The framework ships `payment`.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { EventEnvelope, Outbox } from '@launchwrighthq/queue';
import type { Named } from './registry.mts';
import type { RewardService } from './rewards.mts';

/** What a source gets at boot. */
export interface ShareFeed {
  outbox: Pick<Outbox, 'on'>;
  rewards: RewardService;
}

export interface ShareSource extends Named {
  /** The reward kinds of its bases. Boot refuses a kind that `REWARD_KINDS` does not hold. */
  kinds: readonly string[];
  /** Adds the listeners of the source. Gives the release, which the provider calls at shutdown. */
  subscribe?(feed: ShareFeed): () => void;
}

/** The event names of `payments`. `referrals` reads them by name, so it needs no `payments` package. */
export const PAYMENT_SETTLED_EVENT = 'payments.settled';
export const PAYMENT_REFUNDED_EVENT = 'payments.refunded';

/** The fields of `payments.settled` that the source reads. */
export interface SettledPayment {
  paymentId: string;
  amount: { currency: string; minor: string };
  subject: { type: 'user' | 'org'; id: string };
  /** A second payment of a paid order: the console flags it for a refund, so it earns nothing. */
  duplicate: boolean;
  /** A free trial: its amount is 0. */
  trial: boolean;
}

/** The fields of `payments.refunded` that the source reads. */
export interface RefundedPayment {
  paymentId: string;
}

/**
 * The base of a settled payment in minor units of `currency`: the amount that the payment
 * received. Null for an organisation payment, a duplicate, a trial, another currency, or 0.
 */
export function paymentBase(p: SettledPayment, currency: string): number | null {
  if (p.subject.type !== 'user' || p.duplicate || p.trial || p.amount.currency !== currency) return null;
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

/**
 * `payment`: a settled payment of a user gives its amount as the base of kind `money`; a refund,
 * full or part, cancels the unclaimed rewards of that payment. Payments in another currency than
 * `currency` give nothing: a product that takes several currencies registers its own source.
 */
export function paymentShareSource(currency: string): ShareSource {
  return {
    name: 'payment',
    kinds: ['money'],
    subscribe(feed) {
      const settled = feed.outbox.on<SettledPayment>(
        PAYMENT_SETTLED_EVENT,
        async (env) => {
          const base = paymentBase(env.payload, currency);
          if (base === null) return;
          await feed.rewards.accrue({
            tenantId: tenantOf(env),
            sourceKind: 'payment',
            sourceId: env.payload.paymentId,
            sourceUserId: env.payload.subject.id,
            bases: [{ kind: 'money', amount: base, valueMinor: base, currency }],
            at: new Date(env.occurred_at),
          });
        },
        { name: 'referrals.payment-settled' },
      );
      const refunded = feed.outbox.on<RefundedPayment>(
        PAYMENT_REFUNDED_EVENT,
        async (env) => {
          await feed.rewards.cancelSource(tenantOf(env), 'payment', env.payload.paymentId);
        },
        { name: 'referrals.payment-refunded' },
      );
      return () => {
        settled();
        refunded();
      };
    },
  };
}
