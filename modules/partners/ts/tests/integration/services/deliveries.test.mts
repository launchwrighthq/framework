// Deliveries under two replicas: on the test Postgres, two pools take the same delivery and
// reconcile the same lost jobs at once. One replica sends each delivery, and each lost job is
// queued once.
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { deliveries, deliveryAttempts } from '../../../src/schema.mts';
import { ACTOR, FakeTransport, insertPartner, RecordingQueue, services, tables } from '../../support/integrations.mts';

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
