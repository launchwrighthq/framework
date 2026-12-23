import { randomUUID } from 'node:crypto';
import { providerRequest } from '@launchwrighthq/kernel/fetch';
import { LaunchwrightError, safeEqual } from '@launchwrighthq/kernel';
import { normalizeHeaders } from '@launchwrighthq/payments';
import { lwSignatureHeader } from '@launchwrighthq/webhooks';
import { and, eq, inArray, lte } from 'drizzle-orm';
import { relayReceipts as receipts, relayCheckouts as checkouts, relayDeliveries as deliveries, type Receipt, type RelayDelivery } from '../schema.mts';
import { digest, refuse, requireItem, type Runtime, safeCode } from './common.mts';
import { launch } from './checkout.mts';
import { operationKey } from './operation.mts';
import { relayOperations } from '../schema.mts';
import { applyEvidence } from './effects.mts';
import { checkMerchant, pinConsumer } from './registry.mts';

export async function ingest(rt: Runtime, store: string, endpoint: string, raw: Uint8Array, input: Headers) {
  if (raw.length > 262144) refuse('body_limit', 413);
  const [connection] = requireItem(Object.entries(rt.cfg.connections).find(([, c]) => c.store === store && c.endpoint === endpoint));
  const allowed = ['webhook-id', 'webhook-signature', 'webhook-timestamp', 'stripe-signature', 'x-fake-signature'];
  const headers = Object.fromEntries(Object.entries(normalizeHeaders(input)).filter(([k]) => allowed.includes(k)));
  const e = await rt.adapter(connection).verifyReceipt(raw, headers);
  if (!e) return 'ignored';
  if (e.installation && e.installation !== rt.cfg.installation) return 'foreign';
  const id = digest(connection, requireItem(e.eventId, 'event_id', 400)),
    data = Buffer.from(raw).toString('base64');
  const fingerprint = digest(data),
    now = rt.clock.date();
  const inserted = await rt.db
    .insert(receipts)
    .values({ id, connection, headers, raw: data, digest: fingerprint, due: now, createdAt: now })
    .onConflictDoNothing()
    .returning({ id: receipts.id });
  if (inserted.length) return 'stored';
  const [old] = await rt.db.select().from(receipts).where(eq(receipts.id, id));
  if (old && safeEqual(old.digest, fingerprint)) return 'duplicate';
  await rt.db.update(receipts).set({ state: 'review', due: null, error: 'identity_conflict' }).where(eq(receipts.id, id));
  return 'review';
}
async function send(rt: Runtime, d: RelayDelivery) {
  const consumer = requireItem(rt.cfg.consumers[d.consumer]);
  const [owner] = await rt.db
    .select()
    .from(checkouts)
    .where(and(eq(checkouts.id, d.checkoutId), eq(checkouts.tenantId, consumer.tenantId)));
  if (!owner || owner.consumer !== d.consumer || owner.connection !== d.connection || owner.store === d.consumer) refuse('identity_conflict');
  await rt.db.transaction((tx) => pinConsumer(rt, tx, d.consumer, owner.tenantId));
  const body = JSON.stringify({ id: d.id, type: 'payment-relay.effect', data: d.body });
  const signature = lwSignatureHeader(consumer.callbackSecret, Math.floor(rt.clock.now() / 1000), d.id, body);
  const transport = rt.fetch;
  const response = await providerRequest((url, init) => transport(url, { ...init, maxRedirects: 0, timeoutMs: 5000, maxBytes: 8192 }), {
    supplier: 'consumer',
    area: 'payment-relay.delivery',
    expect: 'text',
    timeoutMs: 5000,
    allow: Array.from({ length: 300 }, (_, i) => 300 + i),
    req: { method: 'POST', url: consumer.callbackUrl, headers: { 'content-type': 'application/json', 'Lw-Delivery': d.id, 'Lw-Signature': signature }, body },
  });
  if ([409, 429].includes(response.status) || response.status >= 500) refuse('recipient_retry', 503);
  if (response.status >= 300) refuse('recipient_denied');
  const ack = JSON.parse(String(response.body)) as { eventId?: string; ok?: boolean; outcome?: string };
  if (!ack || ack.ok !== true || ack.eventId !== d.id || !['applied', 'duplicate', 'ignored'].includes(ack.outcome ?? '')) refuse('ack');
}
type Ready = (alias: string) => ReturnType<typeof checkMerchant>;
async function resolve(rt: Runtime, r: Receipt, ready: Ready) {
  const driver = await ready(r.connection);
  const e = await driver.resolveReceipt(Buffer.from(requireItem(r.raw), 'base64'), r.headers, r.createdAt);
  if (!e) return;
  if (e.checkoutId && e.providerRef && e.installation === rt.cfg.installation) {
    const c = requireItem(rt.cfg.connections[r.connection]);
    const tenantId = requireItem(rt.cfg.stores[c.store]).tenantId;
    const [row] = await rt.db
      .select()
      .from(checkouts)
      .where(and(eq(checkouts.tenantId, tenantId), eq(checkouts.id, e.checkoutId), eq(checkouts.connection, r.connection)));
    if (row?.paymentId && !row.providerRef) await recoverPending(rt, row, ready, e.providerRef);
  }
  await applyEvidence(rt, r.connection, e);
}

