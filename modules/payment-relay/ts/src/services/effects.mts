import type { Db } from '@launchwrighthq/db';
import { money, moneyJson, orders, payments, writeClaims } from '@launchwrighthq/payments';
import { and, eq } from 'drizzle-orm';
import type { RelayEvent } from '../drivers/storefront-payment/contract.mts';
import { relayOperations, relayReferences as refs, relayCheckouts as checkouts, relayDeliveries as deliveries, type RelayCheckout } from '../schema.mts';
import { locked } from './checkout.mts';
import { digest, refuse, requireItem, type Runtime } from './common.mts';

export function alias(connection: string, kind: string, ref: string) {
  return digest(connection, kind, ref);
}
async function owner(tx: Db, connection: string, event: RelayEvent, tenantId: string) {
  const found = new Set<string>();
  if (event.checkoutId) found.add(event.checkoutId);
  if (event.providerRef) {
    const [p] = await tx
      .select()
      .from(checkouts)
      .where(and(eq(checkouts.tenantId, tenantId), eq(checkouts.connection, connection), eq(checkouts.providerRef, event.providerRef)));
    if (p) found.add(p.id);
  }
  for (const [kind, ref] of [
    ['charge', event.chargeRef],
    ['subscription', event.subscription?.ref],
  ] as const) {
    if (!ref) continue;
    const [link] = await tx
      .select()
      .from(refs)
      .where(eq(refs.id, alias(connection, kind, ref)));
    if (link) found.add(link.checkoutId);
  }
  if (found.size > 1) refuse('identity_conflict');
  const id = requireItem([...found][0], 'waiting', 503);
  const row = await locked(tx, id, tenantId);
  if (
    row.connection !== connection ||
    (event.orderId && row.orderId !== event.orderId) ||
    (event.providerRef && row.providerRef && row.providerRef !== event.providerRef) ||
    (event.planRef && row.planRef !== event.planRef)
  )
    refuse('identity_conflict');
  if (!row.providerRef || !row.paymentId) refuse('waiting', 503);
  return row;
}
async function attach(tx: Db, row: RelayCheckout, kind: string, native: string, event: RelayEvent) {
  const id = alias(row.connection, kind, native);
  await tx
    .insert(refs)
    .values({ id, checkoutId: row.id, kind, native, at: event.occurredAt, total: event.amount?.minor.toString() ?? null, gross: event.gross?.minor.toString() ?? null })
    .onConflictDoNothing();
  const link = requireItem((await tx.select().from(refs).where(eq(refs.id, id)).for('update'))[0]);
  if (link.checkoutId !== row.id) refuse('identity_conflict');
  return link;
}
async function reversal(tx: Db, row: RelayCheckout, e: RelayEvent) {
  const chargeId = alias(row.connection, 'charge', requireItem(e.chargeRef, 'charge', 409));
  const [charge] = await tx.select().from(refs).where(eq(refs.id, chargeId)).for('update');
  if (!charge) refuse('waiting', 503);
  if (charge.checkoutId !== row.id) refuse('identity_conflict');
  if (e.dispute) {
    const dispute = await attach(tx, row, 'dispute', e.dispute.ref, e);
    return { kind: 'disputed', chargeId, disputeId: dispute.id, state: e.dispute.state };
  }
  const refund = requireItem(e.refund, 'refund', 409);
  const amount = refund.amount.minor;
  const total = BigInt(requireItem(charge.total)),
    gross = BigInt(charge.gross ?? total);
  const after = BigInt(charge.refunded) + amount;
  if (amount <= 0n || after > gross || refund.amount.currency !== row.plan.currency) refuse('refund_mismatch');
  if (gross !== total && after !== gross) refuse('tax_review');
  const saved = await attach(tx, row, 'refund', refund.ref, e);
  if (gross !== total) e.refund = { ref: refund.ref, amount: money(row.plan.currency, total) };
  if (e.status === 'refund_failed') {
    const [claim] = await tx.select({ operationId: writeClaims.operationId }).from(writeClaims)
      .innerJoin(payments, eq(payments.id, writeClaims.paymentId))
      .where(and(eq(payments.tenantId, row.tenantId), eq(payments.orderId, requireItem(row.orderId)), eq(payments.chargeRef, charge.native),
        eq(writeClaims.reference, refund.ref), eq(writeClaims.kind, 'refund'), eq(writeClaims.amount, requireItem(e.refund).amount.minor)));
    if (claim) await tx.update(relayOperations).set({ state: 'failed' }).where(eq(relayOperations.id, claim.operationId));
    return { kind: 'refund_failed', chargeId, refundId: saved.id, amount: moneyJson(requireItem(e.refund).amount) };
  }
  await tx.update(refs).set({ refunded: after.toString() }).where(eq(refs.id, charge.id));
  return { kind: 'refunded', chargeId, refundId: saved.id, amount: moneyJson(requireItem(e.refund).amount), full: after === gross };
}
function verifyAmount(row: RelayCheckout, e: RelayEvent) {
  const amount = requireItem(e.amount, 'amount_missing', 409);
  if (amount.currency !== row.plan.currency || amount.minor !== BigInt(row.plan.minor) || e.trial) refuse('amount_mismatch');
  for (const m of [e.net, e.gross, e.tax]) if (m && m.currency !== amount.currency) refuse('currency');
  if ((e.tax && (!e.gross || e.tax.minor < 0n)) || (e.gross && e.gross.minor !== amount.minor + (e.tax?.minor ?? 0n))) refuse('tax_review');
  return moneyJson(amount);
}
async function normalize(tx: Db, row: RelayCheckout, e: RelayEvent) {
  if (e.dispute || e.refund) return reversal(tx, row, e);
  if (e.status === 'failed' || e.status === 'expired') return row.state === 'pending' ? { kind: 'failed', final: true } : null;
  const recurring = row.plan.billing.kind === 'recurring';
  if (!recurring) delete e.subscription;
  if (e.renewal && !recurring) refuse('extra_charge');
  const paid = e.status === 'succeeded';
  if (!paid && !e.subscription) return null;
  if ((e.renewal || !paid) && row.state !== 'paid') refuse('waiting', 503);
  const sub = e.subscription;
  if (recurring && !sub) refuse('waiting', 503);
  if (sub?.planRef && sub.planRef !== row.planRef) refuse('plan');
  if (sub) {
    const prior = await tx
      .select()
      .from(refs)
      .where(and(eq(refs.checkoutId, row.id), eq(refs.kind, 'subscription')));
    if (prior.some((p) => p.native !== sub.ref)) refuse('subscription_conflict');
    const link = await attach(tx, row, 'subscription', sub.ref, e);
    if (!paid && link.at > e.occurredAt) return null;
    if (link.at < e.occurredAt) await tx.update(refs).set({ at: e.occurredAt }).where(eq(refs.id, link.id));
  }
  const period = sub?.periodEnd;
  if (recurring && paid && !period && row.plan.billing.kind === 'recurring' && row.plan.billing.unit !== 'day') refuse('period_missing');
  const subscriptionId = sub ? alias(row.connection, 'subscription', sub.ref) : null;
  const paidThrough = period?.toISOString() ?? null;
  if (!paid) return { kind: sub?.state === 'canceled' ? 'canceled' : 'subscription_updated', subscriptionId, state: sub?.state, paidThrough };
  if (!e.renewal && row.state !== 'pending' && row.state !== 'review') refuse('extra_charge');
  const amount = verifyAmount(row, e);
  const charge = await attach(tx, row, 'charge', requireItem(e.chargeRef, 'charge', 409), e);
  return { kind: e.renewal ? 'renewed' : 'settled', chargeId: charge.id, paid: amount, net: e.net ? moneyJson(e.net) : null, subscriptionId, paidThrough };
}

