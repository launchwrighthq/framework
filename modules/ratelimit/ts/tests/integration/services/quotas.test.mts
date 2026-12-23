// Quotas on the real Postgres of lw test: parallel reserves on a pool never pass the limit.
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { Quotas, ratelimitConfig, ratelimitTables } from '../../../src/index.mts';

const worker = await committedDb({ tables: ratelimitTables });
const config = ratelimitConfig.parse({
  quotas: {
    'exports.daily': { window: 'day', limit: 5, parent: 'exports.group' },
    'exports.group': { window: 'day', limit: 8 },
    'sends.x': { window: 'day', limit: 100 },
    'sends.y': { window: 'day', limit: 100 },
  },
});

let db: Db | undefined;

afterEach(async () => {
  await db?.close();
  db = undefined;
});

async function quotas(): Promise<Quotas> {
  db = await createDb({ driver: 'pg', url: worker.url });
  return new Quotas(config, db, { clock: fakeClock('2026-11-16T10:00:00Z') });
}

describe('Quotas on Postgres', () => {
  it('passes exactly the limit of parallel reserves on one subject', async () => {
    const q = await quotas();
    const all = await Promise.all(Array.from({ length: 12 }, (_, i) => q.reserve([{ policy: 'exports.daily', subject: 'a1', parentSubjects: { 'exports.group': 'g1' } }], `o${i}`)));
    expect(all.filter((r) => 'id' in r)).toHaveLength(5);
    expect(await q.usage('exports.daily', 'a1')).toMatchObject({ held: 5, remaining: 0 });
  });

  it('passes exactly the parent limit of parallel reserves on many subjects', async () => {
    const q = await quotas();
    const all = await Promise.all(Array.from({ length: 12 }, (_, i) => q.reserve([{ policy: 'exports.daily', subject: `a${i}`, parentSubjects: { 'exports.group': 'g1' } }], `o${i}`)));
    expect(all.filter((r) => 'id' in r)).toHaveLength(8);
    expect(await q.usage('exports.group', 'g1')).toMatchObject({ held: 8, remaining: 0 });
  });

  it('holds parallel reserves that name two new windows in opposite order', async () => {
    const q = await quotas();
    const pairs = Array.from({ length: 10 }, (_, round) =>
      Array.from({ length: 6 }, (_, i) => {
        const names = i % 2 === 0 ? ['sends.x', 'sends.y'] : ['sends.y', 'sends.x'];
        return q.reserve(names.map((policy) => ({ policy, subject: `r${round}` })), `o${round}.${i}`);
      }),
    );
    const all = await Promise.all(pairs.flat());
    expect(all.filter((r) => 'id' in r)).toHaveLength(60);
    expect(await q.usage('sends.x', 'r0')).toMatchObject({ held: 6 });
  });

  it('gives a committed cost back once from parallel refunds', async () => {
    const q = await quotas();
    const commit = async (owner: string, cost: number): Promise<string> => {
      const r = await q.reserve([{ policy: 'sends.x', subject: 's1', cost }], owner);
      if (!('id' in r)) throw new Error('expected a reservation');
      await q.commit(r.id);
      return r.id;
    };
    const whole = await commit('o1', 4);
    const parts = await commit('o2', 5);
    await commit('o3', 1);
    const wholes = await Promise.all(Array.from({ length: 6 }, () => q.refund(whole)));
    expect(wholes.filter(Boolean)).toHaveLength(1);
    expect((await q.usage('sends.x', 's1')).used).toBe(6);
    const partial = await Promise.all(Array.from({ length: 8 }, () => q.refund(parts, { cost: 2 })));
    expect(partial.filter(Boolean)).toHaveLength(3);
    expect((await q.usage('sends.x', 's1')).used).toBe(1);
  });
});
