import { randomUUID } from 'node:crypto';
import { HTTP_GUARDS, type RequestContext } from '@launchwrighthq/http';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { RelayCheckout } from '../schema.mts';
import { access, launch, link, prepare } from '../services/checkout.mts';
import { origin, refuse, requireItem, type Runtime } from '../services/common.mts';
import { english } from '../services/storefront-copy.mts';
import { storefrontResponse } from '../services/storefront.mts';
import { ingest } from '../services/worker.mts';

export type StoreAction = 'listing' | 'offer' | 'checkout' | 'review' | 'return' | 'status' | 'webhook';

function display(rt: Runtime, store: string, requested: string, consumer = store) {
  const { host, displayName, copy } = requireItem(rt.cfg.stores[store]);
  const language = requested.split('-')[0]!;
  const locale = copy?.[requested] ? requested : copy?.[language] ? language : 'en';
  const labels = copy?.[locale];
  const back = consumer === store
    ? labels?.backStore ?? english.backStore
    : rt.cfg.consumers[consumer]?.returnLabel ?? labels?.back ?? english.back;
  return { origin: origin(host), displayName, locale, labels: { ...labels, back } };
}

// A signed URL can name a remote grant or a local buyer. Run the app's complete session
// guard chain, including its second factor, only when this store owns the buyer.
function session(ctx: RequestContext, tenantId: string, next: (buyer: string) => Promise<Response>) {
  const route = { ...requireItem(ctx.route), auth: ['session'] };
  const guards = ctx.container.getOr(HTTP_GUARDS, []).map((guard) => guard(route)).filter((g) => g !== undefined);
  if (!guards.some((guard) => guard.enforces.includes('auth'))) refuse('unauthorized', 401);
  const check = () => {
    const actor = ctx.actor;
    if (actor?.via !== 'session' || actor.tenantId !== tenantId || typeof actor.userId !== 'string') refuse('unauthorized', 401);
    return next(actor.userId);
  };
  return guards.reduceRight<() => Promise<Response>>((rest, guard) => () => guard.middleware(ctx, rest), check)();
}

function checkOrigin(ctx: RequestContext, row: RelayCheckout) {
  const headers = ctx.req.headers;
  const source = headers.get('origin');
  if (source === row.origin) return;
  // A native form with rel=noreferrer may send Origin: null. Only accept that on a same-origin navigation.
  if (source === 'null' && headers.get('sec-fetch-site') === 'same-origin' && headers.get('sec-fetch-mode') === 'navigate') return;
  if (source && row.consumer !== row.store && source === new URL(row.returnUrl).origin) return;
  refuse('origin', 403);
}

async function order(rt: Runtime, action: StoreAction, ctx: RequestContext, row: RelayCheckout): Promise<Response> {
  if (action === 'checkout') {
    checkOrigin(ctx, row);
    const url = await launch(rt, row);
    return new Response(null, { status: 303, headers: { location: url, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  }
  const status = row.state === 'paid' ? 'paid' : ['failed', 'refunded'].includes(row.state) ? 'failed' : 'pending';
  if (action === 'status') return Response.json({ status }, { headers: { 'cache-control': 'private, no-store' } });
  const state = status === 'pending' && action !== 'return' && !row.hosted ? 'review' : status;
  return storefrontResponse({
    ...display(rt, row.store, ctx.locale, row.consumer), state,
    product: row.product, plan: row.plan, returnUrl: row.returnUrl,
    recovery: row.consumer === row.store ? 'store' : 'app',
    action: link(rt, row, 'checkout'), statusUrl: link(rt, row, 'status'),
  });
}

async function signed(rt: Runtime, action: StoreAction, ctx: RequestContext, id: string) {
  if (ctx.url.search) refuse('link', 404);
  const row = await access(rt, id, requireItem(ctx.params.token), action);
  if (row.consumer === row.store) {
    return session(ctx, row.tenantId, async (buyer) => {
      if (row.buyer !== buyer) refuse('denied', 403);
      return order(rt, action, ctx, row);
    });
  }
  const c = requireItem(rt.cfg.consumers[row.consumer]);
  if (c.tenantId !== row.tenantId || !c.products.includes(row.product.key) || !c.returnUrls.includes(row.returnUrl) ||
      !rt.cfg.stores[row.store]?.consumers.includes(row.consumer)) refuse('denied', 403);
  return order(rt, action, ctx, row);
}

export async function store(rt: Runtime, action: StoreAction, ctx: RequestContext) {
  const [id, s] = requireItem(Object.entries(rt.cfg.stores).find(([, v]) => v.host === ctx.host));
  const base = display(rt, id, ctx.locale);
  if (action === 'webhook') {
    const raw = new Uint8Array(await ctx.req.arrayBuffer());
    return { ok: true, outcome: await ingest(rt, id, requireItem(ctx.params.endpoint), raw, ctx.req.headers) };
  }
  if ((action === 'listing' || action === 'offer') && rt.products(id).describe().mode === 'consumer') {
    // Only a signed grant names an owner on this store. Never infer one from the host.
    return storefrontResponse({ ...base, state: 'invitation' });
  }
  if (action === 'listing') {
    const [product] = await rt.products(id).offers({ consumer: id });
    return storefrontResponse({ ...base, state: 'listing', ...(product ? { product } : {}) });
  }
  if (action === 'offer') {
    return session(ctx, s.tenantId, async (buyer) => {
      const query = z.strictObject({ product: z.string(), plan: z.string() }).parse(ctx.query);
      const catalogue = await rt.products(id).offers({ consumer: id });
      const product = catalogue.find((p) => p.key === query.product);
      const plan = product?.plans.find((p) => p.key === query.plan);
      if (!product || !plan) return storefrontResponse({ ...base, state: 'unavailable' });
      const row = await prepare(rt, {
        consumer: id, product: product.key, plan, buyer, method: 'card', attempt: randomUUID(),
        returnUrl: base.origin + (product.returnPath ?? '/'),
      }, { store: id });
      return order(rt, action, ctx, row);
    });
  }
  try {
    return await signed(rt, action, ctx, id);
  } catch (cause) {
    if (action === 'status' || !(cause instanceof LaunchwrightError) || ![404, 410].includes(Number(cause.context.status))) throw cause;
    return storefrontResponse({ ...base, state: 'invalid' });
  }
}