async function recoverPending(rt: Runtime, row: typeof checkouts.$inferSelect, ready: Ready, candidate?: string) {
  const key = operationKey(rt, row.connection, 'checkout', row.id);
  const [op] = await rt.db.select().from(relayOperations).where(eq(relayOperations.id, key));
  if (!op || op.state === 'ready' || op.state === 'retry') return;
  await launch(rt, row, candidate, ready);
}

async function shift(rt: Runtime, table: typeof receipts | typeof deliveries, name: string, ready: Ready, connection?: string) {
  const now = rt.clock.date();
  const rows = await rt.db
    .select()
    .from(table)
    .where(and(eq('consumer' in table ? table.consumer : table.connection, name), lte(table.due, now),
      connection ? eq(table.connection, connection) : undefined))
    .orderBy(table.due)
    .limit(10);
  for (const row of rows) {
    const claim = randomUUID(),
      attempts = row.attempts + 1;
    const held = await rt.db
      .update(table)
      .set({ claim, attempts, due: new Date(+now + 60_000) })
      .where(and(eq(table.id, row.id), lte(table.due, now)))
      .returning({ id: table.id });
    if (!held.length) continue;
    const mine = and(eq(table.id, row.id), eq(table.claim, claim));
    try {
      if ('raw' in row) await resolve(rt, row, ready);
      else await send(rt, row);
      if ('raw' in row) await rt.db.update(receipts).set({ raw: null, headers: {}, state: 'done', due: null, error: null, claim: null }).where(mine);
      else await rt.db.update(deliveries).set({ state: 'done', due: null, error: null, claim: null }).where(mine);
    } catch (cause) {
      const pause = attempts >= 12 || cause instanceof SyntaxError || (cause instanceof LaunchwrightError && cause.context.status === 409 && cause.code !== 'payments.not_settled');
      const due = pause ? null : new Date(+now + Math.min(3600_000, 30000 * 2 ** attempts));
      await rt.db
        .update(table)
        .set({ claim: null, error: safeCode(cause), due, state: pause ? 'review' : 'pending' })
        .where(mine);
    }
  }
  return rows.length;
}

async function poll(rt: Runtime, alias: string, ready: Ready) {
  const now = rt.clock.date();
  const due = await rt.db
    .select()
    .from(checkouts)
    .where(
      and(
        inArray(
          checkouts.tenantId,
          Object.values(rt.cfg.stores).map((s) => s.tenantId),
        ),
        eq(checkouts.connection, alias),
        lte(checkouts.pollAt, now),
      ),
    )
    .orderBy(checkouts.pollAt)
    .limit(10);
  for (const row of due) {
    const expired = +now - +row.createdAt > 86400_000;
    const [claimed] = await rt.db
      .update(checkouts)
      .set({ pollAt: expired ? null : new Date(+now + 300_000), ...(expired ? { state: 'review' } : {}) })
      .where(and(eq(checkouts.tenantId, row.tenantId), eq(checkouts.id, row.id), lte(checkouts.pollAt, now)))
      .returning();
    if (!claimed || expired) continue;
    try {
      if (!row.providerRef) {
        await recoverPending(rt, row, ready);
        continue;
      }
      const driver = await ready(row.connection);
      const event = await driver.fetchStatus(row.providerRef);
      if (event.status === 'succeeded') await applyEvidence(rt, row.connection, event);
    } catch (error) {
      await rt.db
        .insert(receipts)
        .values({ id: digest('poll', row.id, +now), connection: row.connection, headers: {}, digest: digest(row.id), error: safeCode(error), state: 'review' })
        .onConflictDoNothing();
    }
  }
  return due.length;
}

export async function processRelay(rt: Runtime) {
  const merchants = new Map<string, ReturnType<Ready>>();
  const ready: Ready = (alias) => {
    const check = merchants.get(alias) ?? checkMerchant(rt, alias);
    merchants.set(alias, check);
    return check;
  };
  const names = Object.keys(rt.cfg.connections);
  const sum = async (tasks: Promise<number>[]) => (await Promise.all(tasks)).reduce((a, b) => a + b, 0);
  const callbacks = (alias?: string) => sum(Object.keys(rt.cfg.consumers).map((name) => shift(rt, deliveries, name, ready, alias)));
  const [delivered, batches] = await Promise.all([
    callbacks(),
    Promise.all(names.map(async (alias) => {
      const [received, polled] = await Promise.all([shift(rt, receipts, alias, ready), poll(rt, alias, ready)]);
      // A healthy merchant can deliver new effects while another account is still offline.
      const added = received || polled ? await callbacks(alias) : 0;
      return { received, polled, added };
    })),
  ]);
  return batches.reduce((total, batch) => ({
    received: total.received + batch.received,
    polled: total.polled + batch.polled,
    delivered: total.delivered + batch.added,
  }), { received: 0, delivered, polled: 0 });
}
