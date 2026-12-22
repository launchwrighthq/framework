// The partner console on its own host: a one-time link opens it once, every refused link draws one
// "Link is expired" screen, a Log in as session shows the banner, and a member sees only the pages
// of the leaves the member holds. The links come from `GET /__e2e/partner` of the app server.
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import type { Page } from '@playwright/test';
import { PARTNER_HOST, partnerLink } from '../support/e2e-console.mts';

const expired = (page: Page) => page.getByTestId('console-enter-expired');

test('opens the partner console with a good link and clears the token from the address bar', async ({ page }) => {
  const link = await partnerLink(page, 'owner');
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  expect(new URL(page.url())).toMatchObject({ hostname: PARTNER_HOST, pathname: '/', hash: '' });
  await expect(page.getByRole('link', { name: 'Members' })).toBeVisible();
});

test('shows the expired screen for a spent link and for an unknown token', async ({ page }) => {
  const link = await partnerLink(page, 'owner');
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();

  // Without the partner cookie, only the spent link decides what the page shows.
  await page.context().clearCookies();
  await page.goto(link);
  await expect(expired(page)).toContainText('Link is expired');
  // A new token on `/enter` is a change of the fragment only, so a blank page comes between.
  await page.goto('about:blank');
  await page.goto(`${new URL(link).origin}/enter#t=AAAAAAAAAAAAAAAAAAAAAA`);
  await expect(expired(page)).toBeVisible();
});

test('shows the banner of a Log in as session', async ({ page }) => {
  await page.goto(await partnerLink(page, 'operator'));
  const banner = page.getByTestId('console-login-as');
  await expect(banner).toContainText(/You are in the console of Partner p-[0-9a-f]+ as Ada Lovelace, from the operator console\./);
  await expect(banner.getByRole('button')).toBeVisible();
});

test('lands a member on the first held page and hides the pages of other leaves', async ({ page }) => {
  await page.goto(await partnerLink(page, 'member', ['members.read']));
  await expect(page).toHaveURL(/\/members$/);
  await expect(page.getByRole('heading', { name: 'Members', level: 1 }).first()).toBeVisible();
  // Settings has two pages, so its entry is a button that opens their list.
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Overview' })).toHaveCount(0);
});
