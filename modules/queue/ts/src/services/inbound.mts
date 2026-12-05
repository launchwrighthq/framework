// Inbound dedupe: a webhook or broker message with an id that was seen before is dropped.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { inbound } from '../schema.mts';
import { oldInbound, runCleanup } from './cleanup.mts';

/**
 * Records `id` of `source` (for example `stripe` and the event id). Returns true the first time,
 * false for every later call with the same pair. Pass the transaction of the handler as `db`, so a
 * rolled-back handler does not mark the message as seen.
 */
export async function dedupeInbound(db: Db, source: string, id: string): Promise<boolean> {
  if (source === '' || id === '') {
    throw new LaunchwrightError('queue.inbound.invalid', 'dedupeInbound needs a source and an id that are not empty.', { context: { source } });
  }
  const rows = await db.insert(inbound).values({ source, externalId: id }).onConflictDoNothing().returning({ source: inbound.source });
  return rows.length === 1;
}

/** Deletes inbound ids received before `before`. Returns the count. */
export async function pruneInbound(db: Db, before: Date, chunk?: number): Promise<number> {
  return runCleanup(db, oldInbound(before), chunk);
}
