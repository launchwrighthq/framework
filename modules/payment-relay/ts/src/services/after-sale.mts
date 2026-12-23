import { type Actor, LaunchwrightError } from '@launchwrighthq/kernel';
import { money, payments, writeClaims, type PaymentRow, type RelayOperations } from '@launchwrighthq/payments';
import { and, eq, desc } from 'drizzle-orm';
import { relayReferences as refs, relayCheckouts as checkouts, relayDeliveries as deliveries, type RelayCheckout } from '../schema.mts';
import { digest, requireItem, refuse, type Runtime } from './common.mts';
import { alias, applyEvidence } from './effects.mts';
import { perform, operationKey } from './operation.mts';
import { checkMerchant } from './registry.mts';

export async function readState(rt: Runtime, row: RelayCheckout) {
  const [delivery] = await rt.db.select().from(deliveries).where(eq(deliveries.checkoutId, row.id)).orderBy(desc(deliveries.createdAt)).limit(1);
  const links = await rt.db.select().from(refs).where(eq(refs.checkoutId, row.id)).orderBy(desc(refs.at));
  return {
    checkoutId: row.id,
    paymentId: row.externalId,
    state: row.state,
    createdAt: row.createdAt,
    paidThrough: row.paidThrough,
    delivery: delivery?.state ?? 'waiting',
    chargeId: links.find((r) => r.kind === 'charge')?.id ?? null,
    subscriptionId: links.find((r) => r.kind === 'subscription')?.id ?? null,
  };
}

export async function reference(rt: Runtime, id: string, kind: string) {
  return requireItem(
    (
      await rt.db
        .select()
        .from(refs)
        .where(and(eq(refs.id, id), eq(refs.kind, kind)))
    )[0],
  );
}

export async function refund(rt: Runtime, row: RelayCheckout, payment: PaymentRow, requestedAmount: bigint | undefined, requestId: string, reason: string, actor: Actor) {
  const { connection } = row;
  const chargeRef = requireItem(payment.chargeRef);
  const charge = await reference(rt, alias(connection, 'charge', chargeRef), 'charge');
  if (charge.checkoutId !== row.id || row.orderId !== payment.orderId || row.tenantId !== payment.tenantId || payment.driver !== connection) refuse('identity_conflict');
  if (!reason.trim() || (requestedAmount !== undefined && requestedAmount <= 0n)) refuse('refund_request', 400);
  const gross = BigInt(charge.gross ?? requireItem(charge.total));
  const source = digest(row.consumer, requestId);
  const operationId = operationKey(rt, connection, 'refund', source);
  const driver = (await checkMerchant(rt, connection)).payment;
  const send = requireItem(driver.refund?.bind(driver), 'unsupported', 409);
  const result = await perform(rt, {
    kind: 'refund',
    connection,
    source,
    input: [payment.id, requestedAmount ?? 'rest', reason],
    send: async (key) => {
      const amount = requestedAmount ?? payment.amount - payment.refunded;
      if (amount <= 0n) refuse('balance');
      if (gross !== payment.amount && amount !== payment.amount) refuse('tax_review');
      const requested = money(payment.currency, gross === payment.amount ? amount : gross);
      await rt.db.transaction(async (tx) => {
        const current = requireItem(
          (
            await tx
              .select()
              .from(payments)
              .where(and(eq(payments.tenantId, row.tenantId), eq(payments.id, payment.id)))
              .for('update')
          )[0],
        );
        if (!['paid', 'partially_refunded', 'succeeded'].includes(current.state) || current.amount - current.refunded < amount) refuse('balance');
        const [held] = await tx.insert(writeClaims).values({ paymentId: payment.id, kind: 'refund', operationId, amount }).onConflictDoNothing().returning();
        if (!held) refuse('write_pending');
        await rt.audit.record(
          {
            actor,
            tenantId: row.tenantId,
            action: 'payment-relay.refund',
            entity: 'payment',
            entityId: payment.id,
            before: null,
            after: { amount: amount.toString(), operationId },
            meta: { reasonDigest: digest(reason) },
          },
          { db: tx },
        );
      });
      const answer = await send({ providerRef: requireItem(row.providerRef), chargeRef, amount: requested, idempotencyKey: key }).catch(async (cause: unknown) => {
        if (cause instanceof LaunchwrightError) {
          const status = cause.context.status;
          const refused = cause.code === 'payments.provider.status' && typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 409;
          if (refused || cause.code === 'payments.refund.rejected') {
            await rt.db.delete(writeClaims).where(eq(writeClaims.operationId, operationId));
          }
        }
        throw cause;
      });
      if (answer.amount && (answer.amount.currency !== requested.currency || answer.amount.minor !== requested.minor)) refuse('refund_mismatch');
      if (answer.ref) await rt.db.update(writeClaims).set({ reference: answer.ref }).where(eq(writeClaims.operationId, operationId));
      return { status: answer.status, ref: answer.ref ?? null, minor: requested.minor.toString() };
    },
  });
  if (result.status === 'succeeded' && result.ref) {
    await applyEvidence(rt, connection, {
      checkoutId: row.id,
      raw: { operationId },
      chargeRef,
      status: 'refunded',
      occurredAt: rt.clock.date(),
      refund: { ref: result.ref, amount: money(payment.currency, BigInt(result.minor)) },
    });
  }
  return { status: result.ref ? result.status : ('pending' as const), requestId, ...(result.ref ? { refundId: alias(connection, 'refund', result.ref) } : {}) };
}

