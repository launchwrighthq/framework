import { asTenant, currentTenant, DB, type Db, DEFAULT_TENANT, runInTenantFrame, TENANT_SCOPE } from '@launchwrighthq/db';
import { type Container, createContainer, defineEvent, type EventBus, z } from '@launchwrighthq/kernel';
import { asc } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ACTIVE_TENANTS, type AnyJobDef, bindOutbox, type FakeQueueDriver, job, jobs, Outbox, outbox, outboxDeliveries, outboxEvents, QueueManager, schedule, Scheduler, schedules } from '../../../src/index.mts';
import { relayEventHandlers } from '../../../src/services/outbox.mts';
import { createQueueTestDb } from '../../../src/testing/index.mts';
import { A, B } from '../../support/tenant-notes.mts';
import { uniqueKind } from '../../support/world.mts';

let db: Db;
beforeAll(async () => {
  db = await createQueueTestDb();
});
afterAll(() => db.close());
const undo: Array<() => unknown> = [];
afterEach(async () => {
  for (const fn of undo.splice(0)) await fn();
  for (const t of [jobs, schedules, outboxDeliveries, outboxEvents]) await db.delete(t);
});

function manager(driver: 'postgres' | 'fake'): { queue: QueueManager; container: Container } {
  const container = createContainer();
  container.instance(DB, db);
  return { queue: new QueueManager({ default: driver }, container), container };
}

/** A job that notes the ambient tenant after an await, so a frame that ends early shows. */
function noting(seen: Array<string | undefined>): AnyJobDef {
  return job({
    kind: uniqueKind(),
    schema: z.object({}),
    async handle() {
      await Promise.resolve();
      seen.push(currentTenant());
    },
  });
}

describe.each(['postgres', 'fake'] as const)('a dispatch on the %s driver', (driver) => {
  it('runs in the tenant of the enqueue, in the tenant that the caller gives, or in none', async () => {
    const { queue } = manager(driver);
    const seen: Array<string | undefined> = [];
    const def = noting(seen);
    const worker = queue.worker({ scheduler: false, concurrency: 1 });
    await asTenant(A, () => queue.dispatch(def, {}));
    await worker.runOnce();
    await asTenant(A, () => queue.dispatch(def, {}, { tenantId: B }));
    await worker.runOnce();
    await asTenant(A, () => queue.dispatch(def, {}, { tenantId: null }));
    // The frame of the caller never reaches a job of no tenant.
    await asTenant(A, () => worker.runOnce());
    await queue.dispatch(def, {});
    await worker.runOnce();
    expect(seen).toEqual([A, B, undefined, undefined]);
  });

  it('keeps the tenants of a bulk dispatch', async () => {
    const { queue } = manager(driver);
    const seen: Array<string | undefined> = [];
    const def = noting(seen);
    await asTenant(A, () => queue.dispatchMany(def, [{ payload: {} }, { payload: {}, tenantId: B }]));
    await queue.worker({ scheduler: false, concurrency: 2 }).runOnce();
    expect(seen.sort()).toEqual([A, B]);
  });
});

describe.each(['postgres', 'fake'] as const)('a dedupe key on the %s driver', (driver) => {
  it('gives each tenant its own job, in one dispatch and in a bulk dispatch', async () => {
    const { queue } = manager(driver);
    const def = noting([]);
    const opts = { dedupeKey: 'daily' };
    const a = await asTenant(A, () => queue.dispatch(def, {}, opts));
    const b = await asTenant(B, () => queue.dispatch(def, {}, opts));
    const system = await queue.dispatch(def, {}, opts);
    expect(new Set([a, b, system]).size).toBe(3);
    const item = { payload: {}, ...opts };
    expect(await asTenant(A, () => queue.dispatchMany(def, [item, { ...item, tenantId: B }, { ...item, tenantId: null }, item]))).toEqual([a, b, system, a]);
  });
});

describe('a dispatch in a transaction on a driver without transactions', () => {
  it('carries the ambient tenant through the outbox to the job', async () => {
    const { queue } = manager('fake');
    const seen: Array<string | undefined> = [];
    const def = noting(seen);
    const box = new Outbox(db);
    queue.listen(box);
    await asTenant(A, () => db.transaction((tx) => queue.dispatch(def, {}, { tx })));
    expect(await box.relay()).toBe(1);
    await queue.worker({ scheduler: false }).runOnce();
    expect(seen).toEqual([A]);
  });

  it('keeps the dedupe key inside the tenant of the event', async () => {
    const { queue } = manager('fake');
    const def = noting([]);
    const box = new Outbox(db);
    queue.listen(box);
    const opts = { dedupeKey: 'daily' };
    const direct = await asTenant(A, () => queue.dispatch(def, {}, opts));
    for (const tenant of [A, B]) await asTenant(tenant, () => db.transaction((tx) => queue.dispatch(def, {}, { ...opts, tx })));
    expect(await box.relay()).toBe(2);
    const found = [...(queue.driver() as FakeQueueDriver).jobs.values()];
    expect(found.map((j) => j.tenantId)).toEqual([A, B]);
    expect(found[0]?.id).toBe(direct);
  });
});

