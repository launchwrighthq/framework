// The console DataGrid in Chromium: the width rules of the columns, the skeleton rows of the first
// load, the tooltip of a cut cell, the row menu and the saved page size. The users page has two
// unsized text columns (Language and Status); the API keys page has the 48 px row menu column.
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { holdRequests, preferenceSaved, signInOperator } from '../support/e2e-console.mts';

test.use({ viewport: { width: 1440, height: 900 } });

/** The hover time before a cut cell shows its tooltip, in milliseconds. */
const TOOLTIP_MS = 500;
/** The width of the row menu column, in CSS pixels. */
const ACTIONS_WIDTH = 48;
/** A name far wider than the Name column at 1440 px. */
const LONG_NAME = `Ada ${'Lovelace-Byron-King-Noel '.repeat(6).trim()}`;

interface HeaderFit {
  label: string;
  scroll: number;
  client: number;
  width: number;
}

const HEADERS = `Array.from(document.querySelector('table[aria-label="API keys"]').tHead.rows[0].cells, (th) => ({
  label: th.textContent, scroll: th.scrollWidth, client: th.clientWidth, width: th.getBoundingClientRect().width,
}))`;

/** Creates an API key in the create sheet and closes the dialog that shows the key once. */
async function createKey(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Create key', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'New API key' });
  await sheet.getByLabel('Name', { exact: true }).fill(name);
  await sheet.getByRole('group', { name: 'Scopes' }).getByRole('button').first().click();
  await sheet.getByRole('button', { name: 'Create key', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Copy the key now' })).toBeVisible();
  await page.keyboard.press('Escape');
}

test('keeps every header whole beside the row menu column', async ({ page }) => {
  await signInOperator(page);
  // With no key, the page shows its empty state in place of the grid.
  await page.goto('/api-keys');
  await createKey(page, `Headers ${randomUUID().slice(0, 8)}`);
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 800, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/api-keys');
    await expect(page.getByRole('table', { name: 'API keys' })).toHaveAttribute('data-state', /ready|empty/);
    const headers = (await page.evaluate(HEADERS)) as HeaderFit[];
    expect(Math.round(headers.at(-1)?.width ?? 0)).toBe(ACTIONS_WIDTH);
    expect(headers.filter((h) => h.scroll > h.client)).toEqual([]);
  }
});

test('shows the row menu over the grid and runs the clicked item', async ({ page }) => {
  // The name is new on each run, because the keys of a worker stay in its database.
  const name = `Row menu ${randomUUID().slice(0, 8)}`;
  await signInOperator(page);
  await page.goto('/api-keys');
  await createKey(page, name);

  const row = page.getByRole('table', { name: 'API keys' }).getByRole('row').filter({ hasText: name });
  await row.getByRole('button', { name: 'Row actions' }).click();
  // A click lands only on an item that the grid does not clip: Playwright checks the hit target first.
  await page.getByRole('menuitem', { name: 'Revoke' }).click();
  const confirm = page.getByRole('alertdialog', { name: `Revoke ${name}?` });
  await confirm.getByRole('button', { name: 'Confirm' }).click();
  await expect(row.getByText('revoked', { exact: true })).toBeVisible();
});

test('gives two unsized text columns the same width', async ({ page }) => {
  await signInOperator(page);
  await page.goto('/users');
  const table = page.getByRole('table', { name: 'Users' });
  await expect(table).toHaveAttribute('data-state', 'ready');
  const language = await table.getByRole('columnheader', { name: 'Language', exact: true }).boundingBox();
  const status = await table.getByRole('columnheader', { name: 'Status', exact: true }).boundingBox();
  expect(Math.abs((language?.width ?? 0) - (status?.width ?? -2))).toBeLessThanOrEqual(1);
});

test('draws each skeleton bar inside its column', async ({ page }) => {
  await signInOperator(page);
  const hold = await holdRequests(page, /^\/v1\/console\/users$/);
  await page.goto('/users');
  const table = page.getByRole('table', { name: 'Users' });
  await expect(table).toHaveAttribute('data-state', 'loading');
  const cells = table.locator('tbody.lw-table-skeleton tr').first().locator('td');
  await expect(cells.first()).toBeAttached();
  const heads = await table.locator('thead th').all();
  const bars: Array<{ left: number; from: number; to: number }> = [];
  for (const [i, cell] of (await cells.all()).entries()) {
    const bar = cell.locator('.lw-table-skeleton__bar');
    const head = await heads[i]?.boundingBox();
    if ((await bar.count()) === 0 || head === undefined || head === null) continue;
    bars.push({ left: (await bar.boundingBox())?.x ?? Number.NaN, from: head.x, to: head.x + head.width });
  }
  await hold.release();
  expect(bars.length).toBeGreaterThan(0);
  for (const bar of bars) {
    expect(bar.left).toBeGreaterThanOrEqual(bar.from);
    expect(bar.left).toBeLessThan(bar.to);
  }
});

test('shows the full value of a cut cell after the hover time', async ({ page }) => {
  const userId = await signInOperator(page, LONG_NAME);
  await page.clock.install();
  await page.goto('/users');
  const table = page.getByRole('table', { name: 'Users' });
  await expect(table).toHaveAttribute('data-state', 'ready');
  await page.clock.pauseAt(Date.now() + 60_000);

  const row = table.getByRole('row').filter({ has: page.locator(`a[href="/users/${userId}"]`) });
  const cut = row.getByRole('cell', { name: LONG_NAME }).locator('.lw-console-cut');
  await cut.locator('.lw-console-cut-text').hover();
  await page.clock.runFor(TOOLTIP_MS - 1);
  await expect(cut.getByRole('tooltip')).toHaveCount(0);
  await page.clock.runFor(1);
  await expect(cut.getByRole('tooltip')).toHaveText(LONG_NAME);
});

test('shows no tooltip on a cell that fits', async ({ page }) => {
  await signInOperator(page);
  await page.clock.install();
  await page.goto('/users');
  const table = page.getByRole('table', { name: 'Users' });
  await expect(table).toHaveAttribute('data-state', 'ready');
  await page.clock.pauseAt(Date.now() + 60_000);

  const fits = table.locator('.lw-console-person .lw-console-cut').filter({ hasText: /^Audience 1$/ });
  await fits.locator('.lw-console-cut-text').hover();
  await page.clock.runFor(TOOLTIP_MS * 2);
  await expect(fits.getByRole('tooltip')).toHaveCount(0);
});

test('keeps 50 rows per page across a reload', async ({ page }) => {
  await signInOperator(page);
  await page.goto('/users');
  const size = page.getByLabel('Rows per page');
  const saved = preferenceSaved(page, 'grid.users.page-size');
  await size.selectOption('50');
  await saved;

  await page.goto('/users');
  await expect(size).toHaveValue('50');
  // The stat strip of the users page counts with reads of page size 1; the grid read is the other one.
  const reloaded = page.waitForRequest((r) => new URL(r.url()).pathname === '/v1/console/users' && new URL(r.url()).searchParams.get('pageSize') !== '1');
  await page.reload();
  expect(new URL((await reloaded).url()).searchParams.get('pageSize')).toBe('50');
  await expect(size).toHaveValue('50');
});
