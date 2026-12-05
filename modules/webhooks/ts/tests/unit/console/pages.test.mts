// pageEndpoints and pageDeliveries: one page of a tenant's rows, newest first, and the count of every match.
import { afterEach, describe, expect, it } from 'vitest';
import { recordingFetch } from '../../../src/testing/index.mts';
import { SYSTEM_A, TENANT_A, TENANT_B, type World, world } from '../../support/world.mts';

const worlds: World[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.app.shutdown();
});

async function start(): Promise<World> {
  const w = await world(recordingFetch((req) => new Response(null, { status: req.url.includes('down.') ? 410 : 200 })));
  worlds.push(w);
  return w;
}

const SYSTEM_B = { ...SYSTEM_A, tenantId: TENANT_B };

describe('pageEndpoints', () => {
  it('gives one page of the tenant, newest first, with the total and no secret', async () => {
    const w = await start();
    const ids: string[] = [];
    for (const n of [1, 2, 3]) ids.push((await w.webhooks.createEndpoint(SYSTEM_A, { url: `https://e${n}.example/in`, events: ['*'] })).endpoint.id);
    await w.webhooks.createEndpoint(SYSTEM_B, { url: 'https://b.example/in', events: ['*'] });

    const first = await w.webhooks.pageEndpoints(SYSTEM_A, { limit: 2 });
    expect(first.total).toBe(3);
    expect(first.rows.map((e) => e.id)).toEqual([ids[2], ids[1]]);
    for (const row of first.rows) expect(row).not.toHaveProperty('secret');
    const second = await w.webhooks.pageEndpoints(SYSTEM_A, { limit: 2, offset: 2 });
    expect(second).toMatchObject({ total: 3, rows: [{ id: ids[0] }] });
    expect((await w.webhooks.pageEndpoints(SYSTEM_B)).total).toBe(1);
  });

  it('checks webhooks.read and the page bounds', async () => {
    const w = await start();
    await expect(w.webhooks.pageEndpoints({ userId: 'nobody', tenantId: TENANT_A })).rejects.toThrow(expect.objectContaining({ code: 'webhooks.forbidden' }));
    await expect(w.webhooks.pageEndpoints(SYSTEM_A, { limit: 201 })).rejects.toThrow(expect.objectContaining({ code: 'db.page.invalid' }));
    await expect(w.webhooks.pageEndpoints(SYSTEM_A, { offset: -1 })).rejects.toThrow(expect.objectContaining({ code: 'webhooks.list.offset' }));
  });
});

describe('pageDeliveries', () => {
  it('filters by endpoint and status, counts the matches, and stays in the tenant', async () => {
    const w = await start();
    const up = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://up.example/in', events: ['*'] });
    const down = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://down.example/in', events: ['*'] });
    await w.webhooks.createEndpoint(SYSTEM_B, { url: 'https://b.example/in', events: ['*'] });
    await w.webhooks.publish('order.paid', {}, TENANT_A, { id: 'evt_1' });
    await w.webhooks.publish('order.paid', {}, TENANT_A, { id: 'evt_2' });
    await w.webhooks.publish('order.paid', {}, TENANT_B, { id: 'evt_b' });
    await w.runJobs();

    const all = await w.webhooks.pageDeliveries(SYSTEM_A, { limit: 3 });
    expect(all.total).toBe(4);
    expect(all.rows).toHaveLength(3);
    expect(all.rows.every((d) => d.tenantId === TENANT_A)).toBe(true);
    const ofUp = await w.webhooks.pageDeliveries(SYSTEM_A, { endpointId: up.endpoint.id });
    expect(ofUp.total).toBe(2);
    expect(ofUp.rows.map((d) => d.eventId)).toEqual(['evt_2', 'evt_1']);
    expect(await w.webhooks.pageDeliveries(SYSTEM_A, { endpointId: down.endpoint.id, status: 'failed' })).toMatchObject({ total: 2 });
    expect(await w.webhooks.pageDeliveries(SYSTEM_A, { endpointId: up.endpoint.id, status: 'failed' })).toEqual({ rows: [], total: 0 });
    expect(await w.webhooks.pageDeliveries(SYSTEM_A, { endpointId: 'not-a-uuid' })).toEqual({ rows: [], total: 0 });
    expect((await w.webhooks.pageDeliveries(SYSTEM_B)).total).toBe(1);
  });

  it('refuses an unknown status', async () => {
    const w = await start();
    await expect(w.webhooks.pageDeliveries(SYSTEM_A, { status: 'lost' as never })).rejects.toThrow(expect.objectContaining({ code: 'webhooks.list.status' }));
  });
});
