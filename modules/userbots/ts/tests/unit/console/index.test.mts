// The console endpoints through `consoleRoutes`: the route table, the leaves, the answers, the
// audit rows, the refusals, and no secret in an answer or an audit row.
import { AUDIT } from '@launchwrighthq/audit';
import { bootConsoleTest, type ConsoleTest, json, SYSTEM, T1 } from '@launchwrighthq/console/testing';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type Clock, CLOCK, provider, systemClock } from '@launchwrighthq/kernel';
import { outboxDeliveries, outboxEvents, queueProvider } from '@launchwrighthq/queue';
import { RBAC } from '@launchwrighthq/rbac';
import { SealedBox, secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type ListView, type SignInView, userbotsConsole } from '../../../src/console/index.mts';
import { USERBOTS_TRANSPORT, userbotsProvider, userbotsTables } from '../../../src/index.mts';
import type { FakeUserbotTelegram } from '../../../src/testing/index.mts';
import { APPS, fakeTelegram, NOON, PHONES } from '../../support/world.mts';

const READER = 'u-reader';
const WRITER = 'u-writer';
const UNKNOWN = '0190f0f0-0000-7000-8000-0000000000ff';

let t: ConsoleTest;
let telegram: FakeUserbotTelegram;
let answers: string[];
/** The time stands still, and a sleep is real: the deadline of each request is one. */
const clock: Clock = { now: () => Date.parse(NOON), date: () => new Date(NOON), sleep: (ms, signal) => systemClock.sleep(ms, signal) };

async function boot(userbots: Record<string, unknown> = { apps: APPS }): Promise<void> {
  telegram = fakeTelegram();
  answers = [];
  const fakes = provider({
    name: 'fakes',
    requires: ['userbots'],
    register(app) {
      app.instance(USERBOTS_TRANSPORT, telegram.transport);
      app.instance(CLOCK, clock);
    },
  });
  t = await bootConsoleTest({
    providers: [queueProvider, secretsProvider, userbotsProvider, fakes],
    tables: [outboxEvents, outboxDeliveries, ...userbotsTables],
    extensions: [userbotsConsole],
    config: { queue: { default: 'fake' }, secrets: { default: 'fake', sealed: { key: SealedBox.generateKey(), indexKey: SealedBox.generateKey() } }, userbots },
  });
  await grantGlobal(READER, ['userbots.read']);
  await grantGlobal(WRITER, ['userbots.read', 'userbots.write']);
}
/** Gives the leaves in every tenant, as the role of the company staff does. */
async function grantGlobal(userId: string, leaves: string[]): Promise<void> {
  const rbac = t.app.get(RBAC);
  const role = await rbac.createRole(SYSTEM, { slug: `global-${userId}`, label: userId });
  await rbac.grant(SYSTEM, role.id, leaves);
  await rbac.assign(SYSTEM, userId, role.id);
}
beforeEach(() => boot());
afterEach(() => t.close());

async function send<T>(method: string, path: string, body?: unknown, status = 200, user = WRITER): Promise<T> {
  const res = await t.call(user, `/v1/console/userbots${path}`, method === 'GET' || (method === 'DELETE' && body === undefined) ? { method } : json(method, body ?? {}));
  const text = await res.text();
  answers.push(text);
  expect({ status: res.status, text }).toMatchObject({ status });
  return JSON.parse(text) as T;
}
interface Refusal {
  error: { code: string } & Record<string, unknown>;
}
const audits = async () => (await t.app.get(AUDIT).query({ tenantId: T1, limit: 50 })).rows;

async function signIn(phone: string, label: string): Promise<string> {
  const start = await send<SignInView>('POST', '/sign-in', { label, phone });
  const done = await send<SignInView>('POST', `/sign-in/${start.loginId}/code`, { code: '12345' });
  if (done.next !== 'done') throw new Error(`The sign-in asks for ${done.next}`);
  return done.account.id;
}

