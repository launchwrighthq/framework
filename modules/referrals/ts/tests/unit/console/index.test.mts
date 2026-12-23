// The console endpoints of `referrals` (`referralsConsole`) through the console test kit: the
// permission gate, the input check, the operator moves of a claim, the rate change and the network.
import { randomBytes, randomUUID } from 'node:crypto';
import { auditLog } from '@launchwrighthq/audit';
import { authProvider, authTables } from '@launchwrighthq/auth';
import { cacheProvider } from '@launchwrighthq/cache';
import { bootConsoleTest, type ConsoleTest, json, T1, T2 } from '@launchwrighthq/console/testing';
import { DB } from '@launchwrighthq/db';
import { mailProvider } from '@launchwrighthq/mail';
import { queueProvider, queueTables } from '@launchwrighthq/queue';
import { secretsProvider } from '@launchwrighthq/secrets';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type ClaimView, type RateChangeView, type RatesView, referralsConsole, type UserNetworkView } from '../../../src/console/index.mts';
import { claims, rateHistory, referralsProvider, referralsTables, rewards } from '../../../src/index.mts';
import { insertChain, insertClaim } from '../../../src/testing/index.mts';

const READER = 'u-reader';
const WRITER = 'u-writer';
/** The network of the tests: two levels at 10 % and 5 %. */
const NETWORK = { depth: 2, rates: [1000, 500], partnersEarn: false };

let t: ConsoleTest;
beforeEach(async () => {
  t = await bootConsoleTest({
    providers: [secretsProvider, mailProvider, cacheProvider, queueProvider, authProvider, referralsProvider],
    tables: [...queueTables, ...authTables, ...referralsTables],
    extensions: [referralsConsole],
    config: {
      queue: { default: 'postgres', outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      mail: { default: 'fake', from: 'App <noreply@example.com>' },
      cache: { default: 'memory' },
      auth: { secret: 'a-test-secret-that-is-long-enough-1234', methods: { default: 'fake', drivers: { fake: {} } } },
      referrals: { sweepCron: null, network: NETWORK },
    },
  });
  await t.grant(READER, ['referrals.read']);
  await t.grant(WRITER, ['referrals.read', 'referrals.write']);
});
afterEach(async () => {
  await t.close();
});

const db = () => t.app.get(DB);
const body = async <T,>(res: Response): Promise<T> => (await res.json()) as T;
const auditOf = (action: string) => db().select({ actorId: auditLog.actorId, entityId: auditLog.entityId, before: auditLog.before, after: auditLog.after }).from(auditLog).where(eq(auditLog.action, action));

describe('GET /v1/console/referrals/claims', () => {
  it('lists the claims of the tenant newest first with the count of all matches', async () => {
    const old = await insertClaim(db(), { tenantId: T1, claimedAt: new Date('2026-12-10T10:00:00Z') });
    const young = await insertClaim(db(), { tenantId: T1, state: 'held', signals: ['linked_account'], claimedAt: new Date('2026-12-11T10:00:00Z') });
    await insertClaim(db(), { tenantId: T2 });
    const page = await body<{ rows: ClaimView[]; total: number }>(await t.call(READER, '/v1/console/referrals/claims'));
    expect(page.total).toBe(2);
    expect(page.rows.map((r) => r.id)).toEqual([young.id, old.id]);
    expect(page.rows[0]).toEqual({
      id: young.id,
      inviterId: young.inviterId,
      inviteeId: young.inviteeId,
      linkToken: young.linkToken,
      partnerLinkId: null,
      state: 'held',
      signals: ['linked_account'],
      clickId: null,
      claimedAt: '2026-12-11T10:00:00.000Z',
      settledAt: null,
      reason: null,
    });
  });

  it('filters by state and finds a claim by inviter, invitee or a part of the link token', async () => {
    const held = await insertClaim(db(), { tenantId: T1, state: 'held' });
    const pending = await insertClaim(db(), { tenantId: T1 });
    const ids = async (query: string): Promise<string[]> => (await body<{ rows: ClaimView[] }>(await t.call(READER, `/v1/console/referrals/claims?${query}`))).rows.map((r) => r.id);
    expect(await ids('state=held')).toEqual([held.id]);
    expect(await ids(`q=${pending.inviterId}`)).toEqual([pending.id]);
    expect(await ids(`q=${held.inviteeId.toUpperCase()}`)).toEqual([held.id]);
    expect(await ids(`q=${held.linkToken.slice(2, 8)}`)).toEqual([held.id]);
  });

  it('refuses an operator without referrals.read', async () => {
    await t.grant('u-none', ['console.enter']);
    expect((await t.call('u-none', '/v1/console/referrals/claims')).status).toBe(403);
  });
});

describe('POST /v1/console/referrals/claims/:id/release', () => {
  it('moves a held claim to pending and writes the audit row with the state before and after', async () => {
    const held = await insertClaim(db(), { tenantId: T1, state: 'held', signals: ['fresh_account'] });
    const res = await t.call(WRITER, `/v1/console/referrals/claims/${held.id}/release`, { method: 'POST' });
    expect(res.status).toBe(200);
    expect((await body<ClaimView>(res)).state).toBe('pending');
    const [row] = await auditOf('referrals.claim.release');
    expect(row).toMatchObject({ actorId: WRITER, entityId: held.id, before: { state: 'held' }, after: { state: 'pending' } });
  });

  it('answers 409 for a claim that is not held and 403 for a reader', async () => {
    const pending = await insertClaim(db(), { tenantId: T1 });
    const release = (user: string) => t.call(user, `/v1/console/referrals/claims/${pending.id}/release`, { method: 'POST' });
    expect((await release(READER)).status).toBe(403);
    const refused = await release(WRITER);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: 'referrals.claim.transition' } });
  });

  it('answers 404 for a claim of another tenant', async () => {
    const other = await insertClaim(db(), { tenantId: T2, state: 'held' });
    expect((await t.call(WRITER, `/v1/console/referrals/claims/${other.id}/release`, { method: 'POST' })).status).toBe(404);
  });
});

