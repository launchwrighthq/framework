// The synthetic check "Merge": two accounts merge, each module's fold hook runs
// once in its own transaction, and the ledger holds the merge row.
import { DB } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { RBAC } from '@launchwrighthq/rbac';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACCOUNT_MERGER, AUTH_FOLD_HOOKS, DEVICES, events, FoldHookRegistry, identities, rbacFoldHook, SESSIONS, USERS } from '../../../src/index.mts';
import { type RecordingFoldHook, recordingFoldHook } from '../../../src/testing/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
let money: RecordingFoldHook;
let notes: RecordingFoldHook;
const SYSTEM = { userId: 'system', tenantId: TENANT, via: 'system' as const };

async function boot(opts: { failNotes?: boolean } = {}): Promise<void> {
  money = recordingFoldHook('money', 10);
  notes = recordingFoldHook('notes', 60, opts.failNotes === true ? { failOnce: new Error('notes table is locked') } : {});
  t = await testApp({ register: (app) => app.instance(AUTH_FOLD_HOOKS, new FoldHookRegistry().register(rbacFoldHook).register(notes).register(money)) });
}

async function user(email: string, identity = true): Promise<string> {
  const made = await t.app.get(USERS).create(TENANT, { email });
  if (identity) await t.app.get(USERS).link(TENANT, made.id, { provider: 'email', subject: email, email, emailVerified: true });
  return made.id;
}

afterEach(async () => {
  await t.close();
});

