// The Terms tab of a partner in the operator console, and the partner console of a member without
// the payments right. A sum that cannot be read stops Save and keeps the stored price. The wallet has
// a card and a Save of its own. The seed: CPA terms with goal 1 at $25.00 and a wallet.
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import type { Page, Request } from '@playwright/test';
import { programMember, programPartner, signInOperator } from '../support/e2e-console.mts';
import { GOAL_PRICE_MINOR, SEED_WALLET } from '../support/partners-seed.mts';

/** Another valid address of the network of the seed. */
const WALLET = 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE';
const isPut = (path: string) => (r: Request) => r.method() === 'PUT' && new URL(r.url()).pathname.endsWith(path);

async function openTerms(page: Page): Promise<string> {
  const { slug } = await programPartner(page);
  await signInOperator(page);
  await page.goto(`/partners/${slug}/terms`);
  await expect(page.getByRole('region', { name: 'Payouts', exact: true })).toBeVisible();
  return slug;
}

test('refuses a price that is no sum and keeps the price in force', async ({ page }) => {
  const slug = await openTerms(page);
  const card = page.getByRole('region', { name: 'Payouts', exact: true });
  const price = card.getByLabel('Price of goal 1');
  const save = card.getByRole('button', { name: 'Save terms' });
  let writes = 0;
  page.on('request', (r) => {
    if (isPut('/terms')(r)) writes += 1;
  });

  await price.fill('six');
  await expect(card).toContainText('Write the price as 6.00.');
  await expect(card.getByRole('alert').filter({ hasText: 'Goal 1: write the price as 6.00. Nothing is saved.' })).toBeVisible();
  await expect(save).toBeDisabled();
  const stored = await (await page.request.get(`/v1/console/partners/${slug}/terms`)).json();
  expect([writes, stored.terms.goalPrices]).toEqual([0, { '1': GOAL_PRICE_MINOR }]);

  await price.fill('30.50');
  const saved = page.waitForResponse((r) => isPut('/terms')(r.request()));
  await save.click();
  expect((await (await saved).json()).terms.goalPrices).toEqual({ '1': 3_050 });
});

test('refuses a cap that is no whole number on the Offers card', async ({ page }) => {
  await openTerms(page);
  const card = page.getByRole('region', { name: 'Offers', exact: true });
  await card.getByLabel('Most offers in all').fill('ten');
  await expect(card).toContainText('Write a whole number from 1.');
  await expect(card.getByRole('button', { name: 'Save the caps' })).toBeDisabled();
});

test('saves the wallet from a card of its own and leaves the terms as they are', async ({ page }) => {
  await openTerms(page);
  const card = page.getByRole('region', { name: 'Payout wallet', exact: true });
  await expect(card.getByLabel('Address')).toHaveValue(SEED_WALLET);
  await card.getByLabel('Address').fill(WALLET);
  const saved = page.waitForResponse((r) => isPut('/wallet')(r.request()));
  await card.getByRole('button', { name: 'Save wallet' }).click();
  const { terms } = await (await saved).json();
  expect([terms.address, terms.goalPrices]).toEqual([WALLET, { '1': GOAL_PRICE_MINOR }]);
});

test('shows no payment figure to a member without the payments right', async ({ page }) => {
  const { link } = await programMember(page, ['overview.read', 'links.read', 'events.read', 'users.read', 'goals.read']);
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  const origin = new URL(page.url()).origin;
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Payments' })).toHaveCount(0);
  for (const [tab, shown] of [['links', 'Video description'], ['events', 'Link opened'], ['users', 'Reader 1']] as const) {
    await page.goto(`${origin}/${tab}`);
    const main = page.locator('main');
    await expect(main).toContainText(shown);
    await expect(main).not.toContainText(/\$|First payment|Paid|Revenue/);
  }
});
