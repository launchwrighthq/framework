import { DB, dbProvider } from '@launchwrighthq/db';
import { BootError, createApp, defineEvent, jsonLogger, provider, z } from '@launchwrighthq/kernel';
import { asc } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { job, OUTBOX, outbox, outboxEvents, QUEUE, queueProvider, registeredSchedules } from '../../src/index.mts';
import { createQueueTables } from '../../src/testing/index.mts';

const quiet = jsonLogger({ write: () => undefined });

async function bootError(config: Record<string, unknown>): Promise<BootError> {
  const app = createApp({ providers: [dbProvider, queueProvider], config: { db: { driver: 'pglite' }, ...config }, env: 'production', logger: quiet });
  const err = await app.boot().then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  await app.shutdown();
  return err as BootError;
}

describe('queueProvider', () => {
  const apps: Array<{ shutdown(): Promise<void> }> = [];
  afterEach(async () => {
    for (const a of apps.splice(0)) await a.shutdown();
  });

  async function boot(queue: Record<string, unknown> = {}) {
    const app = createApp({ providers: [dbProvider, queueProvider], config: { db: { driver: 'pglite' }, queue }, logger: quiet });
    apps.push(app);
    await app.boot();
    await createQueueTables(app.get(DB));
    return app;
  }

  it('binds QUEUE with the postgres driver by default and dispatches a job', async () => {
    const app = await boot();
    const q = app.get(QUEUE);
    expect(q.driver().name).toBe('postgres');
    const def = job({ kind: 'provider.hello', schema: z.object({ who: z.string() }), async handle() {} });
    const id = await q.dispatch(def, { who: 'Ann' });
    const [claimed] = await q.driver().claim([def.kind], 'w', 1000, 1);
    expect(claimed).toMatchObject({ id, payload: { who: 'Ann' }, maxAttempts: 5 });
    await expect(q.dispatch(def, { who: 3 } as never)).rejects.toMatchObject({ code: 'queue.payload.invalid' });
  });

  it('registers the relay and retention schedules', async () => {
    await boot({ default: 'fake' });
    expect(registeredSchedules().map((s) => s.name).sort()).toEqual(['queue.outbox_relay', 'queue.retention']);
  });

  it('keeps the schedules and the bound outbox of the second app when the first app stops', async () => {
    const first = await boot({ default: 'fake' });
    await boot({ default: 'fake' });
    apps.splice(apps.indexOf(first), 1);
    await first.shutdown();
    expect(registeredSchedules().map((s) => s.name).sort()).toEqual(['queue.outbox_relay', 'queue.retention']);
    await expect(outbox.relay()).resolves.toBe(0);
  });

  it('fails boot with BootError that names queue.drivers.sqs.region when the region is missing', async () => {
    const err = await bootError({ queue: { default: 'sqs', drivers: { sqs: { queueUrl: 'https://sqs.eu-central-1.amazonaws.com/0/jobs' } } } });
    expect(err.message).toContain('queue.drivers.sqs.region');
    expect(err.message).toContain('.env.production');
    expect(err.context).toMatchObject({ module: 'queue', key: 'queue.drivers.sqs.region' });
  });

  it('fails boot with BootError that names queue.drivers.bullmq.url when the url is missing', async () => {
    const err = await bootError({ queue: { default: 'bullmq', drivers: { bullmq: {} } } });
    expect(err.context).toMatchObject({ module: 'queue', key: 'queue.drivers.bullmq.url' });
  });

  it('fails boot when the default driver is unknown', async () => {
    const err = await bootError({ queue: { default: 'kafka' } });
    expect(err.message).toContain('queue.default');
  });

  it('fails boot when a job needs a capability that the driver lacks', async () => {
    job({ kind: 'provider.urgent', schema: z.object({}), needs: ['priority'], async handle() {} });
    const err = await bootError({
      queue: { default: 'sqs', drivers: { sqs: { queueUrl: 'https://sqs.eu-central-1.amazonaws.com/0/jobs', region: 'eu-central-1' } } },
    });
    expect(err.code).toBe('queue.capability');
    expect(err.message).toContain('job "provider.urgent"');
    expect(err.message).toContain('"priority"');
    expect(err.context).toMatchObject({ module: 'queue', key: 'queue.default', job: 'provider.urgent', capabilities: ['priority'] });
  });

  it('routes kernel events to the outbox, and the relay runs the listeners after the commit', async () => {
    const app = await boot({ default: 'fake' });
    const UserCreated = defineEvent<{ userId: string }>('auth.user_created');
    const got: unknown[] = [];
    outbox.on(UserCreated, (e) => void got.push(e));
    await app.events.emit(UserCreated, { userId: 'u1' });
    expect(got).toEqual([]);
    expect(await outbox.relay()).toBe(1);
    expect(got).toEqual([expect.objectContaining({ name: 'auth.user_created', version: 1, tenant_id: null, actor: { type: 'system', id: null }, payload: { userId: 'u1' } })]);
    expect(await outbox.relay()).toBe(0);
  });

  it('takes the tenant from the trusted context only, never from a tenantId field of the payload', async () => {
    const app = await boot({ default: 'fake' });
    const db = app.get(DB);
    const Moved = defineEvent<{ tenantId: string }>('app.moved');
    const mine = '0190f0f0-0000-7000-8000-0000000000aa';
    const other = '0190f0f0-0000-7000-8000-0000000000cc';
    // Outside within(): the transport has no request scope, so the event is a system event.
    await app.events.emit(Moved, { tenantId: other });
    // Inside within(): the tenant of the context, whatever the payload says.
    await db.transaction((tx) => outbox.within(tx, () => app.events.emit(Moved, { tenantId: other }), { tenantId: mine }));
    const rows = await db.select().from(outboxEvents).orderBy(asc(outboxEvents.occurredAt));
    expect(rows.map((r) => [r.tenantId, r.payload])).toEqual([
      [null, { tenantId: other }],
      [mine, { tenantId: other }],
    ]);
  });

  it('refuses an app event in the reserved queue. namespace, from the event bus and from outbox.write()', async () => {
    const app = await boot({ default: 'fake' });
    const db = app.get(DB);
    const Forged = defineEvent<{ kind: string; payload: unknown }>('queue.dispatch');
    await expect(app.events.emit(Forged, { kind: 'provider.later', payload: { n: 1 } })).rejects.toMatchObject({ code: 'queue.event.reserved' });
    await expect(outbox.write(db, { name: 'queue.dispatch', payload: { kind: 'provider.later', payload: {} }, tenantId: null })).rejects.toMatchObject({
      code: 'queue.event.reserved',
    });
    await expect(app.get(OUTBOX).publish('queue.other', {})).rejects.toMatchObject({ code: 'queue.event.reserved' });
    expect(await db.select().from(outboxEvents)).toEqual([]);
  });

  it('does not enqueue a forged queue.dispatch row with an unregistered kind or an invalid payload, and marks it dead', async () => {
    const app = await boot({ default: 'fake' });
    const db = app.get(DB);
    const q = app.get(QUEUE);
    job({ kind: 'provider.checked', schema: z.object({ n: z.number() }), async handle() {} });
    const [unknownKind] = await db
      .insert(outboxEvents)
      .values({ name: 'queue.dispatch', tenantId: null, actor: { type: 'system', id: null }, payload: { kind: 'provider.not_registered', payload: {} } })
      .returning();
    const [badPayload] = await db
      .insert(outboxEvents)
      .values({ name: 'queue.dispatch', tenantId: null, actor: { type: 'system', id: null }, payload: { kind: 'provider.checked', payload: { n: 'x' } } })
      .returning();
    expect(await outbox.relay()).toBe(2);
    const fake = q.driver() as unknown as { jobs: Map<string, { kind: string }> };
    expect([...fake.jobs.values()].filter((j) => j.kind === 'provider.not_registered' || j.kind === 'provider.checked')).toHaveLength(0);
    const rows = await db.select().from(outboxEvents);
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(unknownKind!.id)).toMatchObject({ attempts: 1, deliveredAt: null, deadAt: expect.any(Date) });
    expect(byId.get(unknownKind!.id)?.lastError).toContain('"provider.not_registered", which is not a registered job');
    expect(byId.get(badPayload!.id)).toMatchObject({ attempts: 1, deliveredAt: null, deadAt: expect.any(Date) });
    expect(byId.get(badPayload!.id)?.lastError).toContain('fails the schema of job "provider.checked"');
    expect(await outbox.relay()).toBe(0);
  });

  it('writes an event of emit() inside outbox.within() in that transaction, so a rollback drops it', async () => {
    const app = await boot({ default: 'fake' });
    const db = app.get(DB);
    const Ping = defineEvent<{ n: number }>('app.ping');
    await expect(
      db.transaction((tx) =>
        outbox.within(tx, async () => {
          await app.events.emit(Ping, { n: 1 });
          throw new Error('rollback');
        }),
      ),
    ).rejects.toThrow('rollback');
    expect(await db.select().from(outboxEvents)).toEqual([]);
    await db.transaction((tx) => outbox.within(tx, () => app.events.emit(Ping, { n: 2 }), { actor: { type: 'user', id: 'u9' } }));
    const rows = await db.select().from(outboxEvents);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'app.ping', payload: { n: 2 }, actor: { type: 'user', id: 'u9' }, tenantId: null });
    expect(app.get(OUTBOX).db).toBe(db);
  });

  it('runs app.events.on handlers from the relay after the commit, never at emit() or after a rollback', async () => {
    const Ordered = defineEvent<{ orderId: string }>('shop.order_placed');
    const seen: Array<{ orderId: string; scoped: boolean }> = [];
    let fail = true;
    const shop = provider({
      name: 'shop',
      requires: ['queue'],
      register() {},
      boot(app) {
        app.events.on(Ordered, async (p, c) => {
          if (p.orderId === 'o-fail' && fail) {
            fail = false;
            throw new Error('listener down');
          }
          // The handler can write through DB: the relay holds no transaction while it runs.
          await c.get(DB).select().from(outboxEvents);
          seen.push({ orderId: p.orderId, scoped: c !== app });
        });
      },
    });
    const app = createApp({ providers: [dbProvider, queueProvider, shop], config: { db: { driver: 'pglite' }, queue: { default: 'fake', backoff: { baseMs: 1, maxMs: 1 } } }, logger: quiet });
    apps.push(app);
    await app.boot();
    const db = app.get(DB);
    await createQueueTables(db);
    await expect(
      db.transaction((tx) =>
        outbox.within(tx, async () => {
          await app.events.emit(Ordered, { orderId: 'o-rolled-back' });
          throw new Error('rollback');
        }),
      ),
    ).rejects.toThrow('rollback');
    expect(seen).toEqual([]);
    expect(await outbox.relay()).toBe(0);
    await db.transaction((tx) => outbox.within(tx, () => app.events.emit(Ordered, { orderId: 'o1' })));
    expect(seen).toEqual([]);
    expect(await outbox.relay()).toBe(1);
    expect(seen).toEqual([{ orderId: 'o1', scoped: true }]);
    // A failed handler does not fail emit(). The relay retries it with backoff.
    await app.events.emit(Ordered, { orderId: 'o-fail' });
    expect(await outbox.relay()).toBe(1);
    await vi.waitFor(async () => expect(await outbox.relay()).toBe(1), { timeout: 10_000, interval: 10 });
    expect(seen.map((s) => s.orderId)).toEqual(['o1', 'o-fail']);
  });

  it('writes the event row of emit() with a tx in that transaction, so a rollback drops it', async () => {
    const app = await boot({ default: 'fake' });
    const db = app.get(DB);
    const Ping = defineEvent<{ n: number }>('app.ping');
    await expect(
      db.transaction(async (tx) => {
        await app.events.emit(Ping, { n: 1 }, { tx });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await db.select().from(outboxEvents)).toEqual([]);
    await db.transaction((tx) => app.events.emit(Ping, { n: 2 }, { tx }));
    const rows = await db.select().from(outboxEvents);
    expect(rows.map((r) => r.payload)).toEqual([{ n: 2 }]);
  });

  it('runs an in-process handler of emit() with a tx after the commit and never after a rollback', async () => {
    const app = await boot({ default: 'fake', outbox: { transport: false } });
    const db = app.get(DB);
    const Ping = defineEvent<{ n: number }>('app.ping');
    const seen: number[] = [];
    app.events.on(Ping, (p) => void seen.push(p.n));
    await expect(
      db.transaction(async (tx) => {
        await app.events.emit(Ping, { n: 1 }, { tx });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(seen).toEqual([]);
    await db.transaction(async (tx) => {
      await app.events.emit(Ping, { n: 2 }, { tx });
      expect(seen).toEqual([]);
    });
    expect(seen).toEqual([2]);
  });

  it('keeps app.events.on handlers in process when outbox.transport is false', async () => {
    const app = await boot({ default: 'fake', outbox: { transport: false } });
    const Ping = defineEvent<{ n: number }>('app.ping');
    const seen: number[] = [];
    app.events.on(Ping, (p) => void seen.push(p.n));
    await app.events.emit(Ping, { n: 1 });
    expect(seen).toEqual([1]);
    expect(await app.get(DB).select().from(outboxEvents)).toEqual([]);
  });

  it('dispatches through the outbox in a transaction when the driver is not transactional', async () => {
    const app = await boot({ default: 'fake' });
    const db = app.get(DB);
    const q = app.get(QUEUE);
    const def = job({ kind: 'provider.later', schema: z.object({ n: z.number() }), async handle() {} });
    await db.transaction((tx) => q.dispatch(def, { n: 4 }, { tx }));
    const fake = q.driver() as unknown as { jobs: Map<string, { kind: string }> };
    expect([...fake.jobs.values()].filter((j) => j.kind === def.kind)).toHaveLength(0);
    expect(await outbox.relay()).toBe(1);
    expect([...fake.jobs.values()].filter((j) => j.kind === def.kind)).toHaveLength(1);
    const [row] = await db.select().from(outboxEvents);
    expect(row).toMatchObject({ name: 'queue.dispatch', deliveredAt: expect.any(Date), deadAt: null });
  });
});