export async function cancel(rt: Runtime, row: RelayCheckout, subscriptionId: string, actor: Actor) {
  const sub = await reference(rt, subscriptionId, 'subscription');
  if (sub.checkoutId !== row.id || row.tenantId !== actor.tenantId) refuse('identity_conflict');
  const driver = (await checkMerchant(rt, row.connection)).payment;
  const send = requireItem(driver.cancelSubscription?.bind(driver), 'unsupported', 409);
  return perform(rt, {
    kind: 'cancel',
    connection: row.connection,
    source: sub.id,
    input: row.id,
    send: async () => {
      await rt.audit.record({ actor, tenantId: row.tenantId, action: 'payment-relay.cancel', entity: 'checkout', entityId: row.id, before: null, after: { subscriptionId } });
      await send(sub.native, { atPeriodEnd: true });
      return { status: 'pending', effectiveAt: row.paidThrough?.toISOString() ?? null };
    },
  });
}

export function relayOperations(rt: Runtime, connection: string): RelayOperations {
  async function find(tenantId: string, orderId: string) {
    const [row] = await rt.db
      .select()
      .from(checkouts)
      .where(and(eq(checkouts.tenantId, tenantId), eq(checkouts.orderId, orderId), eq(checkouts.connection, connection)));
    return row;
  }
  return {
    async detail(tenantId, orderId) {
      const row = await find(tenantId, orderId);
      return row ? { store: row.store, delivery: (await readState(rt, row)).delivery } : undefined;
    },
    async refund(actor, id, amount, reason, requestKey) {
      const p = requireItem(await rt.payments.getPayment(actor.tenantId, id));
      const row = requireItem(await find(actor.tenantId, p.orderId));
      const requestId = requestKey ?? digest(id, amount ?? 'rest', reason);
      const { status } = await refund(rt, row, p, amount === undefined ? undefined : BigInt(amount), requestId, reason ?? 'operator', actor);
      return { status, payment: requireItem(await rt.payments.getPayment(actor.tenantId, id)) };
    },
    async cancel(actor, orderId, { atPeriodEnd }) {
      if (!atPeriodEnd) refuse('period_end_only');
      const row = requireItem(await find(actor.tenantId, orderId));
      const { subscriptionId } = await readState(rt, row);
      await cancel(rt, row, requireItem(subscriptionId), actor);
    },
  };
}
