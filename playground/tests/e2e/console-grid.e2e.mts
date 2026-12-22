// The console DataGrid in Chromium: the width rules of the columns, the skeleton rows of the first
// load, the tooltip of a cut cell, the row menu and the saved page size. The users page has two
// unsized text columns (Language and Status); the API keys page has the 48 px row menu column.
import { randomUUID } from 'node:crypto';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { fixtureConsole, gotoWithPreference, holdRequests, OPERATOR_NAME, preferenceSaved, signInOperator } from '../support/e2e-console.mts';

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
  // The newest user is on the first page, however many users the tests before this one made.
  const userId = await signInOperator(page);
  await page.clock.install();
  await page.goto('/users');
  const table = page.getByRole('table', { name: 'Users' });
  await expect(table).toHaveAttribute('data-state', 'ready');
  await page.clock.pauseAt(Date.now() + 60_000);

  const row = table.getByRole('row').filter({ has: page.locator(`a[href="/users/${userId}"]`) });
  const fits = row.getByRole('cell', { name: OPERATOR_NAME }).locator('.lw-console-cut');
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

/** The space under a grid that fills the window, in CSS pixels. */
const FILL_GAP = 24;
/** The width of a phone. */
const PHONE = { width: 390, height: 844 };

const people = (page: Page): Locator => page.getByRole('table', { name: 'People' });
const headers = (page: Page): Locator => people(page).locator('thead th[data-key] .lw-console-th-label');
const chips = (page: Page): Locator => page.getByRole('group', { name: 'Active filters' }).locator('.lw-console-active-text');
const inToolbar = (page: Page, name: RegExp): Locator => page.locator('.lw-console-grid-toolbar').getByRole('button', { name });

/** Opens a page of `grid-fixture.tsx` and waits for the saved layout of its grid. */
async function openPeople(page: Page, path: string, id: string): Promise<void> {
  await fixtureConsole(page);
  await gotoWithPreference(page, path, `grid.${id}`);
  await expect(people(page)).toHaveAttribute('data-state', 'ready');
}

test('fills the window and keeps the header and the totals while the rows scroll', async ({ page }) => {
  await signInOperator(page);
  await openPeople(page, '/e2e-grid?size=100', 'e2e-people');
  const box = page.locator('.lw-console-grid .lw-console-scroll');
  const head = people(page).getByRole('columnheader', { name: /^Name/ });
  const total = people(page).getByRole('rowheader', { name: 'Total of 90 people' });
  const before = { head: await head.boundingBox(), total: await total.boundingBox() };
  const grid = await page.locator('.lw-console-grid').boundingBox();
  expect(Math.abs((grid?.y ?? 0) + (grid?.height ?? 0) - (900 - FILL_GAP))).toBeLessThanOrEqual(1);
  await box.evaluate((el) => el.scrollTo(0, 2000));
  await expect(box).toHaveAttribute('data-scrolled', 'true');
  expect(await box.evaluate((el) => el.scrollTop)).toBe(2000);
  expect({ head: await head.boundingBox(), total: await total.boundingBox() }).toEqual(before);
  expect(await page.evaluate('document.documentElement.scrollHeight <= window.innerHeight')).toBe(true);
});

test('leaves the scroll to the page on a phone', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await signInOperator(page);
  await openPeople(page, '/e2e-grid', 'e2e-people');
  await expect(page.locator('.lw-console-grid')).not.toHaveAttribute('data-fill', 'true');
  expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true);
});

test('moves a column by drag and by key, and restores the default columns', async ({ page }) => {
  await signInOperator(page);
  await openPeople(page, '/e2e-grid', 'e2e-people');
  const defaults = await headers(page).allTextContents();
  await page.getByRole('button', { name: 'Columns' }).click();
  const grip = page.getByRole('button', { name: /^Move Email, place/ });
  const from = await grip.boundingBox();
  const to = await page.getByRole('button', { name: /^Move Status, place/ }).boundingBox();
  if (from === null || to === null) throw new Error('a grip of the column menu has no box');
  let saved = preferenceSaved(page, 'grid.e2e-people');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
  await page.mouse.up();
  await saved;
  const dragged = ['Name', 'Plan', 'Status', 'Email', 'Staff', 'Orders', 'Spent', 'Joined'];
  await expect(headers(page)).toHaveText(dragged);
  await expect(grip).toHaveAccessibleName('Move Email, place 4');

  saved = preferenceSaved(page, 'grid.e2e-people');
  await grip.press('ArrowUp');
  await saved;
  const keyed = ['Name', 'Plan', 'Email', 'Status', 'Staff', 'Orders', 'Spent', 'Joined'];
  await expect(headers(page)).toHaveText(keyed);
  await expect(grip).toBeFocused();
  await page.reload();
  await expect(headers(page)).toHaveText(keyed);

  await page.getByRole('button', { name: 'Columns' }).click();
  saved = preferenceSaved(page, 'grid.e2e-people');
  await page.getByRole('button', { name: 'Restore the default columns' }).click();
  await saved;
  await expect(headers(page)).toHaveText(defaults);
  await page.reload();
  await expect(headers(page)).toHaveText(defaults);
});

