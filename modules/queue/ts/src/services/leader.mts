// The leader lock: one holder per name across every process on the database (Postgres advisory lock).
import { type Db, lockClass, type ReservedConnection } from '@launchwrighthq/db';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { type SQL, sql } from 'drizzle-orm';

/** The advisory lock class of the leader lock (`queue.leader`). The object key is `hashtext(name)`. */
export const LEADER_LOCK = lockClass('queue.leader');

export interface LeaderLock {
  readonly name: string;
  /**
   * Takes the lock when it is free. True when this holder has it. A call while held checks that the
   * held connection still has the lock on the server; when it has not (the connection died), the
   * call drops that connection and tries to take the lock again on a new one.
   */
  acquire(): Promise<boolean>;
  /** Gives the lock back. A call without the lock does nothing. */
  release(): Promise<void>;
  /** True while this holder has the lock. False at once when the held connection reports an error. */
  readonly held: boolean;
}

// PGlite has one session per process, so session locks do not exclude two holders in it.
// The names held in each PGlite database exclude them in this process.
const pgliteHeld = new WeakMap<object, Set<string>>();

function asError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(messageOf(cause));
}

/** The `ok` column of the first row of `query` on `on`. */
async function okOf(on: Db, query: SQL): Promise<boolean> {
  const res = (await on.execute(query)) as unknown as { rows: Array<{ ok: boolean }> };
  return res.rows[0]?.ok === true;
}

/**
 * A leader lock on `db`. With `pg`, the lock lives on one connection that
 * `db.reserve()` holds until `release()`. The lock ends when that connection ends, so a crashed
 * leader frees it. Each `acquire()` while held checks the lock on the server, and an error of the
 * held connection (`lost`) clears `held` at once, so a dead connection never keeps `held` true while
 * a second process takes the lock. Python takes the same lock with the same class and `hashtext(name)`.
 */
export function leader(name: string, db: Db): LeaderLock {
  let conn: ReservedConnection | undefined;
  let held = false;
  const key = sql`${LEADER_LOCK}::int4, hashtext(${name})`;
  /** True when the session holds leader lock `name`: the two-key advisory lock in `pg_locks`. */
  const holds = sql`select exists(
    select 1 from pg_locks
    where locktype = 'advisory' and classid = ${LEADER_LOCK}::int4::oid and objid = hashtext(${name})::oid and objsubid = 2
      and pid = pg_backend_pid() and granted
  ) as ok`;

  /** Gives the held connection back. With `err`, or after the connection failed, the pool drops it. */
  function drop(err?: Error): void {
    const c = conn;
    conn = undefined;
    held = false;
    c?.release(err);
  }

  async function acquirePg(): Promise<boolean> {
    const c = await db.reserve();
    try {
      if (await okOf(c.db, sql`select pg_try_advisory_lock(${key}) as ok`)) {
        conn = c;
        return true;
      }
    } catch (cause) {
      c.release(asError(cause));
      throw new LaunchwrightError('queue.leader.acquire', `Cannot take leader lock "${name}".`, { cause, context: { name } });
    }
    c.release();
    return false;
  }

  /** True when the held connection is alive and still holds the lock. Drops it otherwise. */
  async function stillHeld(): Promise<boolean> {
    const c = conn;
    if (!c) return false;
    if (c.lost) {
      drop();
      return false;
    }
    let failure: Error;
    try {
      if (await okOf(c.db, holds)) return true;
      failure = new Error(`leader lock "${name}" is no longer held by this connection`);
    } catch (cause) {
      failure = asError(cause);
    }
    // A failed check means a dead connection: the server freed the lock with it.
    drop(failure);
    return false;
  }

  async function acquirePglite(): Promise<boolean> {
    const names = pgliteHeld.get(db.orm) ?? new Set<string>();
    pgliteHeld.set(db.orm, names);
    if (names.has(name)) return false;
    // Claim the name before the await: the PGlite session is one, and its advisory lock is reentrant.
    names.add(name);
    try {
      if (await okOf(db, sql`select pg_try_advisory_lock(${key}) as ok`)) return true;
    } catch (cause) {
      names.delete(name);
      throw cause;
    }
    names.delete(name);
    return false;
  }

  async function releasePg(): Promise<void> {
    const c = conn;
    if (!c) {
      held = false;
      return;
    }
    if (c.lost) {
      // The connection failed, and its end freed the lock on the server.
      drop();
      return;
    }
    try {
      await c.db.execute(sql`select pg_advisory_unlock(${key})`);
      drop();
    } catch (cause) {
      // Drop the connection: closing it frees the lock.
      drop(asError(cause));
      throw new LaunchwrightError('queue.leader.release', `Cannot release leader lock "${name}". The connection is closed, so the lock is free.`, {
        cause,
        context: { name },
      });
    }
  }

  return {
    name,
    get held() {
      return held && conn?.lost === undefined;
    },
    async acquire() {
      if (db.dialect !== 'pg') {
        if (held) return true;
        held = await acquirePglite();
        return held;
      }
      if (held && (await stillHeld())) return true;
      held = await acquirePg();
      return held;
    },
    async release() {
      if (!held) return;
      if (db.dialect === 'pg') return releasePg();
      held = false;
      pgliteHeld.get(db.orm)?.delete(name);
      await db.execute(sql`select pg_advisory_unlock(${key})`);
    },
  };
}
