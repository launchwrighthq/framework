// The console endpoints of accounts across devices: a user's devices and events,
// sign a user out, merge with a dry run, the ledger, operator unlink and invites.
import { randomBytes } from 'node:crypto';
import { AUDIT } from '@launchwrighthq/audit';
import { cacheProvider } from '@launchwrighthq/cache';
import { bootConsoleTest, type ConsoleTest, T1 } from '@launchwrighthq/console/testing';
import { mailProvider, mailTables } from '@launchwrighthq/mail';
import { OWNER_ROLE_ID, RBAC } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authConsole } from '../../../../src/console/index.mts';
import { authProvider, authTables, DEVICES, SESSIONS, USERS } from '../../../../src/index.mts';

const SECRET = 'a-test-secret-that-is-long-enough-1234';

let t: ConsoleTest;
let op: string;
let ada: string;
let old: string;

beforeEach(async () => {
  t = await bootConsoleTest({
    providers: [secretsProvider, mailProvider, cacheProvider, authProvider],
    tables: [...authTables, ...mailTables],
    config: {
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      mail: { default: 'fake', from: 'App <noreply@example.com>' },
      cache: { default: 'memory' },
      auth: { secret: SECRET, methods: { default: 'magic-link', drivers: { 'magic-link': {} } } },
    },
    extensions: [authConsole],
  });
  const users = t.app.get(USERS);
  op = (await users.create(T1, { email: 'op@example.com' })).id;
  ada = (await users.create(T1, { email: 'ada@example.com' })).id;
  old = (await users.create(T1, { email: 'ada.old@example.com' })).id;
  await users.link(T1, ada, { provider: 'email', subject: 'ada@example.com', email: 'ada@example.com', emailVerified: true });
  await users.link(T1, old, { provider: 'telegram', subject: '4242' });
  await users.link(T1, old, { provider: 'fake', subject: 'gh-1' });
});

afterEach(async () => {
  await t.close();
});

function post(body: unknown): RequestInit {
  return { method: 'POST', body: JSON.stringify(body) };
}

async function audited(action: string): Promise<Array<{ actorId: string; entityId: string | null; reason: string | null }>> {
  const page = await t.app.get(AUDIT).query({ tenantId: T1, action, limit: 10 });
  return page.rows.map((r) => ({ actorId: r.actorId, entityId: r.entityId, reason: r.reason }));
}

describe('POST /v1/console/users/merge', () => {
  it('gives the plan of a dry run and writes nothing', async () => {
    await t.grant(op, ['auth.merge']);
    const res = await t.call(op, '/v1/console/users/merge', post({ from: old, into: ada, dryRun: true }));
    expect(await res.json()).toEqual({ plan: { action: 'fold', from: old, into: ada, weights: { [old]: 0, [ada]: 0 }, hooks: ['rbac'] }, merge: null });
    expect((await t.app.get(USERS).find(T1, old))?.status).toBe('active');
  });

  it('merges and lists the merge in the ledger', async () => {
    await t.grant(op, ['auth.merge']);
    const res = await t.call(op, '/v1/console/users/merge', post({ from: old, into: ada }));
    const body = (await res.json()) as { merge: { id: string; state: string; stepsDone: string[] } };
    expect(body.merge).toMatchObject({ state: 'done', stepsDone: ['rbac', 'core'] });
    const list = (await (await t.call(op, `/v1/console/merges?userId=${ada}`)).json()) as { rows: Array<{ id: string }> };
    expect(list.rows.map((r) => r.id)).toEqual([body.merge.id]);
  });

  it('writes an audit row with the operator and the reason of a merge', async () => {
    await t.grant(op, ['auth.merge']);
    const res = await t.call(op, '/v1/console/users/merge', post({ from: old, into: ada, reason: 'same person, ticket 77' }));
    const body = (await res.json()) as { merge: { id: string } };
    expect(await audited('auth.merge')).toEqual([{ actorId: op, entityId: body.merge.id, reason: 'same person, ticket 77' }]);
  });

  it('writes an audit row with the operator of a merge resume', async () => {
    await t.grant(op, ['auth.merge']);
    const made = (await (await t.call(op, '/v1/console/users/merge', post({ from: old, into: ada }))).json()) as { merge: { id: string } };
    expect((await t.call(op, `/v1/console/merges/${made.merge.id}/resume`, post({ reason: 'hook fixed' }))).status).toBe(200);
    expect(await audited('auth.merge.resume')).toEqual([{ actorId: op, entityId: made.merge.id, reason: 'hook fixed' }]);
  });

  it('refuses an operator without auth.merge', async () => {
    expect((await t.call(op, '/v1/console/users/merge', post({ from: old, into: ada, dryRun: true }))).status).toBe(403);
  });
});

