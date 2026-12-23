// Deliveries under two replicas: on the test Postgres, two pools take the same delivery and
// reconcile the same lost jobs at once. One replica sends each delivery, and each lost job is
// queued once.
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { deliveries, deliveryAttempts } from '../../../src/schema.mts';
import { DELIVERIES_AT_ONCE } from '../../../src/services/deliveries-write.mts';
import type { PostbackSend, SendOutcome } from '../../../src/services/integrations-tokens.mts';
import { ACTOR, FakeTransport, insertPartner, RecordingQueue, services, tables, TENANT } from '../../support/integrations.mts';

const worker = await committedDb({ tables });
const open: Db[] = [];
const clock = fakeClock('2026-12-14T10:00:00Z');

afterAll(async () => {
  for (const db of open) await db.close();
});

async function replica(transport = new FakeTransport(), queue = new RecordingQueue()) {
  const db = await createDb({ driver: 'pg', url: worker.url });
  open.push(db);
  return services(db, clock, { transport, queue });
}

async function deliveryOfAClick(seed: Awaited<ReturnType<typeof replica>>): Promise<{ partnerId: string; id: string }> {
  const partner = await insertPartner(seed.db);
  const { integration } = await seed.integrations.create(partner, { type: 'postbacks', name: 'PB', allLinks: true }, ACTOR);
  await seed.postbacks.create(partner, integration.id, { method: 'POST', url: 'https://track.example/pb', allEvents: true }, ACTOR);
  await seed.facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: null, kind: 'link.clicked', subject: `k:${partner.id}`, payload: { clickId: partner.id } });
  const id = seed.queue.jobs.at(-1)?.deliveryId;
  if (id === undefined) throw new Error('no delivery was queued');
  return { partnerId: partner.id, id };
}

describe('DeliveryService.attempt under two replicas', () => {
  it('sends a delivery once when two replicas run its job at once', async () => {
    const [a, b] = [await replica(), await replica()];
    const { id } = await deliveryOfAClick(a);
    await Promise.all([a.deliveries.attempt(id), b.deliveries.attempt(id)]);
    expect(a.transport.sends.length + b.transport.sends.length).toBe(1);
    expect(await worker.db.select().from(deliveryAttempts).where(eq(deliveryAttempts.deliveryId, id))).toHaveLength(1);
    const [row] = await worker.db.select().from(deliveries).where(eq(deliveries.id, id));
    expect(row).toMatchObject({ attempts: 1, leaseUntil: null });
  });
});

describe('DeliveryService.attempt of an answer that Postgres cannot store as it is', () => {
  it('ends the delivery and keeps the answer without its NUL characters', async () => {
    const transport = new FakeTransport().answer({ kind: 'delivered', response: { headers: { 'x-raw': 'a\u0000b' }, body: 'GIF89a\u0001\u0000' } });
    const a = await replica(transport);
    const { id } = await deliveryOfAClick(a);
    expect(await a.deliveries.attempt(id)).toBeNull();
    const [row] = await worker.db.select().from(deliveries).where(eq(deliveries.id, id));
    expect(row).toMatchObject({ attempts: 1, leaseUntil: null, deliveredAt: expect.any(Date) });
    const [attempt] = await worker.db.select().from(deliveryAttempts).where(eq(deliveryAttempts.deliveryId, id));
    expect(attempt).toMatchObject({ responseHeaders: { 'x-raw': 'ab' }, responseBody: 'GIF89a\u0001' });
  });
});

/** A transport whose sends wait until `open`. */
class GatedTransport extends FakeTransport {
  open = (): void => undefined;
  private readonly gate = new Promise<void>((resolve) => {
    this.open = resolve;
  });

  override async send(req: PostbackSend): Promise<SendOutcome> {
    const out = await super.send(req);
    await this.gate;
    return out;
  }
}

describe('DeliveryService.attempt of one partner under two replicas', () => {
  it('runs the most deliveries that a partner may have at once and queues the others again', async () => {
    const transport = new GatedTransport();
    const later = new RecordingQueue();
    const seed = await replica();
    const [a, b] = [await replica(transport, later), await replica(transport, later)];
    const { partnerId, id } = await deliveryOfAClick(seed);
    const ids = [id];
    for (let n = 1; n < DELIVERIES_AT_ONCE + 3; n++) {
      await seed.facts.record({ tenantId: TENANT, partnerId, userId: null, kind: 'link.clicked', subject: `k:${partnerId}-${n}`, payload: { clickId: `${n}` } });
      ids.push(seed.queue.jobs.at(-1)!.deliveryId);
    }
    const runs = ids.map((delivery, n) => (n % 2 === 0 ? a : b).deliveries.attempt(delivery));
    await vi.waitFor(() => expect([transport.sends.length, later.jobs.length]).toEqual([DELIVERIES_AT_ONCE, 3]));
    transport.open();
    await Promise.all(runs);
    expect(transport.sends).toHaveLength(DELIVERIES_AT_ONCE);
  });
});

describe('DeliveryService.requeue under two replicas', () => {
  it('queues each lost job once when two replicas reconcile at once', async () => {
    const [a, b] = [await replica(), await replica()];
    const lost = [await deliveryOfAClick(a), await deliveryOfAClick(a)];
    await clock.advance(11 * 60_000);
    await Promise.all([a.deliveries.requeue(), b.deliveries.requeue()]);
    const requeued = [...a.queue.jobs.slice(lost.length), ...b.queue.jobs].map((j) => j.deliveryId).filter((id) => lost.some((l) => l.id === id));
    expect(requeued.sort()).toEqual(lost.map((l) => l.id).sort());
  });
});
