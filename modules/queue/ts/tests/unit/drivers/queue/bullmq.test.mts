// The config and the construction rules of the bullmq driver, on PGlite. The wake path needs a real
// Redis, so tests/integration/drivers/queue/bullmq.test.mts holds it.
import type { Db } from '@launchwrighthq/db';
import { jsonLogger } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BullMqQueueDriver, bullMqQueueConfig, PostgresQueueDriver } from '../../../../src/index.mts';
import { createQueueTestDb } from '../../../../src/testing/index.mts';

const url = 'redis://redis.invalid';

describe('bullMqQueueConfig', () => {
  it('gives the defaults of every key but url', () => {
    expect(bullMqQueueConfig.parse({ url })).toEqual({ url, prefix: 'lw', stalledIntervalMs: 5_000, lanes: {}, defaultLane: 'default', pollOnly: [], pollSliceMs: 100, wakeLockMs: 30_000, maxStalls: 1, connectTimeoutMs: 5_000 });
  });

  it('refuses a section with no url, and an unknown key', () => {
    expect(bullMqQueueConfig.safeParse({}).error?.issues.map((i) => i.path)).toEqual([['url']]);
    expect(bullMqQueueConfig.safeParse({ url, project: 'acme' }).success).toBe(false);
  });

  it('takes the keys that only the Python driver reads', () => {
    const python = { dbUrl: 'postgres://db/app', table: 'queue_jobs', inboundTable: 'queue_inbound', effectsTable: 'queue_effects', pausesTable: 'queue_pauses' };
    expect(bullMqQueueConfig.parse({ url, ...python })).toMatchObject(python);
  });
});

describe('BullMqQueueDriver', () => {
  let db: Db;
  beforeAll(async () => {
    db = await createQueueTestDb();
  });
  afterAll(async () => {
    await db.close();
  });

  it('is the postgres driver under the name bullmq, with its capabilities and the database clock', () => {
    const d = new BullMqQueueDriver({ url }, db);
    const postgres = new PostgresQueueDriver(db);
    expect(d).toBeInstanceOf(PostgresQueueDriver);
    expect(d.name).toBe('bullmq');
    expect(d.capabilities).toEqual(postgres.capabilities);
    expect(d.clock).toBeUndefined();
  });

  it('names the wake queue of a lane wake-<lane>', () => {
    const d = new BullMqQueueDriver({ url, lanes: { task: ['tenant.*'] } }, db);
    expect(d.lanes.names.map((lane) => d.queueOf(lane))).toEqual(['wake-task', 'wake-default']);
  });

  it('refuses a lane name with a colon with queue.bullmq.lane', () => {
    expect(() => new BullMqQueueDriver({ url, lanes: { 'gpu:fast': ['gpu.*'] } }, db)).toThrow(expect.objectContaining({ code: 'queue.bullmq.lane', context: { lane: 'gpu:fast' } }));
    expect(() => new BullMqQueueDriver({ url, defaultLane: 'a:b' }, db)).toThrow(expect.objectContaining({ code: 'queue.bullmq.lane' }));
  });

  it('refuses a pollOnly pattern with a payload rule with queue.lane.pattern', () => {
    expect(() => new BullMqQueueDriver({ url, pollOnly: ['gpu.*[binding=api]'] }, db)).toThrow(expect.objectContaining({ code: 'queue.lane.pattern' }));
  });

  it('saves the row of a pollOnly kind and claims it by poll, with no call to Redis', async () => {
    // A send to Redis that fails is only the warning queue.bullmq.publish_failed, so the log is the proof.
    const lines: string[] = [];
    const log = jsonLogger({ write: (l: string) => void lines.push(l) });
    const d = new BullMqQueueDriver({ url, pollOnly: ['gpu.*'] }, db, undefined, fakeClock(), log);
    const id = await d.enqueue({ kind: 'gpu.chat', payload: {}, tenantId: null });
    const [many] = await d.enqueueMany([{ kind: 'gpu.embed', payload: {}, tenantId: null }]);
    expect(lines).toEqual([]);
    expect((await d.get(id))?.state).toBe('queued');
    expect((await d.claim(['gpu.chat', 'gpu.embed'], 'w1', 5_000, 2)).map((j) => j.id).sort()).toEqual([id, many].sort());
  });
});
