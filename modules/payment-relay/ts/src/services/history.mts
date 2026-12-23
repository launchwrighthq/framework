import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { relayOperations, relayBindings, type RelayCheckout } from '../schema.mts';
import { checkoutInput, locked } from './checkout.mts';
import { digest, refuse, requireItem, type Runtime } from './common.mts';
import { operationKey } from './operation.mts';
import { checkMerchant } from './registry.mts';

// Restore a missing operation from a saved checkout without opening another provider session.
export async function restoreOperation(rt: Runtime, row: RelayCheckout, candidate: string, requestKey: string, expected?: string) {
  const { connection, tenantId } = row;
  const payment = requireItem(await rt.payments.getPayment(tenantId, requireItem(row.paymentId)));
  const order = requireItem(await rt.payments.getOrder(tenantId, requireItem(row.orderId)));
  const [binding] = await rt.db
    .select()
    .from(relayBindings)
    .where(and(eq(relayBindings.id, row.bindingId), eq(relayBindings.connection, connection)));
  const subject = row.consumer === row.store ? row.buyer : 'consumer:' + digest(row.consumer, row.buyer);
  if (
    !binding ||
    binding.consumer !== row.consumer ||
    binding.binding.planRef !== row.planRef ||
    order.planRef !== row.planRef ||
    order.driver !== connection ||
    payment.driver !== connection ||
    payment.orderId !== order.id ||
    order.subjectId !== subject ||
    order.currency !== row.plan.currency ||
    payment.currency !== order.currency ||
    payment.amount !== order.amount ||
    order.amount !== BigInt(row.plan.minor) ||
    (payment.providerRef && payment.providerRef !== candidate) ||
    (row.providerRef && row.providerRef !== candidate)
  )
    refuse('identity_conflict');
  const driver = await checkMerchant(rt, connection, 'preview');
  const result = await driver.lookupOperation(checkoutInput(rt, row, requestKey), candidate, row.plan.billing);
  if (!result || result.providerRef !== candidate || !result.url.startsWith('https://')) refuse('evidence');
  const id = operationKey(rt, connection, 'checkout', row.id);
  const preview = digest(id, requestKey, candidate, row.digest, row.providerRef);
  if (expected) {
    if (expected !== preview) refuse('preview_changed');
    await checkMerchant(rt, connection);
    await rt.db.transaction(async (tx) => {
      const current = await locked(tx, row.id, tenantId);
      if (current.providerRef !== row.providerRef || current.paymentId !== row.paymentId || current.bindingId !== row.bindingId) refuse('preview_changed');
      const [saved] = await tx
        .insert(relayOperations)
        .values({
          id,
          connection,
          kind: 'checkout',
          source: row.id,
          digest: digest([row.id, row.digest, row.planRef]),
          state: 'done',
          claim: randomUUID(),
          lease: rt.clock.date(),
          result: { ...result, requestKey },
        })
        .onConflictDoNothing()
        .returning({ id: relayOperations.id });
      if (!saved) refuse('preview_changed');
    });
  }
  return { preview, id: row.id, connection, matched: true };
}
