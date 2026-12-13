// The `db` fixture of TS tests: a migrated database per test
// file and a transaction per test that rolls back after the test.
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wallSleep } from 'node:timers/promises';
import { threadId } from 'node:worker_threads';
import { PGlite } from '@electric-sql/pglite';
import { LaunchwrightError, type Provider, provider } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import pg from 'pg';
import { afterAll, afterEach, beforeEach, expect } from 'vitest';
import { type Db, outermostView, pgClientDb, pgliteDb } from '../services/client.mts';
import { installedPgliteVersion, memoryPglite } from '../services/memory-pglite.mts';
import { checkTableMap, type RenameBy, type TableMap } from '../services/names.mts';
import { cleanBeforeRollback } from './committed.mts';
import { DB } from '../tokens.mts';
import { applySchema, rawFs, schemaHash, type SchemaSource, sourceDatabase, sourceMap, checkoutRoot } from './template.mts';

/** The version of the installed PGlite: a new version builds a new snapshot. */
export const PGLITE_VERSION = installedPgliteVersion();

/** The PGlite snapshot folder of the checkout: `.lw/cache/pglite`. */
export function snapshotDir(): string {
  return join(checkoutRoot(), '.lw', 'cache', 'pglite');
}

function lockHolderAlive(text: string): boolean {
  const pid = Number(text);
  // An empty file is a lock that its holder writes right now.
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') return false;
    if (code === 'EPERM') return true;
    throw new LaunchwrightError('db.testing.lock', `Cannot check pid ${pid}.`, { cause });
  }
}

/**
 * Runs `fn` while this process holds the lock file `lock` (it holds the pid). A lock of a process that
 * ended is stale and goes away. Workers of one process and other processes wait for the holder.
 */
async function withSnapshotLock<T>(lock: string, fn: () => Promise<T>): Promise<T> {
  const raw = rawFs();
  for (;;) {
    try {
      raw.writeFileSync(lock, String(process.pid), { flag: 'wx' });
      break;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'EEXIST') throw new LaunchwrightError('db.testing.lock', `Cannot create the lock ${lock}.`, { cause });
    }
    let holder: string;
    try {
      holder = fs.readFileSync(lock, 'utf8');
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw new LaunchwrightError('db.testing.lock', `Cannot read the lock ${lock}.`, { cause });
    }
    if (!lockHolderAlive(holder)) {
      raw.rmSync(lock, { force: true });
      continue;
    }
    // The holder is another worker, so the wait is in wall time. The `node:timers/promises` timer
    // stays real when a DOM unit test fakes the global setTimeout before its app boots.
    await wallSleep(50);
  }
  try {
    return await fn();
  } finally {
    raw.rmSync(lock, { force: true });
  }
}

/**
 * Gives the PGlite data folder of `source` as `<cacheDir>/<hash>.tar`, where the hash covers the
 * schema and the PGlite `version`, and builds it when the file does not exist. One worker builds
 * under a lock file; the others wait, then load it. A run with the same hash does no work.
 */
export async function pgliteSnapshot(source: SchemaSource, cacheDir: string = snapshotDir(), version: string = PGLITE_VERSION): Promise<{ file: string; built: boolean }> {
  const key = sha256(`${await schemaHash(source)}\0${version}`).slice(0, 8);
  const file = join(cacheDir, `${key}.tar`);
  if (fs.existsSync(file)) return { file, built: false };
  const raw = rawFs();
  raw.mkdirSync(cacheDir, { recursive: true });
  return withSnapshotLock(`${file}.lock`, async () => {
    if (fs.existsSync(file)) return { file, built: false };
    const client = memoryPglite();
    const db = pgliteDb(client, sourceMap(source), undefined, source.renameBy);
    let tar: Buffer;
    try {
      await applySchema(db, source);
      tar = Buffer.from(await (await client.dumpDataDir('none')).arrayBuffer());
    } finally {
      await db.close();
    }
    // A temp name of its own per process and thread, then a rename: a reader never sees half a file.
    const tmp = `${file}.${process.pid}.${threadId}.${randomBytes(4).toString('hex')}.tmp`;
    raw.writeFileSync(tmp, tar);
    raw.renameSync(tmp, file);
    return { file, built: true };
  });
}

/** The data folder of each snapshot file that this process read, so a second load reads no file. */
const snapshotBlobs = new Map<string, Blob>();