describe('POST /v1/console/referrals/claims/:id/reject', () => {
  it('rejects a claim with the reason of the operator and audits it', async () => {
    const held = await insertClaim(db(), { tenantId: T1, state: 'held' });
    const res = await t.call(WRITER, `/v1/console/referrals/claims/${held.id}/reject`, json('POST', { reason: ' same device ' }));
    expect(res.status).toBe(200);
    expect(await body<ClaimView>(res)).toMatchObject({ state: 'rejected', reason: 'same device' });
    const [stored] = await db().select().from(claims).where(eq(claims.id, held.id));
    expect(stored).toMatchObject({ state: 'rejected', reason: 'same device' });
    const [row] = await auditOf('referrals.claim.reject');
    expect(row).toMatchObject({ actorId: WRITER, entityId: held.id, before: { state: 'held' }, after: { state: 'rejected', reason: 'same device' } });
  });

  it('refuses a rejection without a reason and a second rejection', async () => {
    const pending = await insertClaim(db(), { tenantId: T1 });
    const reject = (reason: string) => t.call(WRITER, `/v1/console/referrals/claims/${pending.id}/reject`, json('POST', { reason }));
    expect((await reject('  ')).status).toBe(400);
    expect((await reject('bot farm')).status).toBe(200);
    expect((await reject('again')).status).toBe(409);
  });
});

describe('/v1/console/referrals/rates', () => {
  it('shows the depth and the config rates until an operator changes them', async () => {
    expect(await body<RatesView>(await t.call(READER, '/v1/console/referrals/rates'))).toEqual({ depth: NETWORK.depth, rates: NETWORK.rates, source: 'config', fromAt: null });
  });

  it('appends the rates of an operator with the reason to the history and audits the change', async () => {
    const res = await t.call(WRITER, '/v1/console/referrals/rates', json('PUT', { rates: [1500, 250], reason: 'December push' }));
    expect(res.status).toBe(200);
    const change = await body<RateChangeView>(res);
    expect(change).toMatchObject({ rates: [1500, 250], actorId: WRITER, reason: 'December push' });
    const now = await body<RatesView>(await t.call(READER, '/v1/console/referrals/rates'));
    expect(now).toEqual({ depth: NETWORK.depth, rates: [1500, 250], source: 'history', fromAt: change.fromAt });
    const history = await body<{ rows: RateChangeView[]; total: number }>(await t.call(READER, '/v1/console/referrals/rates/history'));
    expect(history).toEqual({ rows: [change], total: 1 });
    const [row] = await auditOf('referrals.rates.set');
    expect(row).toMatchObject({ actorId: WRITER, entityId: change.id, before: { rates: NETWORK.rates, source: 'config' }, after: { rates: [1500, 250], reason: 'December push' } });
  });

  it('gives one rate per level after the depth grew, and saves that list', async () => {
    const fromAt = new Date('2026-12-01T00:00:00Z');
    await db().insert(rateHistory).values({ tenantId: T1, rates: [2000], fromAt, createdAt: fromAt });
    const now = await body<RatesView>(await t.call(READER, '/v1/console/referrals/rates'));
    expect(now).toEqual({ depth: NETWORK.depth, rates: [2000, NETWORK.rates[1]], source: 'history', fromAt: fromAt.toISOString() });
    expect((await t.call(WRITER, '/v1/console/referrals/rates', json('PUT', { rates: now.rates, reason: 'two levels' }))).status).toBe(200);
  });

  it('refuses a rate list that does not hold one rate per level and writes no row', async () => {
    const res = await t.call(WRITER, '/v1/console/referrals/rates', json('PUT', { rates: [1500], reason: 'one level' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'referrals.rates.levels' } });
    expect((await t.call(WRITER, '/v1/console/referrals/rates', json('PUT', { rates: [1500, 10_001], reason: 'too high' }))).status).toBe(400);
    expect((await t.call(READER, '/v1/console/referrals/rates', json('PUT', { rates: [1500, 250], reason: 'reader' }))).status).toBe(403);
    expect(await db().select().from(rateHistory)).toEqual([]);
  });
});

describe('GET /v1/console/referrals/network/:userId', () => {
  it('gives the rate, people and earnings of each level and the claim that brought the user in', async () => {
    // A chain of 4 users: the second one has one person on each of the two levels below it.
    const [root, user, , grandchild] = (await insertChain(db(), 4, T1)) as [string, string, string, string];
    await db()
      .insert(rewards)
      .values({ tenantId: T1, earnerId: user, sourceUserId: grandchild, depth: 2, sourceKind: 'payment', sourceId: randomUUID(), kind: 'money', amount: 50, valueMinor: 50, currency: 'USD', baseAmount: 1000 });
    const net = await body<UserNetworkView>(await t.call(READER, `/v1/console/referrals/network/${user}`));
    expect(net.userId).toBe(user);
    expect(net.invitedBy).toMatchObject({ inviterId: root, state: 'confirmed' });
    expect(net.levels).toEqual([
      { depth: 1, rate: NETWORK.rates[0], people: 1, pending: 0, earned: {} },
      { depth: 2, rate: NETWORK.rates[1], people: 1, pending: 0, earned: { money: 50 } },
    ]);
  });

  it('refuses a user id that is not a uuid', async () => {
    expect((await t.call(READER, '/v1/console/referrals/network/not-an-id')).status).toBe(400);
  });
});
