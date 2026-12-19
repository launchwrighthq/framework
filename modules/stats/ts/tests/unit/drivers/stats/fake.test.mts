import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { statsTables } from '../../../../src/schema/index.mts';
import { CONTRACT_TENANT, contractSource, FakeStatsDriver } from '../../../../src/testing/index.mts';
import type { StatSource } from '../../../../src/services/types.mts';

const SPAN = { from: new Date('2026-11-10T00:00:00Z'), to: new Date('2026-11-11T00:00:00Z') };
const OTHER: StatSource = { ...contractSource, key: 'contract_other' };

const rows = (revenue: number) =>
  sql`select * from (values (${CONTRACT_TENANT}::uuid, '2026-11-10T09:00:00Z'::timestamptz, 'o1'::text, 'revenue'::text, 'pro'::text, 'DE'::text, ''::text, ''::text, ${revenue}::bigint)) as v(tenant_id, hour, key, measure, d1, d2, d3, d4, value)`;
const payer = (subject: string) =>
  sql`select * from (values (${CONTRACT_TENANT}::uuid, 'payers'::text, ${subject}::text, 'DE'::text, ''::text, '2026-11-10T09:00:00Z'::timestamptz)) as v(tenant_id, fact, subject, d1, d2, at)`;
const none = sql`select null::uuid as tenant_id where false`;

describe('FakeStatsDriver', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createTestDb(statsTables);
  });
  afterEach(async () => {
    await db.close();
  });

  const ctx = () => ({ db, covered: SPAN, live: () => none, livePeople: () => null });
  const revenue = async (d: FakeStatsDriver, source: StatSource) =>
    (await d.read(ctx(), source, { tenantId: CONTRACT_TENANT, measures: ['revenue'], ...SPAN })).current;

  it('keeps the rows of each source apart', async () => {
    const d = new FakeStatsDriver();
    await d.apply(db, contractSource, [SPAN], rows(700));
    await d.apply(db, OTHER, [SPAN], rows(300));
    await d.reset(db, OTHER);
    expect(await revenue(d, contractSource)).toEqual([{ revenue: 700 }]);
    expect(await revenue(d, OTHER)).toEqual([{ revenue: 0 }]);
    expect(await d.held(db, contractSource)).toEqual({ rows: 1 });
  });

  it('erases a subject from every source', async () => {
    const d = new FakeStatsDriver();
    await d.applyPeople(db, contractSource, [SPAN], payer('u1'));
    await d.applyPeople(db, OTHER, [SPAN], payer('u1'));
    expect(await d.erase(db, 'u1')).toBe(2);
  });

  it('gives asOf from the injected clock', async () => {
    const clock = fakeClock('2026-11-12T08:30:00Z');
    const d = new FakeStatsDriver({}, { clock });
    await d.apply(db, contractSource, [SPAN], rows(700));
    expect((await d.read(ctx(), contractSource, { tenantId: CONTRACT_TENANT, measures: ['revenue'], ...SPAN })).asOf).toEqual(clock.date());
    await clock.advance(60_000);
    expect((await d.people(ctx(), contractSource, { tenantId: CONTRACT_TENANT, facts: ['payers'], ...SPAN })).asOf).toEqual(clock.date());
  });

  it('refuses a config key it does not know', () => {
    expect(() => new FakeStatsDriver({ url: 'x' })).toThrow();
  });
});
