import { randomUUID } from 'node:crypto';
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { runContract } from '@launchwrighthq/kernel/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { cacheEntries, DatabaseCacheDriver } from '../../../../src/index.mts';
import { cacheContract } from '../../../../src/testing/index.mts';
import { parallelIncr } from '../../../support/database.mts';

const db: Db = await createTestDb([cacheEntries]);
afterAll(() => db.close());

describe('database driver on PGlite', () => {
  // Each case gets its own tenant, so the cases share the table but no keys.
  runContract(cacheContract, () => new DatabaseCacheDriver({ tenant: randomUUID() }, db));

  it('parallel incr calls on one key give each value from 1 to N once', async () => {
    await expect(parallelIncr(new DatabaseCacheDriver({ tenant: randomUUID() }, db), 40)).resolves.toBeUndefined();
  });

  it('keeps the values of two tenants apart', async () => {
    const a = new DatabaseCacheDriver({ tenant: 'a' }, db);
    const b = new DatabaseCacheDriver({ tenant: 'b' }, db);
    await a.set('shared', 1);
    await b.set('shared', 2);
    await a.delPrefix('sha');
    expect(await a.get('shared')).toBeUndefined();
    expect(await b.get('shared')).toBe(2);
  });

  it('incr on a value that is not an integer throws cache.command', async () => {
    const d = new DatabaseCacheDriver({ tenant: randomUUID() }, db);
    await d.set('text', 'abc');
    await expect(d.incr('text')).rejects.toMatchObject({ code: 'cache.command' });
  });
});
