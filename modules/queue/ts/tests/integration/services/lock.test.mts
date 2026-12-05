// withKeyLock on the worker database of lw test: two processes, each with its own pool.
import { createDb, type Db } from '@launchwrighthq/db';
import { sourceDatabase } from '@launchwrighthq/db/testing';
import { fakeClock } from '@launchwrighthq/testing';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KEY_LOCK, withKeyLock } from '../../../src/index.mts';
import { rowsOf } from '../../../src/services/sql.mts';

const URL = await sourceDatabase({});
const opened: Db[] = [];
let release: () => void = () => undefined;
afterEach(async () => {
  release();
  for (const db of opened.splice(0)) await db.close();
});

async function open(max?: number): Promise<Db> {
  const db = await createDb({ driver: 'pg', url: URL, ...(max === undefined ? {} : { pool: { max } }) });
  opened.push(db);
  return db;
}

describe('withKeyLock', () => {
  it('makes a second process wait for the key and run after the first one ends', async () => {
    const key = `test.key.${process.pid}.wait`;
    const [a, b] = [await open(), await open()];
    const clock = fakeClock();
    const steps: string[] = [];
    const held = new Promise<void>((resolve) => (release = resolve));
    let started: () => void = () => undefined;
    const inside = new Promise<void>((resolve) => (started = resolve));
    const first = withKeyLock(a, key, 5_000, async () => {
      started();
      await held;
      steps.push('a');
    }, { clock });
    await inside;
    const second = withKeyLock(b, key, 5_000, async () => void steps.push('b'), { clock });
    await clock.advance(100);
    expect(steps).toEqual([]);
    release();
    await first;
    await vi.waitFor(async () => {
      await clock.advance(100);
      expect(steps).toEqual(['a', 'b']);
    });
    await second;
  });

  it('throws queue.lock.timeout when another process holds the key past the budget', async () => {
    const key = `test.key.${process.pid}.timeout`;
    const [a, b] = [await open(), await open()];
    const clock = fakeClock();
    const held = new Promise<void>((resolve) => (release = resolve));
    let started: () => void = () => undefined;
    const inside = new Promise<void>((resolve) => (started = resolve));
    const first = withKeyLock(a, key, 5_000, async () => {
      started();
      await held;
    }, { clock });
    await inside;
    const second = withKeyLock(b, key, 300, async () => 'ran', { clock }).then(
      () => undefined,
      (e: unknown) => e,
    );
    await vi.waitFor(async () => {
      await clock.advance(100);
      expect(await Promise.race([second, Promise.resolve('waiting')])).toMatchObject({ code: 'queue.lock.timeout' });
    });
    release();
    await first;
  });

  it('waits on the server with two waiters in a pool of 2 and keeps one connection free', async () => {
    const key = `test.key.${process.pid}.pool`;
    const [a, b] = [await open(), await open(2)];
    const steps: string[] = [];
    const held = new Promise<void>((resolve) => (release = resolve));
    let started: () => void = () => undefined;
    const inside = new Promise<void>((resolve) => (started = resolve));
    const first = withKeyLock(a, key, 10_000, async () => {
      started();
      await held;
    });
    await inside;
    const waiters = ['b1', 'b2'].map((name) => withKeyLock(b, key, 10_000, async () => void steps.push(name)));
    // pg_locks shows a two-int4 advisory lock as classid (the class) and objid (the key as an oid).
    const blocked = sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted
      and classid::bigint = (${KEY_LOCK}::bigint & 4294967295) and objid::bigint = (hashtext(${key})::bigint & 4294967295)`;
    await vi.waitFor(async () => expect(rowsOf<{ n: number }>(await a.execute(blocked))[0]?.n).toBe(1));
    expect(rowsOf<{ one: number }>(await b.execute(sql`select 1 as one`))[0]?.one).toBe(1);
    expect(steps).toEqual([]);
    release();
    await first;
    await Promise.all(waiters);
    expect(steps).toEqual(['b1', 'b2']);
  });
});
