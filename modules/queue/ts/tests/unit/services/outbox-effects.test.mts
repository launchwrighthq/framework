import type { Db } from '@launchwrighthq/db';
import { jsonLogger, type LaunchwrightError } from '@launchwrighthq/kernel';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { effects, Outbox, outboxContext, outboxEffectKey, outboxEvents, writeOutbox } from '../../../src/index.mts';
import { createQueueTestDb } from '../../../src/testing/index.mts';

describe('ctx.effect of an outbox listener', () => {
  let db: Db;
  beforeAll(async () => {
    db = await createQueueTestDb();
  });
  afterEach(async () => {
    await db.delete(outboxEvents);
    await db.delete(effects);
  });
  afterAll(async () => {
    await db.close();
  });

  it('calls once per event and listener, and a second delivery returns the saved result', async () => {
    const box = new Outbox(db, { backoff: { baseMs: 1, maxMs: 1 } });
    let calls = 0;
    let runs = 0;
    const seen: unknown[] = [];
    box.on(
      'shop.order_paid',
      async (_e, ctx) => {
        runs += 1;
        seen.push(await ctx.effect('test.receipt', async (key) => ({ key, call: (calls += 1) })));
        if (runs === 1) throw new Error('fails after the effect');
      },
      { name: 'receipt' },
    );
    const id = await writeOutbox(db, { name: 'shop.order_paid', payload: {}, tenantId: null });
    expect(await box.relay()).toBe(1);
    await vi.waitFor(async () => expect(await box.relay()).toBe(1), { timeout: 10_000, interval: 10 });
    const key = outboxEffectKey(id, 'receipt');
    expect(calls).toBe(1);
    expect(seen).toEqual([
      { key, call: 1 },
      { key, call: 1 },
    ]);
    const [row] = await db.select().from(effects).where(eq(effects.key, key));
    expect(row).toMatchObject({ name: 'test.receipt', state: 'confirmed', jobId: null, holder: 'outbox:receipt', calls: 1 });
    const [event] = await db.select().from(outboxEvents).where(eq(outboxEvents.id, id));
    expect(event?.deliveredAt).toBeInstanceOf(Date);
  });

  it('stops with queue.lease.lost before the call when the relay does not hold the row', async () => {
    const id = await writeOutbox(db, { name: 'shop.order_sent', payload: {}, tenantId: null });
    const ctx = outboxContext({ db, eventId: id, leaseUntil: new Date('2999-01-01T00:00:00Z'), listener: 'mail', log: jsonLogger({ write: () => undefined }) });
    let calls = 0;
    const err = await ctx
      .effect('test.mail', async () => {
        calls += 1;
      })
      .catch((e: unknown) => e as LaunchwrightError);
    expect(err).toMatchObject({ code: 'queue.lease.lost' });
    expect(calls).toBe(0);
    expect(await db.select().from(effects).where(eq(effects.key, outboxEffectKey(id, 'mail')))).toEqual([]);
  });
});
