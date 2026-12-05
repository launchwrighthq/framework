// quotaHolder: the EffectQuota hook of the queue on the quotas, through the life of an effect.
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type EffectQuota, quotaHolder, quotaReservations, Quotas, quotaWindows, ratelimitConfig } from '../../../src/index.mts';

const config = ratelimitConfig.parse({ quotas: { 'exports.daily': { window: 'day', limit: 3, holdSeconds: 60 } } });
const effect = { confirmed: '20000000-0000-4000-8000-000000000001', failed: '20000000-0000-4000-8000-000000000002', uncertain: '20000000-0000-4000-8000-000000000003' };

let db: Db;
let clock: FakeClock;
let quotas: Quotas;
let hook: EffectQuota;

beforeEach(async () => {
  db = await createTestDb([quotaWindows, quotaReservations]);
  await db.execute(sql`create table queue_effects (id uuid primary key, state text not null)`);
  clock = fakeClock('2026-11-16T10:00:00Z');
  quotas = new Quotas(config, db, { clock });
  hook = quotaHolder(quotas);
});

afterEach(async () => {
  await db.close();
});

async function hold(owner: string): Promise<string> {
  const r = await hook.reserve([{ policy: 'exports.daily', subject: 'a1' }], owner);
  if (!('id' in r)) throw new Error('expected a reservation');
  return r.id;
}

describe('quotaHolder', () => {
  it('commits a confirmed effect, releases a failed one and keeps an uncertain one', async () => {
    const confirmed = await hold(effect.confirmed);
    const failed = await hold(effect.failed);
    await hold(effect.uncertain);
    await db.execute(sql`insert into queue_effects values (${effect.uncertain}::uuid, 'uncertain')`);
    await hook.commit(confirmed);
    await hook.release(failed);
    await clock.advance(3_600_000);
    await quotas.sweep();
    expect(await quotas.usage('exports.daily', 'a1')).toMatchObject({ used: 1, held: 1, remaining: 1 });
  });

  it('refuses with retryAfterMs when the window is full', async () => {
    for (const owner of Object.values(effect)) await hold(owner);
    expect(await hook.reserve([{ policy: 'exports.daily', subject: 'a1' }], 'next')).toMatchObject({ refused: true, retryAfterMs: 14 * 3_600_000 });
  });
});