describe('the user endpoints', () => {
  it('lists the devices and the events of a user', async () => {
    await t.grant(op, ['users.read']);
    await t.app.get(DEVICES).seen({ tenantId: T1, userId: ada }, { deviceKey: 'device-key-001', timezone: 'Asia/Tokyo' }, { ip: '203.0.113.7' });
    const devices = (await (await t.call(op, `/v1/console/users/${ada}/devices`)).json()) as { rows: Array<{ timezone: string }>; timezone: string };
    expect(devices).toMatchObject({ rows: [{ timezone: 'Asia/Tokyo' }], timezone: 'Asia/Tokyo' });
    const events = (await (await t.call(op, `/v1/console/users/${ada}/events`)).json()) as { rows: unknown[] };
    expect(events.rows).toEqual([]);
  });

  it('signs a user out everywhere with the reason operator', async () => {
    await t.grant(op, ['auth.revoke']);
    const sessions = t.app.get(SESSIONS);
    const made = await sessions.create({ tenantId: T1, userId: ada, method: 'test', place: {} });
    expect(await (await t.call(op, `/v1/console/users/${ada}/sign-out`, post({}))).json()).toEqual({ ended: 1 });
    expect((await sessions.get(made.session.id))?.endedReason).toBe('operator');
  });

  it('removes one identity of a user and never the last one', async () => {
    await t.grant(op, ['auth.identities.write']);
    const users = t.app.get(USERS);
    const [telegram] = (await users.identitiesOf(T1, old)).filter((i) => i.provider === 'telegram');
    expect(await (await t.call(op, `/v1/console/identities/${telegram?.id}/unlink`, post({}))).json()).toEqual({ userId: old, provider: 'telegram' });
    const [last] = await users.identitiesOf(T1, ada);
    expect((await t.call(op, `/v1/console/identities/${last?.id}/unlink`, post({}))).status).toBe(409);
  });

  it('writes an audit row with the operator and the reason of an unlink', async () => {
    await t.grant(op, ['auth.identities.write']);
    const [telegram] = (await t.app.get(USERS).identitiesOf(T1, old)).filter((i) => i.provider === 'telegram');
    expect((await t.call(op, `/v1/console/identities/${telegram?.id}/unlink`, post({ reason: 'lost phone' }))).status).toBe(200);
    expect(await audited('auth.identity.unlink')).toEqual([{ actorId: op, entityId: telegram?.id, reason: 'lost phone' }]);
  });
});

describe('invites', () => {
  it('creates, lists and revokes an invite', async () => {
    await t.grant(op, ['auth.invite']);
    const made = (await (await t.call(op, '/v1/console/invites', post({ email: 'ben@example.com' }))).json()) as { id: string };
    const list = (await (await t.call(op, '/v1/console/invites')).json()) as { rows: Array<{ id: string; email: string }> };
    expect(list.rows.map((r) => ({ id: r.id, email: r.email }))).toEqual([{ id: made.id, email: 'ben@example.com' }]);
    expect(await (await t.call(op, `/v1/console/invites/${made.id}/revoke`, post({}))).json()).toEqual({ revoked: true });
    expect(((await (await t.call(op, '/v1/console/invites')).json()) as { rows: unknown[] }).rows).toEqual([]);
  });

  it('answers 403 to an owner invite from an inviter without the owner leaves', async () => {
    await t.grant(op, ['auth.invite', 'roles.read']);
    await t.app.get(RBAC).assign({ userId: 'system', tenantId: T1, via: 'system' }, ada, OWNER_ROLE_ID, T1);
    const res = await t.call(op, '/v1/console/invites', post({ email: 'op.alt@example.com', roleId: OWNER_ROLE_ID }));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('auth.invite.not-held');
    expect(((await (await t.call(op, '/v1/console/invites')).json()) as { rows: unknown[] }).rows).toEqual([]);
  });
});
