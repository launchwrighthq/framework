import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PostgresStatsDriver } from '../../../src/drivers/stats/postgres.mts';
import { statsPersonDays as pd, statsTables } from '../../../src/schema/index.mts';
import { statsFoldHook, statsUserDataHook } from '../../../src/services/hooks.mts';

const T1 = '0190f0f0-0000-7000-8000-000000000001';
const NOW = new Date('2026-11-12T00:00:00Z');
const DAY1 = new Date('2026-11-10T00:00:00Z');
const DAY2 = new Date('2026-11-11T00:00:00Z');

/** A postgres driver that counts its folds and erasures. */
class CountingDriver extends PostgresStatsDriver {
  calls = 0;
  override fold(db: Db, from: string, to: string): Promise<number> {
    this.calls++;
    return super.fold(db, from, to);
  }
  override erase(db: Db, subject: string): Promise<number> {
    this.calls++;
    return super.erase(db, subject);
  }
}

let db: Db;
let driver: CountingDriver;

function row(subject: string, day: Date, at: string) {
  return { tenantId: T1, fact: 'orders.payers', day, subject, d1: 'DE', d2: '', at: new Date(at) };
}

async function stored() {
  const rows = await db.select({ subject: pd.subject, day: pd.day, at: pd.at }).from(pd).orderBy(asc(pd.subject), asc(pd.day));
  return rows.map((r) => ({ subject: r.subject, day: r.day.toISOString(), at: r.at.toISOString() }));
}

beforeEach(async () => {
  db = await createTestDb(statsTables);
  driver = new CountingDriver();
  await db
    .insert(pd)
    .values([
      row('u1', DAY1, '2026-11-10T08:00:00Z'),
      row('u1', DAY2, '2026-11-11T15:00:00Z'),
      row('u2', DAY1, '2026-11-10T12:00:00Z'),
      row('u2', DAY2, '2026-11-11T09:00:00Z'),
      row('u3', DAY1, '2026-11-10T10:00:00Z'),
    ]);
});
afterEach(async () => {
  await db.close();
});

describe('statsFoldHook', () => {
  it('moves the person rows of the folded user onto the keeper with the earlier at of each day', async () => {
    const hook = statsFoldHook(() => [driver, driver]);
    await hook.fold({ tx: db, tenantId: T1, from: 'u1', into: 'u2', origin: 'link', now: NOW, mergeId: 'm1' });
    expect(await stored()).toEqual([
      { subject: 'u2', day: DAY1.toISOString(), at: '2026-11-10T08:00:00.000Z' },
      { subject: 'u2', day: DAY2.toISOString(), at: '2026-11-11T09:00:00.000Z' },
      { subject: 'u3', day: DAY1.toISOString(), at: '2026-11-10T10:00:00.000Z' },
    ]);
    // The list names one driver twice, as two sources on one driver do.
    expect(driver.calls).toBe(1);
  });

  it('refuses no merge and ranks no user', async () => {
    const hook = statsFoldHook(() => [driver]);
    expect(await hook.refuse({ db, tenantId: T1, from: 'u1', into: 'u2' })).toBeNull();
    expect(await hook.rank({ db, tenantId: T1, userId: 'u1' })).toBeNull();
  });
});

describe('statsUserDataHook', () => {
  it('erases every person row of the user and keeps the rows of others', async () => {
    const hook = statsUserDataHook(() => [driver, driver]);
    await hook.erase({ tx: db, tenantId: T1, userId: 'u1', now: NOW });
    expect((await stored()).map((r) => r.subject)).toEqual(['u2', 'u2', 'u3']);
    expect(driver.calls).toBe(1);
  });
});
