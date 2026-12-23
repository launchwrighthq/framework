// The console endpoints of `approvals` (`approvalsConsole`), through the test console.
import { AUDIT } from '@launchwrighthq/audit';
import { DB } from '@launchwrighthq/db';
import { bootConsoleTest, type ConsoleTest, json, OWNER_USER, T1, T2 } from '@launchwrighthq/console/testing';
import type { Me } from '@launchwrighthq/console';
import { provider } from '@launchwrighthq/kernel';
import { type Actor, PERMISSIONS } from '@launchwrighthq/rbac';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type ApprovalKindView, type ApprovalPageView, approvalsConsole, type ApprovalView } from '../../../src/console/index.mts';
import { APPROVALS, approvalsProvider, AUDIT_ENTITY, requests } from '../../../src/index.mts';
import { broadcastPermissions, control, effects, payOut, sendBroadcast } from '../../support/kinds.mts';

let t: ConsoleTest;
beforeEach(() => {
  control.applies = 0;
  control.failures = 0;
});
afterEach(async () => {
  await t.close();
});

/** A module that registers its leaf and its approval kind. */
const broadcasts = provider({
  name: 'broadcasts',
  requires: ['approvals'],
  register(app) {
    app.get(PERMISSIONS).register(broadcastPermissions);
    app.get(APPROVALS).register(sendBroadcast);
  },
});

const PLAIN = 'u-plain';
const READER = 'u-reader';
const REVIEWER = 'u-reviewer';
const MISSING = '0190f0f0-0000-7000-8000-00000000ffff';

function actor(userId: string, tenantId = T1): Actor {
  return { userId, tenantId, via: 'session' };
}

async function boot(): Promise<ConsoleTest> {
  const test = await bootConsoleTest({ providers: [approvalsProvider, broadcasts], tables: [requests, effects], extensions: [approvalsConsole] });
  await test.grant(PLAIN, ['console.enter']);
  await test.grant(READER, ['console.enter', 'approvals.read']);
  await test.grant(REVIEWER, ['console.enter', 'approvals.read', 'approvals.review', 'broadcasts.approve']);
  return test;
}

const ROUTES = [
  ['console.approvals.list', 'GET', '/v1/console/approvals'],
  ['console.approvals.count', 'GET', '/v1/console/approvals/count'],
  ['console.approvals.kinds', 'GET', '/v1/console/approvals/kinds'],
  ['console.approvals.get', 'GET', '/v1/console/approvals/:id'],
  ['console.approvals.review', 'POST', '/v1/console/approvals/:id/review'],
] as const;

describe('approvalsConsole routes', () => {
  it('mounts each route under /v1/console', async () => {
    t = await boot();
    const mounted = ROUTES.map(([id]) => t.routes.routes.find((r) => r.id === id) ?? { id });
    expect(mounted).toMatchObject(ROUTES.map(([, method, path]) => ({ method, path })));
  });

  it('answers 401 without an actor', async () => {
    t = await boot();
    expect((await t.call(null, '/v1/console/approvals')).status).toBe(401);
  });

  it('gates each endpoint by its leaf', async () => {
    t = await boot();
    const req = await t.app.get(APPROVALS).request(sendBroadcast, { text: 'hi' }, actor(PLAIN));
    const denied = async (res: Response): Promise<void> => {
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: { code: 'api.permission.denied' } });
    };
    await denied(await t.call(PLAIN, '/v1/console/approvals'));
    await denied(await t.call(PLAIN, '/v1/console/approvals/count'));
    await denied(await t.call(PLAIN, `/v1/console/approvals/${req.id}`));
    await denied(await t.call(READER, `/v1/console/approvals/${req.id}/review`, json('POST', { decision: 'approve' })));
    await denied(await t.call('u-nobody', '/v1/console/approvals/kinds'));
    expect(await (await t.call(PLAIN, '/v1/console/approvals/kinds')).json()).toEqual([{ kind: 'broadcasts.send', permission: 'broadcasts.approve' }]);
    expect((await t.call(READER, '/v1/console/approvals')).status).toBe(200);
    expect((await t.call(READER, '/v1/console/approvals/count')).status).toBe(200);
    expect((await t.call(READER, `/v1/console/approvals/${req.id}`)).status).toBe(200);
    expect((await t.call(REVIEWER, `/v1/console/approvals/${req.id}/review`, json('POST', { decision: 'reject' }))).status).toBe(200);
  });
});

