// The export and erase actions of the auth console, through the test console.
import { randomBytes } from 'node:crypto';
import { AUDIT } from '@launchwrighthq/audit';
import { cacheProvider } from '@launchwrighthq/cache';
import { bootConsoleTest, type ConsoleTest, T1, T2 } from '@launchwrighthq/console/testing';
import { mailProvider, mailTables } from '@launchwrighthq/mail';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authConsole } from '../../../../src/console/index.mts';
import { authProvider, authTables, USERS } from '../../../../src/index.mts';

let t: ConsoleTest;
let op: string;
let ada: string;
let eve: string;

beforeEach(async () => {
  t = await bootConsoleTest({
    providers: [secretsProvider, mailProvider, cacheProvider, authProvider],
    // The mail user data hook reads mail_outbox.
    tables: [...authTables, ...mailTables],
    config: {
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      mail: { default: 'fake', from: 'App <noreply@example.com>' },
      cache: { default: 'memory' },
      auth: { secret: 'a-test-secret-that-is-long-enough-1234', methods: { default: 'magic-link', drivers: { 'magic-link': {} } } },
    },
    extensions: [authConsole],
  });
  const users = t.app.get(USERS);
  op = (await users.create(T1, { email: 'op@example.com', displayName: 'Op' })).id;
  ada = (await users.create(T1, { email: 'ada@example.com', displayName: 'Ada' })).id;
  eve = (await users.create(T2, { email: 'eve@example.com' })).id;
});

afterEach(async () => {
  await t.close();
});

const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

describe('authConsole user data', () => {
  it('exports the rows of a user of the tenant for users.read', async () => {
    await t.grant(op, ['console.enter']);
    expect((await t.call(op, `/v1/console/users/${ada}/export`)).status).toBe(403);
    await t.grant(op, ['users.read']);
    const res = await t.call(op, `/v1/console/users/${ada}/export`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { userId: string; tables: Record<string, Array<Record<string, unknown>>> };
    expect(body.userId).toBe(ada);
    expect(body.tables.auth_users?.[0]).toMatchObject({ id: ada, email: 'ada@example.com' });
    expect((await t.call(op, `/v1/console/users/${eve}/export`)).status).toBe(404);
  });

  it('erases a user for users.erase and writes the audit row with the reason', async () => {
    await t.grant(op, ['console.enter', 'users.read']);
    expect((await t.call(op, `/v1/console/users/${ada}/erase`, post({}))).status).toBe(403);
    await t.grant(op, ['users.erase']);
    const res = await t.call(op, `/v1/console/users/${ada}/erase`, post({ reason: 'request by mail' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ userId: ada, tables: { auth_users: 1 } });
    expect(await t.app.get(USERS).find(T1, ada)).toMatchObject({ status: 'erased' });
    expect((await t.app.get(USERS).find(T1, ada))?.email).toMatch(/^erased:/);
    const rows = (await t.app.get(AUDIT).query({ tenantId: T1, action: 'auth.users.erase', limit: 10 })).rows;
    expect(rows).toEqual([expect.objectContaining({ entityId: ada, reason: 'request by mail' })]);
    expect((await t.call(op, `/v1/console/users/${eve}/erase`, post({}))).status).toBe(404);
  });
});
