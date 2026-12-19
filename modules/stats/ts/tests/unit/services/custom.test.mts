import { col, type Db, table } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { integer, text } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type CustomSourceDef, defineSource, personRow, statRow } from '../../../src/services/custom.mts';
import type { StatWindow } from '../../../src/services/types.mts';

const T1 = '0190f0f0-0000-7000-8000-000000000001';

const events = table('app', 'custom_events', {
  id: col.id(),
  tenantId: col.tenantId(),
  kind: text(),
  userId: text(),
  amount: integer(),
  at: col.timestamp(),
});

let db: Db;
beforeAll(async () => {
  db = await createTestDb([events]);
  await db.insert(events).values([
    { tenantId: T1, kind: 'buy', userId: 'u1', amount: 120, at: new Date('2026-11-10T08:40:00Z') },
    { tenantId: T1, kind: null, userId: 'u2', amount: 30, at: new Date('2026-11-10T09:10:00Z') },
  ]);
});
afterAll(async () => {
  await db.close();
});

const window: StatWindow = { from: new Date('2026-11-10T08:00:00Z'), to: new Date('2026-11-10T10:00:00Z') };
const inWindow = (w: StatWindow) => and(gte(events.at, w.from), lt(events.at, w.to));
const utc = (column: string) => sql.raw(`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI')`);

const base: CustomSourceDef<'spent', 'kind', never> = {
  key: 'spend',
  version: 3,
  dims: ['kind'],
  measures: ['spent'],
  rows: (d, w) =>
    d
      .select(statRow({ tenantId: events.tenantId, at: events.at, measure: 'spent', dims: [events.kind], value: events.amount }))
      .from(events)
      .where(inWindow(w)),
  first: async () => null,
};

function thrown(fn: () => unknown): LaunchwrightError {
  try {
    fn();
  } catch (error) {
    if (error instanceof LaunchwrightError) return error;
    throw error;
  }
  throw new Error('expected a LaunchwrightError');
}

