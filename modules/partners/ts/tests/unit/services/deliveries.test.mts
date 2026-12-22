import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { deliveries, deliveryAttempts, deliveryPauses, type PartnerRow, partners } from '../../../src/schema.mts';
import { deliveriesOfFacts, deliveryDetail, deliveryPage } from '../../../src/services/deliveries-read.mts';
import { MAX_ATTEMPTS, RETRY_BASE_MS } from '../../../src/services/deliveries-write.mts';
import { ACTOR, insertGoal, insertLink, insertPartner, world, type World } from '../../support/integrations.mts';

let w: World;
beforeEach(async () => {
  w = await world();
});

const PB = { method: 'POST' as const, url: 'https://track.example/pb', allEvents: true, params: [{ name: 'cid', source: 'field' as const, field: 'click_id' }, { name: 'ev', source: 'field' as const, field: 'event' }] };

async function setup(over: Parameters<typeof insertPartner>[1] = {}) {
  const partner = await insertPartner(w.db, over);
  const { integration, secret } = await w.integrations.create(partner, { type: 'postbacks', name: 'PB', allLinks: true }, ACTOR);
  const postback = await w.postbacks.create(partner, integration.id, PB, ACTOR);
  return { partner, integration, postback, secret: secret as string };
}

const click = (partner: PartnerRow, id = 'c-1') => w.facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: null, kind: 'link.clicked', subject: `k:${id}`, payload: { clickId: id } });

async function rowOf(id: string) {
  const [row] = await w.db.select().from(deliveries).where(eq(deliveries.id, id));
  return row!;
}

describe('DeliveryService.fanOut', () => {
  it('writes one delivery per postback that sends the kind and queues its job with the fact', async () => {
    const { partner, postback } = await setup();
    const fact = await click(partner);
    expect(w.queue.jobs).toHaveLength(1);
    const row = await rowOf(w.queue.jobs[0]!.deliveryId);
    expect(row).toMatchObject({ factId: fact!.id, postbackId: postback.id, event: 'link.clicked', attempts: 0 });
    expect(await w.deliveries.fanOut(w.db, fact!)).toEqual([]);
  });

  it('writes no delivery for a link that the integration does not cover or a kind that the terms withhold', async () => {
    const partner = await insertPartner(w.db, { paymentsVisible: false });
    const [covered, other] = [await insertLink(w.db, partner, 1), await insertLink(w.db, partner, 2)];
    const { integration } = await w.integrations.create(partner, { type: 'test', name: 'T', allLinks: false, linkIds: [covered] }, ACTOR);
    await w.facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: null, kind: 'link.clicked', subject: 'k:x', linkId: other, payload: {} });
    await w.facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: crypto.randomUUID(), kind: 'user.paid', subject: 'pay-1', linkId: covered, payload: {} });
    expect(w.queue.jobs).toEqual([]);
    await w.facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: null, kind: 'link.clicked', subject: 'k:y', linkId: covered, payload: {} });
    expect((await rowOf(w.queue.jobs[0]!.deliveryId)).integrationId).toBe(integration.id);
  });

  it('writes deliveries only for the fact kinds of the terms, goals with them and payments with the switch', async () => {
    const partner = await insertPartner(w.db, { factKinds: ['user.registered', 'user.paid'], paymentsVisible: false });
    await insertGoal(w.db, partner, 1, 'email_added');
    await w.integrations.create(partner, { type: 'test', name: 'T', allLinks: true, goals: [1] }, ACTOR);
    const user = crypto.randomUUID();
    const kinds = ['link.clicked', 'user.registered', 'user.paid', 'goal.1'];
    for (const kind of kinds) await w.facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: user, kind, subject: `s:${kind}`, payload: {} });
    const events = await Promise.all(w.queue.jobs.map(async (j) => (await rowOf(j.deliveryId)).event));
    expect(events.sort()).toEqual(['goal.1', 'user.registered']);
  });

  it('withholds a goal on payments while the payments switch is off, unless the terms price it', async () => {
    const user = crypto.randomUUID();
    const sent = async (partner: PartnerRow): Promise<number> => {
      await insertGoal(w.db, partner, 1);
      await w.integrations.create(partner, { type: 'test', name: 'T', allLinks: true, goals: [1] }, ACTOR);
      const before = w.queue.jobs.length;
      await w.facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: user, kind: 'goal.1', payload: {} });
      return w.queue.jobs.length - before;
    };
    expect(await sent(await insertPartner(w.db, { paymentsVisible: false }))).toBe(0);
    expect(await sent(await insertPartner(w.db, { paymentsVisible: true }))).toBe(1);
  });

  it('closes a goal delivery when the payments switch goes off before the send', async () => {
    const partner = await insertPartner(w.db);
    await insertGoal(w.db, partner, 1);
    await w.integrations.create(partner, { type: 'test', name: 'T', allLinks: true, goals: [1] }, ACTOR);
    await w.facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: crypto.randomUUID(), kind: 'goal.1', payload: {} });
    await w.db.update(partners).set({ paymentsVisible: false }).where(eq(partners.id, partner.id));
    const id = w.queue.jobs[0]!.deliveryId;
    await w.deliveries.attempt(id);
    expect((await rowOf(id)).closedReason).toBe('kind withdrawn');
    expect(w.transport.sends).toEqual([]);
  });

  it('writes no pixel delivery for a row that only the app sends', async () => {
    const partner = await insertPartner(w.db);
    const events = [{ key: 'user.registered', on: true, fbEvent: 'CompleteRegistration', where: 'app' }];
    await w.integrations.create(partner, { type: 'meta', name: 'Meta', allLinks: true, settings: { pixelId: '123456789012345', events }, credential: 'meta-token' }, ACTOR);
    const user = crypto.randomUUID();
    await w.facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: user, kind: 'user.registered', subject: 's:reg', payload: {} });
    expect(w.queue.jobs).toEqual([]);
    await w.facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: user, kind: 'checkout.started', subject: 's:chk', payload: {} });
    expect((await rowOf(w.queue.jobs[0]!.deliveryId)).event).toBe('checkout.started');
  });

  it('writes a goal delivery only for an integration that reports the goal', async () => {
    const partner = await insertPartner(w.db);
    await insertGoal(w.db, partner, 1);
    await insertGoal(w.db, partner, 2);
    const { integration } = await w.integrations.create(partner, { type: 'test', name: 'T', allLinks: true, goals: [2] }, ACTOR);
    const user = crypto.randomUUID();
    await w.facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: user, kind: 'goal.1', payload: {} });
    expect(w.queue.jobs).toEqual([]);
    await w.facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: user, kind: 'goal.2', payload: {} });
    expect((await rowOf(w.queue.jobs[0]!.deliveryId)).integrationId).toBe(integration.id);
  });
});

