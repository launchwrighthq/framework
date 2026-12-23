import type { HandlerArgs } from '@launchwrighthq/http';
import { safeEqual, z } from '@launchwrighthq/kernel';
import { and, eq } from 'drizzle-orm';
import { key } from '../config.mts';
import { storefrontProductSchema } from '../drivers/storefront-product/contract.mts';
import { relayCheckouts as checkouts } from '../schema.mts';
import { cancel, readState, reference, refund } from '../services/after-sale.mts';
import { registerOffers } from '../services/catalogue.mts';
import { checkoutRequest, link, prepare, reserve } from '../services/checkout.mts';
import { refuse, requireItem, type Runtime } from '../services/common.mts';

const text = z.string().min(1).max(256);
const registration = z.strictObject({ consumer: key, product: storefrontProductSchema, expected: text.optional() });
const cancellation = z.strictObject({ consumer: key, paymentId: text, subscriptionId: text });
const refundRequest = z.strictObject({
  consumer: key,
  paymentId: text,
  chargeId: text,
  amount: z.strictObject({
    minor: z.string().regex(/^[1-9][0-9]{0,18}$/),
    currency: z.string().length(3),
  }),
  reason: text,
  requestId: text,
});
export type ServerAction = 'register' | 'intents' | 'checkouts' | 'read' | 'refunds' | 'cancel';

export async function server(rt: Runtime, action: ServerAction, { ctx, body }: HandlerArgs) {
  const token = ctx.req.headers.get('authorization') ?? '';
  const [consumer, cfg] = requireItem(
    Object.entries(rt.cfg.consumers).find(([, c]) => safeEqual(token, 'Bearer ' + (action === 'register' ? c.planToken : c.token))),
    'unauthorized',
    401,
  );
  const own = async (id: string) => {
    const row = requireItem(
      (
        await rt.db
          .select()
          .from(checkouts)
          .where(and(eq(checkouts.tenantId, cfg.tenantId), eq(checkouts.id, z.uuid().parse(id))))
      )[0],
    );
    if (row.consumer !== consumer || row.tenantId !== cfg.tenantId) refuse('not_found', 404);
    return row;
  };
  if (action === 'read') return readState(rt, await own(requireItem(ctx.params.id)));
  if (z.object({ consumer: key }).parse(body).consumer !== consumer) refuse('denied', 403);
  if (action === 'register') {
    const { product, expected } = registration.parse(body);
    if (!cfg.products.includes(product.key)) refuse('denied', 403);
    const report = await registerOffers(rt, { consumer, product, ...(expected ? { expected } : {}) });
    return { ...report, version: rt.cfg.policy.version };
  }
  if (action === 'intents' || action === 'checkouts') {
    const input = checkoutRequest.parse(body);
    if (!cfg.products.includes(input.product) || !cfg.returnUrls.includes(input.returnUrl)) refuse('denied', 403);
    if (action === 'checkouts' && !input.paymentId) refuse('payment_required', 400);
    const row = await prepare(rt, input);
    if (action === 'checkouts') await reserve(rt, row);
    return { checkoutId: row.id, reviewUrl: link(rt, row, 'review'), action: link(rt, row, 'checkout'), expires: row.expires };
  }
  const actor = { userId: consumer, tenantId: cfg.tenantId, via: 'api-key' as const };
  if (action === 'cancel') {
    const req = cancellation.parse(body);
    const row = await own((await reference(rt, req.subscriptionId, 'subscription')).checkoutId);
    if (row.externalId !== req.paymentId) refuse('not_found', 404);
    return cancel(rt, row, req.subscriptionId, actor);
  }
  if (!cfg.refunds) refuse('denied', 403);
  const req = refundRequest.parse(body);
  const charge = await reference(rt, req.chargeId, 'charge');
  const row = await own(charge.checkoutId);
  if (row.externalId !== req.paymentId) refuse('not_found', 404);
  const payments = await rt.payments.paymentsOf(row.tenantId, requireItem(row.orderId));
  const payment = requireItem(payments.find((p) => p.chargeRef === charge.native && p.currency === req.amount.currency));
  return refund(rt, row, payment, BigInt(req.amount.minor), req.requestId, req.reason, actor);
}
