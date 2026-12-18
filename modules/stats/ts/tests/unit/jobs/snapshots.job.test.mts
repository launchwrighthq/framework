import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { createContainer, jsonLogger } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { statsSnapshotsJob } from '../../../src/jobs/snapshots.job.mts';
import { statsTables } from '../../../src/schema/index.mts';
import { SnapshotStore } from '../../../src/services/snapshots.mts';
import { SNAPSHOTS } from '../../../src/tokens.mts';

let db: Db;

beforeEach(async () => {
  db = await createTestDb(statsTables);
});
afterEach(async () => {
  await db.close();
});

describe('statsSnapshotsJob', () => {
  it('computes each due snapshot range and logs the count', async () => {
    const store = new SnapshotStore(db, fakeClock('2026-11-11T10:30:00Z'));
    const ranges = ['day', 'week'] as const;
    store.register({ key: 'top', ranges, everyMs: 60_000, compute: async (range) => ({ range }) });
    const lines: string[] = [];
    const container = createContainer();
    container.instance(SNAPSHOTS, store);
    await statsSnapshotsJob.handle(undefined, { id: 'j1', signal: new AbortController().signal, container, log: jsonLogger({ write: (l) => lines.push(l) }) });
    expect(lines.map((l) => JSON.parse(l) as Record<string, unknown>)).toMatchObject([{ msg: 'stats.snapshots.done', computed: ranges.length }]);
    expect((await store.read('top', 'week'))?.value).toEqual({ range: 'week' });
  });
});
