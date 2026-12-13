import { randomUUID } from 'node:crypto';
import { users } from '@launchwrighthq/auth/schema';
import { T1 } from '@launchwrighthq/console/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { audienceAcquisitions, audienceCommand, BACKFILL_BATCH, SEO_BACKFILL_USAGE } from '../../../src/index.mts';
import { insertAcquisitions } from '../../../src/testing/index.mts';
import { type AudienceTest, ago, bootAudience, seedUser } from '../../support/app.mts';

let t: AudienceTest;
let out: string[];
beforeEach(async () => {
  t = await bootAudience();
  out = [];
});
afterEach(async () => {
  await t.close();
});

const run = (args: string[]) => audienceCommand.run(args, { app: t.app, out: (l) => out.push(l), err: (l) => out.push(l) });

async function rows(): Promise<Map<string, { source: string; channel: string; rule: string; createdAt: Date }>> {
  const all = await t.db.select().from(audienceAcquisitions);
  return new Map(all.map((r) => [r.userId, { source: r.source, channel: r.channel, rule: r.rule, createdAt: r.createdAt }]));
}

describe('lw audience backfill', () => {
  it('classifies each user from its visitor row and gives a user with none direct with rule backfill', async () => {
    const searched = await seedUser(t.db, { tenantId: T1, createdAt: ago(40), visitor: { touch: { referrer: 'https://duckduckgo.com/' }, attachedAt: ago(3) } });
    const bare = await seedUser(t.db, { tenantId: T1, createdAt: ago(20) });
    const known = await seedUser(t.db, { tenantId: T1, createdAt: ago(10) });
    await insertAcquisitions(t.db, [{ tenantId: T1, userId: known, source: 'email', channel: 'weekly', rule: 'utm-email' }]);
    expect(await run(['backfill'])).toBe(0);
    const got = await rows();
    expect(got.get(searched)).toEqual({ source: 'search', channel: 'duckduckgo', rule: 'search-referrer', createdAt: ago(40) });
    expect(got.get(bare)).toEqual({ source: 'direct', channel: 'direct', rule: 'backfill', createdAt: ago(20) });
    expect(got.get(known)).toMatchObject({ source: 'email', rule: 'utm-email' });
    expect(out.at(-1)).toBe('classified 2 users in 1 batches, 1 with no visitor row (direct, rule backfill)');
  });

  it('writes in batches of 1000 users and writes nothing on a second run', async () => {
    const count = BACKFILL_BATCH + 1;
    await t.db.insert(users).values(Array.from({ length: count }, () => ({ id: randomUUID(), tenantId: T1, createdAt: ago(5), updatedAt: ago(5) })));
    expect(await run(['backfill'])).toBe(0);
    expect(out.filter((l) => l.startsWith('batch:'))).toEqual([`batch: ${BACKFILL_BATCH} users`, 'batch: 1 users']);
    expect((await rows()).size).toBe(count);
    out = [];
    await run(['backfill']);
    expect(out).toEqual(['classified 0 users in 0 batches, 0 with no visitor row (direct, rule backfill)']);
  });

  it('refuses an unknown subcommand with the usage', async () => {
    expect(await run(['seed'])).toBe(2);
    expect(out).toEqual(['lw audience: unknown subcommand seed', 'usage: lw audience backfill [--tenant <id>]   classify the users that have no acquisition record', ...SEO_BACKFILL_USAGE]);
  });
});
