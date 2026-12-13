import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { links } from '../../../src/index.mts';
import { postgres, services, TENANT } from '../../support/postgres.mts';

const pg = await postgres();

describe('LinkService.getOrCreate on Postgres', () => {
  it('gives one link to eight calls that race for one user', async () => {
    const owner = randomUUID();
    const pools = await Promise.all(Array.from({ length: 8 }, () => pg.pool()));
    const got = await Promise.all(pools.map((db) => services(db).links.getOrCreate(TENANT, owner)));
    expect(new Set(got.map((l) => l.token)).size).toBe(1);
    expect(await pg.admin.select().from(links)).toHaveLength(1);
  });
});
