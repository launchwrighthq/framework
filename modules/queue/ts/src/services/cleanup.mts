// The cleanup deletes of retention: each one removes at most one chunk of rows per statement, so
// no statement holds its locks for the whole run. Each filter has a partial index in schema.mts.
import type { Db } from '@launchwrighthq/db';
import { type SQL, sql } from 'drizzle-orm';
import { effects, inbound, jobs, outboxEvents } from '../schema.mts';
import { rowsOf } from './sql.mts';

/** The most rows that one cleanup statement deletes. */
export const CLEANUP_CHUNK = 1_000;

/** One chunk of a cleanup: a DELETE of at most `limit` rows that returns one row per deleted row. */
export type CleanupChunk = (limit: number) => SQL;

const at = (before: Date): SQL => sql`${before.toISOString()}::timestamptz`;

/** The `succeeded`, `dead` and `cancelled` jobs last changed before `before`. */
export function endedJobs(before: Date): CleanupChunk {
  return (limit) => sql`delete from ${jobs} where id in (
    select id from ${jobs} where state in ('succeeded', 'dead', 'cancelled') and updated_at < ${at(before)} limit ${limit}) returning id`;
}

/** The `confirmed` and `failed` effects settled before `before` whose job has ended or is gone. */
export function settledEffects(before: Date): CleanupChunk {
  return (limit) => sql`delete from ${effects} where id in (
    select e.id from ${effects} e where e.state in ('confirmed', 'failed') and e.settled_at < ${at(before)}
      and not exists (select 1 from ${jobs} j where j.id = e.job_id and j.state not in ('succeeded', 'dead', 'cancelled'))
    limit ${limit}) returning id`;
}

/** The outbox events delivered before `before`. Their delivery rows go with them. */
export function deliveredEvents(before: Date): CleanupChunk {
  return (limit) => sql`delete from ${outboxEvents} where id in (
    select id from ${outboxEvents} where delivered_at < ${at(before)} limit ${limit}) returning id`;
}

/** The outbox events dead before `before`. Their delivery rows go with them. */
export function deadEvents(before: Date): CleanupChunk {
  return (limit) => sql`delete from ${outboxEvents} where id in (
    select id from ${outboxEvents} where dead_at < ${at(before)} limit ${limit}) returning id`;
}

/** The inbound ids received before `before`. */
export function oldInbound(before: Date): CleanupChunk {
  return (limit) => sql`delete from ${inbound} where (source, external_id) in (
    select source, external_id from ${inbound} where received_at < ${at(before)} limit ${limit}) returning source`;
}

/** Runs `chunk` until a statement deletes fewer than `size` rows. Returns the count of deleted rows. */
export async function deleteInChunks(db: Db, chunk: CleanupChunk, size = CLEANUP_CHUNK): Promise<number> {
  let total = 0;
  for (;;) {
    const deleted = rowsOf<unknown>(await db.execute(chunk(size))).length;
    total += deleted;
    if (deleted < size) return total;
  }
}