function effectKey(row: RelayCheckout, e: RelayEvent) {
  const identity = e.refund
    ? [e.status === 'refund_failed' ? 'refund_failed' : 'refund', e.refund.ref]
    : e.dispute
      ? ['dispute', e.dispute.ref, e.dispute.state]
      : e.status === 'succeeded'
        ? ['charge', e.chargeRef]
        : [e.status, e.subscription, e.occurredAt];
  return digest(row.connection, row.id, identity);
}
export async function applyEvidence(rt: Runtime, connection: string, event: RelayEvent) {
  if (event.installation && event.installation !== rt.cfg.installation) return 'foreign';
  if (event.hint || event.precheck) refuse('invalid_event');
  return rt.db.transaction(async (tx) => {
    const cfg = requireItem(rt.cfg.connections[connection]);
    const row = await owner(tx, connection, event, requireItem(rt.cfg.stores[cfg.store]).tenantId);
    if (cfg.store !== row.store || rt.cfg.stores[row.store]?.tenantId !== row.tenantId) refuse('identity_conflict');
    const id = effectKey(row, event);
    if ((await tx.select({ id: deliveries.id }).from(deliveries).where(eq(deliveries.id, id))).length) return 'duplicate';
    const e = { ...event, orderId: requireItem(row.orderId) };
    if (!e.refund && !e.dispute && !e.renewal) e.providerRef = requireItem(row.providerRef);
    const effect = await normalize(tx, row, e);
    if (!effect) return 'ignored';
    const outcome = await rt.payments.apply(connection, e, { tx, eventId: id });
    if (['unknown', 'stored', 'unconfirmed'].includes(outcome)) refuse('waiting', 503);
    if (!['settled', 'refunded', 'disputed', 'updated'].includes(outcome) && effect.kind !== 'failed') refuse('effect_conflict');
    let state = outcome === 'settled' ? 'paid' : effect.kind === 'failed' ? 'failed' : row.state;
    if (('full' in effect && effect.full) || e.dispute?.state === 'lost') {
      const [order] = await tx
        .select({ state: orders.state })
        .from(orders)
        .where(and(eq(orders.tenantId, row.tenantId), eq(orders.id, requireItem(row.orderId))));
      if (order?.state === 'refunded') state = 'refunded';
    }
    const period = e.subscription?.periodEnd;
    const end = period && (!row.paidThrough || row.paidThrough < period) ? period : row.paidThrough;
    await tx
      .update(checkouts)
      .set({ state, paidThrough: end, pollAt: null })
      .where(and(eq(checkouts.tenantId, row.tenantId), eq(checkouts.id, row.id)));
    const body = {
      version: 1,
      eventId: id,
      environment: rt.cfg.environment,
      consumer: row.consumer,
      paymentId: row.externalId ?? row.paymentId,
      checkoutId: row.id,
      occurredAt: e.occurredAt.toISOString(),
      effect,
    };
    const remote = row.consumer !== row.store;
    await tx
      .insert(deliveries)
      .values({ id, connection, checkoutId: row.id, consumer: row.consumer, body, state: remote ? 'pending' : 'done', due: remote ? rt.clock.date() : null });
    if (!remote) await rt.products(row.store).deliver({ checkoutId: row.id, consumer: row.consumer, eventId: id, effect }, { tx });
    return outcome;
  });
}
