// The fee of a payment at its settlement: from the event of the driver, else from the fee hook.
import { asTenant, type Db } from '@launchwrighthq/db';
import type { PaymentEvent } from '../drivers/payment/contract.mts';
import type { PaymentRow } from '../schema.mts';
import { money } from './money.mts';
import type { PaymentDeps } from './payment-types.mts';

/**
 * The fee in minor units of the payment's currency, or null when nobody names one. A fee in another
 * currency, below 0 or above the price is logged and left out: the payment then counts by its price.
 * The hook runs as the tenant of the payment.
 */
export async function feeOf(tx: Db, deps: PaymentDeps, payment: PaymentRow, event: Pick<PaymentEvent, 'fee' | 'trial'>): Promise<bigint | null> {
  if (event.trial) return null;
  const amount = money(payment.currency, payment.amount);
  const fee = event.fee ?? (await asTenant(payment.tenantId, () => deps.fee?.({ tx, driver: payment.driver, payment, amount }))) ?? null;
  if (fee === null) return null;
  if (fee.currency === payment.currency && fee.minor >= 0n && fee.minor <= payment.amount) return fee.minor;
  deps.log?.warn('payments.fee.refused', { driver: payment.driver, paymentId: payment.id, fee: fee.minor.toString(), currency: fee.currency });
  return null;
}
