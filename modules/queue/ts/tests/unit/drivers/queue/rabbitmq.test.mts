import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { fakeClock } from '@launchwrighthq/testing';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { jobs, laneArguments, RabbitMqQueueDriver } from '../../../../src/index.mts';
import { createQueueTestDb } from '../../../../src/testing/index.mts';
import { AmqpStub } from '../../../support/amqp-stub.mts';

const LANES = { task: ['tenant.*'], operator: ['op.*'] };
const cfg = { url: 'amqp://stub', project: 'acme', lanes: LANES };

describe('RabbitMqQueueDriver', () => {
  let db: Db;
  let other: Db | undefined;
  beforeAll(async () => {
    db = await createQueueTestDb();
  });
  afterAll(async () => {
    await db.close();
  });
  afterEach(async () => {
    await other?.close();
    other = undefined;
  });

  function driver(stub: AmqpStub, on: Db = db): RabbitMqQueueDriver {
    return new RabbitMqQueueDriver(cfg, on, stub.connect, fakeClock());
  }

  it('sends each wake as { id, generation } to the quorum queue of the lane of its kind', async () => {
    const stub = new AmqpStub();
    const d = driver(stub);
    const a = await d.enqueue({ kind: 'tenant.sync', payload: {}, tenantId: null });
    const o = await d.enqueue({ kind: 'op.retry', payload: {}, tenantId: null });
    const m = await d.enqueue({ kind: 'mail.send', payload: {}, tenantId: null });
    expect(stub.sent).toEqual([
      { queue: 'acme.task', body: { id: a, generation: 0 } },
      { queue: 'acme.operator', body: { id: o, generation: 0 } },
      { queue: 'acme.default', body: { id: m, generation: 0 } },
    ]);
    expect(stub.asserted.find((q) => q.queue === 'acme.task')?.options).toEqual({ durable: true, arguments: laneArguments('acme', 5) });
    expect(laneArguments('acme', 5)).toEqual({ 'x-queue-type': 'quorum', 'x-delivery-limit': 5, 'x-dead-letter-exchange': 'acme.dead' });
    await d.close();
    expect(stub.closed).toBe(true);
  });

  it('sends the wake of an enqueue and of a resume to the lane of a payload rule, as Python does', async () => {
    const stub = new AmqpStub();
    const d = new RabbitMqQueueDriver({ ...cfg, lanes: { ...LANES, 'task-api': ['tenant.*[binding=api]'] } }, db, stub.connect, fakeClock());
    const api = await d.enqueue({ kind: 'tenant.routed', payload: { binding: 'api' }, tenantId: null });
    expect(await d.claim(['tenant.routed'], 'w1', 5_000, 1)).toMatchObject([{ id: api }]);
    const plain = await d.enqueue({ kind: 'tenant.routed', payload: { binding: 'web' }, tenantId: null });
    await d.suspend(api, 'payload.lane:1', null, 'w1');
    await d.resume('payload.lane:1');
    expect(stub.sent).toEqual([
      { queue: 'acme.task-api', body: { id: api, generation: 0 } },
      { queue: 'acme.task', body: { id: plain, generation: 0 } },
      { queue: 'acme.task-api', body: { id: api, generation: 1 } },
    ]);
  });

  it('gives each lane only the jobs of its kinds, and claims before it acknowledges', async () => {
    const stub = new AmqpStub();
    const d = driver(stub);
    const a = await d.enqueue({ kind: 'tenant.sync', payload: {}, tenantId: null });
    await d.enqueue({ kind: 'op.retry', payload: {}, tenantId: null });
    const job = await d.takeWake(['task'], ['tenant.sync'], 'w1', 5_000, 0);
    expect(job).toMatchObject({ id: a, kind: 'tenant.sync', attempts: 1 });
    expect((await d.get(a))?.state).toBe('running');
    expect(stub.acked).toBe(1);
    expect(await d.takeWake(['task'], ['tenant.sync'], 'w1', 5_000, 0)).toBeNull();
    expect(stub.bodies('acme.operator')).toHaveLength(1);
  });

  it('sends no wake for a pollOnly kind and claims its job by poll', async () => {
    const stub = new AmqpStub();
    const d = new RabbitMqQueueDriver({ ...cfg, pollOnly: ['gpu.*'] }, db, stub.connect, fakeClock());
    const g = await d.enqueue({ kind: 'gpu.chat', payload: {}, tenantId: null });
    const m = await d.enqueue({ kind: 'mail.send', payload: {}, tenantId: null });
    const [claimed] = await d.claim(['gpu.chat'], 'w1', 5_000, 1);
    await d.fail(g, 'Error: x', new Date(0), 'w1');
    expect(stub.sent).toEqual([{ queue: 'acme.default', body: { id: m, generation: 0 } }]);
    expect(claimed?.id).toBe(g);
    expect((await d.claim(['gpu.chat'], 'w2', 5_000, 1)).map((j) => j.id)).toEqual([g]);
  });

  it('sleeps pollSliceMs between two polls of an empty queue', async () => {
    const base = fakeClock();
    const slept: number[] = [];
    const clock = {
      ...base,
      sleep(ms: number): Promise<void> {
        slept.push(ms);
        return base.advance(ms);
      },
    };
    const d = new RabbitMqQueueDriver({ ...cfg, pollSliceMs: 400 }, db, new AmqpStub().connect, clock);
    expect(await d.takeWake(['task'], ['account.sync'], 'w1', 5_000, 1_000)).toBeNull();
    expect(slept).toEqual([400, 400, 200]);
  });

  it('refuses a pollOnly pattern with a payload rule', () => {
    expect(() => new RabbitMqQueueDriver({ ...cfg, pollOnly: ['gpu.*[binding=api]'] }, db)).toThrow(expect.objectContaining({ code: 'queue.lane.pattern' }));
  });

  it('sends a message that fails to decode to the dead-letter queue', async () => {
    const stub = new AmqpStub();
    const d = driver(stub);
    await d.takeWake([], [], 'w1', 5_000, 0);
    stub.push('acme.task', Buffer.from('not json'));
    expect(await d.takeWake(['task'], ['tenant.sync'], 'w1', 5_000, 0)).toBeNull();
    expect(stub.bodies('acme.dead')).toEqual(['not json']);
    expect(stub.pending).toBe(0);
  });

  it('drops a wake whose generation is lower than the row holds', async () => {
    const stub = new AmqpStub();
    const d = driver(stub);
    const id = await d.enqueue({ kind: 'tenant.sync', payload: {}, tenantId: null });
    await db.update(jobs).set({ generation: 2 }).where(eq(jobs.id, id));
    expect(await d.takeWake(['task'], ['tenant.sync'], 'w1', 5_000, 0)).toBeNull();
    expect(stub.acked).toBe(1);
    expect((await d.get(id))?.state).toBe('queued');
  });

  it('leaves the message unacknowledged when the claim fails, until the delivery limit sends it to dead letter', async () => {
    const stub = new AmqpStub();
    other = await createTestDb();
    const broken = driver(stub, other);
    await broken.takeWake([], [], 'w1', 5_000, 0);
    stub.push('acme.task', Buffer.from(JSON.stringify({ id: '0190f0f0-0000-7000-8000-000000000001', generation: 0 })));
    await expect(broken.takeWake(['task'], ['tenant.sync'], 'w1', 5_000, 0)).rejects.toMatchObject({ code: 'queue.rabbitmq.claim' });
    expect(stub.acked).toBe(0);
    expect(stub.requeued).toBe(1);
    expect(stub.bodies('acme.task')).toHaveLength(1);
    for (let i = 0; i < 5; i++) await expect(broken.takeWake(['task'], ['tenant.sync'], 'w1', 5_000, 0)).rejects.toMatchObject({ code: 'queue.rabbitmq.claim' });
    expect(stub.bodies('acme.task')).toEqual([]);
    expect(stub.bodies('acme.dead')).toHaveLength(1);
  });

  it('fails with queue.rabbitmq.connect when the broker is down and still saves the row', async () => {
    const d = new RabbitMqQueueDriver({ url: 'amqp://stub' }, db, () => Promise.reject(new Error('ECONNREFUSED')));
    const id = await d.enqueue({ kind: 'mail.send', payload: {}, tenantId: null });
    expect((await d.get(id))?.state).toBe('queued');
    await expect(d.takeWake([], [], 'w1', 5_000, 0)).rejects.toMatchObject({ code: 'queue.rabbitmq.connect' });
  });
});
