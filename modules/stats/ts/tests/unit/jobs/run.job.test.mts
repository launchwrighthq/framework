import { col, type Db, table } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { createContainer, jsonLogger } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { and, gte, lt, sql } from 'drizzle-orm';
import { text, timestamp } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PostgresStatsDriver } from '../../../src/drivers/stats/postgres.mts';
import { statsRunJob } from '../../../src/jobs/run.job.mts';
import { statsTables } from '../../../src/schema/index.mts';
import { defineSource, statRow } from '../../../src/services/custom.mts';
import { StatsEngine } from '../../../src/services/engine.mts';
import { STATS } from '../../../src/tokens.mts';
import { HOUR_MS } from '../../../src/services/types.mts';

const T1 = '0190f0f0-0000-7000-8000-000000000001';
const NOW = '2026-11-11T10:30:00Z';

const jobVisits = table('app', 'job_visits', {
  id: col.id(),
  tenantId: col.tenantId(),
  page: text(),
  seenAt: timestamp({ withTimezone: true, mode: 'date' }),
});

const visits = defineSource({
  key: 'visits',
  version: 1,
  dims: ['page'],
  measures: ['visits'],
  rows: (db, w) =>
    db
      .select(statRow({ tenantId: jobVisits.tenantId, at: jobVisits.seenAt, measure: 'visits', dims: [jobVisits.page] }))
      .from(jobVisits)
      .where(and(gte(jobVisits.seenAt, w.from), lt(jobVisits.seenAt, w.to))),
  first: async (db) => {
    const [row] = (await db.execute(sql`select min(seen_at) as first from ${jobVisits}`)).rows as Array<{ first: string | Date | null }>;
    return row?.first == null ? null : new Date(row.first);
  },
});

let db: Db;

beforeEach(async () => {
  db = await createTestDb([...statsTables, jobVisits]);
});
afterEach(async () => {
  await db.close();
});

describe('statsRunJob', () => {
  it('runs every source and logs the sources and the rows it wrote', async () => {
    const clock = fakeClock(NOW);
    const driver = new PostgresStatsDriver();
    const engine = new StatsEngine({ db, clock, driver: () => driver, defaultDriver: 'postgres', maxDimValues: 1000 });
    engine.register(visits);
    await db.insert(jobVisits).values([
      { tenantId: T1, page: '/a', seenAt: new Date(clock.now() - HOUR_MS) },
      { tenantId: T1, page: '/b', seenAt: new Date(clock.now() - 2 * HOUR_MS) },
    ]);
    const lines: string[] = [];
    const container = createContainer();
    container.instance(STATS, engine);
    await statsRunJob.handle(undefined, { id: 'j1', signal: new AbortController().signal, container, log: jsonLogger({ write: (l) => lines.push(l) }) });
    const [status] = await engine.status();
    expect(status?.lastRunAt).not.toBeNull();
    expect(lines.map((l) => JSON.parse(l) as Record<string, unknown>)).toMatchObject([{ msg: 'stats.run.done', sources: 1, rows: status?.rows }]);
  });

  it('has the kind stats.run and one attempt', () => {
    expect([statsRunJob.kind, statsRunJob.maxAttempts]).toEqual(['stats.run', 1]);
  });
});
