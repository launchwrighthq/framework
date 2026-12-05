import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyticsTables } from '../../../src/index.mts';
import { dropEmptyExposures } from '../../../src/services/retire.mts';

const OLD_TABLE = sql`create table analytics_exposures (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, experiment text not null, variant text not null, actor_id text not null, at timestamptz not null default now())`;

let db: Db;
beforeEach(async () => {
  db = await createTestDb(analyticsTables);
});
afterEach(async () => {
  await db.close();
});

async function tableThere(): Promise<boolean> {
  const r = (await db.execute(sql`select to_regclass('analytics_exposures')::text as t`)) as unknown as { rows: Array<{ t: string | null }> };
  return r.rows[0]?.t != null;
}

describe('dropEmptyExposures', () => {
  it('drops the old exposures table when it holds no row', async () => {
    await db.execute(OLD_TABLE);
    expect(await dropEmptyExposures(db)).toBe('dropped');
    expect(await tableThere()).toBe(false);
  });

  it('keeps a table with rows and names the row count', async () => {
    await db.execute(OLD_TABLE);
    await db.execute(sql`insert into analytics_exposures (tenant_id, experiment, variant, actor_id) values ('0190f0f0-0000-7000-8000-000000000001', 'home.hero', 'a', 'u1')`);
    await expect(dropEmptyExposures(db)).rejects.toMatchObject({ code: 'analytics.exposures.not_empty', context: { rows: 1 } });
    expect(await tableThere()).toBe(true);
  });

  it('answers absent when no exposures table exists', async () => {
    expect(await dropEmptyExposures(db)).toBe('absent');
  });
});
