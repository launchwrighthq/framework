// The page steps: product code that runs in the transaction of each page of a campaign.
import { deliveries } from '@launchwrighthq/notify';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { BROADCAST_PAGE_STEPS, definePageStep, PageStepRegistry, recipients, templates } from '../../../src/index.mts';
import { makeWords } from '../../../src/testing/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

const WORDS = makeWords({ en: 'Hello', de: 'Hallo' });

let t: TestApp;
afterEach(async () => {
  await t.app.shutdown();
});

const draft = () => t.campaigns.create(TENANT, { name: 'Spring news', channels: ['telegram'], audience: { criteria: {} }, words: WORDS });

describe('BROADCAST_PAGE_STEPS', () => {
  it('runs each step once per page with the people of that page and commits its writes', async () => {
    t = await testApp({ broadcasts: { pageSize: 2 } });
    const people = [await t.user({ locale: 'de' }), await t.user(), await t.user()].sort();
    const pages: string[][] = [];
    t.app.get(BROADCAST_PAGE_STEPS).register(
      definePageStep({
        key: 'grants',
        run: async ({ tx, campaign, recipients: page }) => {
          pages.push(page.map((r) => r.userId));
          await tx.insert(templates).values(page.map((r) => ({ tenantId: campaign.tenantId, name: r.userId, nameKey: r.userId, channels: [r.locale], words: WORDS })));
        },
      }),
    );
    const c = await draft();
    await t.campaigns.send(TENANT, c.id);
    await t.pump();
    expect(pages.map((p) => p.length)).toEqual([2, 1]);
    expect(pages.flat().sort()).toEqual(people);
    const written = await t.db.select().from(templates);
    expect(written.map((r) => r.name).sort()).toEqual(people);
    expect(written.flatMap((r) => r.channels).sort()).toEqual(['de', 'en', 'en']);
  });

  it('gives a person whose recipient row exists already to no step', async () => {
    t = await testApp();
    const [kept, added] = [await t.user(), await t.user()];
    const stepped: string[] = [];
    t.app.get(BROADCAST_PAGE_STEPS).register({ key: 'grants', run: async ({ recipients: page }) => void stepped.push(...page.map((r) => r.userId)) });
    const c = await draft();
    // The row of an account that `kept` took over after an earlier page.
    await t.db.insert(recipients).values({ campaignId: c.id, tenantId: TENANT, userId: kept, locale: 'en', reached: true });
    await t.campaigns.send(TENANT, c.id);
    await t.pump();
    expect(stepped).toEqual([added]);
  });

  it('rolls the whole page back when a step throws, so a later run writes it once', async () => {
    t = await testApp();
    await t.user();
    let fails = true;
    t.app.get(BROADCAST_PAGE_STEPS).register({
      key: 'grants',
      run: async () => {
        if (fails) throw new Error('the grant failed');
      },
    });
    const c = await draft();
    await t.campaigns.send(TENANT, c.id);
    await expect(t.campaigns.expand(c.id, null)).rejects.toThrow('the grant failed');
    expect(await t.db.select().from(deliveries).where(eq(deliveries.campaignId, c.id))).toEqual([]);
    expect(await t.db.select().from(recipients)).toEqual([]);
    fails = false;
    expect(await t.campaigns.expand(c.id, null)).toBe('page');
    expect(await t.db.select().from(recipients)).toHaveLength(1);
  });

  it('refuses a bad key and a second step with a known key', async () => {
    t = await testApp();
    const run = async (): Promise<void> => {};
    const steps = new PageStepRegistry().register({ key: 'grants', run });
    expect(() => steps.register({ key: 'grants', run })).toThrow(expect.objectContaining({ code: 'broadcasts.step.exists' }));
    expect(() => definePageStep({ key: 'Bad key', run })).toThrow(expect.objectContaining({ code: 'broadcasts.step.invalid' }));
  });
});
