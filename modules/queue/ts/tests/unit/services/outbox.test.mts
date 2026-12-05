import type { Db } from '@launchwrighthq/db';
import { currentTrace, runWithTrace, startTrace } from '@launchwrighthq/kernel';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { dedupeInbound, EFFECT_ESCALATED, leader, Outbox, outboxDeliveries, outboxEvents, writeOutbox } from '../../../src/index.mts';
import { createQueueTestDb } from '../../../src/testing/index.mts';
import { crashResumes, listenerWrites } from '../../support/outbox.mts';

describe('outbox', () => {
  let db: Db;
  beforeAll(async () => {
    db = await createQueueTestDb();
  });
  afterAll(async () => {
    await db.close();
  });

  it('writes the envelope of contracts/events/envelope.schema.json and refuses a bad name', async () => {
    const id = await writeOutbox(db, { name: 'billing.invoice_paid', payload: { invoiceId: 'i1' }, tenantId: null, version: 2, actor: { type: 'service', id: 'stripe' } });
    const [row] = await db.select().from(outboxEvents).where(eq(outboxEvents.id, id));
    expect(row).toMatchObject({ name: 'billing.invoice_paid', version: 2, actor: { type: 'service', id: 'stripe' }, payload: { invoiceId: 'i1' }, attempts: 0 });
    await expect(writeOutbox(db, { name: 'Billing.Paid', payload: {}, tenantId: null })).rejects.toMatchObject({ code: 'queue.outbox.name' });
    await expect(writeOutbox(db, { name: 'a.b.c', payload: {}, tenantId: null })).rejects.toMatchObject({ code: 'queue.outbox.name' });
    await db.delete(outboxEvents);
  });

  it('writes the trace of the writer and runs the listener inside it', async () => {
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const box = new Outbox(db);
    const got: Array<[string | undefined, string | undefined]> = [];
    box.on('shop.order_traced', (e) => void got.push([e.trace?.request_id, currentTrace()?.traceId]));
    const writer = startTrace({ parent: `00-${traceId}-00f067aa0ba902b7-01`, requestId: 'req-8' });
    await runWithTrace(writer, () => writeOutbox(db, { name: 'shop.order_traced', payload: {}, tenantId: null }));
    await box.relay();
    expect(got).toEqual([['req-8', traceId]]);
  });

  it('retries a failing listener with backoff, then marks the row dead after maxAttempts', async () => {
    const box = new Outbox(db, { maxAttempts: 2, backoff: { baseMs: 1, maxMs: 1 } });
    let calls = 0;
    const seen: string[] = [];
    box.on('shop.order_paid', () => {
      calls += 1;
      throw new Error(`listener down ${calls}`);
    });
    box.on('shop.order_paid', (e) => void seen.push(e.id));
    const id = await writeOutbox(db, { name: 'shop.order_paid', payload: { orderId: 'o1' }, tenantId: null });
    expect(await box.relay()).toBe(1);
    let [row] = await db.select().from(outboxEvents).where(eq(outboxEvents.id, id));
    expect(row).toMatchObject({ attempts: 1, lastError: 'Error: listener down 1', deliveredAt: null, deadAt: null });
    await vi.waitFor(async () => expect(await box.relay()).toBe(1), { timeout: 10_000, interval: 10 });
    [row] = await db.select().from(outboxEvents).where(eq(outboxEvents.id, id));
    expect(row?.attempts).toBe(2);
    expect(row?.deadAt).toBeInstanceOf(Date);
    expect(await box.relay()).toBe(0);
    // The other listener delivered at the first relay, so the retries do not run it again.
    expect(seen).toEqual([id]);
    await db.delete(outboxEvents);
  });

  it('keeps one delivery row per listener and reruns only the listeners that failed', async () => {
    const box = new Outbox(db, { backoff: { baseMs: 1, maxMs: 1 } });
    const runs: string[] = [];
    let fail = true;
    box.on('shop.order_shipped', () => void runs.push('mail'), { name: 'mail' });
    box.on('shop.order_shipped', () => {
      runs.push('crm');
      if (fail) throw new Error('crm down');
    }, { name: 'crm' });
    const id = await writeOutbox(db, { name: 'shop.order_shipped', payload: {}, tenantId: null });
    expect(await box.relay()).toBe(1);
    const rows = await db.select().from(outboxDeliveries).where(eq(outboxDeliveries.eventId, id)).orderBy(outboxDeliveries.listener);
    expect(rows).toMatchObject([
      { listener: 'crm', attempts: 1, lastError: 'Error: crm down', deliveredAt: null },
      { listener: 'mail', attempts: 1, lastError: null, deliveredAt: expect.any(Date) },
    ]);
    fail = false;
    await vi.waitFor(async () => expect(await box.relay()).toBe(1), { timeout: 10_000, interval: 10 });
    expect(runs).toEqual(['mail', 'crm', 'crm']);
    const [event] = await db.select().from(outboxEvents).where(eq(outboxEvents.id, id));
    expect(event?.deliveredAt).toBeInstanceOf(Date);
    await db.delete(outboxEvents);
    expect(await db.select().from(outboxDeliveries)).toEqual([]);
  });

  it('delivers the rows of one ordering key one at a time in order', async () => {
    const box = new Outbox(db, { backoff: { baseMs: 1, maxMs: 1 } });
    const seen: string[] = [];
    let fail = true;
    box.on('ledger.entry_added', (e) => {
      const p = e.payload as { key: string; n: number };
      if (p.n === 1 && fail) throw new Error('first entry fails once');
      seen.push(`${p.key}:${p.n}`);
    });
    await writeOutbox(db, { name: 'ledger.entry_added', payload: { key: 'a', n: 1 }, tenantId: null, orderingKey: 'tenant:a' });
    await writeOutbox(db, { name: 'ledger.entry_added', payload: { key: 'a', n: 2 }, tenantId: null, orderingKey: 'tenant:a' });
    await writeOutbox(db, { name: 'ledger.entry_added', payload: { key: 'b', n: 2 }, tenantId: null, orderingKey: 'tenant:b' });
    await writeOutbox(db, { name: 'ledger.entry_added', payload: { key: 'none', n: 2 }, tenantId: null });
    // The first row of key a fails, so its second row waits; the other rows go.
    expect(await box.relay()).toBe(3);
    expect(seen).toEqual(['b:2', 'none:2']);
    fail = false;
    await vi.waitFor(async () => expect(await box.relay()).toBe(1), { timeout: 10_000, interval: 10 });
    expect(seen).toEqual(['b:2', 'none:2', 'a:1']);
    expect(await box.relay()).toBe(1);
    expect(seen).toEqual(['b:2', 'none:2', 'a:1', 'a:2']);
    await db.delete(outboxEvents);
  });

  it('lets a dead row of an ordering key free the rows after it', async () => {
    const box = new Outbox(db, { maxAttempts: 1 });
    const seen: number[] = [];
    box.on('ledger.entry_added', (e) => {
      const n = (e.payload as { n: number }).n;
      if (n === 1) throw new Error('never delivers');
      seen.push(n);
    });
    await writeOutbox(db, { name: 'ledger.entry_added', payload: { n: 1 }, tenantId: null, orderingKey: 'k' });
    await writeOutbox(db, { name: 'ledger.entry_added', payload: { n: 2 }, tenantId: null, orderingKey: 'k' });
    expect(await box.relay()).toBe(1);
    expect(await box.relay()).toBe(1);
    expect(seen).toEqual([2]);
    await db.delete(outboxEvents);
  });

  it('refuses a second listener with one name on one event', () => {
    const box = new Outbox(db);
    box.on('shop.order_paid', () => undefined, { name: 'mail' });
    expect(() => box.on('shop.order_paid', () => undefined, { name: 'mail' })).toThrow(expect.objectContaining({ code: 'queue.outbox.listener' }));
  });

  it('runs a listener that writes through the app Db outside the relay transaction (no PGlite deadlock)', async () => {
    await expect(listenerWrites(db, 'test.write_through')).resolves.toBeUndefined();
    await db.delete(outboxEvents);
  });

  it('resumes the row after the lease without a second run of a delivered listener', async () => {
    await expect(crashResumes(db, 'test.crash')).resolves.toBeUndefined();
    await db.delete(outboxEvents);
  });

  it('carries queue.effect.escalated through the event bus transport and refuses other queue. names', async () => {
    const box = new Outbox(db);
    const got: unknown[] = [];
    box.on(EFFECT_ESCALATED, (e) => void got.push(e.payload));
    const payload = { id: 'e-1', name: 'test.post', key: 'k-1', job_id: null, checks: 1, reason: 'no check is registered for the effect name' };
    await box.publish(EFFECT_ESCALATED, payload);
    await expect(box.publish('queue.dispatch', {})).rejects.toMatchObject({ code: 'queue.event.reserved' });
    await expect(box.publish('queue.effect.other', {})).rejects.toMatchObject({ code: 'queue.event.reserved' });
    expect(await box.relay()).toBeGreaterThanOrEqual(1);
    expect(got).toEqual([payload]);
  });

  it('dedupeInbound is true the first time only', async () => {
    expect(await dedupeInbound(db, 'stripe', 'evt_1')).toBe(true);
    expect(await dedupeInbound(db, 'stripe', 'evt_1')).toBe(false);
    expect(await dedupeInbound(db, 'whop', 'evt_1')).toBe(true);
    await expect(dedupeInbound(db, '', 'x')).rejects.toMatchObject({ code: 'queue.inbound.invalid' });
  });

  it('leader on PGlite lets one holder in per name in this process', async () => {
    const a = leader('test.leader', db);
    const b = leader('test.leader', db);
    expect(await a.acquire()).toBe(true);
    expect(await a.acquire()).toBe(true);
    expect(await b.acquire()).toBe(false);
    expect(await leader('test.other', db).acquire()).toBe(true);
    await a.release();
    expect(await b.acquire()).toBe(true);
    await b.release();
  });
});
