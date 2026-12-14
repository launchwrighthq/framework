// The page of one partner link in the browser, with the seeded figures for the partner and for an
// operator, and the offer of a link: a visitor who arrives through it and signs up takes the offer,
// and the Links page of the partner counts it. The seed: 4 users join through "Video description",
// 3 of them pay, and each payment earns $25.00.
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import type { Page } from '@playwright/test';
import { JOIN_PATH, OFFER_CREDITS, offerPartner, programPartner, signInOperator } from '../support/e2e-console.mts';

/** Opens the link page of "Video description" from the row menu of the Links grid. */
async function openSeededLink(page: Page): Promise<void> {
  await page.getByRole('row', { name: /Video description/ }).getByRole('button', { name: 'Row actions' }).click();
  await page.getByRole('menuitem', { name: 'Open' }).click();
}

/** Checks the counters and the cards of the link page of "Video description". */
async function expectSeededPage(page: Page): Promise<void> {
  const linkPage = page.getByRole('region', { name: 'Link Video description' });
  await expect(linkPage).toBeVisible();
  const counters = linkPage.getByRole('group', { name: 'Counters' });
  await expect(counters.getByRole('region', { name: 'New users' })).toContainText('4');
  await expect(counters.getByRole('region', { name: 'Earned' })).toContainText('$75.00');
  for (const card of ['Users', 'Conversion', 'Daily', 'Geo', 'Payments']) await expect(linkPage.getByRole('heading', { name: card })).toBeVisible();
}

test('shows the page of a seeded link to the partner', async ({ page }) => {
  const seeded = await programPartner(page);
  await page.goto(seeded.link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  await page.goto(`${new URL(page.url()).origin}/links`);
  await openSeededLink(page);
  await expectSeededPage(page);
  await page.getByRole('button', { name: 'All links' }).click();
  await expect(page.getByRole('row', { name: /Newsletter/ })).toBeVisible();
});

test('shows the same link page to an operator through the partner tab', async ({ page }) => {
  const seeded = await programPartner(page);
  await signInOperator(page);
  await page.goto(`/partners/${seeded.slug}/links`);
  await openSeededLink(page);
  await expectSeededPage(page);
});

test('gives the offer of a link to a visitor who arrives through it and signs up', async ({ page }) => {
  const seeded = await offerPartner(page);
  if (seeded.offerToken === null) throw new Error('the offer seed gave no link token');
  const captured = await page.request.post('/v1/referrals/capture', { data: { kind: 'web', url: `https://playground.test/?ref=${seeded.offerToken}` } });
  expect(await captured.json()).toEqual({ outcome: 'captured' });
  const joined = await page.request.get(JOIN_PATH);
  expect(joined.ok(), await joined.text()).toBe(true);

  const invite = await page.request.get('/v1/referrals/invite');
  expect(invite.ok(), await invite.text()).toBe(true);
  expect(((await invite.json()) as { offer: unknown }).offer).toEqual({ kind: 'welcome_credits', label: 'Welcome credits', fields: { credits: OFFER_CREDITS } });

  await page.goto(seeded.link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  await page.goto(`${new URL(page.url()).origin}/links`);
  await expect(page.getByRole('row', { name: /Show notes/ })).toContainText('Welcome credits, 1 of 10 taken');
});
