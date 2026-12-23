// The reconcile part of `PaymentService`: polls the payments of `needsPolling` drivers, expires the
// stale ones and the stale orders. Job `payments.reconcile` runs it under a leader lock.
import { tenantScope } from '@launchwrighthq/db';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { and, asc, desc, eq, gt, inArray, isNotNull, lte, notInArray, sql } from 'drizzle-orm';
import type { PaymentDriver } from '../drivers/payment/contract.mts';
import { orders, type PaymentRow, payments } from '../schema.mts';
import type { PaymentEvents } from './payment-events.mts';
import type { PaymentLookups } from './payment-lookups.mts';
import type { ReconcileSummary } from './payment-types.mts';
import type { PaymentState } from './transition.mts';

const OPEN: PaymentState[] = ['pending', 'confirming'];
const CLOSED: PaymentState[] = ['failed', 'expired'];

export class PaymentReconcile {
  constructor(
    private readonly base: PaymentLookups,
    private readonly events: PaymentEvents,
  ) {}

  /**
   * One pass. For each `needsPolling` driver it reads `fetchStatus` of each open payment younger
   * than `reconcile.maxAgeMs`. For a driver that also has `depositAddress`, it reads the `failed`
   * and `expired` payments changed within `reconcile.lateFillMaxAgeMs` too, in a batch of their
   * own, least recently checked first: the address still takes money, and a webhook can be lost.
   * It then expires the older open payments (`confirming` too for a deposit address) and the
   * orders still pending after `orderTtlMs`.
   */
  async reconcile(now: Date): Promise<ReconcileSummary> {
    const summary: ReconcileSummary = { checked: 0, changed: 0, errors: 0, expiredPayments: 0, expiredOrders: 0 };
    const { reconcile } = this.base.cfg;
    const since = new Date(now.getTime() - reconcile.maxAgeMs);
    const lateSince = new Date(now.getTime() - (reconcile.lateFillMaxAgeMs ?? reconcile.maxAgeMs));
    for (const name of this.base.deps.drivers.configured()) {
      if (this.base.relays.has(name)) continue;
      const driver = this.base.deps.drivers.driver(name);
      if (!driver.supports('needsPolling')) continue;
      const deposit = driver.supports('depositAddress');
      const open = await this.openRows(name, since, reconcile.batch);
      const closed = deposit ? await this.closedRows(name, lateSince, reconcile.batch) : [];
      for (const row of [...open, ...closed]) await this.poll(name, driver, row, now, summary);
      const staleStates: PaymentState[] = deposit ? ['created', 'pending', 'confirming'] : ['created', 'pending'];
      const stale = await this.base.deps.db
        .select()
        .from(payments)
        .where(and(eq(payments.driver, name), inArray(payments.state, staleStates), lte(payments.createdAt, since)))
        .limit(reconcile.batch);
      for (const row of stale) summary.expiredPayments += (await this.base.expire('payment', row, staleStates)) ? 1 : 0;
    }
    const orderCutoff = new Date(now.getTime() - this.base.cfg.orderTtlMs);
    const pending = await this.base.deps.db
      .select()
      .from(orders)
      .where(and(eq(orders.state, 'pending'), lte(orders.createdAt, orderCutoff), notInArray(orders.driver, [...this.base.relays.keys()])))
      .limit(reconcile.batch);
    for (const row of pending) summary.expiredOrders += (await this.base.expire('order', row, ['pending'])) ? 1 : 0;
    return summary;
  }

  /** The open payments with a provider ref created after `since`, oldest first. */
  private openRows(name: string, since: Date, limit: number): Promise<PaymentRow[]> {
    return this.base.deps.db
      .select()
      .from(payments)
      .where(and(eq(payments.driver, name), inArray(payments.state, OPEN), isNotNull(payments.providerRef), gt(payments.createdAt, since)))
      .orderBy(asc(payments.createdAt))
      .limit(limit);
  }

  /** The closed payments with a provider ref changed after `since`: never checked first, then least recently checked, newest first. */
  private closedRows(name: string, since: Date, limit: number): Promise<PaymentRow[]> {
    return this.base.deps.db
      .select()
      .from(payments)
      .where(and(eq(payments.driver, name), inArray(payments.state, CLOSED), isNotNull(payments.providerRef), gt(payments.updatedAt, since)))
      .orderBy(sql`${payments.checkedAt} asc nulls first`, desc(payments.createdAt))
      .limit(limit);
  }

  /** Marks the row checked, then reads its status and applies it. A failed read is logged and counted. */
  private async poll(name: string, driver: PaymentDriver, row: PaymentRow, now: Date, summary: ReconcileSummary): Promise<void> {
    summary.checked += 1;
    try {
      // `updated_at` keeps its value: the closed window counts from the last change of the payment, not from the last check.
      await this.base.deps.db
        .update(payments)
        .set({ checkedAt: now, updatedAt: sql`${payments.updatedAt}` })
        .where(and(tenantScope(row.tenantId).of(payments), eq(payments.id, row.id)));
      await this.base.checkDirect(name);
      const outcome = await this.events.apply(name, await driver.fetchStatus(row.providerRef as string, { chargeRef: row.chargeRef, seller: row.seller }));
      if (outcome === 'settled' || outcome === 'updated' || outcome === 'refunded') summary.changed += 1;
    } catch (error) {
      summary.errors += 1;
      this.base.deps.log?.warn('payments.reconcile.failed', {
        driver: name,
        paymentId: row.id,
        code: error instanceof LaunchwrightError ? error.code : 'error',
        error: messageOf(error),
      });
    }
  }
}
