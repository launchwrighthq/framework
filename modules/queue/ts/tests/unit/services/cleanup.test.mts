import type { Db } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PostgresQueueDriver } from '../../../src/index.mts';
import { CLEANUP_CHUNK, type CleanupChunk, deadEvents, deliveredEvents, endedJobs, oldInbound, settledEffects } from '../../../src/services/cleanup.mts';
import { rowsOf } from '../../../src/services/sql.mts';
import { createQueueTestDb } from '../../../src/testing/index.mts';

const BEFORE = new Date('2026-06-01T00:00:00Z');
const OLD = '2026-05-01T00:00:00Z';

describe('queue cleanup', () => {
  let db: Db;
  beforeAll(async () => {
    db = await createQueueTestDb();
  });
  afterAll(async () => {
    await db.close();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await db.execute(sql`reset enable_seqscan`);
    await db.execute(sql`delete from queue_jobs`);
  });

  it('deletes 5,000 ended jobs in chunks of 1,000 and keeps live and fresh jobs', async () => {
    await db.execute(sql`insert into queue_jobs (id, kind, state, updated_at)
      select gen_random_uuid(), 'cleanup.old', 'succeeded', ${OLD}::timestamptz from generate_series(1, 5000)`);
    await db.execute(sql`insert into queue_jobs (id, kind, state, updated_at) values
      (gen_random_uuid(), 'cleanup.live', 'queued', ${OLD}::timestamptz),
      (gen_random_uuid(), 'cleanup.fresh', 'dead', now())`);
    const statements = vi.spyOn(db, 'execute');
    expect(await new PostgresQueueDriver(db).prune(BEFORE)).toBe(5_000);
    // 5 full chunks, then one that finds no row and ends the run.
    expect(statements).toHaveBeenCalledTimes(5_000 / CLEANUP_CHUNK + 1);
    const left = rowsOf<{ kind: string }>(await db.execute(sql`select kind from queue_jobs order by kind`));
    expect(left.map((r) => r.kind)).toEqual(['cleanup.fresh', 'cleanup.live']);
  });

  it.each<[string, (before: Date) => CleanupChunk, string]>([
    ['ended jobs', endedJobs, 'queue_jobs_ended'],
    ['settled effects', settledEffects, 'queue_effects_settled'],
    ['delivered events', deliveredEvents, 'queue_outbox_delivered_at_available_at_index'],
    ['dead events', deadEvents, 'queue_outbox_dead'],
    ['old inbound ids', oldInbound, 'queue_inbound_received_at_index'],
  ])('finds the %s through an index', async (_name, chunk, index) => {
    // With sequential scans off, the planner picks an index whenever one can serve the filter.
    await db.execute(sql`set enable_seqscan = off`);
    const plan = rowsOf<{ 'QUERY PLAN': string }>(await db.execute(sql`explain ${chunk(BEFORE)(CLEANUP_CHUNK)}`))
      .map((r) => r['QUERY PLAN'])
      .join('\n');
    expect(plan).toContain(index);
  });
});