describe('approvals extension', () => {
  it('lists, counts, reads and reviews requests; me lists the module', async () => {
    t = await boot();
    const req = await t.app.get(APPROVALS).request(sendBroadcast, { text: 'p1' }, actor(PLAIN));
    const me = (await (await t.call(OWNER_USER, '/v1/console/me')).json()) as Me;
    expect(me.modules).toContain('approvals');
    const list = (await (await t.call(READER, '/v1/console/approvals?state=pending')).json()) as ApprovalPageView;
    expect(list).toMatchObject({ rows: [{ id: req.id }], total: 1 });
    expect(await (await t.call(OWNER_USER, '/v1/console/approvals/count')).json()).toEqual({ pending: 1 });
    expect((await (await t.call(OWNER_USER, '/v1/console/approvals/kinds')).json()) as ApprovalKindView[]).toEqual([{ kind: 'broadcasts.send', permission: 'broadcasts.approve' }]);
    const one = (await (await t.call(READER, `/v1/console/approvals/${req.id}`)).json()) as ApprovalView;
    expect(one).toMatchObject({ kind: 'broadcasts.send', payload: { text: 'p1' }, state: 'pending', requestedBy: PLAIN, decidedAt: null });
    const done = await t.call(REVIEWER, `/v1/console/approvals/${req.id}/review`, json('POST', { decision: 'approve', reason: 'ok' }));
    expect(done.status).toBe(200);
    expect((await done.json()) as ApprovalView).toMatchObject({ state: 'approved', reviewedBy: REVIEWER, reason: 'ok' });
    expect(control.applies).toBe(1);
    expect((await t.call(OWNER_USER, `/v1/console/approvals/${MISSING}`)).status).toBe(404);
  });

  it('pages the list newest first with a total', async () => {
    t = await boot();
    const approvals = t.app.get(APPROVALS);
    const ids: string[] = [];
    for (const text of ['a', 'b', 'c']) ids.push((await approvals.request(sendBroadcast, { text }, actor(PLAIN))).id);
    const page = (await (await t.call(READER, '/v1/console/approvals?page=2&pageSize=2')).json()) as ApprovalPageView;
    expect(page.total).toBe(3);
    expect(page.rows).toHaveLength(1);
    const all = (await (await t.call(READER, '/v1/console/approvals?pageSize=10')).json()) as ApprovalPageView;
    expect(new Set(all.rows.map((r) => r.id))).toEqual(new Set(ids));
    expect((await t.call(READER, '/v1/console/approvals?pageSize=201')).status).toBe(400);
  });

  it('gives only the requests of the tenant of the actor', async () => {
    t = await boot();
    const approvals = t.app.get(APPROVALS);
    const own = await approvals.request(sendBroadcast, { text: 'own' }, actor(PLAIN));
    const other = await approvals.request(sendBroadcast, { text: 'other' }, actor(PLAIN, T2));
    const page = (await (await t.call(READER, '/v1/console/approvals')).json()) as ApprovalPageView;
    expect(page).toMatchObject({ rows: [{ id: own.id }], total: 1 });
    expect((await t.call(READER, `/v1/console/approvals/${other.id}`)).status).toBe(404);
    const review = await t.call(REVIEWER, `/v1/console/approvals/${other.id}/review`, json('POST', { decision: 'approve' }));
    expect(review.status).toBe(404);
    expect(await review.json()).toMatchObject({ error: { code: 'approvals.request.not-found' } });
  });

  it('writes one audit row per review, and refuses a self review and a second review', async () => {
    t = await boot();
    const approvals = t.app.get(APPROVALS);
    const own = await approvals.request(sendBroadcast, { text: 'mine' }, actor(REVIEWER));
    const self = await t.call(REVIEWER, `/v1/console/approvals/${own.id}/review`, json('POST', { decision: 'approve' }));
    expect(self.status).toBe(403);
    expect(await self.json()).toMatchObject({ error: { code: 'approvals.review.self' } });

    const req = await approvals.request(sendBroadcast, { text: 'x' }, actor(PLAIN));
    const done = await t.call(REVIEWER, `/v1/console/approvals/${req.id}/review`, json('POST', { decision: 'reject', reason: 'no' }));
    expect(((await done.json()) as ApprovalView).state).toBe('rejected');
    expect(control.applies).toBe(0);
    const again = await t.call(REVIEWER, `/v1/console/approvals/${req.id}/review`, json('POST', { decision: 'approve' }));
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: { code: 'approvals.transition.conflict' } });

    const audit = await t.app.get(AUDIT).query({ tenantId: T1, entityId: req.id, limit: 50 });
    expect(audit.rows.map((r) => [r.action, r.entity, r.actorId]).sort()).toEqual([
      ['approvals.reject', AUDIT_ENTITY, REVIEWER],
      ['approvals.request', AUDIT_ENTITY, PLAIN],
    ]);
  });

  it('refuses a bad decision with 400', async () => {
    t = await boot();
    const req = await t.app.get(APPROVALS).request(sendBroadcast, { text: 'x' }, actor(PLAIN));
    const res = await t.call(REVIEWER, `/v1/console/approvals/${req.id}/review`, json('POST', { decision: 'maybe' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'api.input.invalid' } });
  });
});

