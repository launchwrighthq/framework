// The reconcile task of deliveries: every 60 s under its leader lock, it queues each due delivery
// whose job is lost, then writes the paid and refunded facts that a lost payment event missed, which
// fans out their deliveries. Each write goes through a unique key or a one-statement stamp, so a
// second run or a second replica writes nothing twice.
import type { Clock } from '@launchwrighthq/kernel';
import type { DeliveryService } from '../services/deliveries.mts';
import type { FactHooks } from '../services/facts-hooks.mts';
import { type PaymentFeed, recoverMissing, runParts } from '../services/ledger-feed.mts';

/** The name of the task and of its leader lock. */
export const RECONCILE_TASK = 'partners.deliveries.reconcile';
export const RECONCILE_EVERY_MS = 60_000;
/** How far back the task reads payments. */
export const RECONCILE_LOOKBACK_MS = 2 * 86_400_000;

export interface ReconcileDeps {
  deliveries: Pick<DeliveryService, 'requeue'>;
  hooks: Pick<FactHooks, 'recover'>;
  /** The payments that miss a fact. Without it, no payment fact is recovered. */
  feed: PaymentFeed | null;
  clock: Clock;
}

/** Writes the facts of the payments that changed in the window and miss one. Gives the count of those payments. */
export async function recoverPaymentFacts(deps: Pick<ReconcileDeps, 'feed' | 'hooks' | 'clock'>, lookbackMs = RECONCILE_LOOKBACK_MS): Promise<number> {
  if (deps.feed === null) return 0;
  const now = deps.clock.date().getTime();
  // `to` takes the changes of this millisecond too.
  return recoverMissing(deps.feed, { of: 'facts', from: new Date(now - lookbackMs), to: new Date(now + 1) }, (p) => deps.hooks.recover(p));
}

/** One run of the task: the due deliveries, then the payment facts. A failure of one part does not stop the other; the run then throws it. */
export async function runReconcile(deps: ReconcileDeps): Promise<{ payments: number; requeued: number }> {
  const [requeued = 0, payments = 0] = await runParts(
    () => deps.deliveries.requeue(),
    () => recoverPaymentFacts(deps),
  );
  return { payments, requeued };
}
