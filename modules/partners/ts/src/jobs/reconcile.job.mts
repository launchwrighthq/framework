// The reconcile task of deliveries: every 60 s under its leader lock, it writes the paid facts that
// a lost payment event missed, which fans out their deliveries, and queues each due delivery whose
// job is lost. Each write goes through a unique key or a one-statement stamp, so a second run or
// a second replica writes nothing twice.
import type { Db } from '@launchwrighthq/db';
import type { Clock } from '@launchwrighthq/kernel';
import type { DeliveryService } from '../services/deliveries.mts';
import type { FactHooks } from '../services/facts-hooks.mts';
import type { PaymentFeed } from '../services/ledger-job.mts';

/** The name of the task and of its leader lock. */
export const RECONCILE_TASK = 'partners.deliveries.reconcile';
export const RECONCILE_EVERY_MS = 60_000;
/** How far back the task reads payments. */
export const RECONCILE_LOOKBACK_MS = 2 * 86_400_000;

export interface ReconcileDeps {
  db: Db;
  deliveries: DeliveryService;
  hooks: FactHooks;
  /** The payments of the app. Without it, no paid fact is recovered. */
  feed: PaymentFeed | null;
  clock: Clock;
}

/** Writes the paid facts of the settled payments in the window. A fact that stands writes nothing. Gives the payments read. */
export async function recoverPaidFacts(deps: ReconcileDeps, lookbackMs = RECONCILE_LOOKBACK_MS): Promise<number> {
  if (deps.feed === null) return 0;
  const to = deps.clock.date();
  const paid = await deps.feed.settled(deps.db, new Date(to.getTime() - lookbackMs), to);
  for (const p of paid) {
    await deps.hooks.paid(
      p.tenantId,
      {
        paymentId: p.paymentId,
        orderId: '',
        driver: '',
        amount: { currency: p.currency, minor: String(p.netMinor) },
        subject: { type: 'user', id: p.userId },
        mode: '',
        duplicate: false,
        renewal: false,
        trial: false,
      },
      p.settledAt,
    );
  }
  return paid.length;
}

/** One run of the task: the paid facts, then the due deliveries. */
export async function runReconcile(deps: ReconcileDeps): Promise<{ payments: number; requeued: number }> {
  const payments = await recoverPaidFacts(deps);
  const requeued = await deps.deliveries.requeue();
  return { payments, requeued };
}