/**
 * A PGlite Db that starts from the snapshot of `source`: the first call per schema builds it, and
 * each call loads its data folder. A test app binds it with `snapshotDbProvider`, in place of
 * `createTables` after boot. Close it after the test, or let the app shutdown close it.
 */
export async function snapshotDb(source: SchemaSource, cacheDir: string = snapshotDir()): Promise<Db> {
  const { file } = await pgliteSnapshot(source, cacheDir);
  let blob = snapshotBlobs.get(file);
  if (blob === undefined) {
    blob = new Blob([fs.readFileSync(file)]);
    snapshotBlobs.set(file, blob);
  }
  return pgliteDb(new PGlite({ loadDataDir: blob }), sourceMap(source), undefined, source.renameBy);
}

/**
 * Binds `db` as `DB` after the `db` module registers, so a test app runs on a snapshot database.
 * Put it after `dbProvider` in the providers: register runs at boot, so a bare `app.instance`
 * before boot loses to the binding of the `db` module.
 */
export function snapshotDbProvider(db: Db): Provider {
  return provider({
    name: 'db-snapshot',
    requires: ['db'],
    register(app) {
      app.instance(DB, db);
    },
  });
}

const ROLLBACK = Symbol('rollback');

/** Opens a transaction on `db` that stays open until `rollback()`, which always rolls it back. */
async function openRollback(db: Db): Promise<{ tx: Db; rollback: () => Promise<void> }> {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => (release = resolve));
  let opened!: (tx: Db) => void;
  let failed!: (cause: unknown) => void;
  const ready = new Promise<Db>((resolve, reject) => {
    opened = resolve;
    failed = reject;
  });
  const done = db
    .transaction(async (tx) => {
      opened(outermostView(tx));
      await hold;
      throw ROLLBACK;
    })
    .then(
      () => undefined,
      (cause: unknown) => {
        if (cause !== ROLLBACK) throw cause;
      },
    );
  // A failed BEGIN rejects `ready`. After `ready`, a failure reaches the caller of rollback().
  void done.catch(failed);
  const tx = await ready;
  return {
    tx,
    rollback: async () => {
      release();
      await done;
    },
  };
}

export interface TestDbOptions extends SchemaSource {
  /** `pglite` (default, the unit tier) or `pg`: the worker database of the test Postgres (integration). */
  driver?: 'pglite' | 'pg';
  /** The PGlite snapshot folder. Default `.lw/cache/pglite` in the checkout. */
  cacheDir?: string;
}

export interface TestDb {
  /** The Db of the running test: a transaction that rolls back after the test. `db.transaction` opens a savepoint. */
  readonly db: Db;
}

async function baseDb(opts: TestDbOptions): Promise<Db> {
  if (opts.driver === 'pg') {
    const url = await sourceDatabase(opts, undefined, expect.getState().testPath);
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const db = pgClientDb(client, sourceMap(opts), opts.renameBy);
    await cleanBeforeRollback(db, url);
    return db;
  }
  return snapshotDb(opts, opts.cacheDir);
}

/**
 * The database of one test file. Call it at the top of the file: it registers a `beforeEach` that
 * opens the test transaction, an `afterEach` that rolls it back and an `afterAll` that closes the
 * database. PGlite loads the snapshot once per file.
 */
export async function testDb(opts: TestDbOptions = {}): Promise<TestDb> {
  const base = await baseDb(opts);
  let open: { tx: Db; rollback: () => Promise<void> } | null = null;
  beforeEach(async () => {
    open = await openRollback(base);
  });
  afterEach(async () => {
    const closing = open;
    open = null;
    await closing?.rollback();
  });
  afterAll(() => base.close());
  return {
    get db(): Db {
      if (open === null) throw new LaunchwrightError('db.testing.outside', 'testDb().db is only open inside a test. Read it in it(), not at the top of the file.');
      return open.tx;
    },
  };
}

/** An in-memory PGlite Db with the given tables, under `opts.tableMap` applied as `opts.renameBy` says. Close it after the test. */
export async function createTestDb(tables: SchemaSource['tables'] = [], opts: { tableMap?: TableMap; renameBy?: RenameBy } = {}): Promise<Db> {
  const db = pgliteDb(memoryPglite(), opts.tableMap === undefined ? undefined : checkTableMap(opts.tableMap), undefined, opts.renameBy);
  await applySchema(db, { tables });
  return db;
}