describe('two apps with two default tenants in one process', () => {
  /** An app whose default tenant is `tenant`, or none. */
  function app(tenant: string | null) {
    const made = manager('fake');
    made.container.instance(DEFAULT_TENANT, tenant);
    return made;
  }

  it('runs a job and a listener without a stored tenant in the default tenant of the own app', async () => {
    const jobsSeen: Array<string | undefined> = [];
    const eventsSeen: Array<string | undefined> = [];
    for (const { queue, container } of [app(A), app(B), app(null)]) {
      await queue.dispatch(noting(jobsSeen), {}, { tenantId: null });
      await queue.worker({ scheduler: false }).runOnce();
      const box = new Outbox(db, { app: container });
      box.on('test.app', () => void eventsSeen.push(currentTenant()));
      await box.write(db, { name: 'test.app', payload: {}, tenantId: null });
      await box.relay();
    }
    expect([jobsSeen, eventsSeen]).toEqual([
      [A, B, undefined],
      [A, B, undefined],
    ]);
  });

  it("runs an 'each' schedule of an app without a source of tenants for its default tenant", async () => {
    const def = job({ kind: uniqueKind(), schema: z.void(), async handle() {} });
    undo.push(schedule('each', '0 6 * * *', def, { tenants: 'each' }));
    const { container } = app(B);
    const sent: Array<string | null> = [];
    const dispatch = async (_d: AnyJobDef, o: { tenantId: string | null }) => String(sent.push(o.tenantId));
    const scheduler = new Scheduler(db, dispatch, undefined, undefined, undefined, undefined, undefined, container);
    undo.push(() => scheduler.stop());
    await scheduler.tick(new Date('2026-03-01T01:00:00Z'));
    await scheduler.tick(new Date('2026-03-01T06:00:01Z'));
    expect(sent).toEqual([B]);
  });
});

describe('a batch of parallel jobs', () => {
  it('runs each job in its own tenant', async () => {
    const { queue } = manager('fake');
    const mixed: string[] = [];
    const def = job({
      kind: uniqueKind(),
      schema: z.object({}),
      async handle(_p, ctx) {
        for (let i = 0; i < 5; i++) {
          await new Promise((resolve) => setImmediate(resolve));
          if (currentTenant() !== ctx.tenantId) mixed.push(ctx.id);
        }
      },
    });
    for (let i = 0; i < 20; i++) await runInTenantFrame(() => queue.dispatch(def, {}, { tenantId: i % 2 === 0 ? A : B }));
    expect(await queue.worker({ scheduler: false, concurrency: 20 }).runOnce()).toBe(20);
    expect(mixed).toEqual([]);
  });
});

describe('the tenant of an outbox event', () => {
  it('is the ambient tenant unless the writer names one, and the listener runs in it', async () => {
    const box = new Outbox(db);
    const seen: string[] = [];
    box.on('test.tenant', (e) => void seen.push(`${e.tenant_id} ${currentTenant()}`));
    const event = { name: 'test.tenant', payload: {} };
    await asTenant(A, async () => {
      await outbox.write(db, event);
      await box.publish(event.name, {});
      await outbox.write(db, { ...event, tenantId: null });
      await outbox.within(db, () => box.publish(event.name, {}), { tenantId: B });
    });
    await asTenant(B, () => box.relay());
    expect(seen.sort()).toEqual([`${A} ${A}`, `${A} ${A}`, `${B} ${B}`, 'null undefined']);
  });

  it('is TENANT_SCOPE in the scope of an event bus handler', async () => {
    const box = new Outbox(db);
    bindOutbox(box);
    undo.push(() => bindOutbox(undefined));
    const bus = {} as EventBus;
    relayEventHandlers(bus, createContainer(), () => box);
    const Moved = defineEvent<object>('test.moved');
    const seen: string[] = [];
    bus.on(Moved, (_payload, scope) => void seen.push(scope.get(TENANT_SCOPE).tenantId));
    await asTenant(A, () => box.publish(Moved.name, {}));
    await box.relay();
    expect(seen).toEqual([A]);
  });
});

describe('the tenants of a schedule', () => {
  it("starts one job with no tenant by default, and one per active tenant with 'each'", async () => {
    const { queue, container } = manager('postgres');
    container.instance(ACTIVE_TENANTS, async () => [A, B]);
    const def = job({ kind: uniqueKind(), schema: z.void(), async handle() {} });
    const each = job({ kind: uniqueKind(), schema: z.void(), async handle() {} });
    undo.push(schedule('one', '0 6 * * *', def), schedule('each', '0 6 * * *', each, { tenants: 'each' }));
    const worker = queue.worker();
    undo.push(() => worker.stop());
    await worker.maintain();
    await db.update(schedules).set({ nextRunAt: new Date('2026-03-01T06:00:00Z') });
    // Even a pass that runs in the frame of a tenant gives the system job no tenant.
    await asTenant(A, () => worker.maintain());
    await worker.maintain();
    const rows = await db.select({ kind: jobs.kind, tenantId: jobs.tenantId }).from(jobs).orderBy(asc(jobs.tenantId));
    expect(rows).toEqual([
      { kind: each.kind, tenantId: A },
      { kind: each.kind, tenantId: B },
      { kind: def.kind, tenantId: null },
    ]);
  });

  it("leaves a slot of 'each' due with queue.schedule.tenants when nothing gives the tenants, after the other schedules", async () => {
    const def = job({ kind: uniqueKind(), schema: z.void(), async handle() {} });
    undo.push(schedule('each', '0 6 * * *', def, { tenants: 'each' }), schedule('one', '0 6 * * *', def));
    const sent: Array<string | null> = [];
    const scheduler = new Scheduler(db, async (_d, o) => {
      sent.push(o.tenantId);
      return 'id';
    });
    undo.push(() => scheduler.stop());
    await scheduler.tick(new Date('2026-03-01T01:00:00Z'));
    await expect(scheduler.tick(new Date('2026-03-01T06:00:01Z'))).rejects.toMatchObject({ code: 'queue.schedule.tenants', context: { schedule: 'each' } });
    expect(sent).toEqual([null]);
    const row = (await db.select().from(schedules)).find((r) => r.name === 'each');
    expect(row?.lastRunAt).toBeNull();
  });
});
