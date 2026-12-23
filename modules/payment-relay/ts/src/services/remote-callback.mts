import { z } from '@launchwrighthq/kernel';
import { invalidWebhook, money, parseJsonBody, type PaymentEvent, signatureError, type WebhookHeaders } from '@launchwrighthq/payments';
import { lwSignature } from '@launchwrighthq/webhooks';

const id = z.string().min(1).max(128);
const amount = z.strictObject({
  minor: z.string().regex(/^[1-9][0-9]{0,18}$/), currency: z.string().regex(/^[A-Z]{3}$/),
}).transform(value => money(value.currency, BigInt(value.minor)));
const period = z.iso.datetime().nullish().transform(value => value ? new Date(value) : undefined);
const paid = z.strictObject({
  kind: z.enum(['settled', 'renewed']), chargeId: id, paid: amount, subscriptionId: id.nullish(), paidThrough: period,
  net: z.strictObject({ minor: z.string().regex(/^-?[0-9]+$/), currency: z.string().regex(/^[A-Z]{3}$/) }).nullish(),
});
const effect = z.discriminatedUnion('kind', [
  paid,
  z.strictObject({ kind: z.literal('refunded'), chargeId: id, refundId: id, amount, full: z.boolean() }),
  z.strictObject({ kind: z.literal('refund_failed'), chargeId: id, refundId: id, amount }),
  z.strictObject({ kind: z.literal('disputed'), chargeId: id, disputeId: id, state: z.enum(['open', 'lost', 'won']) }),
  z.strictObject({ kind: z.literal('failed'), final: z.literal(true) }),
  z.strictObject({
    kind: z.enum(['subscription_updated', 'canceled']), subscriptionId: id, paidThrough: period,
    state: z.enum(['active', 'trialing', 'past_due', 'canceled']),
  }),
]);
const envelope = z.strictObject({
  id, type: z.literal('payment-relay.effect'),
  data: z.strictObject({
    version: z.literal(1), eventId: id, consumer: id, environment: z.enum(['sandbox', 'production']),
    checkoutId: id, paymentId: id, occurredAt: z.iso.datetime(), effect,
  }),
});
const driver = 'payment-relay';

export function remoteCallback(
  cfg: { consumer: string; environment: string; webhookSecret: string },
  raw: Uint8Array, headers: WebhookHeaders, now: number,
): PaymentEvent {
  const check = lwSignature(cfg.webhookSecret).verify({ body: raw, headers: new Headers(headers), nowSec: Math.floor(now / 1000) });
  if (!check.ok) throw signatureError(driver, check.reason);
  const body = parseJsonBody(driver, raw);
  const parsed = envelope.safeParse(body);
  if (!parsed.success) throw invalidWebhook(driver, 'invalid callback envelope');
  const { id, data } = parsed.data;
  if (check.id !== id || data.eventId !== id || data.consumer !== cfg.consumer || data.environment !== cfg.environment) {
    throw signatureError(driver, 'wrong delivery or owner');
  }
  const base = { eventId: id, providerRef: data.checkoutId, paymentId: data.paymentId, occurredAt: new Date(data.occurredAt), raw: body };
  const e = data.effect;
  switch (e.kind) {
    case 'settled':
    case 'renewed': {
      if ((e.kind === 'renewed' || e.paidThrough) && !e.subscriptionId) throw invalidWebhook(driver, 'missing subscription');
      const subscription = e.subscriptionId ? { ref: e.subscriptionId, state: 'active' as const, ...(e.paidThrough ? { periodEnd: e.paidThrough } : {}) } : undefined;
      return { ...base, status: 'succeeded', chargeRef: e.chargeId, amount: e.paid, subscription, renewal: e.kind === 'renewed' };
    }
    case 'refunded':
    case 'refund_failed':
      return { ...base, status: e.kind, chargeRef: e.chargeId, refund: { ref: e.refundId, amount: e.amount } };
    case 'disputed':
      return { ...base, status: 'disputed', chargeRef: e.chargeId, dispute: { ref: e.disputeId, state: e.state } };
    case 'failed':
      return { ...base, status: 'failed' };
    case 'subscription_updated':
    case 'canceled':
      if (e.kind === 'canceled' && e.state !== 'canceled') throw invalidWebhook(driver, 'inconsistent cancellation');
      return { ...base, subscription: { ref: e.subscriptionId, state: e.state, ...(e.paidThrough ? { periodEnd: e.paidThrough } : {}) } };
  }
}
