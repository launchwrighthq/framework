import type { Actor } from '@launchwrighthq/kernel';
import { and, eq, inArray, ne, isNull } from 'drizzle-orm';
import {
  relayCheckouts as checkouts,
  relayOperations as ops,
  relayBindings as bindings,
  relayReceipts as receipts,
  relayDeliveries as deliveries,
  relayIdentities as pins,
} from '../schema.mts';
import { registerOffers } from './catalogue.mts';
import { checkoutInput, launch } from './checkout.mts';
import { digest, requireItem, refuse, type Runtime, safeCode } from './common.mts';
import { operationKey } from './operation.mts';
import { checkMerchant, policy } from './registry.mts';

export interface RelayCommand {
  action: 'plans' | 'routes' | 'recover' | 'replay' | 'status';
  store: string;
  consumer?: string;
  product?: string;
  plan?: string;
  connection?: string;
  expected?: string;
  apply?: boolean;
  id?: string;
  candidate?: string;
  reason?: string;
  kind?: 'receipt' | 'delivery';
}

async function status(rt: Runtime, store: string) {
  const aliases = Object.keys(rt.cfg.connections).filter((k) => rt.cfg.connections[k]?.store === store);
  const merchants = await Promise.all(
    aliases.map(async (connection) => {
      try {
        await checkMerchant(rt, connection, 'preview');
        return { connection, ready: true };
      } catch (cause) {
        return { connection, ready: false, error: safeCode(cause) };
      }
    }),
  );
  const writes = await rt.db
    .select({ id: ops.id, connection: ops.connection, kind: ops.kind, state: ops.state, createdAt: ops.createdAt })
    .from(ops)
    .where(and(inArray(ops.connection, aliases), ne(ops.state, 'done')))
    .limit(100);
  const sales = await rt.db
    .select({ id: checkouts.id, connection: checkouts.connection, state: checkouts.state, createdAt: checkouts.createdAt, next: checkouts.pollAt })
    .from(checkouts)
    .where(and(eq(checkouts.tenantId, requireItem(rt.cfg.stores[store]).tenantId), eq(checkouts.store, store), inArray(checkouts.state, ['pending', 'review'])))
    .limit(100);
  const work = (t: typeof receipts | typeof deliveries) =>
    rt.db
      .select({ id: t.id, connection: t.connection, error: t.error, state: t.state, next: t.due, attempts: t.attempts })
      .from(t)
      .where(and(inArray(t.connection, aliases), ne(t.state, 'done')))
      .limit(100);
  return { merchants, writes, sales, receipts: await work(receipts), deliveries: await work(deliveries) };
}
async function routes(rt: Runtime, input: RelayCommand) {
  const { active, staged, version } = rt.cfg.policy;
  const [current] = await rt.db.select().from(pins).where(eq(pins.id, 'policy'));
  const all = await rt.db.select().from(bindings).where(eq(bindings.active, true));
  const rows = [...active, ...staged].map((r, i) => {
    const selected =
      r.store === input.store &&
      (!input.consumer || input.consumer === r.consumer) &&
      (!input.product || input.product === r.product) &&
      (!input.plan || !r.plan || r.plan === input.plan) &&
      (!input.connection || r.connection === input.connection);
    const bound = all.some(
      (b) =>
        b.connection === r.connection &&
        b.consumer === r.consumer &&
        b.product.key === r.product &&
        (!r.plan || b.plan.key === r.plan) &&
        b.plan.currency === r.currency &&
        digest(b.plan.billing) === digest(r.billing),
    );
    const ambiguous = i < active.length && active.some((other, j) => i !== j && digest({ ...other, connection: '' }) === digest({ ...r, connection: '' }));
    return { ...r, selected, bound, ambiguous, staged: i >= active.length };
  });
  const preview = digest(rt.cfg.policy, current, rows);
  const ready = rows.every((r) => r.bound && !r.ambiguous);
  if (input.apply) {
    if (!ready || input.expected !== preview) refuse('preview_changed');
    for (const c of new Set(rows.map((r) => r.connection))) {
      const s = requireItem(rt.cfg.connections[c]).store;
      if (rt.cfg.stores[s]?.tenantId !== rt.cfg.stores[input.store]?.tenantId) refuse('denied', 403);
      await checkMerchant(rt, c);
    }
    await rt.db.transaction((tx) => policy(rt, tx, 'promote', current?.version));
  }
  return { preview, version, previous: current?.version, ready, rows: rows.filter((r) => r.store === input.store) };
}
async function plans(rt: Runtime, input: RelayCommand) {
  const consumer = input.consumer ?? input.store;
  const list = await rt.products(input.store).offers({ consumer });
  const product = requireItem(list.find((p) => p.key === input.product));
  const selected = input.plan ? { ...product, plans: product.plans.filter((p) => p.key === input.plan) } : product;
  return registerOffers(rt, {
    consumer,
    product: selected,
    store: input.store,
    ...(input.connection ? { connection: input.connection } : {}),
    ...(input.apply ? { expected: requireItem(input.expected) } : {}),
  });
}
async function recover(rt: Runtime, input: RelayCommand) {
  const id = requireItem(input.id),
    candidate = requireItem(input.candidate);
  const [row] = await rt.db
    .select()
    .from(checkouts)
    .where(and(eq(checkouts.tenantId, requireItem(rt.cfg.stores[input.store]).tenantId), eq(checkouts.id, id), eq(checkouts.store, input.store)));
  if (!row || row.hosted || !row.paymentId || row.state !== 'pending') refuse('not_recoverable');
  const key = operationKey(rt, row.connection, 'checkout', id);
  const [op] = await rt.db.select().from(ops).where(eq(ops.id, key));
  if (!op || op.state === 'ready' || op.state === 'retry' || (op.state === 'running' && op.lease > rt.clock.date())) refuse('not_recoverable');
  const driver = await checkMerchant(rt, row.connection, 'preview');
  const result = await driver.lookupOperation(checkoutInput(rt, row, key), candidate, row.plan.billing);
  if (!result || result.providerRef !== candidate) refuse('evidence');
  const preview = digest(key, row.digest, candidate);
  if (input.apply) {
    if (input.expected !== preview) refuse('preview_changed');
    await launch(rt, row, candidate);
  }
  return { preview, id, connection: row.connection, matched: true };
}
async function replay(rt: Runtime, input: RelayCommand) {
  const table = requireItem(input.kind) === 'receipt' ? receipts : deliveries;
  const id = requireItem(input.id);
  const [item] = await rt.db.select().from(table).where(eq(table.id, id));
  if (!item || rt.cfg.connections[item.connection]?.store !== input.store || item.state !== 'review' || ('raw' in item && !item.raw)) refuse('not_recoverable');
  const preview = digest(id, item.state, item.attempts, item.error);
  if (input.apply) {
    if (input.expected !== preview) refuse('preview_changed');
    const changed = await rt.db
      .update(table)
      .set({ due: rt.clock.date(), state: 'pending', error: null })
      .where(and(eq(table.id, id), eq(table.state, 'review'), eq(table.attempts, item.attempts), isNull(table.claim)))
      .returning({ id: table.id });
    if (!changed.length) refuse('preview_changed');
  }
  return { id, preview, attempts: item.attempts };
}

export async function command(rt: Runtime, actor: Actor, input: RelayCommand) {
  const tenantId = requireItem(rt.cfg.stores[input.store]).tenantId;
  const leaf = { plans: 'catalogue', status: 'read', routes: 'routes', recover: 'recover', replay: 'recover' }[input.action];
  if (actor.tenantId !== tenantId || (actor.via !== 'system' && !(await rt.rbac.can(actor, 'payment-relay.' + leaf, tenantId)))) refuse('denied', 403);
  if (input.apply) {
    if (input.action === 'status' || !input.reason?.trim() || !input.expected) refuse('preview_required', 400);
    await rt.audit.record({
      actor,
      tenantId,
      action: 'payment-relay.' + input.action,
      entity: 'store',
      entityId: input.store,
      before: null,
      after: { request: digest(input.expected), reasonDigest: digest(input.reason) },
    });
  }
  if (input.action === 'status') return status(rt, input.store);
  return { version: rt.cfg.policy.version, applied: !!input.apply, ...(await { plans, routes, recover, replay }[input.action](rt, input)) };
}
