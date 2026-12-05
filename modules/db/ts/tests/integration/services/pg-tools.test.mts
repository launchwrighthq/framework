// The scratch database of lw db adopt --baseline on the server of --scratch-url.
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createDb, type Db, dbConfig, scratchDatabase } from '../../../src/index.mts';
import { databaseUrl, serverUrl } from '../../../src/testing/template.mts';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

/** A target database whose role cannot create a database, as a production role without CREATEDB. */
const noCreateDb = {
  execute: async () => {
    throw new Error('permission denied to create database');
  },
} as unknown as Db;

async function databaseExists(name: string): Promise<boolean> {
  const admin = await createDb({ driver: 'pg', url: serverUrl() });
  try {
    const rows = (await admin.execute(sql`select 1 from pg_database where datname = ${name}`)).rows;
    return rows.length > 0;
  } finally {
    await admin.close();
  }
}

describe('scratchDatabase', () => {
  it('creates the scratch database through a connection to the scratch url', async () => {
    const cfg = dbConfig.parse({ driver: 'pg', url: databaseUrl(serverUrl(), 'lw_adopt_target_unused') });
    const scratch = await scratchDatabase(noCreateDb, cfg, createDb, 'pg_dump', serverUrl());
    let dropped = false;
    cleanups.push(async () => {
      if (!dropped) await scratch.drop();
    });
    const rows = (await scratch.db.execute(sql`select current_database() as name`)).rows as Array<{ name: string }>;
    const name = rows[0]?.name ?? '';
    expect(name).toMatch(/^lw_adopt_[0-9a-f]{8}$/);
    expect(await databaseExists(name)).toBe(true);
    dropped = true;
    await scratch.drop();
    expect(await databaseExists(name)).toBe(false);
  });

  it('refuses with db.adopt.scratch when the target role cannot create the database', async () => {
    const cfg = dbConfig.parse({ driver: 'pg', url: serverUrl() });
    await expect(scratchDatabase(noCreateDb, cfg)).rejects.toMatchObject({ code: 'db.adopt.scratch' });
  });
});
