// leader and relay on the worker database of lw test: two connections, SKIP LOCKED, a lease in database time.
import { createDb } from '@launchwrighthq/db';
import { sourceDatabase } from '@launchwrighthq/db/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { leader, Outbox, writeOutbox } from '../../../src/index.mts';
import { createQueueTables } from '../../../src/testing/index.mts';
import { crashResumes, listenerWrites } from '../../support/outbox.mts';

const URL = await sourceDatabase({});
const suffix = `p${process.pid}`;
const TABLES = {
  queue: {
    jobs: `lwq_jobs_${suffix}`,
    outbox: `lwq_outbox_${suffix}`,
    outbox_deliveries: `lwq_outbox_deliveries_${suffix}`,
    inbound: `lwq_inbound_${suffix}`,
    schedules: `lwq_schedules_${suffix}`,
    effects: `lwq_effects_${suffix}`,
    pauses: `lwq_pauses_${suffix}`,
  },
};
const db = await createDb({ driver: 'pg', url: URL, tables: TABLES });

describe('leader and relay on the test Postgres', () => {
  beforeAll(async () => {
    await createQueueTables(db);
  });
  afterAll(async () => {
    for (const t of ['jobs', 'effects', 'pauses', 'outbox_deliveries', 'outbox', 'inbound', 'schedules']) await db.execute(sql.raw(`DROP TABLE IF EXISTS "lwq_${t}_${suffix}"`));
    await db.close();
  });

  it('two holders on two connections: only one gets the lock, and release frees it', async () => {
    const other = await createDb({ driver: 'pg', url: URL });
    try {
      const name = `test.leader.${suffix}`;
      const a = leader(name, db);
      const b = leader(name, other);
      expect(await a.acquire()).toBe(true);
      expect(await b.acquire()).toBe(false);
      await a.release();
      expect(await b.acquire()).toBe(true);
      expect(await a.acquire()).toBe(false);
      await b.release();
    } finally {
      await other.close();
    }
  });

  it('runs a listener that writes through the app Db outside the relay transaction', async () => {
    await expect(listenerWrites(db, 'test.write_through')).resolves.toBeUndefined();
  });

  it('resumes the row after the lease without a second run of a delivered listener', async () => {
    await expect(crashResumes(db, 'test.crash')).resolves.toBeUndefined();
  });

  it('two relays at once deliver each row once (FOR UPDATE SKIP LOCKED)', async () => {
    const seen: string[] = [];
    // Each listener waits until both relays deliver, so the two relays hold their rows at once.
    const slow = async (): Promise<void> => {
      await vi.waitFor(() => expect(seen.length).toBeGreaterThanOrEqual(2), { timeout: 10_000, interval: 5 });
    };
    const a = new Outbox(db, { batch: 5 });
    const b = new Outbox(db, { batch: 5 });
    for (const box of [a, b]) box.on('test.tick', async (e) => {
      seen.push(e.id);
      await slow();
    });
    for (let i = 0; i < 10; i++) await writeOutbox(db, { name: 'test.tick', payload: { i }, tenantId: null });
    const [na, nb] = await Promise.all([a.relay(), b.relay()]);
    expect(na + nb).toBe(10);
    expect(new Set(seen).size).toBe(10);
    expect(seen).toHaveLength(10);
  });
});