describe('userbotsConsole', () => {
  it('mounts each route with its id, method and path', () => {
    const table = Object.fromEntries(t.routes.routes.filter((r) => r.id?.startsWith('console.userbots.')).map((r) => [r.id, `${r.method} ${r.path}`]));
    expect(table).toEqual({
      'console.userbots.list': 'GET /v1/console/userbots',
      'console.userbots.sign-in.start': 'POST /v1/console/userbots/sign-in',
      'console.userbots.sign-in.code': 'POST /v1/console/userbots/sign-in/:id/code',
      'console.userbots.sign-in.password': 'POST /v1/console/userbots/sign-in/:id/password',
      'console.userbots.limits': 'PATCH /v1/console/userbots/:id',
      'console.userbots.remove': 'DELETE /v1/console/userbots/:id',
      'console.userbots.test': 'POST /v1/console/userbots/:id/test',
      'console.userbots.enable': 'POST /v1/console/userbots/:id/enable',
      'console.userbots.disable': 'POST /v1/console/userbots/:id/disable',
    });
  });

  it('gives the list to userbots.read, and no write', async () => {
    await send('GET', '', undefined, 200, READER);
    await send('GET', '', undefined, 403, 'u-nobody');
    for (const [method, path] of [['POST', '/sign-in'], ['POST', `/sign-in/${UNKNOWN}/code`], ['POST', `/sign-in/${UNKNOWN}/password`], ['PATCH', `/${UNKNOWN}`], ['DELETE', `/${UNKNOWN}`], ['POST', `/${UNKNOWN}/test`], ['POST', `/${UNKNOWN}/enable`], ['POST', `/${UNKNOWN}/disable`]] as const) {
      await send(method, path, undefined, 403, READER);
    }
    expect((await t.call(null, '/v1/console/userbots')).status).toBe(401);
  });

  it('refuses the owner of another tenant, who holds both leaves there', async () => {
    const owner = 'u-tenant-owner';
    await t.grant(owner, ['userbots.read', 'userbots.write']);
    const refused = [await send<Refusal>('GET', '', undefined, 403, owner), await send<Refusal>('POST', '/sign-in', { label: 'A', phone: PHONES.a }, 403, owner), await send<Refusal>('DELETE', `/${UNKNOWN}`, undefined, 403, owner)];
    expect(refused.map((r) => r.error.code)).toEqual(Array(3).fill('userbots.company'));
    expect(telegram.calls).toEqual([]);
  });

  it('serves an actor with a role of the default tenant', async () => {
    const staff = 'u-staff';
    await t.grant(staff, ['userbots.read'], DEFAULT_TENANT_ID);
    const res = await t.call(staff, '/v1/console/userbots', { headers: { 'x-test-tenant': DEFAULT_TENANT_ID } });
    expect(res.status).toBe(200);
  });

  it('lists the accounts with the figures and the defaults', async () => {
    await signIn(PHONES.a, 'News reader');
    const list = await send<ListView>('GET', '');
    expect(list).toMatchObject({ total: 1, figures: { total: 1, ready: 1, lookups: { left: 37, limit: 37 }, attention: 0 }, missingEnv: [], defaults: { lookupsPerDay: 150, callsPerDay: 400, gapSeconds: 20 } });
    expect(list.rows[0]).toMatchObject({ label: 'News reader', phoneHint: '+44 \u00b7\u00b7\u00b7 01', state: 'active', firstDay: true, busy: false, username: 'reader_a' });
  });

  it('names the env keys to set when no Telegram app is configured', async () => {
    await t.close();
    await boot({});
    expect((await send<ListView>('GET', '')).missingEnv).toEqual(['TELEGRAM_APP0_ID', 'TELEGRAM_APP0_HASH']);
    expect((await send<Refusal>('POST', '/sign-in', { label: 'A', phone: PHONES.a }, 409)).error.code).toBe('userbots.apps.none');
  });

  it('signs in with a password, and holds no secret in an answer or an audit row', async () => {
    const start = await send<SignInView>('POST', '/sign-in', { label: 'B', phone: PHONES.b });
    expect(start).toMatchObject({ next: 'code', phoneHint: '+44 \u00b7\u00b7\u00b7 02' });
    expect(await send<SignInView>('POST', `/sign-in/${start.loginId}/code`, { code: '12345' })).toMatchObject({ next: 'password', passwordHint: 'a horse' });
    expect((await send<Refusal>('POST', `/sign-in/${start.loginId}/password`, { password: 'wrong horse' }, 400)).error.code).toBe('userbots.sign_in.password_invalid');
    expect(await send<SignInView>('POST', `/sign-in/${start.loginId}/password`, { password: 'correct horse' })).toMatchObject({ next: 'done', account: { state: 'active' } });
    const rows = await audits();
    expect(rows.map((r) => r.action).sort()).toEqual(['userbots.sign-in.code', 'userbots.sign-in.password', 'userbots.sign-in.start']);
    const texts = [...answers, JSON.stringify(rows)];
    for (const secret of ['fake:', 'fake-new:', '"12345"', 'hash-', 'correct horse', 'wrong horse', PHONES.b.slice(1)]) expect(texts.filter((x) => x.includes(secret)), secret).toEqual([]);
    expect(JSON.stringify(rows)).not.toContain('a horse');
  });

  it('starts at most 5 sign-ins in 10 minutes, new and again together', async () => {
    const id = await signIn(PHONES.a, 'A');
    for (let i = 0; i < 4; i += 1) await send('POST', '/sign-in', { accountId: id });
    expect((await send<Refusal>('POST', '/sign-in', { label: 'C', phone: PHONES.c }, 429)).error.code).toBe('api.rate.limited');
  });

  it('refuses a start with a phone and an account at once', async () => {
    for (const body of [{ label: 'A', phone: PHONES.a, accountId: UNKNOWN }, { label: 'A' }]) {
      expect((await send<Refusal>('POST', '/sign-in', body, 400)).error.code).toBe('api.input.invalid');
    }
    expect(telegram.calls).toEqual([]);
  });

  it('tests, limits, disables, enables and removes an account with an audit row for each', async () => {
    const id = await signIn(PHONES.a, 'A');
    expect(await send('POST', `/${id}/test`)).toMatchObject({ me: { id: '7000001', username: 'reader_a' }, account: { calls: { used: 1 } } });
    expect(await send('PATCH', `/${id}`, { lookupsPerDay: 40, gapSeconds: null })).toMatchObject({ limits: { lookupsPerDay: 40, callsPerDay: null, gapSeconds: null } });
    expect(await send('POST', `/${id}/disable`)).toMatchObject({ state: 'disabled' });
    expect(await send('POST', `/${id}/enable`)).toMatchObject({ state: 'active' });
    expect(await send('DELETE', `/${id}`)).toEqual({ removed: true, signedOut: true });
    const rows = (await audits()).filter((r) => r.entity === 'userbots.account');
    expect(rows.map((r) => [r.action, r.entityId]).sort()).toEqual(['disable', 'enable', 'limits', 'remove', 'test'].map((a) => [`userbots.${a}`, id]));
    expect((await send<Refusal>('DELETE', `/${id}`, undefined, 404)).error.code).toBe('userbots.account.unknown');
  });

  it('gives the wait of Telegram and the ready time in the error', async () => {
    const id = await signIn(PHONES.a, 'A');
    telegram.fail('users.GetUsers', 'FLOOD_WAIT', { seconds: 600 });
    expect((await send<Refusal>('POST', `/${id}/test`, undefined, 409)).error).toMatchObject({ code: 'userbots.telegram.flood_wait', seconds: 600 });
    expect((await send<Refusal>('POST', `/${id}/test`, undefined, 409)).error).toMatchObject({ code: 'userbots.account.busy', readyAt: new Date(clock.now() + 600_000).toISOString() });
  });

  it('offers to delete the row alone when Telegram does not confirm the sign-out', async () => {
    const id = await signIn(PHONES.a, 'A');
    telegram.fail('auth.LogOut', null);
    expect((await send<Refusal>('DELETE', `/${id}`, undefined, 502)).error.code).toBe('userbots.sign_out.unconfirmed');
    expect(await send('DELETE', `/${id}?force=true`)).toEqual({ removed: true, signedOut: false });
  });
});
