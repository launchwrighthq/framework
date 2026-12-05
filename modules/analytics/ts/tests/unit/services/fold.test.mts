import { type Db, FoldHookRegistry } from '@launchwrighthq/db';
import { foldContext, foldTwice, recordingFoldHook } from '@launchwrighthq/db/testing';
import { and, asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyticsEvents as ev } from '../../../src/index.mts';
import { analyticsFoldHook, type FoldPayload, moveEvents } from '../../../src/services/fold.mts';
import { type Setup, setup, T1, T2 } from '../../support/setup.mts';

let s: Setup;
beforeEach(async () => {
  s = await setup();
});
afterEach(async () => {
  await s.db.close();
});

async function actorsOf(tenantId: string): Promise<string[]> {
  const rows = await s.db.select({ actorId: ev.actorId }).from(ev).where(eq(ev.tenantId, tenantId)).orderBy(asc(ev.name));
  return rows.map((r) => r.actorId);
}

async function seed(): Promise<void> {
  await s.analytics.track('a.one', {}, { userId: 'old', tenantId: T1 });
  await s.analytics.track('b.two', {}, { userId: 'old', tenantId: T1 });
  await s.analytics.track('c.three', {}, { userId: 'kept', tenantId: T1 });
  await s.analytics.track('d.four', {}, { userId: 'old', tenantId: T2 });
}

describe('analyticsFoldHook', () => {
  it('moves the events of the folded user to the kept user and is safe to run twice', async () => {
    await seed();
    const { once, twice } = await foldTwice(analyticsFoldHook(), { db: s.db, tenantId: T1, from: 'old', into: 'kept', read: () => actorsOf(T1) });
    expect(once).toEqual(['kept', 'kept', 'kept']);
    expect(twice).toEqual(once);
    expect(await actorsOf(T2)).toEqual(['old']);
  });

  it('queues the move in the merge transaction when a dispatch is given', async () => {
    await seed();
    const queued: Array<{ tx: Db; payload: FoldPayload }> = [];
    const hook = analyticsFoldHook({ dispatch: async (tx, payload) => queued.push({ tx, payload }) });
    await s.db.transaction((tx) => hook.fold(foldContext(tx, { db: s.db, tenantId: T1, from: 'old', into: 'kept' })));
    expect(queued.map((q) => q.payload)).toEqual([{ tenantId: T1, from: 'old', into: 'kept' }]);
    expect(await actorsOf(T1)).toEqual(['old', 'old', 'kept']);
    expect(await moveEvents(s.db, queued[0]!.payload)).toBe(2);
    expect(await actorsOf(T1)).toEqual(['kept', 'kept', 'kept']);
  });

  it('adopts the events of a visitor at sign-in', async () => {
    await s.analytics.track('page.view', {}, { userId: 'visitor-1', tenantId: T1 });
    await s.db.transaction(async (tx) => {
      await analyticsFoldHook().adoptVisitor?.({ tx, tenantId: T1, visitorId: 'visitor-1', userId: 'user-1', now: new Date(0) });
    });
    const rows = await s.db.select({ actorId: ev.actorId }).from(ev).where(and(eq(ev.tenantId, T1), eq(ev.name, 'page.view')));
    expect(rows).toEqual([{ actorId: 'user-1' }]);
  });

  it('runs after a hook of a lower order and never refuses or ranks', async () => {
    const money = recordingFoldHook<Db>('money', 10);
    const registry = new FoldHookRegistry<Db>().register(analyticsFoldHook()).register(money);
    expect(registry.list().map((h) => h.module)).toEqual(['money', 'analytics']);
    const hook = registry.list()[1]!;
    expect(await hook.refuse({ db: s.db, tenantId: T1, from: 'old', into: 'kept' })).toBeNull();
    expect(await hook.rank({ db: s.db, tenantId: T1, userId: 'kept' })).toBeNull();
  });
});
