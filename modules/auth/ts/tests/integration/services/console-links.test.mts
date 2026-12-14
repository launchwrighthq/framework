// Console links on the test Postgres of lw test, each service on its own pool, so two spends really
// overlap. PGlite runs one transaction at a time, so the race needs this.
import { randomUUID } from 'node:crypto';
import { createDb, type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { fakeClock } from '@launchwrighthq/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { authConfig, authTables, ConsoleKindRegistry, ConsoleLinkService, consoleLinks } from '../../../src/index.mts';

const worker = await committedDb({ tables: authTables });
const open: Db[] = [];
afterAll(async () => {
  for (const db of open) await db.close();
});

const LIFE_MS = 300_000;
const clock = fakeClock('2026-12-13T10:00:00Z');
const kinds = new ConsoleKindRegistry({}, authConfig.parse({ secret: 'a-test-secret-that-is-long-enough-1234' }).sessions).register({
  name: 'partner',
  session: { cookie: '__Host-lw_partner' },
  links: { partner_login: { lifeMs: LIFE_MS } },
});

function service(db: Db): ConsoleLinkService {
  return new ConsoleLinkService(db, kinds, { limit: async () => undefined, clock });
}

async function pool(): Promise<Db> {
  const db = await createDb({ driver: 'pg', url: worker.url });
  open.push(db);
  return db;
}

describe('ConsoleLinkService on Postgres', () => {
  it('lets exactly one of eight parallel spends of one link win', async () => {
    const { token } = await service(worker.db).mint({ tenantId: DEFAULT_TENANT_ID, kind: 'partner_login', userId: randomUUID() });
    const pools = await Promise.all(Array.from({ length: 8 }, () => pool()));
    const spent = await Promise.all(pools.map((db) => service(db).spend('partner', token)));
    expect(spent.filter((row) => row !== null)).toHaveLength(1);
    const [row] = await worker.db.select().from(consoleLinks);
    expect(row?.spentAt).toEqual(clock.date());
  });

  it('refuses a link at the end of its life in the UPDATE itself', async () => {
    const links = service(await pool());
    const { token } = await links.mint({ tenantId: DEFAULT_TENANT_ID, kind: 'partner_login', userId: randomUUID() });
    await clock.advance(LIFE_MS);
    expect(await links.spend('partner', token)).toBeNull();
    expect((await worker.db.select().from(consoleLinks))[0]?.spentAt).toBeNull();
  });
});
