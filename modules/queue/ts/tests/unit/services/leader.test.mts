import { type Db, openDb } from '@launchwrighthq/db';
import { afterEach, describe, expect, it } from 'vitest';
import { leader, type LeaderLock } from '../../../src/index.mts';

const dbs: Db[] = [];
const locks: LeaderLock[] = [];
afterEach(async () => {
  for (const lock of locks.splice(0)) await lock.release();
  for (const db of dbs.splice(0)) await db.close();
});

describe('leader', () => {
  it('gives the PGlite lock to one of two concurrent acquires', async () => {
    const db = openDb({ driver: 'pglite' });
    dbs.push(db);
    const a = leader('test.leader.race', db);
    const b = leader('test.leader.race', db);
    locks.push(a, b);
    const won = await Promise.all([a.acquire(), b.acquire()]);
    expect(won.filter(Boolean)).toEqual([true]);
  });

  it('frees the PGlite name after a release, so another lock takes it', async () => {
    const db = openDb({ driver: 'pglite' });
    dbs.push(db);
    const a = leader('test.leader.free', db);
    const b = leader('test.leader.free', db);
    locks.push(a, b);
    expect(await a.acquire()).toBe(true);
    await a.release();
    expect(await b.acquire()).toBe(true);
  });
});
