// The modals fold hook: a merge moves the show records to the kept user, and a
// sign-in moves the records of the visitor to the user (the modal part of "Visitor to user", 3.3).
import { ACCOUNT_MERGER, AUTH_FOLD_HOOKS, FoldHookRegistry, merges, rbacFoldHook, VISITORS } from '@launchwrighthq/auth';
import { foldTwice, type RecordingFoldHook, recordingFoldHook } from '@launchwrighthq/auth/testing';
import { DB } from '@launchwrighthq/db';
import { asc, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { modalsEvents, modalsFoldHook } from '../../../src/index.mts';
import { shownEvent, signedIn, TENANT, type TestApp, testApp, visitor } from '../../support/app.mts';

let t: TestApp | undefined;
let beside: RecordingFoldHook;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

/** The app with the rbac hook and a recording hook beside the modals hook. */
async function boot(): Promise<TestApp> {
  beside = recordingFoldHook('beside', 90);
  t = await testApp({ register: (app) => app.instance(AUTH_FOLD_HOOKS, new FoldHookRegistry().register(rbacFoldHook).register(beside)) });
  return t;
}

const owners = async (app: TestApp) =>
  (await app.app.get(DB).select({ userId: modalsEvents.userId, visitorId: modalsEvents.visitorId, modal: modalsEvents.modal }).from(modalsEvents).orderBy(asc(modalsEvents.modal))).map(
    (r) => `${r.modal}:${r.userId ?? `visitor ${r.visitorId}`}`,
  );

describe('modalsFoldHook', () => {
  it('moves the records of the folded user and is safe to run twice', async () => {
    const app = await boot();
    const ada = await signedIn(app);
    const bob = await signedIn(app);
    await app.post(shownEvent('welcome'), ada);
    await app.post(shownEvent('offer'), bob);
    const { once, twice } = await foldTwice(modalsFoldHook, { db: app.app.get(DB), tenantId: TENANT, from: bob.userId, into: ada.userId, read: () => owners(app) });
    expect(once).toEqual([`offer:${ada.userId}`, `welcome:${ada.userId}`]);
    expect(twice).toEqual(once);
  });

  it('runs once in a merge of two accounts beside the other hooks', async () => {
    const app = await boot();
    const ada = await signedIn(app);
    const bob = await signedIn(app);
    await app.post(shownEvent('offer'), bob);
    const row = await app.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: bob.userId, into: ada.userId, origin: 'console', actor: 'system' });
    const [ledger] = await app.app.get(DB).select({ steps: merges.stepsDone, state: merges.state }).from(merges).where(eq(merges.id, row.id));
    expect([await owners(app), beside.folds(), ledger?.state, ledger?.steps.filter((s) => s === 'modals').length]).toEqual([[`offer:${ada.userId}`], 1, 'done', 1]);
  });

  it('carries the records of a visitor over to the user at sign-in', async () => {
    const app = await boot();
    const guest = await visitor(app);
    await app.post(shownEvent('welcome'), guest);
    const ada = await signedIn(app);
    await app.app.get(VISITORS).attach(TENANT, guest.visitorId, ada.userId);
    expect(await owners(app)).toEqual([`welcome:${ada.userId}`]);
  });

  it('keeps the records of other users where they are', async () => {
    const app = await boot();
    const ada = await signedIn(app);
    const bob = await signedIn(app);
    const cy = await signedIn(app);
    await app.post(shownEvent('welcome'), cy);
    await app.app.get(DB).transaction((tx) => modalsFoldHook.fold({ tx, tenantId: TENANT, from: bob.userId, into: ada.userId, origin: 'link', now: new Date(0), mergeId: '00000000-0000-7000-8000-000000000001' }));
    expect(await owners(app)).toEqual([`welcome:${cy.userId}`]);
  });
});
