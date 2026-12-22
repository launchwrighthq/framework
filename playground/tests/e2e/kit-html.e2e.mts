// `@launchwrighthq/ui/html` in Chromium: a static page with `theme.css` and `kit.css`, plain markup
// and one `bind` call. It uses the keyboard, the form and the screen of a reader.
import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { buildHtmlPage } from '../support/html-page.mts';
import { serveStatic } from '../support/kit-frames.mts';

const PHONE = { width: 390, height: 844 };

let site: { origin: string; server: Server } | undefined;
let dir = '';

test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lw-kit-html-'));
  await buildHtmlPage(dir);
  site = await serveStatic(dir);
});

test.afterAll(async () => {
  await new Promise((resolve) => (site === undefined ? resolve(undefined) : site.server.close(resolve)));
  await rm(dir, { recursive: true, force: true });
});

test.beforeEach(async ({ page }) => {
  await page.goto(`${site?.origin}/`);
});

/** Calls one step of the binding in the page: a second `bind`, or the release of the first one. */
const callPage = (page: Page, step: 'bind' | 'release'): Promise<unknown> => page.evaluate(`void window.page.${step}()`);

test('opens the dialog from data-lw-open, and Escape closes it and returns the focus', async ({ page }) => {
  const opener = page.getByRole('button', { name: 'Rename' });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Rename the invoice' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.locator(':focus')).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test('asks before the form goes, and sends it with the pressed button', async ({ page }) => {
  const submit = page.getByRole('main').getByRole('button', { name: 'Delete' });
  await submit.click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete 3 rows?' });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(new URL(page.url()).search).toBe('');
  await submit.click();
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\?act=delete$/);
});

test('walks the menu, its sub-menu and the tabs by the keyboard', async ({ page }) => {
  await page.getByRole('button', { name: 'Actions' }).focus();
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowDown']) await page.keyboard.press(key);
  await expect(page.getByRole('menuitemradio', { name: 'Ilya' })).toBeFocused();
  await expect(page.getByRole('menuitemradio', { name: 'Ilya' })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Actions' })).toBeFocused();
  await page.getByRole('tab', { name: 'Overview' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tabpanel', { name: 'Payments' })).toHaveText('No payment yet.');
});

test('shows the tooltip, the popover, the collapsible, the sheet and a toast', async ({ page }) => {
  await page.getByRole('button', { name: 'Export' }).hover();
  await expect(page.getByRole('tooltip')).toHaveText('Exports every row');
  await page.getByRole('button', { name: 'Columns' }).click();
  await expect(page.getByRole('dialog', { name: 'Columns' })).toBeInViewport({ ratio: 1 });
  await page.getByRole('heading', { name: 'Invoices' }).click();
  await expect(page.getByRole('dialog', { name: 'Columns' })).toBeHidden();
  await page.getByRole('button', { name: 'Advanced' }).click();
  await expect(page.getByText('Two more settings.')).toBeVisible();
  await page.getByRole('button', { name: 'Filters' }).click();
  await expect(page.getByRole('dialog', { name: 'Filters' })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await page.evaluate("window.lw.toast({ tone: 'success', text: 'Saved.' })");
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
});

test('sends the picked days of the date range as from/to', async ({ page }) => {
  await page.getByRole('button', { name: /^Created/ }).click();
  await page.locator('[data-day="2026-12-03"]').click();
  await page.locator('[data-day="2026-12-05"]').click();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('button', { name: /3 Dec to 5 Dec 2026/ })).toBeFocused();
  expect(await page.evaluate("new FormData(document.getElementById('report')).get('period')")).toBe('2026-12-02T23:00:00.000Z/2026-12-05T23:00:00.000Z');
});

test('takes one set of handlers for two calls, and none after the release', async ({ page }) => {
  await callPage(page, 'bind');
  const advanced = page.getByRole('button', { name: 'Advanced' });
  await advanced.click();
  await expect(advanced).toHaveAttribute('aria-expanded', 'true');
  await page.reload();
  await callPage(page, 'release');
  await advanced.click();
  await expect(advanced).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: 'Rename' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate('typeof window.lw')).toBe('undefined');
});

test.describe('the page on a phone', () => {
  test.use({ viewport: PHONE });

  test('opens the date range in a bottom sheet with one month', async ({ page }) => {
    await page.getByRole('button', { name: /^Created/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Created' });
    await expect(sheet.getByRole('grid')).toHaveCount(1);
    await sheet.getByRole('combobox').selectOption('lastMonth');
    await sheet.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByRole('button', { name: /Last month/ })).toBeVisible();
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBe(PHONE.width);
  });
});
