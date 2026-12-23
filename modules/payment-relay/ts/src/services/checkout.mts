import type { Db } from '@launchwrighthq/db';
import { safeEqual, z } from '@launchwrighthq/kernel';
import { hmacHex } from '@launchwrighthq/kernel/crypto';
import { type CheckoutInput, money } from '@launchwrighthq/payments';
import { and, eq } from 'drizzle-orm';
import { key } from '../config.mts';
import { storefrontPlanSchema } from '../drivers/storefront-product/contract.mts';
import { relayBindings, relayCheckouts as checkouts, type RelayCheckout } from '../schema.mts';
import { bound } from './catalogue.mts';
import { digest, origin, refuse, requireItem, type Runtime } from './common.mts';
import { perform, planOperation } from './operation.mts';
import { checkMerchant, pinConsumer, policy, type Selection, selectRoute } from './registry.mts';

export const checkoutRequest = z.strictObject({
  consumer: key,
  product: key,
  plan: storefrontPlanSchema,
  method: key.default('card'),
  buyer: z.string().min(1).max(128),
  attempt: z.string().min(1).max(128),
  paymentId: z.string().min(1).max(128).optional(),
  returnUrl: z.url(),
});
export type RelayRequest = z.infer<typeof checkoutRequest>;

function signature(rt: Runtime, row: RelayCheckout, purpose: string, secret: string) {
  return hmacHex(
    secret,
    digest(
      rt.cfg.installation,
      rt.cfg.environment,
      purpose,
      row.id,
      row.digest,
      row.connection,
      row.store,
      row.origin,
      row.bindingId,
      row.version,
      row.returnUrl,
      row.buyer,
      row.planRef,
      +row.expires,
    ),
  );
}
export function link(rt: Runtime, row: RelayCheckout, purpose: 'checkout' | 'return' | 'status' | 'review') {
  const store = requireItem(rt.cfg.stores[row.store]);
  return row.origin + '/' + purpose + '/' + row.id + '.' + signature(rt, row, purpose, store.linkSecret);
}
export async function access(rt: Runtime, store: string, token: string, purpose: string) {
  const [id, sig, ...extra] = token.split('.');
  if (extra.length || !sig || !id || !z.uuid().safeParse(id).success) refuse('link', 404);
  const s = requireItem(rt.cfg.stores[store]);
  const row = requireItem(
    (
      await rt.db
        .select()
        .from(checkouts)
        .where(and(eq(checkouts.tenantId, s.tenantId), eq(checkouts.id, id)))
    )[0],
  );
  if (row.store !== store || row.tenantId !== s.tenantId || row.origin !== origin(s.host)) refuse('link', 404);
  const now = rt.clock.now();
  const keys = [s.linkSecret];
  if (s.previous && Date.parse(s.previous.expires) > now) keys.push(s.previous.secret);
  if (!keys.some((k) => safeEqual(signature(rt, row, purpose, k), sig))) refuse('link', 404);
  const expires = purpose === 'checkout' || purpose === 'review' ? +row.expires : +row.createdAt + 86_400_000;
  if (now >= expires) refuse('expired', 410);
  return row;
}
export async function prepare(rt: Runtime, input: RelayRequest, scope: Selection = {}) {
  const r = checkoutRequest.parse(input);
  const client = rt.cfg.consumers[r.consumer];
  const tenantId = requireItem(client?.tenantId ?? rt.cfg.stores[r.consumer]?.tenantId);
  if (client && !r.paymentId) refuse('payment_required', 400);
  if (client && !client.products.includes(r.product)) refuse('denied', 403);
  const attempt = digest(tenantId, r.consumer, r.paymentId ? ['payment', r.paymentId] : ['intent', r.buyer, r.attempt]);
  const fingerprint = digest(r, scope);
  const prior = (
    await rt.db
      .select()
      .from(checkouts)
      .where(and(eq(checkouts.tenantId, tenantId), eq(checkouts.attempt, attempt)))
  )[0];
  if (prior) {
    if (!safeEqual(prior.digest, fingerprint)) refuse('attempt_conflict');
    return prior;
  }
  const route = selectRoute(rt.cfg, { consumer: r.consumer, product: r.product, plan: r.plan.key, billing: r.plan.billing, method: r.method, currency: r.plan.currency }, scope);
  const s = requireItem(rt.cfg.stores[route.store]);
  if (tenantId !== s.tenantId) refuse('denied', 403);
  const binding = await bound(rt, route.connection, r.consumer, r.product, r.plan);
  const { product, plan } = await rt
    .products(route.store)
    .quote({
      consumer: r.consumer,
      product: r.product,
      plan: r.plan.key,
      registered: [binding.product],
      buyer: r.buyer,
      tenantId,
      returnUrl: r.returnUrl,
      attempt,
      consent: { phase: 'review', terms: r.plan },
    });
  if (product.key !== r.product || !safeEqual(digest(plan), digest(r.plan)) || !safeEqual(digest(plan), digest(binding.plan))) refuse('price_changed');
  const base = origin(s.host);
  const allowed = client ? client.returnUrls : [base + (product.returnPath ?? '/')];
  if (!allowed.includes(r.returnUrl)) refuse('return', 403);
  await rt.db.transaction((tx) => policy(rt, tx, tenantId));
  if (rt.cfg.connections[route.connection]?.mode !== 'active') refuse('retired');
  const driver = await checkMerchant(rt, route.connection);
  if (r.plan.deal && client && !client.deals) refuse('denied', 403);
  const inspection = await driver.inspectOffer(
    {
      title: product.title + ' ' + plan.title,
      amount: money(plan.currency, BigInt(plan.minor)),
      billing: plan.billing,
      productKey: digest(route.store, r.consumer, product.key, plan.key),
      revision: binding.revision,
    },
    binding.binding,
  );
  if (inspection !== 'keep') refuse('binding_unverified');
  if (!driver.supports(route.method)) refuse('method');
  return rt.db.transaction(async (tx) => {
    await policy(rt, tx, tenantId);
    if (client) await pinConsumer(rt, tx, r.consumer, tenantId);
    const now = rt.clock.date();
    await tx
      .insert(checkouts)
      .values({
        tenantId,
        attempt,
        digest: fingerprint,
        buyer: r.buyer,
        consumer: r.consumer,
        store: route.store,
        origin: base,
        connection: route.connection,
        bindingId: binding.id,
        product,
        plan,
        planRef: binding.binding.planRef,
        externalId: r.paymentId ?? null,
        version: rt.cfg.policy.version,
        returnUrl: r.returnUrl,
        createdAt: now,
        expires: new Date(+now + 300_000),
      })
      .onConflictDoNothing();
    const [saved] = await tx
      .select()
      .from(checkouts)
      .where(and(eq(checkouts.tenantId, tenantId), eq(checkouts.attempt, attempt)));
    if (!saved || !safeEqual(saved.digest, fingerprint)) refuse('attempt_conflict');
    return saved;
  });
}

