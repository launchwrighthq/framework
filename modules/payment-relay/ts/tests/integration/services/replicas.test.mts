import { auditLog } from '@launchwrighthq/audit';
import { createDb } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { payments, orders } from '@launchwrighthq/payments';
import { settlementTables } from '@launchwrighthq/payments/testing';
import { expect, it } from 'vitest';
import { relayTables, relayDeliveries } from '../../../src/schema.mts';
import { launch, prepare, reserve } from '../../../src/services/checkout.mts';
import { applyEvidence } from '../../../src/services/effects.mts';
import { processRelay } from '../../../src/services/worker.mts';
import { kit } from '../../support/kit.mts';

const worker = await committedDb({ tables: [...settlementTables, ...relayTables, auditLog] });

it('serializes competing reservations, settlements, callbacks and route promotions on Postgres', async () => {
  const db = await createDb({ driver: 'pg', url: worker.url });
  const peer = await createDb({ driver: 'pg', url: worker.url });
  try {
    const { rt, actor, product, fake, relay } = await kit(db);
    const second = { ...rt, db: peer };
    const input = {
      consumer: 'app',
      paymentId: 'remote',
      buyer: 'alice',
      attempt: 'once',
      product: 'x',
      plan: product.plans[0]!,
      method: 'card',
      returnUrl: 'https://app.example.test/',
    };
    const [a, b] = await Promise.all([prepare(rt, input), prepare(second, input)]);
    expect(a.id).toBe(b.id);
    const [first, other] = await Promise.all([reserve(rt, a), reserve(second, b)]);
    expect(first.paymentId).toBe(other.paymentId);
    expect(await db.select().from(orders)).toHaveLength(1);
    const url = await launch(rt, a);
    const ref = url.split('/').at(-1)!;
    fake.setStatus(ref, 'succeeded', 'ref');
    const event = await fake.fetchStatus(ref);
    const results = await Promise.all([applyEvidence(rt, 'merchant', event), applyEvidence(second, 'merchant', { ...event, eventId: 'webhook' })]);
    expect(results.sort()).toEqual(['duplicate', 'settled']);
    expect(await db.select().from(payments)).toMatchObject([{ state: 'succeeded' }]);
    const sent: string[] = [];
    rt.fetch = second.fetch = async (_url, init) => {
      const { id } = JSON.parse(String(init?.body)) as { id: string };
      sent.push(id);
      return Response.json({ ok: true, eventId: id, outcome: 'applied' });
    };
    await Promise.all([processRelay(rt), processRelay(second)]);
    expect(sent).toHaveLength(1);
    expect(await db.select().from(relayDeliveries)).toMatchObject([{ state: 'done', attempts: 1 }]);
    const stale = await prepare(rt, { ...input, paymentId: 'later' });
    rt.cfg.policy.version++;
    const req = { action: 'routes' as const, store: 'shop' };
    const preview = await relay.command(actor, req);
    expect('preview' in preview).toBe(true);
    if ('preview' in preview) {
      const update = { ...req, expected: preview.preview, apply: true, reason: 'Select merchant' };
      await Promise.all([relay.command(actor, update), relay.command(actor, update)]);
    }
    await expect(reserve(second, stale)).rejects.toMatchObject({ code: 'payment-relay.stale_policy' });
  } finally {
    await Promise.all([db.close(), peer.close()]);
  }
});
