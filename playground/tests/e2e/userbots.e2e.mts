// The Userbots page on the Telegram accounts of the showcase, with the fake Telegram of the
// playground: the table, then one account from its sign-in to its removal.
import type { Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { BOARD, capture } from '../support/board-capture.mts';
import { signInOperator, USERBOTS_PATH } from '../support/e2e-console.mts';

/** The padding of a console table cell, in CSS pixels. */
const CELL_PADDING = 16;

test.use({ viewport: BOARD });

const row = (page: Page, label: string) => page.getByRole('table', { name: 'Userbots' }).getByRole('row').filter({ hasText: label });

test.beforeEach(async ({ page }) => {
  const seeded = await page.request.get(USERBOTS_PATH);
  expect(seeded.status(), await seeded.text()).toBe(200);
  await signInOperator(page);
  await page.goto('/userbots');
  await expect(page.getByRole('table', { name: 'Userbots' })).toHaveAttribute('data-state', 'ready');
});

test('shows the day of the pool, each account and the menu of a row', async ({ page }) => {
  await expect(page.getByRole('region', { name: 'Ready now' })).toContainText('2 of 4');
  await expect(page.getByRole('region', { name: 'Need attention' })).toContainText('Signed out');
  await expect(row(page, 'News reader')).toContainText('38 / 150');
  await expect(row(page, 'Catalogue reader')).toContainText('Resting');
  const count = await row(page, 'News reader').getByText('38 / 150').boundingBox();
  const head = await page.getByRole('columnheader', { name: 'Lookups today' }).boundingBox();
  if (count === null || head === null) throw new Error('the lookups column has no box');
  expect(head.x + head.width - (count.x + count.width), 'the count ends at the padding of its column').toBeLessThanOrEqual(CELL_PADDING + 1);
  await row(page, 'News reader').getByRole('button', { name: 'Row actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Sign out and remove' })).toBeVisible();
  await capture(page, 'console-userbots');
});

test('signs an account in through a wrong code and a password, then removes it', async ({ page }) => {
  await page.getByRole('button', { name: 'Add account' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Label').fill('Fifth reader');
  await dialog.getByLabel('Phone number').fill('+44 7700 900 105');
  await capture(page, 'console-signin-phone');
  await dialog.getByRole('button', { name: 'Send code' }).click();

  await dialog.getByLabel('Code').fill('48210');
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(dialog.getByText('This code is wrong. Check the newest message.')).toBeVisible();
  await capture(page, 'console-signin-code');
  await dialog.getByLabel('Code').fill('12345');
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();

  await dialog.getByLabel('Password').fill('demo-password');
  await capture(page, 'console-signin-password');
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(row(page, 'Fifth reader')).toContainText('Active');

  await row(page, 'Fifth reader').getByRole('button', { name: 'Row actions' }).click();
  await page.getByRole('menuitem', { name: 'Sign out and remove' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Sign out and remove' }).click();
  await expect(row(page, 'Fifth reader')).toHaveCount(0);

  const audit = await (await page.request.get('/v1/console/audit')).text();
  for (const action of ['sign-in.start', 'sign-in.code', 'sign-in.password', 'remove']) expect(audit).toContain(`userbots.${action}`);
  expect(audit).not.toContain('demo-password');
});

test('says how long Telegram asks to wait, then that a sign-in expired', async ({ page }) => {
  // The fake Telegram gives no flood wait, and an expiry takes 10 minutes, so the page gets both answers here.
  await page.route(
    (url) => url.pathname === '/v1/console/userbots/sign-in',
    (route) => route.fulfill({ status: 429, json: { error: { code: 'userbots.sign_in.flood_wait', message: 'refused', seconds: 720 } } }),
    { times: 1 },
  );
  await page.route(
    (url) => /^\/v1\/console\/userbots\/sign-in\/[^/]+\/code$/.test(url.pathname),
    (route) => route.fulfill({ status: 410, json: { error: { code: 'userbots.sign_in.expired', message: 'refused' } } }),
  );
  await page.getByRole('button', { name: 'Add account' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Label').fill('Sixth reader');
  await dialog.getByLabel('Phone number').fill('+44 7700 900 105');
  await dialog.getByRole('button', { name: 'Send code' }).click();
  await expect(dialog.getByText('Telegram asks for a wait of 12 minutes.')).toBeVisible();
  await capture(page, 'console-signin-wait');

  await dialog.getByRole('button', { name: 'Send code' }).click();
  await dialog.getByLabel('Code').fill('12345');
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(dialog.getByText('Sign-in expired', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Start again' })).toBeVisible();
  await capture(page, 'console-signin-expired');
});