test('keeps one column on screen', async ({ page }) => {
  await signInOperator(page);
  await openPeople(page, '/e2e-grid', 'e2e-people');
  await page.getByRole('button', { name: 'Columns' }).click();
  const list = page.getByRole('list', { name: 'Columns' });
  for (const label of ['Email', 'Plan', 'Status', 'Staff', 'Orders', 'Spent', 'Joined']) {
    const saved = preferenceSaved(page, 'grid.e2e-people');
    await list.getByRole('checkbox', { name: label }).uncheck();
    await saved;
  }
  await expect(list.getByRole('checkbox', { name: 'Name' })).toBeDisabled();
  await expect(headers(page)).toHaveText(['Name']);
});

test('filters by several values and by a number range, and takes the chips away', async ({ page }) => {
  await signInOperator(page);
  await openPeople(page, '/e2e-grid', 'e2e-people');
  await inToolbar(page, /^Status/).click();
  const status = page.getByRole('dialog', { name: 'Status' });
  await status.getByRole('checkbox', { name: /^Active/ }).check();
  await status.getByRole('checkbox', { name: /^Invited/ }).check();
  await page.keyboard.press('Escape');
  await inToolbar(page, /^Orders/).click();
  const orders = page.getByRole('dialog', { name: 'Orders' });
  await orders.getByLabel('From').fill('10');
  await orders.getByLabel('From').press('Enter');
  await expect(orders).toBeHidden();
  await expect(chips(page)).toHaveText(['Status: Active', 'Status: Invited', 'Orders: 10 or more']);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ status: 'active,invited', ordersFrom: '10' });
  await page.getByRole('button', { name: 'Remove the filter Status: Invited' }).click();
  await expect(chips(page)).toHaveText(['Status: Active', 'Orders: 10 or more']);
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(chips(page)).toHaveCount(0);
  expect(new URL(page.url()).search).toBe('');
});

test('changes the rows only on Apply in the apply mode', async ({ page }) => {
  await signInOperator(page);
  await openPeople(page, '/e2e-grid-apply', 'e2e-apply');
  await inToolbar(page, /^Staff/).click();
  await page.getByRole('radio', { name: 'Yes' }).check();
  await page.keyboard.press('Escape');
  await page.getByLabel('Plan', { exact: true }).selectOption('Free');
  await expect(page.getByText('1 to 25 of 90')).toBeVisible();
  await inToolbar(page, /^Apply 2$/).click();
  await expect(chips(page)).toHaveText(['Plan: Free', 'Staff: Yes']);
  // Every tenth person is staff, and every third one has the plan Free: 1, 31 and 61.
  await expect(people(page).locator('tbody tr')).toHaveCount(3);
  await expect(inToolbar(page, /^Apply$/)).toBeDisabled();
});

test('sends a date range as two instants', async ({ page }) => {
  await signInOperator(page);
  await page.goto('/audit');
  const table = page.getByRole('table', { name: 'Audit log' });
  await expect(table).toHaveAttribute('data-state', /ready|empty/);
  const read = page.waitForRequest((r) => new URL(r.url()).pathname === '/v1/console/audit' && new URL(r.url()).searchParams.has('from'));
  await inToolbar(page, /^Time/).click();
  const panel = page.getByRole('dialog', { name: 'Time' });
  await panel.getByRole('button', { name: 'Last 7 days' }).click();
  await panel.getByRole('button', { name: 'Apply' }).click();
  const query = new URL((await read).url()).searchParams;
  const days = (Date.parse(query.get('to') ?? '') - Date.parse(query.get('from') ?? '')) / 86_400_000;
  // A change of the clock inside the week makes the range an hour shorter or longer.
  expect(Math.round(days)).toBe(7);
  expect(query.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  await expect(chips(page)).toHaveText(['Time: Last 7 days']);
});