describe('defineSource', () => {
  it('fills the custom defaults of a source', () => {
    const s = defineSource(base);
    expect(s).toMatchObject({ kind: 'custom', key: 'spend', version: '3', dims: ['kind'], measures: ['spent'], facts: [], factDims: {}, trailingHours: 48, backfillDays: 7, retainedDays: null, driver: 'postgres' });
    expect(s.triggerSql(db)).toBeNull();
    expect(s.peopleRows(db, window)).toBeNull();
    expect(s.fingerprint).toBeUndefined();
    expect(s.touched).toBeUndefined();
  });

  it('passes the optional hooks of the definition through', async () => {
    const s = defineSource({ ...base, fingerprint: async () => 'rate-7', touched: () => sql`select now() as hour`, retainedDays: 30, trailingHours: 4, backfillDays: 2, driver: 'postgres' });
    expect(await s.fingerprint?.()).toBe('rate-7');
    expect(s.touched?.(db, window.from, window.to)).toBeDefined();
    expect(s).toMatchObject({ retainedDays: 30, trailingHours: 4, backfillDays: 2, driver: 'postgres' });
  });

  it('answers the rows that the definition builds', async () => {
    const s = defineSource(base);
    const result = await db.execute(
      sql`select r.tenant_id, ${utc('r.hour')} as hour, r.key, r.measure, r.d1, r.d2, r.d3, r.d4, r.value::int as value from (${s.rows(db, window)}) as r order by r.hour`,
    );
    expect(result.rows).toEqual([
      { tenant_id: T1, hour: '2026-11-10T08:00', key: '', measure: 'spent', d1: 'buy', d2: '', d3: '', d4: '', value: 120 },
      { tenant_id: T1, hour: '2026-11-10T09:00', key: '', measure: 'spent', d1: '', d2: '', d3: '', d4: '', value: 30 },
    ]);
  });

  it('unions the person rows of every fact', async () => {
    const s = defineSource({
      ...base,
      people: {
        buyers: { dims: ['kind'], rows: (d, w) => d.select(personRow({ tenantId: events.tenantId, fact: 'buyers', subject: events.userId, d1: events.kind, at: events.at })).from(events).where(and(inWindow(w), eq(events.kind, 'buy'))) },
        visitors: { rows: (d, w) => d.select(personRow({ tenantId: T1, fact: 'visitors', subject: events.userId, d2: 'web', at: events.at })).from(events).where(inWindow(w)) },
      },
    });
    expect(s.facts).toEqual(['buyers', 'visitors']);
    expect(s.factDims).toEqual({ buyers: ['kind'], visitors: [] });
    const result = await db.execute(sql`select p.tenant_id, p.fact, p.subject, p.d1, p.d2, ${utc('p.at')} as at from (${s.peopleRows(db, window)}) as p order by p.fact, p.subject`);
    expect(result.rows).toEqual([
      { tenant_id: T1, fact: 'buyers', subject: 'u1', d1: 'buy', d2: '', at: '2026-11-10T08:40' },
      { tenant_id: T1, fact: 'visitors', subject: 'u1', d1: '', d2: 'web', at: '2026-11-10T08:40' },
      { tenant_id: T1, fact: 'visitors', subject: 'u2', d1: '', d2: 'web', at: '2026-11-10T09:10' },
    ]);
  });

  const cases: Array<{ name: string; def: Partial<CustomSourceDef<string, string, string>>; says: string }> = [
    { name: 'a key with capitals', def: { key: 'Spend' }, says: 'lower case' },
    { name: 'a version that is not whole', def: { version: 1.5 }, says: 'the version is 1.5' },
    { name: 'five dims', def: { dims: ['a', 'b', 'c', 'd', 'e'] }, says: 'at most 4' },
    { name: 'a repeated dim', def: { dims: ['a', 'a'] }, says: 'a dim name repeats' },
    { name: 'no measure', def: { measures: [] }, says: 'no measure' },
    { name: 'a dim named as a measure', def: { dims: ['spent'] }, says: '"spent" is both' },
    { name: 'three fact dims', def: { dims: ['a', 'b', 'c'], people: { p: { dims: ['a', 'b', 'c'], rows: () => sql`` } } }, says: 'at most 2' },
    { name: 'an unknown fact dim', def: { people: { p: { dims: ['zone'], rows: () => sql`` } } }, says: '"zone", which is not a dim' },
    { name: 'a trailing window of zero hours', def: { trailingHours: 0 }, says: 'trailingHours is 0' },
  ];
  it.each(cases)('refuses a source with $name', ({ def, says }) => {
    const error = thrown(() => defineSource({ ...(base as CustomSourceDef<string, string, string>), ...def }));
    expect(error.code).toBe('stats.source.invalid');
    expect(error.message).toContain(says);
  });

  it('refuses a driver other than postgres', () => {
    const error = thrown(() => defineSource({ ...base, driver: 'fake' }));
    expect(error.code).toBe('stats.source.driver');
    expect(error.context).toMatchObject({ source: 'spend', driver: 'fake' });
  });
});

describe('statRow', () => {
  it('keeps UTC hours in a session with a half-hour time zone', async () => {
    const rows = await db.transaction(async (tx) => {
      await tx.execute(sql`set local time zone 'Asia/Kolkata'`);
      const select = tx.select(statRow({ tenantId: T1, at: events.at, measure: 'n', dims: ['fixed'] })).from(events);
      return (await tx.execute(sql`select ${utc('r.hour')} as hour, r.d1, r.value::int as value from (${select}) as r order by r.hour`)).rows;
    });
    expect(rows).toEqual([
      { hour: '2026-11-10T08:00', d1: 'fixed', value: 1 },
      { hour: '2026-11-10T09:00', d1: 'fixed', value: 1 },
    ]);
  });

  it('refuses more than four dims', () => {
    const error = thrown(() => statRow({ tenantId: T1, at: events.at, measure: 'n', dims: ['a', 'b', 'c', 'd', 'e'] }));
    expect(error.code).toBe('stats.source.invalid');
  });
});