export async function locked(tx: Db, id: string, tenantId: string) {
  return requireItem(
    (
      await tx
        .select()
        .from(checkouts)
        .where(and(eq(checkouts.tenantId, tenantId), eq(checkouts.id, id)))
        .for('update')
    )[0],
  );
}

export async function reserve(rt: Runtime, { id, tenantId }: Pick<RelayCheckout, 'id' | 'tenantId'>) {
  return rt.db.transaction(async (tx) => {
    const row = await locked(tx, id, tenantId);
    if (row.paymentId) return row;
    if (+row.expires <= rt.clock.now()) refuse('expired', 410);
    await policy(rt, tx, tenantId);
    if (row.version !== rt.cfg.policy.version) refuse('stale_policy');
    const c = requireItem(rt.cfg.connections[row.connection]);
    if (c.mode !== 'active' || c.store !== row.store) refuse('retired');
    const [current] = await tx
      .select()
      .from(relayBindings)
      .where(and(eq(relayBindings.id, row.bindingId), eq(relayBindings.active, true)))
      .for('update');
    if (!current || current.binding.planRef !== row.planRef) refuse('price_changed');
    await rt
      .products(row.store)
      .claim(
        {
          consumer: row.consumer,
          product: row.product.key,
          plan: row.plan.key,
          registered: [row.product],
          buyer: row.buyer,
          checkoutId: id,
          tenantId,
          returnUrl: row.returnUrl,
          attempt: row.attempt,
          consent: { phase: 'accepted', terms: row.plan },
        },
        { tx },
      );
    await planOperation(rt, tx, checkoutOperation(row));
    const { plan } = row;
    const sub = plan.billing.kind === 'recurring' ? { periodDays: plan.billing.unit === 'day' ? plan.billing.count : null } : {};
    const { order, payment } = await rt.payments.reserveCheckout(
      {
        subject: { tenantId: row.tenantId, type: 'user', id: row.consumer === row.store ? row.buyer : 'consumer:' + digest(row.consumer, row.buyer) },
        driver: row.connection,
        price: money(plan.currency, BigInt(plan.minor)),
        title: row.product.title,
        ...(row.consumer === row.store && row.product.features ? { features: row.product.features.map((feature) => ({ feature })) } : {}),
        method: 'card',
        planRef: row.planRef,
        ...sub,
      },
      { tx },
    );
    return requireItem(
      (
        await tx
          .update(checkouts)
          .set({ paymentId: payment.id, orderId: order.id, state: 'pending', pollAt: new Date(rt.clock.now() + 120_000) })
          .where(and(eq(checkouts.tenantId, row.tenantId), eq(checkouts.id, id)))
          .returning()
      )[0],
    );
  });
}
function checkoutOperation(row: RelayCheckout) {
  return { kind: 'checkout', connection: row.connection, source: row.id, input: [row.id, row.digest, row.planRef] };
}
export function checkoutInput(rt: Runtime, row: RelayCheckout, key: string): CheckoutInput {
  const url = link(rt, row, 'return');
  return {
    orderId: requireItem(row.orderId),
    idempotencyKey: key,
    amount: money(row.plan.currency, BigInt(row.plan.minor)),
    title: row.product.title,
    customer: {},
    method: 'card',
    planRef: row.planRef,
    returnUrls: { success: url, cancel: url },
    metadata: { relay_checkout_id: row.id, relay_installation_id: rt.cfg.installation },
  };
}

