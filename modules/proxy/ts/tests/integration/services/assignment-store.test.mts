// The unique live index under two real connections. PGlite runs one transaction at a time, so these
// cases run on the test Postgres of lw test.
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { proxyAssignments, proxyTables } from '../../../src/schema.mts';
import { insertExit, makePool, sealedBox } from '../../support/pool.mts';

const worker = await committedDb({ tables: proxyTables });
const open: Db[] = [];

afterAll(async () => {
  for (const db of open) await db.close();
});

async function poolDb(): Promise<Db> {
  const db = await createDb({ driver: 'pg', url: worker.url });
  open.push(db);
  return db;
}

describe('AssignmentStore.write under a race', () => {
  it('leaves one live row for two concurrent assigns of one holder and task', async () => {
    const db = await poolDb();
    const box = sealedBox();
    for (const id of ['a', 'b']) await insertExit(worker.db, box, { profile: 'dc', id, country: 'US', ip: `198.51.100.${id === 'a' ? 1 : 2}` }, new Date('2026-11-16T12:00:00Z'));
    const pool = makePool(db, { profiles: { dc: { driver: 'fake' } }, tasks: { t: 'dc' } }, { box });
    const [x, y] = await Promise.all([pool.assign('h', 't'), pool.assign('h', 't')]);
    const live = await worker.db
      .select({ id: proxyAssignments.id })
      .from(proxyAssignments)
      .where(and(eq(proxyAssignments.holder, 'h'), isNull(proxyAssignments.releasedAt)));
    expect({ live: live.length, same: x?.id === y?.id, id: x?.id }).toEqual({ live: 1, same: true, id: live[0]?.id });
  });

  it('keeps maxPerExit when two holders race for the last place on one exit', async () => {
    const db = await poolDb();
    const box = sealedBox();
    await insertExit(worker.db, box, { profile: 'dc', id: 'a', country: 'US', ip: '198.51.100.1' }, new Date('2026-11-16T12:00:00Z'));
    const pool = makePool(db, { profiles: { dc: { driver: 'fake' } }, tasks: { t: { chain: 'dc', maxPerExit: 1 } } }, { box });
    const results = await Promise.allSettled([pool.assign('h1', 't'), pool.assign('h2', 't')]);
    const live = await worker.db.select({ holder: proxyAssignments.holder }).from(proxyAssignments).where(isNull(proxyAssignments.releasedAt));
    expect({ live: live.length, won: results.filter((r) => r.status === 'fulfilled').length }).toEqual({ live: 1, won: 1 });
    const lost = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(['proxy.unavailable', 'proxy.assign.race']).toContain((lost?.reason as { code?: string }).code);
  });
});
