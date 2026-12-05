// The end-user routes through the Hono app: the launch answer of a visitor and of a user, the
// refusal of a wrong proof, and the group of a visitor that carries over at sign-in.
import { randomUUID } from 'node:crypto';
import { VISITORS } from '@launchwrighthq/auth';
import { DB } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ABTESTS, type Launch } from '../../../src/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
beforeEach(async () => {
  t = await testApp();
  await t.app.get(ABTESTS).writeSplit('home.hero', { enabled: true, weights: { plain: 50, bold: 50 } }, 'admin:ann', 'start');
});
afterEach(async () => {
  await t.close();
});

const json = { 'content-type': 'application/json', 'x-csrf-token': 'csrf', cookie: '__Host-lw_csrf=csrf' };

function post(body: unknown, cookie = '', extra: Record<string, string> = {}): Promise<Response> {
  return t.request('/v1/abtests/events', { method: 'POST', headers: { ...json, cookie: `__Host-lw_csrf=csrf${cookie ? `; ${cookie}` : ''}`, ...extra }, body: JSON.stringify(body) });
}

async function visitorLaunch(): Promise<{ launch: Launch; cookie: string }> {
  const res = await t.request('/v1/abtests/launch');
  expect(res.status).toBe(200);
  const cookie = (res.headers.getSetCookie().find((c) => c.startsWith('__Host-lw_visitor=')) ?? '').split(';')[0] ?? '';
  return { launch: (await res.json()) as Launch, cookie };
}

describe('GET /v1/abtests/launch', () => {
  it('gives a visitor a cookie, the groups of the tests that are on and a proof for every test', async () => {
    const { launch, cookie } = await visitorLaunch();
    expect(cookie).toMatch(/^__Host-lw_visitor=/);
    expect(Object.keys(launch.groups)).toEqual(['home.hero']);
    expect(Object.keys(launch.proofs).sort()).toEqual(['home.hero', 'pricing.page']);
    const again = await t.request('/v1/abtests/launch', { headers: { cookie } });
    expect(again.headers.getSetCookie().filter((c) => c.startsWith('__Host-lw_visitor='))).toEqual([]);
    expect(((await again.json()) as Launch).groups).toEqual(launch.groups);
  });

  it('answers the session user with a bearer session', async () => {
    const { token } = await t.signIn();
    const res = await t.request('/v1/abtests/launch', { headers: { authorization: `Session ${token}` } });
    expect(res.headers.getSetCookie().filter((c) => c.startsWith('__Host-lw_visitor='))).toEqual([]);
    expect(Object.keys(((await res.json()) as Launch).proofs)).toHaveLength(2);
  });
});

describe('POST /v1/abtests/events', () => {
  it('refuses a wrong proof with 403 and saves nothing', async () => {
    const { launch, cookie } = await visitorLaunch();
    const group = launch.groups['home.hero'] as string;
    const other = group === 'plain' ? 'bold' : 'plain';
    const res = await post({ kind: 'exposed', exposureId: randomUUID(), test: 'home.hero', surface: 'web', group: other, proof: launch.proofs['home.hero'] }, cookie);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: 'abtests.proof.invalid' } });
    const n = (await t.app.get(DB).execute(sql`select count(*)::int as n from abtests_events`)) as unknown as { rows: Array<{ n: number }> };
    expect(n.rows[0]?.n).toBe(0);
  });

  it('answers ok and saves nothing for a request without a subject', async () => {
    const res = await post({ kind: 'exposed', exposureId: randomUUID(), test: 'home.hero', surface: 'web' });
    expect(await res.json()).toEqual({ ok: true });
    expect((await post({ kind: 'exposed', exposureId: 'nope', test: 'home.hero', surface: 'web' })).status).toBe(400);
  });

  it('carries the group of a visitor over to the user at sign-in', async () => {
    const { launch, cookie } = await visitorLaunch();
    const group = launch.groups['home.hero'] as string;
    const exposureId = randomUUID();
    expect((await post({ kind: 'exposed', exposureId, test: 'home.hero', surface: 'web', group, proof: launch.proofs['home.hero'] }, cookie)).status).toBe(200);
    expect((await post({ kind: 'action', exposureId, test: 'home.hero', surface: 'web', action: 'click' }, cookie)).status).toBe(200);
    const visitors = t.app.get(VISITORS);
    const visitor = await visitors.find(TENANT, cookie.split('=')[1] as string);
    const { userId, token } = await t.signIn();
    expect(await visitors.attach(TENANT, visitor?.id as string, userId)).toBe(true);
    // The user hashes to its own bucket, but keeps the group of the exposure it adopted.
    await t.app.get(ABTESTS).writeSplit('home.hero', { enabled: true, weights: group === 'plain' ? { plain: 0, bold: 100 } : { plain: 100, bold: 0 } }, 'admin:ann', 'move');
    const mine = (await (await t.request('/v1/abtests/launch', { headers: { authorization: `Session ${token}` } })).json()) as Launch;
    expect(mine.groups['home.hero']).toBe(group);
    const rows = (await t.app.get(DB).execute(sql`select kind, user_id, visitor_id from abtests_events order by kind`)) as unknown as { rows: unknown[] };
    expect(rows.rows).toEqual([
      { kind: 'action', user_id: userId, visitor_id: null },
      { kind: 'exposed', user_id: userId, visitor_id: null },
    ]);
  });
});
