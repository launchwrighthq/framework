import type { Db } from '@launchwrighthq/db';
import { money } from '@launchwrighthq/payments';
import { and, eq } from 'drizzle-orm';
import { type CatalogueWrite, type ProviderOffer, type Inspection } from '../drivers/storefront-payment/contract.mts';
import { storefrontProductSchema, type StorefrontProduct, type StorefrontPlan } from '../drivers/storefront-product/contract.mts';
import { relayBindings as bindings } from '../schema.mts';
import { digest, refuse, requireItem, type Runtime } from './common.mts';
import { perform } from './operation.mts';
import { checkMerchant, policy } from './registry.mts';

export function offerRevision(consumer: string, product: string, plan: StorefrontPlan) {
  return digest(consumer, product, plan.key, plan.billing, plan.currency, plan.minor, plan.deal);
}
export function bindingId(alias: string, revision: string) {
  return digest(alias, revision);
}
export interface Registration {
  consumer: string;
  product: StorefrontProduct;
  store?: string;
  connection?: string;
  expected?: string;
}
export async function bound(rt: Runtime, connection: string, consumer: string, product: string, plan: StorefrontPlan) {
  const id = bindingId(connection, offerRevision(consumer, product, plan));
  const [row] = await rt.db
    .select()
    .from(bindings)
    .where(and(eq(bindings.id, id), eq(bindings.active, true)));
  return requireItem(row, 'price_changed', 409);
}

async function verifyDeal(rt: Runtime, req: Registration, connection: string, plan: StorefrontPlan) {
  const { deal } = plan;
  if (!deal) return;
  const remote = rt.cfg.consumers[req.consumer];
  if (remote && !remote.deals) refuse('denied', 403);
  const [base] = await rt.db
    .select()
    .from(bindings)
    .where(and(eq(bindings.id, bindingId(connection, deal.baseRevision)), eq(bindings.active, true)));
  if (
    !base ||
    base.plan.deal ||
    base.consumer !== req.consumer ||
    base.product.key !== req.product.key ||
    base.plan.key === plan.key ||
    base.plan.currency !== plan.currency ||
    BigInt(plan.minor) >= BigInt(base.plan.minor) ||
    digest(base.plan.billing) !== digest(plan.billing) ||
    deal.renewal !== (plan.billing.kind === 'recurring' ? 'same_price' : 'none')
  )
    refuse('deal_terms');
}

async function versions(db: Db, connection: string, consumer: string, product: string, plan: string) {
  const rows = await db
    .select()
    .from(bindings)
    .where(and(eq(bindings.connection, connection), eq(bindings.consumer, consumer)));
  return rows.filter((b) => b.product.key === product && b.plan.key === plan);
}

async function inspect(rt: Runtime, req: Registration, plan: StorefrontPlan, connection: string) {
  await verifyDeal(rt, req, connection, plan);
  const { consumer, product } = req;
  const revision = offerRevision(consumer, product.key, plan);
  const id = bindingId(connection, revision);
  const history = await versions(rt.db, connection, consumer, product.key, plan.key);
  const old = history.find((b) => b.id === id);
  const current = history.find((b) => b.active);
  const generation = Math.max(0, ...history.map((b) => b.version));
  const productRef = (old ?? current ?? history[0])?.binding.productRef;
  const store = requireItem(rt.cfg.connections[connection]).store;
  const offer: ProviderOffer = {
    productKey: digest(store, consumer, product.key, plan.key),
    revision,
    title: product.title + ' ' + plan.title,
    billing: plan.billing,
    amount: money(plan.currency, BigInt(plan.minor)),
  };
  const driver = await checkMerchant(rt, connection, 'preview');
  const checked: Inspection = await driver.inspectOffer(offer, old?.binding);
  const adopted = checked === 'create' && !old ? await driver.lookupBinding(offer) : null;
  const status = adopted ? await driver.inspectOffer(offer, adopted) : checked;
  const action = adopted ? (status === 'keep' ? 'adopt' : status) : checked === 'create' && productRef ? 'replace' : checked;
  return { id, connection, store, offer, plan, action, adopted, old, productRef, generation, current: current?.id };
}

