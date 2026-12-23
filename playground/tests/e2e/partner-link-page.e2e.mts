// The page of one partner link in the browser, with the seeded figures for the partner and for an
// operator, and the offer of a link: a visitor who arrives through it and signs up takes the offer,
// and the Links page of the partner counts it. An offer cap that an operator sets on the Terms tab
// stops the offer at the cap. The seed: 4 users join through "Video description", 3 of them pay,
// and each payment earns $25.00.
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
  expect(await captured.json()).toEqual({ outcome: 'captured', target: null });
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

/** A new visitor arrives through the link of `token` and signs up. Gives the offer that the user took. */
async function joinThrough(page: Page, token: string): Promise<unknown> {
  await page.context().clearCookies();
  const captured = await page.request.post('/v1/referrals/capture', { data: { kind: 'web', url: `https://playground.test/?ref=${token}` } });
  expect(await captured.json()).toEqual({ outcome: 'captured', target: null });
  const joined = await page.request.get(JOIN_PATH);
  expect(joined.ok(), await joined.text()).toBe(true);
  const invite = await page.request.get('/v1/referrals/invite');
  expect(invite.ok(), await invite.text()).toBe(true);
  return ((await invite.json()) as { offer: unknown }).offer;
}

test('stops giving the offer of a link at the cap that an operator sets on the Terms tab', async ({ page }) => {
  const seeded = await offerPartner(page);
  if (seeded.offerToken === null) throw new Error('the offer seed gave no link token');
  await signInOperator(page);
  await page.goto(`/partners/${seeded.slug}/terms`);
  await page.getByLabel('Most offers in all').fill('1');
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname.endsWith(`/partners/${seeded.slug}/terms`));
  await page.getByRole('button', { name: 'Save the caps' }).click();
  expect((await saved).ok()).toBe(true);
  await expect(page.getByText('0 given in all, 0 in the last 24 hours.')).toBeVisible();

  expect(await joinThrough(page, seeded.offerToken)).toEqual({ kind: 'welcome_credits', label: 'Welcome credits', fields: { credits: OFFER_CREDITS } });
  // The second user joins through the same link past the cap of one, so it takes no offer.
  expect(await joinThrough(page, seeded.offerToken)).toBeNull();

  await signInOperator(page);
  await page.goto(`/partners/${seeded.slug}/terms`);
  await expect(page.getByLabel('Most offers in all')).toHaveValue('1');
  await expect(page.getByText('1 given in all, 1 in the last 24 hours.')).toBeVisible();
});