describe('AccountMerger', () => {
  beforeEach(async () => {
    await boot();
  });

  it('runs each fold hook once in order and writes a done ledger row', async () => {
    const keep = await user('ada@example.com');
    const fold = await user('ada.old@example.com');
    const row = await t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: fold, into: keep, origin: 'console', actor: 'system' });
    expect(money.folds()).toBe(1);
    expect(notes.folds()).toBe(1);
    expect(row).toMatchObject({ state: 'done', fromUserId: fold, intoUserId: keep, origin: 'console', stepsDone: ['money', 'rbac', 'notes', 'core'] });
    expect(row.finishedAt).not.toBeNull();
  });

  it('keeps a tombstone that canonical follows to the kept user', async () => {
    const keep = await user('ada@example.com');
    const fold = await user('ada.old@example.com');
    await t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: fold, into: keep, origin: 'console', actor: 'system' });
    const users = t.app.get(USERS);
    expect(await users.find(TENANT, fold)).toMatchObject({ status: 'merged', mergedIntoId: keep, email: null });
    expect((await users.canonical(TENANT, fold))?.id).toBe(keep);
  });

  it('moves the identities of a new provider and drops the folded one of a held provider', async () => {
    const keep = await user('ada@example.com');
    const fold = await user('ada.old@example.com');
    await t.app.get(USERS).link(TENANT, fold, { provider: 'telegram', subject: '4242' });
    await t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: fold, into: keep, origin: 'console', actor: 'system' });
    const rows = await t.app.get(DB).select({ provider: identities.provider, subject: identities.subject }).from(identities).where(eq(identities.userId, keep));
    expect(rows.sort((x, y) => x.provider.localeCompare(y.provider))).toEqual([
      { provider: 'email', subject: 'ada@example.com' },
      { provider: 'telegram', subject: '4242' },
    ]);
  });

  it('moves the live session of the folded user to the kept user with the same token', async () => {
    const keep = await user('ada@example.com');
    const fold = await user('ada.old@example.com');
    const sessions = t.app.get(SESSIONS);
    const caller = await sessions.create({ tenantId: TENANT, userId: fold, method: 'test', place: {} });
    await t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: fold, into: keep, origin: 'link', actor: fold });
    expect((await sessions.verify(caller.token))?.userId).toBe(keep);
  });

  it('keeps the session of a caller who is the kept user on a device that both users share', async () => {
    const keep = await user('ada@example.com');
    const fold = await user('ada.old@example.com');
    const devices = t.app.get(DEVICES);
    const report = { deviceKey: 'shared-browser-01' };
    const foldDevice = (await devices.seen({ tenantId: TENANT, userId: fold }, report, {})).device;
    const keepDevice = (await devices.seen({ tenantId: TENANT, userId: keep }, report, {})).device;
    const sessions = t.app.get(SESSIONS);
    const stale = await sessions.create({ tenantId: TENANT, userId: fold, method: 'test', place: {}, deviceId: foldDevice.id });
    const caller = await sessions.create({ tenantId: TENANT, userId: keep, method: 'test', place: {}, deviceId: keepDevice.id });
    await t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: fold, into: keep, origin: 'link', actor: keep, sessionId: caller.session.id });
    expect((await sessions.verify(caller.token))?.userId).toBe(keep);
    expect(await sessions.verify(stale.token)).toBeNull();
  });

  it('gives the kept user the role grants of both users', async () => {
    const keep = await user('ada@example.com');
    const fold = await user('ada.old@example.com');
    const rbac = t.app.get(RBAC);
    const role = await rbac.createRole(SYSTEM, { slug: 'support', label: 'Support' });
    await rbac.assign(SYSTEM, fold, role.id, TENANT);
    await t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: fold, into: keep, origin: 'console', actor: 'system' });
    expect((await rbac.rolesOf(keep, TENANT)).map((r) => r.slug)).toEqual(['support']);
  });

  it('writes a merged event for the kept user', async () => {
    const keep = await user('ada@example.com');
    const fold = await user('ada.old@example.com');
    const row = await t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: fold, into: keep, origin: 'console', actor: 'system' });
    const rows = await t.app.get(DB).select().from(events).where(eq(events.kind, 'merged'));
    expect(rows.map((e) => ({ userId: e.userId, detail: e.detail }))).toEqual([{ userId: keep, detail: { mergeId: row.id, origin: 'console' } }]);
  });

  it('refuses a merged user with 409 auth.merge.state', async () => {
    const keep = await user('ada@example.com');
    const fold = await user('ada.old@example.com');
    const merger = t.app.get(ACCOUNT_MERGER);
    await merger.merge({ tenantId: TENANT, from: fold, into: keep, origin: 'console', actor: 'system' });
    await expect(merger.merge({ tenantId: TENANT, from: fold, into: keep, origin: 'console', actor: 'system' })).rejects.toMatchObject({ status: 409, code: 'auth.merge.state' });
  });

  it('keeps the tie keeper when no hook ranks a user higher', async () => {
    const a = await user('a@example.com', false);
    const b = await user('b@example.com', false);
    expect(await t.app.get(ACCOUNT_MERGER).decide(TENANT, a, b, b)).toMatchObject({ action: 'fold', from: a, into: b });
  });
});

describe('AccountMerger decide', () => {
  const weights: Record<string, number> = {};

  beforeEach(async () => {
    t = await testApp({ register: (app) => app.instance(AUTH_FOLD_HOOKS, new FoldHookRegistry().register(recordingFoldHook('ledger', 10, { rank: weights }))) });
  });

  it('keeps the user with the higher rank weight over the tie keeper', async () => {
    const a = await user('a@example.com', false);
    const b = await user('b@example.com', false);
    weights[a] = 5;
    expect(await t.app.get(ACCOUNT_MERGER).decide(TENANT, a, b, b)).toMatchObject({ action: 'fold', from: b, into: a, weights: { [a]: 5, [b]: 0 } });
  });
});

describe('AccountMerger refusal', () => {
  beforeEach(async () => {
    t = await testApp({ register: (app) => app.instance(AUTH_FOLD_HOOKS, new FoldHookRegistry().register(recordingFoldHook('subscriptions', 10, { refuse: 'both_subscribed' }))) });
  });

  it('refuses with the reason and the module of the hook', async () => {
    const a = await user('a@example.com', false);
    const b = await user('b@example.com', false);
    expect(await t.app.get(ACCOUNT_MERGER).decide(TENANT, a, b, b)).toEqual({ action: 'refuse', reason: 'both_subscribed', module: 'subscriptions' });
  });

  it('refuses two users that hold one provider with two subjects', async () => {
    const a = await user('a@example.com', false);
    const b = await user('b@example.com', false);
    await t.app.get(USERS).link(TENANT, a, { provider: 'telegram', subject: '1001' });
    await t.app.get(USERS).link(TENANT, b, { provider: 'telegram', subject: '1002' });
    expect(await t.app.get(ACCOUNT_MERGER).decide(TENANT, a, b, b)).toEqual({ action: 'refuse', reason: 'provider_conflict', module: 'auth' });
  });
});

