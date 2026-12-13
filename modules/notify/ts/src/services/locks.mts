// The advisory lock classes of notify, and a transaction lock on many keys in one statement.
import { type Db, lockClass } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';

/** The advisory lock class of the dedupe check: `pg_advisory_xact_lock(DEDUPE_LOCK, hashtext(key))`. */
export const DEDUPE_LOCK = lockClass('notify.dedupe');
/**
 * The advisory lock class of the cap and the send budget. Routing locks `hashtext(user id)`, so two
 * route jobs plan one slot each. A send locks `hashtext('budget:<user id>:<channel>')`.
 */
export const CAP_LOCK = lockClass('notify.cap');
/** The advisory lock class of a subscription save: `hashtext('<channel>:<address>')`. */
export const SUBSCRIPTION_LOCK = lockClass('notify.subscription');

/**
 * Takes the transaction lock `(cls, hashtext(key))` of each key in one statement. Postgres runs a
 * volatile function of the select list after the sort, so every transaction takes the locks in key
 * order and two transactions never wait on each other in a cycle.
 */
export async function lockKeys(tx: Db, cls: number, keys: readonly string[]): Promise<void> {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return;
  const list = sql.join(
    unique.map((k) => sql`${k}`),
    sql`, `,
  );
  await tx.execute(sql`select pg_advisory_xact_lock(${cls}, hashtext(k)) from unnest(array[${list}]::text[]) as t(k) order by k`);
}
