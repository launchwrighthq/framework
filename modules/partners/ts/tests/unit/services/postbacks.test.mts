import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { integrations, partners, postbacks } from '../../../src/schema.mts';
import { ACTOR, insertGoal, insertPartner, world, type World } from '../../support/integrations.mts';

let w: World;
beforeEach(async () => {
  w = await world();
});

const GET = { method: 'GET' as const, url: 'https://track.example/pb?cid={click_id}', allEvents: true };

async function postbacksIntegration(over: Parameters<typeof insertPartner>[1] = {}) {
  const partner = await insertPartner(w.db, over);
  const { integration } = await w.integrations.create(partner, { type: 'postbacks', name: 'PB', allLinks: true }, ACTOR);
  return { partner, integration };
}

describe('PostbackService.create', () => {
  it('adds a postback with the default table and audits its host only', async () => {
    const { partner, integration } = await postbacksIntegration();
    const pb = await w.postbacks.create(partner, integration.id, { ...GET, url: 'https://track.example/pb/secret-token?cid={click_id}' }, ACTOR);
    expect(pb).toMatchObject({ method: 'GET', allEvents: true, active: true });
    expect(pb.params.map((p) => p.name)).toEqual(['event', 'click_id', 'goal', 'amount', 'currency', 'payment_id']);
    expect(w.audits.at(-1)).toMatchObject({ action: 'partners.postback.create', after: expect.objectContaining({ host: 'track.example' }) });
    expect(JSON.stringify(w.audits)).not.toContain('secret-token');
  });

  it('refuses a host that the outbound check refuses', async () => {
    const { partner, integration } = await postbacksIntegration();
    await expect(w.postbacks.create(partner, integration.id, { ...GET, url: 'https://private.example/pb?cid={click_id}' }, ACTOR)).rejects.toMatchObject({ code: 'partners.postback.host' });
  });

  it('refuses the postback past the cap of the partner', async () => {
    const { partner, integration } = await postbacksIntegration({ maxPostbacks: 2 });
    await w.postbacks.create(partner, integration.id, GET, ACTOR);
    await w.postbacks.create(partner, integration.id, GET, ACTOR);
    await expect(w.postbacks.create(partner, integration.id, GET, ACTOR)).rejects.toMatchObject({ status: 409, code: 'partners.postback.cap' });
  });

  it('refuses a payment kind while the payments switch of the partner is off', async () => {
    const { partner, integration } = await postbacksIntegration({ paymentsVisible: false });
    await expect(w.postbacks.create(partner, integration.id, { ...GET, allEvents: false, events: ['user.paid'] }, ACTOR)).rejects.toMatchObject({ code: 'partners.postback.event' });
    await expect(w.postbacks.create(partner, integration.id, { ...GET, allEvents: false, events: ['user.registered'] }, ACTOR)).resolves.toMatchObject({ events: ['user.registered'] });
  });

  it('refuses a postback on a pixel integration', async () => {
    const partner = await insertPartner(w.db);
    const { integration } = await w.integrations.create(partner, { type: 'test', name: 'T', allLinks: true }, ACTOR);
    await expect(w.postbacks.create(partner, integration.id, GET, ACTOR)).rejects.toMatchObject({ code: 'partners.postback.type' });
  });
});

describe('PostbackService.addIntegration', () => {
  const PB = { type: 'postbacks', name: 'PB', allLinks: true };

  it('writes the integration and its postbacks together and gives the secret', async () => {
    const partner = await insertPartner(w.db);
    await insertGoal(w.db, partner, 1);
    const { integration, secret } = await w.postbacks.addIntegration(partner, { ...PB, goals: [1] }, [GET, { ...GET, allEvents: false, events: ['goal.1'] }], ACTOR);
    expect(secret).toMatch(/^lwpb_/);
    expect(integration.postbacks.map((p) => p.events)).toEqual([[], ['goal.1']]);
  });

  it.each([
    ['a refused host', { url: 'https://private.example/pb?cid={click_id}' }, 'partners.postback.host'],
    ['an event that the partner cannot send', { allEvents: false, events: ['goal.7'] }, 'partners.postback.event'],
  ])('writes nothing when a postback has %s', async (_what, bad, code) => {
    const partner = await insertPartner(w.db);
    await expect(w.postbacks.addIntegration(partner, PB, [GET, { ...GET, ...bad }], ACTOR)).rejects.toMatchObject({ code });
    expect(await w.db.select().from(integrations)).toEqual([]);
    expect(await w.db.select().from(postbacks)).toEqual([]);
  });

  it('refuses postbacks on a type that has none', async () => {
    const partner = await insertPartner(w.db);
    await expect(w.postbacks.addIntegration(partner, { ...PB, type: 'test' }, [GET], ACTOR)).rejects.toMatchObject({ code: 'partners.postback.type' });
  });
});

describe('PostbackService.update', () => {
  it('keeps a kind that the terms withdrew and refuses a withdrawn kind that the edit adds', async () => {
    const { partner, integration } = await postbacksIntegration();
    const pb = await w.postbacks.create(partner, integration.id, { ...GET, allEvents: false, events: ['user.registered', 'user.paid'] }, ACTOR);
    const [off] = await w.db.update(partners).set({ paymentsVisible: false }).where(eq(partners.id, partner.id)).returning();
    await expect(w.postbacks.update(off!, pb.id, { active: false }, ACTOR)).resolves.toMatchObject({ active: false, events: ['user.registered', 'user.paid'] });
    await expect(w.postbacks.update(off!, pb.id, { events: ['user.paid'] }, ACTOR)).resolves.toMatchObject({ events: ['user.paid'] });
    await expect(w.postbacks.update(off!, pb.id, { events: ['user.paid', 'user.refunded'] }, ACTOR)).rejects.toMatchObject({ code: 'partners.postback.event' });
  });
});

describe('PostbackService.preview', () => {
  it('gives one request per kind with the sample values', async () => {
    const partner = await insertPartner(w.db);
    const rows = w.postbacks.preview(partner, { method: 'POST', url: 'https://track.example/pb', params: [{ name: 'cid', source: 'field', field: 'click_id' }, { name: 'g', source: 'field', field: 'goal' }] }, ['user.registered', 'goal.2']);
    expect(rows).toEqual([
      { event: 'user.registered', request: { method: 'POST', url: 'https://track.example/pb', body: '{"cid":"test-click"}' } },
      { event: 'goal.2', request: { method: 'POST', url: 'https://track.example/pb', body: '{"cid":"test-click","g":2}' } },
    ]);
  });
});

describe('PostbackService.remove', () => {
  it('closes the open deliveries of the postback', async () => {
    const { partner, integration } = await postbacksIntegration();
    const pb = await w.postbacks.create(partner, integration.id, GET, ACTOR);
    await w.facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: null, kind: 'link.clicked', subject: 'k:c-1', payload: { clickId: 'c-1' } });
    await w.postbacks.remove(partner, pb.id, ACTOR);
    expect(await w.deliveries.attempt(w.queue.jobs[0]!.deliveryId)).toBeNull();
    expect(w.transport.sends).toEqual([]);
  });
});
