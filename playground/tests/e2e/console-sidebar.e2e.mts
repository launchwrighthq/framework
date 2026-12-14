// The sidebar of the console: a parent keeps its open state and the rail mode keeps its width
// across a reload, the active item stays lit on section tabs and detail pages, the breadcrumb names
// group, item and page, and the footer names the operator. The fixture console adds a parent
// "Reports" and a Settings section in the group Admin (`tests/support/e2e-console-main.tsx`).
import type { Locator } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { fixtureConsole, OPERATOR_NAME, OPERATOR_ROLE, preferenceSaved, signInOperator } from '../support/e2e-console.mts';

/** The viewport height in CSS pixels: the fixture nav in rail mode is taller than the space above the footer. */
const VIEW_HEIGHT = 900;

/** Wide enough for the rail mode, which starts above 1024 px. */
test.use({ viewport: { width: 1440, height: VIEW_HEIGHT } });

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
  const expand = page.getByRole('button', { name: 'Show the full sidebar' });
  await expect(expand).toBeVisible();
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(RAIL_WIDTH);
  const mark = await box(sidebar.locator('.lw-console-mark'));
  expect(mark.y + mark.height).toBeLessThanOrEqual((await box(expand)).y);
});

test('scrolls the rail nav above the footer and keeps the lit item and the popups in view', async ({ page }) => {
  await page.goto('/');
  const saved = preferenceSaved(page, 'sidebar.rail');
  await page.getByRole('button', { name: 'Show icons only' }).click();
  await saved;
  // Settings of the group Admin is the last group, so at 900 px it starts below the fold.
  await page.goto('/e2e-connections');
  await expect(page.getByRole('button', { name: 'Show the full sidebar' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Console navigation' });
  const lit = nav.getByRole('region', { name: 'Admin' }).getByRole('link', { name: 'Settings', exact: true });
  await expect(lit).toHaveAttribute('aria-current', 'page');
  const view = await box(nav);
  const footer = await box(page.getByTestId('console-operator'));

  expect(await nav.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  expect(footer.y + footer.height).toBeLessThanOrEqual(VIEW_HEIGHT);
  expect(view.y + view.height).toBeLessThanOrEqual(footer.y);
  await expect.poll(async () => inside(await box(lit), view)).toBe(true);

  // The part of each item that the nav shows stays off the footer, and the sign-out button takes the click.
  for (const item of await nav.locator('li').all()) {
    const shown = clip(await box(item), view);
    if (shown !== null) expect(clip(shown, footer)).toBeNull();
  }
  const signOut = page.getByTestId('console-operator').getByRole('button', { name: 'Sign out' });
  expect(await signOut.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })).toBe(true);

  const last = nav.locator('li').last();
  await last.scrollIntoViewIfNeeded();
  expect(inside(await box(last), await box(nav))).toBe(true);

  // The tooltip and the parent menu sit right of the rail, outside the scroll box of the nav.
  await nav.getByRole('link', { name: 'Head check', exact: true }).hover();
  const tip = page.getByRole('tooltip', { name: 'Head check' });
  await expect(tip).toBeVisible();
  expect((await box(tip)).x).toBeGreaterThan(RAIL_WIDTH);
  await nav.getByRole('button', { name: 'Reports' }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  expect((await box(menu)).x).toBeGreaterThan(RAIL_WIDTH);
  await expect(page.getByRole('menuitem', { name: 'Weekly' })).toBeVisible();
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

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function box(locator: Locator): Promise<Box> {
  const found = await locator.boundingBox();
  if (found === null) throw new Error(`${locator.toString()} has no box`);
  return found;
}

/** The part of `a` inside `b`, or null when they do not overlap. */
function clip(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

function inside(a: Box, b: Box): boolean {
  return a.y >= b.y && a.y + a.height <= b.y + b.height;
}