describe('DeliveryService.attempt', () => {
  it('signs the postback with the secret of the integration and keeps the answer', async () => {
    const { partner, secret } = await setup();
    await click(partner);
    const id = w.queue.jobs[0]!.deliveryId;
    expect(await w.deliveries.attempt(id)).toBeNull();
    expect(w.transport.sends).toEqual([{ method: 'POST', url: 'https://track.example/pb', body: '{"cid":"c-1","ev":"link.clicked"}', secret, event: 'link.clicked', deliveryId: id }]);
    const { delivery, attempts } = await deliveryDetail(w.db, partner.id, id);
    expect(delivery).toMatchObject({ outcome: 'delivered', attempts: 1, lastStatus: 200, clickId: 'c-1' });
    expect(attempts).toEqual([expect.objectContaining({ n: 1, outcome: 'delivered', status: 200, responseBody: 'ok', request: { method: 'POST', url: 'https://track.example/pb', body: '{"cid":"c-1","ev":"link.clicked"}' } })]);
  });

  it('retries with backoff, records each attempt and fails after the last attempt', async () => {
    const { partner } = await setup();
    await click(partner);
    const id = w.queue.jobs[0]!.deliveryId;
    w.transport.answer(...Array.from({ length: MAX_ATTEMPTS }, () => ({ kind: 'retry' as const, status: 503, error: 'HTTP 503 from track.example' })));
    const first = await w.deliveries.attempt(id);
    // random 0.5 gives three quarters of the step.
    expect(first?.getTime()).toBe(w.clock.now() + RETRY_BASE_MS * 0.75);
    expect(w.queue.jobs.at(-1)).toEqual({ deliveryId: id, tenantId: partner.tenantId, runAt: first });
    expect(await w.deliveries.attempt(id)).toBeNull();
    for (let n = 2; n <= MAX_ATTEMPTS; n++) {
      await w.clock.advance((await rowOf(id)).nextAttemptAt.getTime() - w.clock.now());
      await w.deliveries.attempt(id);
    }
    const { delivery, attempts } = await deliveryDetail(w.db, partner.id, id);
    expect(delivery).toMatchObject({ outcome: 'failed', attempts: MAX_ATTEMPTS, lastStatus: 503, nextAttemptAt: null });
    expect(attempts.map((a) => a.outcome)).toEqual(Array.from({ length: MAX_ATTEMPTS }, () => 'retry'));
    expect(w.transport.sends).toHaveLength(MAX_ATTEMPTS);
  });

  it('pauses the queue of the partner on a 429 and holds its other deliveries until the pause ends', async () => {
    const { partner } = await setup();
    await click(partner, 'c-1');
    await click(partner, 'c-2');
    const [a, b] = w.queue.jobs.map((j) => j.deliveryId);
    w.transport.answer({ kind: 'retry', status: 429, error: 'HTTP 429 from track.example', retryAfterMs: 120_000 });
    const until = await w.deliveries.attempt(a!);
    expect(until?.getTime()).toBe(w.clock.now() + 120_000);
    expect((await rowOf(a!)).attempts).toBe(0);
    const [pause] = await w.db.select().from(deliveryPauses).where(eq(deliveryPauses.partnerId, partner.id));
    expect(pause?.until).toEqual(until);
    expect(await w.deliveries.attempt(b!)).toEqual(until);
    expect(w.transport.sends).toHaveLength(1);
    expect((await deliveryPage(w.db, partner.id, { window: { from: null, to: null }, outcome: 'retrying', page: 1, pageSize: 10 })).total).toBe(2);
    await w.clock.advance(120_000);
    await w.deliveries.attempt(b!);
    expect((await rowOf(b!)).deliveredAt).not.toBeNull();
  });

  it('closes a delivery whose postback no longer sends the kind and waits while the integration is off', async () => {
    const { partner, integration, postback } = await setup();
    await click(partner);
    const id = w.queue.jobs[0]!.deliveryId;
    await w.integrations.update(partner, integration.id, { active: false }, ACTOR);
    expect(await w.deliveries.attempt(id)).toBeNull();
    expect((await rowOf(id))).toMatchObject({ deadAt: null, leaseUntil: null });
    await w.integrations.update(partner, integration.id, { active: true }, ACTOR);
    await w.postbacks.update(partner, postback.id, { allEvents: false, events: ['user.registered'] }, ACTOR);
    await w.deliveries.attempt(id);
    expect(await rowOf(id)).toMatchObject({ closedReason: 'kind withdrawn' });
    expect(w.transport.sends).toEqual([]);
  });

  it('closes a GET that cannot name the user before any send', async () => {
    const partner = await insertPartner(w.db);
    const { integration } = await w.integrations.create(partner, { type: 'postbacks', name: 'PB', allLinks: true }, ACTOR);
    await w.postbacks.create(partner, integration.id, { method: 'GET', url: 'https://track.example/pb?cid={click_id}', allEvents: true }, ACTOR);
    await w.facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: null, kind: 'link.clicked', subject: 'v:visitor-1:x', payload: {} });
    await w.deliveries.attempt(w.queue.jobs[0]!.deliveryId);
    expect(await rowOf(w.queue.jobs[0]!.deliveryId)).toMatchObject({ closedReason: 'no click id' });
    expect(w.transport.sends).toEqual([]);
  });

  it('sends a pixel event of a row that is on through its driver with the opened token', async () => {
    const partner = await insertPartner(w.db);
    await w.integrations.create(partner, { type: 'meta', name: 'Meta', allLinks: true, settings: { pixelId: '123456789012345', testCode: null }, credential: 'meta-token' }, ACTOR);
    const user = crypto.randomUUID();
    const fact = await w.facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: user, kind: 'user.paid', subject: 'pay-1', payload: { amountMinor: 1299, currency: 'USD', params: { fbclid: 'abc' } } });
    await w.deliveries.attempt(w.queue.jobs[0]!.deliveryId);
    const [call] = w.pixels.meta.calls;
    expect(call).toMatchObject({ credential: 'meta-token', vendorEvent: 'Subscribe', settings: { pixelId: '123456789012345', testCode: null } });
    expect(call?.event).toMatchObject({ key: 'user.paid', eventId: fact!.id, value: { amount: 12.99, currency: 'USD' }, test: false });
    expect(call?.event.identity.clickIds.fbc).toBe(`fb.1.${fact!.createdAt.getTime()}.abc`);
    expect((await rowOf(w.queue.jobs[0]!.deliveryId)).deliveredAt).not.toBeNull();
  });
});