export async function launch(
  rt: Runtime, scope: Pick<RelayCheckout, 'id' | 'tenantId'>, candidate?: string,
  ready: (alias: string) => ReturnType<typeof checkMerchant> = (alias) => checkMerchant(rt, alias),
) {
  const row = await reserve(rt, scope);
  const id = row.id;
  if (row.state !== 'pending' && !(candidate && row.state === 'review')) refuse('closed', 410);
  if (row.hosted) return row.hosted;
  const adapter = await ready(row.connection);
  const result = await perform(rt, {
    ...checkoutOperation(row),
    send: async (key) => {
      if (candidate || +row.expires <= rt.clock.now() || rt.cfg.connections[row.connection]?.mode !== 'active') refuse('retired');
      if (row.version !== rt.cfg.policy.version) refuse('stale_policy');
      await rt.db.transaction((tx) => policy(rt, tx, row.tenantId));
      return adapter.checkout(checkoutInput(rt, row, key), row.plan.billing);
    },
    recover: (key) => adapter.lookupOperation(checkoutInput(rt, row, key), candidate, row.plan.billing),
  });
  const url = new URL(result.url);
  if (url.protocol !== 'https:' || url.password || url.username) refuse('hosted_url');
  return rt.db.transaction(async (tx) => {
    const current = await locked(tx, id, row.tenantId);
    if (current.providerRef && current.providerRef !== result.providerRef) refuse('identity_conflict');
    if (!current.providerRef)
      await rt.payments.completeCheckout(row.tenantId, requireItem(row.paymentId), { ...result, ...(result.expiresAt ? { expiresAt: new Date(result.expiresAt) } : {}) }, { tx });
    await tx
      .update(checkouts)
      .set({ providerRef: result.providerRef, hosted: result.url, ...(current.state === 'review' ? { state: 'pending', pollAt: rt.clock.date() } : {}) })
      .where(and(eq(checkouts.tenantId, row.tenantId), eq(checkouts.id, id)));
    return result.url;
  });
}
