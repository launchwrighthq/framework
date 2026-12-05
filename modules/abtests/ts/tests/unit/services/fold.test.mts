import { randomUUID } from 'node:crypto';
import { ACCOUNT_MERGER } from '@launchwrighthq/auth';
import { ACCOUNT_FOLD_HOOKS, DB, type Db, type FoldHookRegistry } from '@launchwrighthq/db';
import { foldTwice, recordingFoldHook } from '@launchwrighthq/db/testing';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { abtestsFoldHook } from '../../../src/index.mts';
import { insertAbtestEvents } from '../../../src/testing/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
let db: Db;
beforeEach(async () => {
  t = await testApp();
  db = t.app.get(DB);
});
afterEach(async () => {
  await t.close();
});

const at = (h: number) => new Date(Date.UTC(2026, 10, 12, h));

async function rows(): Promise<Array<{ user_id: string; test: string; group_name: string; kind: string }>> {
  const r = (await db.execute(sql`select user_id, test, group_name, kind from abtests_events order by test, at, kind`)) as unknown as {
    rows: Array<{ user_id: string; test: string; group_name: string; kind: string }>;
  };
  return r.rows;
}

describe('abtestsFoldHook', () => {
  it('keeps the earlier exposure per test and moves every row to the kept user, safe to run twice', async () => {
    const from = randomUUID();
    const into = randomUUID();
    await insertAbtestEvents(db, [
      // home.hero: `from` saw it first in another group, so the rows of `into` go.
      { tenantId: TENANT, userId: from, test: 'home.hero', groupName: 'bold', at: at(1) },
      { tenantId: TENANT, userId: into, test: 'home.hero', groupName: 'plain', at: at(2) },
      // pricing.page: `into` saw it first in another group, so the rows of `from` go.
      { tenantId: TENANT, userId: into, test: 'pricing.page', groupName: 'a', at: at(1) },
      { tenantId: TENANT, userId: from, test: 'pricing.page', groupName: 'b', at: at(3) },
    ]);
    const { once, twice } = await foldTwice(abtestsFoldHook, { db, tenantId: TENANT, from, into, read: rows });
    expect(once).toEqual([
      { user_id: into, test: 'home.hero', group_name: 'bold', kind: 'exposed' },
      { user_id: into, test: 'pricing.page', group_name: 'a', kind: 'exposed' },
    ]);
    expect(twice).toEqual(once);
  });

  it('runs once in a merge of the account ledger, beside the hooks of other modules', async () => {
    const hooks = t.app.get(ACCOUNT_FOLD_HOOKS) as FoldHookRegistry<Db>;
    const notes = recordingFoldHook<Db>('notes', 90);
    hooks.register(notes);
    expect(hooks.list().map((h) => h.module)).toContain('abtests');
    const a = await t.signIn();
    const b = await t.signIn();
    await insertAbtestEvents(db, [{ tenantId: TENANT, userId: a.userId, test: 'home.hero', groupName: 'plain', at: at(1) }]);
    await t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: a.userId, into: b.userId, origin: 'console', actor: 'system' });
    expect(notes.folds()).toBe(1);
    expect((await rows()).map((r) => r.user_id)).toEqual([b.userId]);
  });
});
