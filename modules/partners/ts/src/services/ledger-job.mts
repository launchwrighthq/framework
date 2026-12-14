// The feeds of the ledger. The outbox handlers of `payments.settled`, `payments.refunded` and
// `payments.disputed` write share and refund lines as payments change; they read the events by
// name, so `partners` needs no `payments` package. The ledger job runs every minute under a leader
// lock and writes the lines of the recent payments that a lost or failed event missed. Both write
// through the unique keys of the ledger, so a replay writes nothing.
import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import type { FactHook } from './facts.mts';
import { goalNumberOf } from './facts-kinds.mts';
import type { LedgerService, SharePayment } from './ledger.mts';

/** The name of the ledger task and of its leader lock. */
export const LEDGER_TASK = 'partners.ledger';
/** How often the ledger job runs. */
export const LEDGER_EVERY_MS = 60_000;
/** How far back the ledger job reads payments. */
export const LEDGER_LOOKBACK_MS = 2 * 86_400_000;

/** A payment that was refunded in full, or lost a dispute. */
export interface RefundedPayment {
  tenantId: string;
  paymentId: string;
  at: Date;
}

/** The payments that the ledger job reads. The app gives it from the tables of `payments`. */
export interface PaymentFeed {
  /** The payments of users that settled in `[from, to)`, oldest first. */
  settled(db: Db, from: Date, to: Date): Promise<SharePayment[]>;
  /** The payments refunded in full or lost in a dispute in `[from, to)`. */
  refunded(db: Db, from: Date, to: Date): Promise<RefundedPayment[]>;
}

/** The envelope fields that the handlers read: an outbox event of `queue`. */
export interface PaymentEnvelope<P> {
  id: string;
  name: string;
  tenant_id: string | null;
  occurred_at: string;
  payload: P;
}

interface Money {
  currency: string;
  minor: string;
}

interface SettledPayload {
  paymentId: string;
  amount: Money;
  subject: { type: 'user' | 'org'; id: string };
  duplicate: boolean;
  trial: boolean;
}

interface RefundedPayload {
  paymentId: string;
  full: boolean;
}

interface DisputedPayload {
  paymentId: string;
  state: 'open' | 'won' | 'lost';
}

function tenantOf(env: PaymentEnvelope<unknown>): string {
  if (env.tenant_id !== null) return env.tenant_id;
  throw new LaunchwrightError('partners.ledger.tenant', `Event ${env.name} ${env.id} has no tenant.`, { context: { event: env.name, id: env.id } });
}

/** The share payment of a settled event, or null for an organisation, a duplicate, a trial or a zero amount. */
export function settledPayment(env: PaymentEnvelope<SettledPayload>): SharePayment | null {
  const p = env.payload;
  if (p.subject.type !== 'user' || p.duplicate || p.trial) return null;
  const minor = BigInt(p.amount.minor);
  if (minor <= 0n) return null;
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new LaunchwrightError('partners.ledger.amount', `Payment ${p.paymentId} has ${p.amount.minor} minor units, above the safe integer range.`, { context: { paymentId: p.paymentId } });
  }
  return { tenantId: tenantOf(env), paymentId: p.paymentId, userId: p.subject.id, netMinor: Number(minor), currency: p.amount.currency, settledAt: new Date(env.occurred_at) };
}

/** The outbox handlers of the ledger, by event name. The app adds each one with `outbox.on(name, handler)`. */
export function paymentHandlers(ledger: () => LedgerService): Record<string, (env: PaymentEnvelope<never>) => Promise<void>> {
  return {
    'payments.settled': async (env: PaymentEnvelope<SettledPayload>) => {
      const payment = settledPayment(env);
      if (payment !== null) await ledger().earnShare(payment);
    },
    'payments.refunded': async (env: PaymentEnvelope<RefundedPayload>) => {
      if (env.payload.full) await ledger().refundShare(tenantOf(env), env.payload.paymentId, new Date(env.occurred_at));
    },
    'payments.disputed': async (env: PaymentEnvelope<DisputedPayload>) => {
      if (env.payload.state === 'lost') await ledger().refundShare(tenantOf(env), env.payload.paymentId, new Date(env.occurred_at));
    },
  };
}

/** The fact hook of CPA: a goal fact of a user writes the CPA line of the goal, in the transaction of the fact. */
export function cpaHook(ledger: () => LedgerService): FactHook {
  return {
    name: 'partners.ledger.cpa',
    async recorded(tx, fact) {
      const goalNumber = goalNumberOf(fact.kind);
      if (goalNumber === null || fact.userId === null) return;
      await ledger().earnGoal({ tenantId: fact.tenantId, partnerId: fact.partnerId, goalNumber, userId: fact.userId, at: fact.createdAt }, { tx });
    },
  };
}

/** What one run of the ledger job wrote. */
export interface LedgerRun {
  share: number;
  refund: number;
}

/**
 * One run of the ledger job: the share and refund lines of the payments of the last
 * `lookbackMs`. A line that exists is skipped by its unique key.
 */
export async function runLedger(db: Db, ledger: LedgerService, feed: PaymentFeed, opts: { clock?: Clock; lookbackMs?: number } = {}): Promise<LedgerRun> {
  const to = (opts.clock ?? systemClock).date();
  const from = new Date(to.getTime() - (opts.lookbackMs ?? LEDGER_LOOKBACK_MS));
  const run: LedgerRun = { share: 0, refund: 0 };
  for (const payment of await feed.settled(db, from, to)) if ((await ledger.earnShare(payment)) !== null) run.share += 1;
  for (const r of await feed.refunded(db, from, to)) if ((await ledger.refundShare(r.tenantId, r.paymentId, r.at)) !== null) run.refund += 1;
  return run;
}