describe('a kind with a detail and an input', () => {
  const paying = provider({ name: 'paying', requires: ['approvals', 'broadcasts'], register: (app) => app.get(APPROVALS).register(payOut) });

  async function filed(): Promise<string> {
    t = await bootConsoleTest({ providers: [approvalsProvider, broadcasts, paying], tables: [requests, effects], extensions: [approvalsConsole] });
    await t.grant(READER, ['console.enter', 'approvals.read']);
    await t.grant(REVIEWER, ['console.enter', 'approvals.read', 'approvals.review', 'broadcasts.approve']);
    return (await t.app.get(APPROVALS).request(payOut, { amount: 500 }, actor(PLAIN))).id;
  }

  it('gives the detail of the kind to an operator who may review it, and to no other reader', async () => {
    const id = await filed();
    const read = async (user: string) => (await (await t.call(user, `/v1/console/approvals/${id}`)).json()) as ApprovalView;
    expect((await read(REVIEWER)).detail).toEqual({ amount: 500, state: 'pending' });
    expect((await read(READER)).detail).toBeNull();
  });

  it('gives a null detail for a stored request of a kind that no module registers', async () => {
    await filed();
    const [row] = await t.app.get(DB).insert(requests).values({ tenantId: T1, kind: 'gone.kind', payload: {}, requestedBy: PLAIN }).returning();
    const res = await t.call(REVIEWER, `/v1/console/approvals/${row?.id}`);
    expect([res.status, ((await res.json()) as ApprovalView).detail]).toEqual([200, null]);
  });

  it('gives the request without its detail when the kind cannot load it, so a reviewer can still reject it', async () => {
    await filed();
    const [row] = await t.app.get(DB).insert(requests).values({ tenantId: T1, kind: payOut.kind, payload: { sum: 'of an older schema' }, requestedBy: PLAIN }).returning();
    const res = await t.call(REVIEWER, `/v1/console/approvals/${row?.id}`);
    expect([res.status, await res.json()]).toMatchObject([200, { id: row?.id, detail: null, detailFailed: true }]);
    const done = await t.call(REVIEWER, `/v1/console/approvals/${row?.id}/review`, json('POST', { decision: 'reject', reviewedBy: null }));
    expect(done.status).toBe(200);
  });

  it('answers 409 to a rejection that names another reviewer than the stored one', async () => {
    const id = await filed();
    const res = await t.call(REVIEWER, `/v1/console/approvals/${id}/review`, json('POST', { decision: 'reject', reviewedBy: 'u-9' }));
    expect([res.status, await res.json()]).toMatchObject([409, { error: { code: 'approvals.transition.conflict' } }]);
  });

  it('passes the input of the reviewer to apply and answers 400 for an input the kind refuses', async () => {
    const id = await filed();
    const path = `/v1/console/approvals/${id}/review`;
    const refused = await t.call(REVIEWER, path, json('POST', { decision: 'approve' }));
    expect([refused.status, await refused.json()]).toMatchObject([400, { error: { code: 'approvals.input.invalid' } }]);
    expect((await t.call(REVIEWER, path, json('POST', { decision: 'approve', input: { txHash: '0xabc' } }))).status).toBe(200);
    expect((await t.app.get(DB).select().from(effects)).map((r) => r.note)).toEqual(['paid 500 in 0xabc']);
  });
});