describe('DeliveryService.resend', () => {
  it('opens a failed delivery for one more attempt and refuses a delivered one', async () => {
    const { partner } = await setup();
    await click(partner);
    const id = w.queue.jobs[0]!.deliveryId;
    w.transport.answer({ kind: 'permanent', status: 400, error: 'HTTP 400 from track.example' });
    await w.deliveries.attempt(id);
    expect((await deliveryDetail(w.db, partner.id, id)).delivery.outcome).toBe('failed');
    await w.deliveries.resend(partner, id, ACTOR);
    expect(w.queue.jobs.at(-1)).toEqual({ deliveryId: id, tenantId: partner.tenantId });
    await w.deliveries.attempt(id);
    const { delivery, attempts } = await deliveryDetail(w.db, partner.id, id);
    expect(delivery).toMatchObject({ outcome: 'delivered', attempts: 2 });
    expect(attempts.map((a) => [a.n, a.outcome])).toEqual([[1, 'permanent'], [2, 'delivered']]);
    await expect(w.deliveries.resend(partner, id, ACTOR)).rejects.toMatchObject({ status: 409, code: 'partners.delivery.not_resendable' });
    expect(w.audits.filter((a) => a.action === 'partners.delivery.resend')).toHaveLength(1);
  });
});

describe('DeliveryService.test', () => {
  it('sends a test postback with sample values and keeps it in the log as a test row', async () => {
    const { partner, integration, postback } = await setup();
    const out = await w.deliveries.test(partner, integration.id, 'user.registered', postback.id);
    expect(out).toMatchObject({ outcome: 'delivered', status: 200 });
    expect(w.transport.sends[0]?.body).toBe('{"cid":"test-click","ev":"user.registered"}');
    expect((await deliveryDetail(w.db, partner.id, out.deliveryId)).delivery).toMatchObject({ test: true, outcome: 'delivered' });
    await expect(w.deliveries.resend(partner, out.deliveryId, ACTOR)).rejects.toMatchObject({ code: 'partners.delivery.not_resendable' });
  });

  it('refuses a Meta test without the test event code', async () => {
    const partner = await insertPartner(w.db);
    const { integration } = await w.integrations.create(partner, { type: 'meta', name: 'Meta', allLinks: true, settings: { pixelId: '123456789012345' }, credential: 't' }, ACTOR);
    await expect(w.deliveries.test(partner, integration.id, 'user.registered', null)).rejects.toMatchObject({ code: 'partners.integration.no_test_code' });
  });
});

