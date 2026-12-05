import type { Db } from '@launchwrighthq/db';
import { createContainer, currentTrace, jsonLogger, runWithTrace, startTrace, z } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { type AnyJobDef, FakeQueueDriver, QueueWorker } from '../../../src/index.mts';
import { queueWorld, uniqueKind } from '../../support/world.mts';

// The example header of the W3C trace context recommendation.
const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const PARENT = `00-${TRACE_ID}-00f067aa0ba902b7-01`;

const dbs: Db[] = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.close();
});

/** A job kind whose handler logs one line and keeps the trace it ran in. */
function tracedJob(seen: Array<ReturnType<typeof currentTrace>>): AnyJobDef {
  return {
    kind: uniqueKind(),
    schema: z.object({}),
    async handle(_p, ctx) {
      seen.push(currentTrace());
      ctx.log.info('job.ran');
    },
  };
}

describe('executeJob', () => {
  it('runs a postgres job in a child span of the request that queued it', async () => {
    const world = await queueWorld();
    dbs.push(world.db);
    const seen: Array<ReturnType<typeof currentTrace>> = [];
    const def = tracedJob(seen);
    const request = startTrace({ parent: PARENT, requestId: 'req-7' });
    const id = await runWithTrace(request, () => world.driver.enqueue({ kind: def.kind, payload: {}, tenantId: null }));
    expect((await world.job(id))?.trace).toEqual({ traceparent: `00-${TRACE_ID}-${request.spanId}-01`, request_id: 'req-7' });
    expect(await world.worker([def]).runOnce()).toBe(1);
    expect([seen[0]?.traceId, seen[0]?.requestId]).toEqual([TRACE_ID, 'req-7']);
    expect(seen[0]?.spanId).not.toBe(request.spanId);
    const ran = world.lines.find((l) => l.msg === 'job.ran');
    expect([ran?.traceId, ran?.requestId]).toEqual([TRACE_ID, 'req-7']);
  });

  it('starts a new trace for a fake job queued outside a trace', async () => {
    const driver = new FakeQueueDriver();
    const seen: Array<ReturnType<typeof currentTrace>> = [];
    const def = tracedJob(seen);
    await driver.enqueue({ kind: def.kind, payload: {}, tenantId: null });
    const worker = new QueueWorker({ driver, jobs: () => new Map([[def.kind, def]]), container: createContainer(), log: jsonLogger({ write: () => undefined }) }, { concurrency: 1 });
    expect(await worker.runOnce()).toBe(1);
    expect(seen[0]?.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(seen[0]?.requestId).toBeUndefined();
  });
});