describe('AccountMerger with identities.many', () => {
  // Two users that hold one provider with two subjects.
  const pair = async (provider: string): Promise<[string, string]> => {
    const [a, b] = [await user('a@example.com', false), await user('b@example.com', false)];
    await t.app.get(USERS).link(TENANT, a, { provider, subject: 'one' });
    await t.app.get(USERS).link(TENANT, b, { provider, subject: 'two' });
    return [a, b];
  };

  beforeEach(async () => {
    t = await testApp({ auth: { identities: { many: ['device'] } } });
  });

  it('merges two users that hold a listed provider and keeps both identities', async () => {
    const [a, b] = await pair('device');
    expect(await t.app.get(ACCOUNT_MERGER).decide(TENANT, a, b, b)).toMatchObject({ action: 'fold', from: a, into: b });
    await t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: a, into: b, origin: 'link', actor: a });
    expect((await t.app.get(USERS).identitiesOf(TENANT, b)).map((i) => i.subject).sort()).toEqual(['one', 'two']);
  });

  it('still refuses two users that hold another provider', async () => {
    const [a, b] = await pair('telegram');
    expect(await t.app.get(ACCOUNT_MERGER).decide(TENANT, a, b, b)).toMatchObject({ action: 'refuse', reason: 'provider_conflict' });
  });

  it('links a second identity of a listed provider only', async () => {
    const [a] = await pair('device');
    const users = t.app.get(USERS);
    await users.link(TENANT, a, { provider: 'device', subject: 'three' });
    await users.assertProviderFree(TENANT, a, 'device');
    await users.link(TENANT, a, { provider: 'telegram', subject: '1' });
    await expect(users.link(TENANT, a, { provider: 'telegram', subject: '2' })).rejects.toMatchObject({ status: 409, code: 'auth.identity.provider' });
  });

  it('unlinks one identity by id and leaves the other of the provider', async () => {
    const [a] = await pair('device');
    const users = t.app.get(USERS);
    await users.link(TENANT, a, { provider: 'device', subject: 'three' });
    const lost = (await users.identitiesOf(TENANT, a)).find((i) => i.subject === 'one');
    await users.unlink(TENANT, a, 'device', { id: lost?.id });
    expect((await users.identitiesOf(TENANT, a)).map((i) => i.subject)).toEqual(['three']);
    await expect(users.unlink(TENANT, a, 'device')).rejects.toMatchObject({ code: 'auth.identity.last' });
  });
});

describe('AccountMerger resume', () => {
  beforeEach(async () => {
    await boot({ failNotes: true });
  });

  it('marks a failed step and resumes after it without a second run of a done hook', async () => {
    const keep = await user('ada@example.com');
    const fold = await user('ada.old@example.com');
    const merger = t.app.get(ACCOUNT_MERGER);
    const err = await merger.merge({ tenantId: TENANT, from: fold, into: keep, origin: 'console', actor: 'system' }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect((err as LaunchwrightError).code).toBe('auth.merge.step');
    const [failed] = await merger.list(TENANT, { userId: keep, page: 1, pageSize: 5 });
    expect(failed).toMatchObject({ state: 'failed', stepsDone: ['money', 'rbac'], error: 'notes: notes table is locked' });
    const done = await merger.resume(TENANT, failed?.id ?? '');
    expect(done).toMatchObject({ state: 'done', stepsDone: ['money', 'rbac', 'notes', 'core'] });
    expect(money.folds()).toBe(1);
    expect(notes.folds()).toBe(1);
  });
});
