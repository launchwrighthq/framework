// The code and the link of one mail on the test Postgres of lw test, each spend on its own pool, so
// the two really overlap. PGlite runs one transaction at a time, so the race needs this.
import { randomUUID } from 'node:crypto';
import { createDb, type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { authTables, emailCodes, magicLinks } from '../../../src/index.mts';
import { DbChallengeStore } from '../../../src/services/challenges.mts';

const ROUNDS = 25;
const NOW = new Date('2026-12-13T10:00:00Z');
const EXPIRES = new Date(NOW.getTime() + 600_000);

const worker = await committedDb({ tables: authTables });
const open: Db[] = [];
afterAll(async () => {
  for (const db of open) await db.close();
});

async function store(): Promise<DbChallengeStore> {
  const db = await createDb({ driver: 'pg', url: worker.url });
  open.push(db);
  return new DbChallengeStore(db);
}

describe('DbChallengeStore on Postgres', () => {
  it('lets exactly one of a code and a link that arrive at once win, in each round', async () => {
    const [codes, links] = [await store(), await store()];
    const wins: number[] = [];
    for (let i = 0; i < ROUNDS; i += 1) {
      const [email, code, link] = [`person-${i}@example.com`, `code-${i}`, randomUUID()];
      await codes.saveCode(DEFAULT_TENANT_ID, email, code, EXPIRES, { linkHash: link });
      const [byCode, byLink] = await Promise.all([codes.useCode(DEFAULT_TENANT_ID, email, code, NOW, 5), links.useLink(DEFAULT_TENANT_ID, link, NOW)]);
      wins.push(Number(byCode.ok) + Number(byLink.ok));
      const [codeRow] = await worker.db.select().from(emailCodes).where(eq(emailCodes.email, email));
      const [linkRow] = await worker.db.select().from(magicLinks).where(eq(magicLinks.email, email));
      expect([codeRow?.usedAt, linkRow?.usedAt]).toEqual([NOW, NOW]);
    }
    expect(wins).toEqual(Array.from({ length: ROUNDS }, () => 1));
  });

  it('leaves one open code and one open link after two starts at once, in each round', async () => {
    const [first, second] = [await store(), await store()];
    for (let i = 0; i < ROUNDS; i += 1) {
      const email = `twice-${i}@example.com`;
      await Promise.all([
        first.saveCode(DEFAULT_TENANT_ID, email, 'a', EXPIRES, { linkHash: randomUUID() }),
        second.saveCode(DEFAULT_TENANT_ID, email, 'b', EXPIRES, { linkHash: randomUUID() }),
      ]);
      const codes = await worker.db.select().from(emailCodes).where(eq(emailCodes.email, email));
      const links = await worker.db.select().from(magicLinks).where(eq(magicLinks.email, email));
      const openCodes = codes.filter((c) => c.usedAt === null);
      expect([codes.length, openCodes.length]).toEqual([2, 1]);
      expect(links.filter((l) => l.usedAt === null).map((l) => l.challengeId)).toEqual(openCodes.map((c) => c.id));
    }
  });

  it('gives the visitor that asked for the code through its link, and spends no link for another tenant', async () => {
    const challenges = await store();
    await challenges.saveCode(DEFAULT_TENANT_ID, 'ada@example.com', 'code', EXPIRES, { linkHash: 'link', visitorId: 'visitor-1' });
    expect(await challenges.useLink(randomUUID(), 'link', NOW)).toEqual({ ok: false, reason: 'unknown' });
    expect(await challenges.useLink(DEFAULT_TENANT_ID, 'link', NOW)).toEqual({ ok: true, email: 'ada@example.com', visitorId: 'visitor-1' });
  });
});
