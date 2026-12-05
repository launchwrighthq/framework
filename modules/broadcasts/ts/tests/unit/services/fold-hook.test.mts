// The account fold hook of broadcasts: a merge moves the campaign recipients of the folded user to
// the kept user, keeps one row per campaign, and a second run moves nothing. The `db` test
// helpers run it, and the merger of auth runs it with the other hooks.
import { ACCOUNT_MERGER } from '@launchwrighthq/auth';
import { ACCOUNT_FOLD_HOOKS } from '@launchwrighthq/db';
import { foldTwice } from '@launchwrighthq/db/testing';
import { asc, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { broadcastsFoldHook, recipients } from '../../../src/index.mts';
import { makeWords } from '../../../src/testing/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
afterEach(async () => {
  await t.app.shutdown();
});

/** A sent campaign to every user of the tenant. */
async function sentCampaign(name: string): Promise<string> {
  const c = await t.campaigns.create(TENANT, { name, channels: ['telegram'], audience: { criteria: {} }, words: makeWords({ en: name }) });
  await t.campaigns.send(TENANT, c.id);
  await t.pump();
  return c.id;
}

const rowsOf = () => t.db.select({ campaignId: recipients.campaignId, userId: recipients.userId }).from(recipients).orderBy(asc(recipients.campaignId), asc(recipients.userId));

describe('broadcastsFoldHook', () => {
  it('moves the recipient rows to the kept user once and keeps one row per campaign', async () => {
    t = await testApp();
    const from = await t.user();
    const into = await t.user();
    const both = await sentCampaign('both');
    const later = await sentCampaign('later');
    await t.db.delete(recipients).where(eq(recipients.campaignId, later));
    await t.db.insert(recipients).values({ campaignId: later, tenantId: TENANT, userId: from, locale: 'en' });
    const { once, twice } = await foldTwice(broadcastsFoldHook, { db: t.db, tenantId: TENANT, from, into, read: rowsOf });
    expect(once).toEqual(
      [
        { campaignId: both, userId: into },
        { campaignId: later, userId: into },
      ].sort((a, b) => a.campaignId.localeCompare(b.campaignId)),
    );
    expect(twice).toEqual(once);
  });

  it('is registered in ACCOUNT_FOLD_HOOKS and runs in a merge of auth', async () => {
    t = await testApp();
    expect(t.app.get(ACCOUNT_FOLD_HOOKS).list().map((h) => h.module)).toContain('broadcasts');
    const from = await t.user();
    const into = await t.user();
    const c = await sentCampaign('merge');
    await t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from, into, origin: 'console', actor: 'operator' });
    expect(await rowsOf()).toEqual([{ campaignId: c, userId: into }]);
  });
});
