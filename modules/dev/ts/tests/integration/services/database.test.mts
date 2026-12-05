import { createDb } from '@launchwrighthq/db';
import { serverUrl } from '@launchwrighthq/db/testing';
import { workerNumber } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureDatabase } from '../../../src/index.mts';

/** A database name of this worker, so parallel workers never share one. */
const NAME = `lw_dev_ensure_${workerNumber()}`;

function urlOf(name: string): string {
  const url = new URL(serverUrl());
  url.pathname = `/${name}`;
  url.search = '';
  return url.toString();
}

afterEach(async () => {
  const admin = await createDb({ driver: 'pg', url: urlOf('postgres') });
  try {
    await admin.execute(`DROP DATABASE IF EXISTS "${NAME}"`);
  } finally {
    await admin.close();
  }
});

describe('ensureDatabase', () => {
  it('creates the named database on a real Postgres once', async () => {
    expect(await ensureDatabase(urlOf(NAME))).toBe('created');
    expect(await ensureDatabase(urlOf(NAME))).toBe('present');
    const db = await createDb({ driver: 'pg', url: urlOf(NAME) });
    try {
      expect((await db.execute('SELECT current_database() AS name')).rows).toEqual([{ name: NAME }]);
    } finally {
      await db.close();
    }
  });
});
