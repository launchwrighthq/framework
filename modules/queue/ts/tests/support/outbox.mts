import type { Db } from '@launchwrighthq/db';
import { eq } from 'drizzle-orm';
import { expect, vi } from 'vitest';
import { inbound, Outbox, outboxEvents, writeOutbox } from '../../src/index.mts';

/** An outbox whose first mark fails, as if the process stopped between the listener and the mark. */
export class CrashOnce extends Outbox {
  crashed = false;
  protected override async settle(...args: Parameters<Outbox['settle']>): Promise<void> {
    if (!this.crashed) {
      this.crashed = true;
      throw new Error('relay process stopped');
    }
    await super.settle(...args);
  }
}

/** A listener that writes a row through the app Db, in its own transaction, completes. */
export async function listenerWrites(db: Db, name: string): Promise<void> {
  const box = new Outbox(db);
  box.on(name, async (e) => {
    await db.insert(inbound).values({ source: name, externalId: e.id });
    await db.transaction(async (tx) => {
      await tx.insert(inbound).values({ source: `${name}.tx`, externalId: e.id });
    });
  });
  const id = await writeOutbox(db, { name, payload: {}, tenantId: null });
  expect(await box.relay()).toBe(1);
  expect(await db.select().from(inbound).where(eq(inbound.externalId, id))).toHaveLength(2);
  const [row] = await db.select().from(outboxEvents).where(eq(outboxEvents.id, id));
  expect(row).toMatchObject({ attempts: 0, leaseUntil: null });
  expect(row?.deliveredAt).toBeInstanceOf(Date);
}

/**
 * A stop between the listener and the mark: the row stays leased, then comes back once after the
 * lease. The listener has its delivery row, so the second relay marks the row without a second run.
 */
export async function crashResumes(db: Db, name: string): Promise<void> {
  const box = new CrashOnce(db, { leaseMs: 300 });
  const seen: string[] = [];
  box.on(name, (e) => void seen.push(e.id));
  const id = await writeOutbox(db, { name, payload: {}, tenantId: null });
  await expect(box.relay()).rejects.toThrow('relay process stopped');
  expect(seen).toEqual([id]);
  const [leased] = await db.select().from(outboxEvents).where(eq(outboxEvents.id, id));
  expect(leased?.leaseUntil).toBeInstanceOf(Date);
  expect(leased?.deliveredAt).toBeNull();
  expect(await box.relay()).toBe(0);
  // The lease is 300 ms of database time: relay until the row comes back.
  await vi.waitFor(async () => expect(await box.relay()).toBe(1), { timeout: 10_000, interval: 50 });
  expect(await box.relay()).toBe(0);
  expect(seen).toEqual([id]);
  const [row] = await db.select().from(outboxEvents).where(eq(outboxEvents.id, id));
  expect(row?.deliveredAt).toBeInstanceOf(Date);
}