describe('DeliveryService.requeue and clearOldBodies', () => {
  it('queues a due delivery whose job is lost once, and clears the bodies of old attempts', async () => {
    const { partner } = await setup();
    await click(partner);
    const id = w.queue.jobs[0]!.deliveryId;
    expect(await w.deliveries.requeue()).toBe(0);
    await w.clock.advance(11 * 60_000);
    expect(await w.deliveries.requeue()).toBe(1);
    expect(await w.deliveries.requeue()).toBe(0);
    await w.deliveries.attempt(id);
    await w.clock.advance(31 * 86_400_000);
    expect(await w.deliveries.clearOldBodies()).toBe(1);
    const [attempt] = await w.db.select().from(deliveryAttempts).where(eq(deliveryAttempts.deliveryId, id));
    expect(attempt).toMatchObject({ n: 1, outcome: 'delivered', request: null, responseHeaders: null, responseBody: null });
  });
});

describe('deliveriesOfFacts', () => {
  it('gives the deliveries of each fact for the state chips of the Events page', async () => {
    const { partner } = await setup();
    const fact = await click(partner);
    const found = await deliveriesOfFacts(w.db, partner.id, [fact!.id, crypto.randomUUID()]);
    expect([...found.keys()]).toEqual([fact!.id]);
    expect(found.get(fact!.id)?.[0]).toMatchObject({ outcome: 'retrying', postbackHost: 'track.example', integrationName: 'PB' });
  });
});
