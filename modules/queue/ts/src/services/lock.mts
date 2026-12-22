// Keyed locks with a wait budget: one holder per key across the process and across processes.
import { type Db, isSqlState, lockClass, SQLSTATE } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, type Logger, systemClock } from '@launchwrighthq/kernel';
import { sql } from 'drizzle-orm';
import { rowsOf } from './sql.mts';

/** The advisory lock class of `withKeyLock` (`queue.key`). The object key is `hashtext(key)`. */
export const KEY_LOCK = lockClass('queue.key');

export interface KeyLockOptions {
  /** The clock of the wait. Default `systemClock`. */
  clock?: Clock;
  /** Gets one `queue.lock.timeout` line when the wait runs out. */
  log?: Logger;
}

/** The callers in this process that wait for each key, per database object. */
const queues = new WeakMap<object, Map<string, Promise<void>>>();

function timeout(key: string, waitMs: number, holder: string): LaunchwrightError {
  return new LaunchwrightError('queue.lock.timeout', `Lock "${key}" was not free within ${waitMs} ms: ${holder} holds it.`, { context: { key, waitMs } });
}

/** Waits for `ahead` until `deadline`. Throws `queue.lock.timeout` when the deadline comes first. */
async function waitTurn(ahead: Promise<void>, deadline: number, clock: Clock, key: string, waitMs: number): Promise<void> {
  const timer = new AbortController();
  const late = clock.sleep(Math.max(0, deadline - clock.now()), timer.signal).then(
    () => 'late' as const,
    () => 'turn' as const,
  );
  const outcome = await Promise.race([ahead.then(() => 'turn' as const), late]);
  timer.abort();
  if (outcome === 'late') throw timeout(key, waitMs, 'an earlier caller in this process');
}

/**
 * Takes the advisory lock of `key` on `conn` with the blocking `pg_advisory_lock`: the server
 * queues the wait, and no loop runs on the connection. `lock_timeout` is `leftMs` for that one
 * statement, and `statement_timeout` is off for it, so only the budget of the caller ends the wait.
 * Both are set in a transaction (a savepoint when `conn` is in one), so a timeout leaves the caller's
 * transaction usable. The session lock outlives that transaction. With no time left, it tries once.
 */
async function lockOn(conn: Db, key: string, leftMs: number, waitMs: number): Promise<void> {
  if (leftMs <= 0) {
    const rows = rowsOf<{ ok: boolean }>(await conn.execute(sql`select pg_try_advisory_lock(${KEY_LOCK}::int4, hashtext(${key})) as ok`));
    if (rows[0]?.ok !== true) throw timeout(key, waitMs, 'another process');
    return;
  }
  try {
    await conn.transaction(async (tx) => {
      const [prev] = rowsOf<{ lock: string; statement: string }>(
        await tx.execute(sql`select current_setting('lock_timeout') as lock, current_setting('statement_timeout') as statement`),
      );
      await tx.execute(sql`select set_config('lock_timeout', ${`${Math.ceil(leftMs)}ms`}, true), set_config('statement_timeout', '0', true)`);
      await tx.execute(sql`select pg_advisory_lock(${KEY_LOCK}::int4, hashtext(${key}))`);
      await tx.execute(sql`select set_config('lock_timeout', ${prev?.lock ?? '0'}, true), set_config('statement_timeout', ${prev?.statement ?? '0'}, true)`);
    });
  } catch (cause) {
    if (!isSqlState(cause, SQLSTATE.lockNotAvailable)) throw cause;
    throw new LaunchwrightError('queue.lock.timeout', timeout(key, waitMs, 'another process').message, { cause, context: { key, waitMs } });
  }
}

/**
 * Runs `fn` while it holds `key` alone, in this process and across processes, after a wait of at
 * most `waitMs`. Callers in this process queue in arrival order and hold no connection. With `pg`,
 * the first caller then waits on the server for advisory lock `(KEY_LOCK, hashtext(key))` under
 * `lock_timeout`, on one connection. With PGlite, the queue of this process is the whole lock.
 * Every caller runs `fn`, one at a time; a wait that runs out throws `queue.lock.timeout` and `fn`
 * does not run. An error of `fn` goes to the caller after the lock is free.
 */
export async function withKeyLock<T>(db: Db, key: string, waitMs: number, fn: () => Promise<T>, opts: KeyLockOptions = {}): Promise<T> {
  const clock = opts.clock ?? systemClock;
  const deadline = clock.now() + waitMs;
  const byKey = queues.get(db.orm) ?? new Map<string, Promise<void>>();
  queues.set(db.orm, byKey);
  const ahead = byKey.get(key);
  let done: () => void = () => undefined;
  // Made now, so a caller that times out still gives its place to the next one.
  const mine = new Promise<void>((resolve) => (done = resolve));
  const tail = (ahead ?? Promise.resolve()).then(() => mine);
  byKey.set(key, tail);
  try {
    if (ahead !== undefined) await waitTurn(ahead, deadline, clock, key, waitMs);
    if (db.dialect !== 'pg') return await fn();
    return await db.connection(async (conn) => {
      await lockOn(conn, key, deadline - clock.now(), waitMs);
      try {
        return await fn();
      } finally {
        await conn.execute(sql`select pg_advisory_unlock(${KEY_LOCK}::int4, hashtext(${key}))`);
      }
    });
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'queue.lock.timeout') opts.log?.warn('queue.lock.timeout', { key, waitMs });
    throw err;
  } finally {
    done();
    void tail.then(() => {
      if (byKey.get(key) === tail) byKey.delete(key);
    });
  }
}
