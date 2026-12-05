// The leader lock on the worker database of lw test: a held connection that the server ends.
import { createDb, type Db } from '@launchwrighthq/db';
import { sourceDatabase } from '@launchwrighthq/db/testing';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LEADER_LOCK, leader, type LeaderLock } from '../../../src/index.mts';

const URL = await sourceDatabase({});
const opened: Db[] = [];
const locks: LeaderLock[] = [];
afterEach(async () => {
  for (const lock of locks.splice(0)) await lock.release();
  for (const db of opened.splice(0)) await db.close();
});

async function open(): Promise<Db> {
  const db = await createDb({ driver: 'pg', url: URL });
  opened.push(db);
  return db;
}

describe('leader', () => {
  it('stops holding when the server ends the held connection, so a second process takes the lock', async () => {
    const name = `test.leader.dead.${process.pid}`;
    const a = leader(name, await open());
    const other = await open();
    const b = leader(name, other);
    locks.push(a, b);
    expect(await a.acquire()).toBe(true);
    expect(await b.acquire()).toBe(false);

    await other.execute(
      sql`select pg_terminate_backend(pid) from pg_locks where locktype = 'advisory' and classid = ${LEADER_LOCK}::int4::oid and objid = hashtext(${name})::oid and objsubid = 2 and granted`,
    );
    await vi.waitFor(() => expect(a.held).toBe(false));
    expect(await b.acquire()).toBe(true);
    expect(await a.acquire()).toBe(false);
    expect(a.held).toBe(false);
  });

  it('checks the lock on the server at each acquire while held', async () => {
    const name = `test.leader.check.${process.pid}`;
    const a = leader(name, await open());
    const other = await open();
    const b = leader(name, other);
    locks.push(a, b);
    expect(await a.acquire()).toBe(true);
    expect(await a.acquire()).toBe(true);
    expect(await b.acquire()).toBe(false);
  });
});