async function targets(rt: Runtime, req: Registration) {
  const all = [...rt.cfg.policy.active, ...rt.cfg.policy.staged];
  const result = [];
  for (const plan of req.product.plans) {
    const routes = all.filter(
      (r) =>
        r.consumer === req.consumer &&
        r.product === req.product.key &&
        (!req.store || r.store === req.store) &&
        (!req.connection || r.connection === req.connection) &&
        (!r.plan || r.plan === plan.key) &&
        r.currency === plan.currency &&
        digest(r.billing) === digest(plan.billing),
    );
    if (!routes.length) refuse('route_unavailable');
    for (const alias of new Set(routes.map((r) => r.connection))) result.push(await inspect(rt, req, plan, alias));
  }
  return result;
}

async function verifyVersions(tx: Db, rows: Awaited<ReturnType<typeof targets>>, consumer: string, product: string) {
  for (const row of rows) {
    const saved = await versions(tx, row.connection, consumer, product, row.plan.key);
    if (Math.max(0, ...saved.map((b) => b.version)) !== row.generation || saved.find((b) => b.active)?.id !== row.current) refuse('preview_changed');
  }
}
function writer(rt: Runtime, connection: string, offer: ProviderOffer, generation: number): CatalogueWrite {
  return (step, send, recover) => {
    const subject = step === 'product' || step === 'rename_product' ? offer.productKey : offer.revision;
    const source = step.startsWith('rename') ? digest(subject, generation, offer.title) : subject;
    return perform(rt, { kind: 'binding_' + step, connection, source, input: source, send, recover });
  };
}

export async function registerOffers(rt: Runtime, req: Registration) {
  const product = storefrontProductSchema.parse(req.product);
  const rows = await targets(rt, { ...req, product });
  const report = rows.map(({ connection, store, action, offer, plan }) => ({ connection, store, action, revision: offer.revision, plan: plan.key }));
  const preview = digest(
    rt.cfg.policy,
    req.consumer,
    product,
    report,
    rows.map(({ generation, current, adopted, productRef }) => ({ generation, current, adopted, productRef })),
  );
  if (!req.expected) return { preview, report, applied: false };
  if (req.expected !== preview) refuse('preview_changed');
  const tenant = requireItem(rt.cfg.stores[requireItem(rows[0]).store]).tenantId;
  const lock = async (tx: Db) => {
    await policy(rt, tx, tenant, 'stage');
    await verifyVersions(tx, rows, req.consumer, product.key);
  };
  await rt.db.transaction(lock);
  for (const row of rows.filter((r) => r.action === 'blocked')) {
    await rt.db.update(bindings).set({ active: false }).where(eq(bindings.id, row.id));
  }
  if (rows.some((r) => r.action === 'blocked')) refuse('binding_blocked');
  const confirmed: (typeof bindings.$inferInsert)[] = [];
  for (const { connection, offer, old, plan, id, action, adopted, productRef, generation } of rows) {
    const driver = await checkMerchant(rt, connection);
    const binding =
      adopted && action === 'adopt'
        ? adopted
        : action === 'keep' && old
          ? old.binding
          : await driver.ensureBinding(offer, writer(rt, connection, offer, generation), old?.binding ?? adopted ?? undefined, adopted?.productRef ?? productRef);
    if ((await driver.inspectOffer(offer, binding)) !== 'keep') refuse('binding_unverified');
    confirmed.push({ id, connection, consumer: req.consumer, revision: offer.revision, product, plan, binding, active: true, version: generation + 1 });
  }
  await rt.db.transaction(async (tx) => {
    await lock(tx);
    for (const row of confirmed) {
      const previous = await tx
        .select()
        .from(bindings)
        .where(and(eq(bindings.connection, row.connection), eq(bindings.consumer, row.consumer), eq(bindings.active, true)));
      for (const prior of previous) {
        if (prior.product.key === row.product.key && prior.plan.key === row.plan.key && prior.id !== row.id)
          await tx.update(bindings).set({ active: false }).where(eq(bindings.id, prior.id));
      }
      await tx
        .insert(bindings)
        .values(row)
        .onConflictDoUpdate({ target: bindings.id, set: { active: true, product, plan: row.plan, version: row.version, binding: row.binding } });
    }
  });
  return { preview, report, applied: true };
}
