// The partner program in the browser: the Overview board of a seeded partner (a range per widget,
// drag and a saved layout), each page of the program with the seeded figures for the partner and
// for an operator through the twin routes, and a payout request that the operator approves.
// The seed: 8 users through 3 links, 4 of them paid, each payment meets goal 1 at $25.00. A refund
// of the first payment shows on the Payments page and in the Payment totals widget, with CPA terms.
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import type { Page, Request } from '@playwright/test';
import { programPartner, signInOperator } from '../support/e2e-console.mts';

const OVERVIEW = '/v1/partner-console/overview';
const LAYOUT = '/v1/partner-console/preferences/partner.dashboard';
/** The pages of the program: the path, the heading and a figure of the seed that the page shows. */
const PAGES = [
  { tab: 'links', title: 'Links', figure: 'Video description' },
  { tab: 'goals', title: 'Goals', figure: 'First payment' },
  { tab: 'events', title: 'Events', figure: 'Goal met: First payment' },
  { tab: 'users', title: 'Users', figure: 'Reader 1' },
  { tab: 'payments', title: 'Payments', figure: '$9.99' },
  { tab: 'settlements', title: 'Settlements', figure: '$100.00' },
] as const;

const pathOf = (r: Request): string => new URL(r.url()).pathname;

/** Opens the partner console of a new seeded partner as its owner. */
async function enterSeeded(page: Page): Promise<{ slug: string; origin: string }> {
  const seeded = await programPartner(page);
  await page.goto(seeded.link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  return { slug: seeded.slug, origin: new URL(page.url()).origin };
}

/** The `data-widget` key of each widget on the board. */
const widgetKeys = (page: Page): Promise<string[]> => page.locator('[data-widget]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-widget') ?? ''));

/** Drags the grip of widget `from` onto widget `to` with the HTML drag events of the board. */
async function dragWidget(page: Page, from: string, to: string): Promise<void> {
  const data = await page.evaluateHandle(() => new DataTransfer());
  await page.locator(`[data-widget="${from}"] .lw-console-widget-grip`).dispatchEvent('dragstart', { dataTransfer: data });
  const target = page.locator(`[data-widget="${to}"] section`).first();
  await target.dispatchEvent('dragover', { dataTransfer: data });
  await target.dispatchEvent('drop', { dataTransfer: data });
}

test('keeps the range of one widget, a dragged widget and the saved layout across a reload', async ({ page }) => {
  await enterSeeded(page);
  const tiles = page.locator('[data-widget="partner.tiles"]');
  await expect(tiles.getByRole('group', { name: 'Overview' })).toContainText('New users');
  await expect(page.locator('[data-widget="partner.payouts"]')).toContainText('$100.00');
  const before = await widgetKeys(page);

  const picked = page.waitForRequest((r) => pathOf(r) === OVERVIEW && new URL(r.url()).searchParams.get('range') === '7d');
  const saved = page.waitForResponse((r) => pathOf(r.request()) === LAYOUT && r.request().method() === 'PUT');
  await tiles.getByLabel('Overview: Range').selectOption('7d');
  await picked;
  expect((await saved).ok()).toBe(true);
  await expect(page.locator('[data-widget="partner.geo"]').getByLabel('Geo: Range')).toHaveValue('30d');

  await page.getByRole('button', { name: 'Edit layout' }).click();
  const moved = page.waitForResponse((r) => pathOf(r.request()) === LAYOUT && r.request().method() === 'PUT');
  await dragWidget(page, 'partner.by-link', 'partner.payouts');
  expect((await moved).ok()).toBe(true);
  const after = await widgetKeys(page);
  expect(after[0]).toBe('partner.by-link');
  expect([...after].sort()).toEqual([...before].sort());

  await page.reload();
  await expect(page.locator('[data-widget="partner.tiles"]').getByLabel('Overview: Range')).toHaveValue('7d');
  expect(await widgetKeys(page)).toEqual(after);
});

test('shows the seeded figures on each page of the partner console', async ({ page }) => {
  const { origin } = await enterSeeded(page);
  for (const p of PAGES) {
    await page.goto(`${origin}/${p.tab}`);
    await expect(page.getByRole('heading', { name: p.title, level: 1 }).first()).toBeVisible();
    await expect(page.locator('main')).toContainText(p.figure);
  }
});

test('shows the same seeded figures to an operator through the partner tabs', async ({ page }) => {
  const seeded = await programPartner(page);
  await signInOperator(page);
  for (const p of PAGES) {
    await page.goto(`/partners/${seeded.slug}/${p.tab}`);
    await expect(page.getByRole('tablist', { name: 'Partner pages' }).getByRole('tab', { name: p.title, selected: true })).toBeVisible();
    await expect(page.locator('main')).toContainText(p.figure);
  }
});

test('takes a payout request from Settlements to the operator queue and shows its approval', async ({ page }) => {
  const { slug, origin } = await enterSeeded(page);
  await page.goto(`${origin}/settlements`);
  await page.getByRole('group', { name: 'Balances' }).getByRole('button', { name: 'Request' }).click();
  const dialog = page.getByRole('dialog', { name: 'Request payout' });
  await expect(dialog).toContainText('$100.00');
  await dialog.getByRole('button', { name: 'Request payout' }).click();
  const requests = page.getByRole('table', { name: 'Payout requests' });
  await expect(requests).toContainText('Pending');

  await signInOperator(page);
  await page.goto('/partner-requests');
  await page.getByRole('table', { name: 'Partner requests' }).getByText(`Partner ${slug}`).click();
  const sheet = page.getByRole('dialog', { name: 'Payout' });
  await sheet.getByLabel('Transaction hash (optional)').fill('ab'.repeat(32));
  await sheet.getByRole('button', { name: 'Approve' }).click();
  await expect(sheet).toBeHidden();

  await page.goto(`/partners/${slug}/settlements`);
  await expect(page.getByRole('table', { name: 'Payout requests' })).toContainText('Approved');
  await expect(page.getByRole('group', { name: 'Balances' }).getByRole('region', { name: 'Total withdrawn' })).toContainText('$100.00');
});

test('shows a refunded payment on the Payments page and in the Payment totals widget', async ({ page }) => {
  const seeded = await programPartner(page, { refund: true });
  await page.goto(seeded.link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  const origin = new URL(page.url()).origin;

  await page.getByRole('button', { name: 'Add widget' }).click();
  const drawer = page.getByRole('dialog', { name: 'Add widget' });
  await drawer.getByLabel('Search widgets').fill('totals');
  await drawer.getByRole('button', { name: 'Add Payment totals' }).click();
  // The seed refunds one payment of $9.99 in full. The partner earns CPA lines, not a share.
  await expect(page.locator('[data-widget="partner.payment-totals"]').getByRole('region', { name: 'Refunded' })).toContainText('$9.99');

  await page.goto(`${origin}/payments`);
  await expect(page.getByRole('heading', { name: 'Payments', level: 1 }).first()).toBeVisible();
  await expect(page.locator('main').getByRole('region', { name: 'Refunded' })).toContainText('$9.99');
});
