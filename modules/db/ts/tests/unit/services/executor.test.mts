import { LaunchwrightError } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { col, type Db, table, withTx, type WriteOptions } from '../../../src/index.mts';
import { createTestDb } from '../../../src/testing/index.mts';

const notes = table('demo', 'notes', { id: col.id(), title: col.text() });

class NoteStore {
  cached: number | undefined = 1;

  constructor(
    protected readonly db: Db,
    protected readonly deps: { db: Db } = { db },
  ) {}

  async add(title: string, opts: WriteOptions = {}): Promise<number> {
    if (opts.tx) return withTx(this, opts.tx).add(title);
    this.cached = undefined;
    await this.db.insert(notes).values({ title });
    return this.db.$count(notes);
  }

  async addByDeps(title: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx, 'deps.db').addByDeps(title);
    await this.deps.db.insert(notes).values({ title });
  }
}

class LazyNotes {
  constructor(private readonly db: () => Db) {}

  async add(title: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).add(title);
    await this.db().insert(notes).values({ title });
  }
}

let db: Db;

beforeEach(async () => {
  db = await createTestDb([notes]);
});

afterEach(async () => {
  await db.close();
});

async function rolledBack(fn: (tx: Db) => Promise<unknown>): Promise<void> {
  const rollback = new LaunchwrightError('test.rollback', 'The caller rolls its transaction back.');
  await expect(
    db.transaction(async (tx) => {
      await fn(tx);
      throw rollback;
    }),
  ).rejects.toBe(rollback);
}

describe('withTx', () => {
  it('runs the reads and writes of a method in the transaction of the caller', async () => {
    const store = new NoteStore(db);
    await rolledBack(async (tx) => {
      // The count reads through the transaction too, so it sees the row before the commit.
      expect(await store.add('kept in tx', { tx })).toBe(1);
    });
    expect(await db.$count(notes)).toBe(0);
  });

  it('writes a field that the method sets on the service itself', async () => {
    const store = new NoteStore(db);
    await db.transaction((tx) => store.add('cleared', { tx }));
    expect(store.cached).toBeUndefined();
    expect(await db.$count(notes)).toBe(1);
  });

  it('replaces a Db inside an object field named with a dot', async () => {
    const store = new NoteStore(db);
    await rolledBack((tx) => store.addByDeps('in deps', { tx }));
    expect(await db.$count(notes)).toBe(0);
  });

  it('gives a function field the transaction in function form', async () => {
    const store = new LazyNotes(() => db);
    await rolledBack((tx) => store.add('lazy', { tx }));
    expect(await db.$count(notes)).toBe(0);
  });

  it('gives the service itself without a transaction', () => {
    const store = new NoteStore(db);
    expect(withTx(store, undefined)).toBe(store);
  });
});
