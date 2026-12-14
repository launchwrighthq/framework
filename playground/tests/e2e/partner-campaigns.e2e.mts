// Partner campaigns in the browser. The seed: the partner program, a manual campaign of 700.00 EUR
// over the last 7 UTC days on the first link, converted at the EUR rate of each day on the fake fx
// source ($751.02), and an imported Meta campaign with two leads through its ad click id and three
// network days ($150.00). The list and a campaign page show them to the partner and to an operator
// through the twin routes; the dialog converts a new EUR campaign at the rate of today; a spend
// import of the Meta export writes on Save only; the Campaigns widget sums both campaigns.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import type { Page } from '@playwright/test';
import { programPartner, signInOperator } from '../support/e2e-console.mts';

const DAY_MS = 86_400_000;
/** The seeded figures: the spend of each campaign to date in USD, and its leads. */
const MANUAL = { name: 'Spring push', spend: '$751.02', link: 'Video description' } as const;
const IMPORTED = { name: 'Meta autumn', spend: '$150.00' } as const;
/** The Meta export of the module fixtures; its days move to the last days of the seeded campaign. */
const META_EXPORT = join(import.meta.dirname, '../../../modules/partners/fixtures/spend/meta.csv');
const EXPORT_DAYS: Record<string, number> = { '2026-11-02': 6, '2026-11-03': 5, '2026-11-04': 4, '2026-11-05': 3 };

const daysAgo = (n: number): string => new Date(Date.now() - n * DAY_MS).toISOString().slice(0, 10);

/** Opens the partner console of a new partner with the campaigns seed, as its owner. */
async function enterSeeded(page: Page): Promise<{ slug: string; origin: string }> {
  const seeded = await programPartner(page, { campaigns: true });
  await page.goto(seeded.link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  return { slug: seeded.slug, origin: new URL(page.url()).origin };
}

/** Opens a campaign from the row menu of the Campaigns grid. */
async function openCampaign(page: Page, name: string): Promise<void> {
  await page.getByRole('table', { name: 'Campaigns' }).getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Row actions' }).click();
  await page.getByRole('menuitem', { name: 'Open' }).click();
}

/** The writes of the campaign routes, the spend preview left out. */
function campaignWrites(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (r.method() !== 'GET' && path.includes('/campaigns') && !path.endsWith('/campaigns/preview')) seen.push(`${r.method()} ${path}`);
  });
  return seen;
}

test('shows the seeded campaigns and a campaign page to the partner', async ({ page }) => {
  const { origin } = await enterSeeded(page);
  await page.goto(`${origin}/campaigns`);
  await expect(page.getByRole('heading', { name: 'Campaigns', level: 1 }).first()).toBeVisible();
  const grid = page.getByRole('table', { name: 'Campaigns' });
  await expect(grid.getByRole('row').filter({ hasText: MANUAL.name })).toContainText(MANUAL.spend);
  await expect(grid.getByRole('row').filter({ hasText: IMPORTED.name })).toContainText(IMPORTED.spend);
  await openCampaign(page, MANUAL.name);
  await expect(page.getByRole('heading', { name: MANUAL.name }).first()).toBeVisible();
  await expect(page.getByRole('table', { name: 'By link' })).toContainText(MANUAL.link);
  await expect(page.getByText('Operator view')).toHaveCount(0);
});

test('shows the same campaigns with the operator figures on the Campaigns tab', async ({ page }) => {
  const seeded = await programPartner(page, { campaigns: true });
  await signInOperator(page);
  await page.goto(`/partners/${seeded.slug}/campaigns`);
  await expect(page.getByRole('tab', { name: 'Campaigns', selected: true }).first()).toBeVisible();
  const grid = page.getByRole('table', { name: 'Campaigns' });
  await expect(grid.getByRole('row').filter({ hasText: MANUAL.name })).toContainText(MANUAL.spend);
  await expect(grid.getByRole('row').filter({ hasText: IMPORTED.name })).toContainText(IMPORTED.spend);
  await openCampaign(page, IMPORTED.name);
  await expect(page.getByText('Operator view')).toBeVisible();
  await expect(page.getByRole('table', { name: 'By lead day' })).toContainText('Our net');
});

test('creates a campaign in EUR and shows its USD total at the rate of today', async ({ page }) => {
  const { origin } = await enterSeeded(page);
  await page.goto(`${origin}/campaigns`);
  await page.getByRole('button', { name: 'New campaign' }).click();
  const dialog = page.getByRole('dialog', { name: 'New campaign' });
  await dialog.getByLabel('Name').fill('Summer push');
  await dialog.getByRole('combobox', { name: 'Add a link' }).fill('Newsletter');
  await page.getByRole('listbox', { name: 'Add a link' }).getByRole('option', { name: /Newsletter/ }).click();
  await dialog.getByLabel('Spent so far').fill('100');
  await dialog.getByRole('combobox', { name: 'Currency' }).fill('EUR');
  await page.getByRole('listbox', { name: 'Currency' }).getByRole('option', { name: 'EUR, Euro' }).click();
  // Today holds 1.10 EUR per USD, so 100.00 EUR is $90.91.
  const total = dialog.getByLabel('Total spend');
  await expect(total).toContainText('$90.91');
  await expect(total).toContainText('1 EUR = 0.909091 USD');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('table', { name: 'Campaigns' }).getByRole('row').filter({ hasText: 'Summer push' })).toContainText('$90.91');
});

test('previews a Meta export and writes its days on Save only', async ({ page }) => {
  const { origin } = await enterSeeded(page);
  const writes = campaignWrites(page);
  const csv = Object.entries(EXPORT_DAYS).reduce((text, [from, ago]) => text.replaceAll(from, daysAgo(ago)), readFileSync(META_EXPORT, 'utf8'));
  await page.goto(`${origin}/campaigns`);
  await page.getByRole('table', { name: 'Campaigns' }).getByRole('row').filter({ hasText: MANUAL.name }).getByRole('button', { name: 'Row actions' }).click();
  await page.getByRole('menuitem', { name: 'Import spend' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import spend' });
  await dialog.getByLabel('Spend file').setInputFiles({ name: 'meta.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await dialog.getByLabel('Autumn podcasts').check();
  await expect(dialog.getByRole('table', { name: 'Spend days' })).toBeVisible();
  // 20.00, 23.35 and 21.15 EUR at 0.80, 0.85 and 0.90 EUR per USD.
  await expect(dialog.getByLabel('Total spend')).toContainText('$75.97');
  expect(writes).toEqual([]);
  await dialog.getByRole('button', { name: /^Save \d+ days?$/ }).click();
  await expect(dialog).toHaveCount(0);
  expect(writes.map((w) => w.split(' ')[0])).toEqual(['PUT']);
  await expect(page.getByRole('table', { name: 'Campaigns' }).getByRole('row').filter({ hasText: MANUAL.name })).toContainText('$75.97');
});

test('adds the Campaigns widget to the Overview with both live campaigns', async ({ page }) => {
  await enterSeeded(page);
  await page.getByRole('button', { name: 'Add widget' }).click();
  const drawer = page.getByRole('dialog', { name: 'Add widget' });
  await drawer.getByLabel('Search widgets').fill('camp');
  await drawer.getByRole('button', { name: 'Add Campaigns' }).click();
  const widget = page.getByRole('region', { name: 'Campaigns' });
  // $751.02 of the manual campaign and $150.00 of the imported one, both inside the last 30 days.
  await expect(widget).toContainText('$901.02');
  await expect(widget).toContainText('2 campaigns');
});
