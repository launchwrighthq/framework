// The sidebar of the console: a parent keeps its open state and the rail mode keeps its width
// across a reload, the active item stays lit on section tabs and detail pages, the breadcrumb names
// group, item and page, and the footer names the operator. The fixture console adds a parent
// "Reports" and a Settings section in the group Admin (`tests/support/e2e-console-main.tsx`).
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { fixtureConsole, OPERATOR_NAME, OPERATOR_ROLE, preferenceSaved, signInOperator } from '../support/e2e-console.mts';

/** Wide enough for the rail mode, which starts above 1024 px. */
test.use({ viewport: { width: 1440, height: 900 } });

/** The width of the sidebar in rail mode, in CSS pixels. */
const RAIL_WIDTH = 64;

test.beforeEach(async ({ page }) => {
  await fixtureConsole(page);
  await signInOperator(page);
});

test('keeps an open parent open across a reload', async ({ page }) => {
  await page.goto('/');
  const parent = page.getByRole('button', { name: 'Reports', exact: true });
  await expect(parent).toHaveAttribute('aria-expanded', 'false');

  const saved = preferenceSaved(page, 'sidebar.open');
  await parent.click();
  await saved;
  await expect(page).toHaveURL(/\/e2e-reports\/daily$/);
  await page.reload();
  await expect(parent).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('link', { name: 'Weekly' })).toBeVisible();

  const closed = preferenceSaved(page, 'sidebar.open');
  await parent.click();
  await closed;
  await page.reload();
  await expect(parent).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('link', { name: 'Weekly' })).toHaveCount(0);
});

test('keeps the 64 px rail across a reload', async ({ page }) => {
  await page.goto('/');
  const sidebar = page.locator('#lw-console-sidebar');
  const saved = preferenceSaved(page, 'sidebar.rail');
  await page.getByRole('button', { name: 'Show icons only' }).click();
  await saved;
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(RAIL_WIDTH);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Show the full sidebar' })).toBeVisible();
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(RAIL_WIDTH);
});

test('lights Settings on every tab of its section', async ({ page }) => {
  // The group Settings of the framework holds a page "Settings" too, so the link is the one of the group Admin.
  const item = page.getByRole('navigation', { name: 'Console navigation' }).getByRole('region', { name: 'Admin' }).getByRole('link', { name: 'Settings', exact: true });
  // The tabs share no path prefix, so only the section of the page can light the item.
  for (const path of ['/e2e-settings', '/e2e-connections', '/e2e-team']) {
    await page.goto(path);
    await expect(item).toHaveAttribute('aria-current', 'page');
  }
});

test('names group, item and page in the breadcrumb of a section tab', async ({ page }) => {
  await page.goto('/e2e-connections');
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(crumbs.locator(':scope > span')).toHaveText(['Admin', 'Settings', 'Connections']);
});

test('lights Users on the detail page of a user', async ({ page }) => {
  const userId = await signInOperator(page, 'Grace Hopper');
  await page.goto(`/users/${userId}`);
  const nav = page.getByRole('navigation', { name: 'Console navigation' });
  await expect(nav.getByRole('link', { name: 'Users', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).locator(':scope > span')).toHaveText(['People', 'Users', 'User']);
});

test('shows the initials, name and role in the footer', async ({ page }) => {
  await page.goto('/');
  const footer = page.getByTestId('console-operator');
  const initials = OPERATOR_NAME.split(' ').map((word) => word.charAt(0)).join('');
  await expect(footer.locator('.lw-avatar__initials')).toHaveText(initials);
  await expect(footer.locator('.lw-console-operator-name')).toHaveText(OPERATOR_NAME);
  await expect(footer.locator('.lw-console-operator-role')).toHaveText(OPERATOR_ROLE);
  await expect(page.locator('.lw-console-header').getByRole('button', { name: 'Sign out' })).toHaveCount(0);
});
