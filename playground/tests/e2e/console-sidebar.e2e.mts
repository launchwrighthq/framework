// The sidebar of the console: a top entry with pages opens them as child links under it and the
// page shows no tab row of the entry, a closed group and the rail mode stay across a reload, a rail
// parent opens a menu, the active item stays lit on section tabs and detail pages, the breadcrumb
// names group, item and page, and the footer names the operator. The fixture console adds a top entry "Reports" with the pages Daily
// and Weekly in the group Content, and a Settings section in the group Admin
// (`tests/support/e2e-console-main.tsx`).
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { fixtureConsole, gotoWithPreference, OPERATOR_NAME, OPERATOR_ROLE, preferenceSaved, signInOperator } from '../support/e2e-console.mts';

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

/** The sidebar navigation of the console. */
const sideNav = (page: Page): Locator => page.getByRole('navigation', { name: 'Console navigation' });

test('opens a top entry to its pages as child links and shows no tab row under the title', async ({ page }) => {
  await page.goto('/');
  const entry = sideNav(page).getByRole('button', { name: 'Reports', exact: true });
  await expect(entry).toHaveAttribute('aria-expanded', 'false');
  await expect(sideNav(page).getByRole('link', { name: 'Weekly' })).toHaveCount(0);
  await entry.click();
  await expect(page).toHaveURL(/\/e2e-reports\/daily$/);
  await expect(entry).toHaveAttribute('aria-expanded', 'true');
  const pages = page.locator(`#${await entry.getAttribute('aria-controls')}`);
  await expect(pages.getByRole('link')).toHaveText(['Daily', 'Weekly']);
  await expect(pages.getByRole('link', { name: 'Daily' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.lw-console-title')).toHaveText('Daily');
  await expect(page.locator('.lw-console-parent-tabs')).toHaveCount(0);

  await pages.getByRole('link', { name: 'Weekly' }).click();
  await expect(page).toHaveURL(/\/e2e-reports\/weekly$/);
  await expect(pages.getByRole('link', { name: 'Weekly' })).toHaveAttribute('aria-current', 'page');

  // A click on the open entry folds it, stays on the page and lights the entry itself.
  await entry.click();
  await expect(entry).toHaveAttribute('aria-expanded', 'false');
  await expect(entry).toHaveAttribute('data-active', 'true');
  await expect(page).toHaveURL(/\/e2e-reports\/weekly$/);
});

test('keeps a closed group closed across a reload', async ({ page }) => {
  await gotoWithPreference(page, '/', 'sidebar.closed');
  const heading = sideNav(page).getByRole('heading', { name: 'Content', exact: true }).getByRole('button');
  const entry = sideNav(page).getByRole('button', { name: 'Reports', exact: true });
  await expect(heading).toHaveAttribute('aria-expanded', 'true');

  const closed = preferenceSaved(page, 'sidebar.closed');
  await heading.click();
  await closed;
  await expect(entry).toHaveCount(0);
  await page.reload();
  await expect(heading).toHaveAttribute('aria-expanded', 'false');
  await expect(entry).toHaveCount(0);

  const opened = preferenceSaved(page, 'sidebar.closed');
  await heading.click();
  await opened;
  await page.reload();
  await expect(heading).toHaveAttribute('aria-expanded', 'true');
  await expect(entry).toBeVisible();
});

test('keeps the lit entry of a closed group on show', async ({ page }) => {
  await gotoWithPreference(page, '/e2e-reports/weekly', 'sidebar.closed');
  const heading = sideNav(page).getByRole('heading', { name: 'Content', exact: true }).getByRole('button');
  const saved = preferenceSaved(page, 'sidebar.closed');
  await heading.click();
  await saved;
  await expect(heading).toHaveAttribute('aria-expanded', 'false');
  await expect(sideNav(page).getByRole('link', { name: 'Weekly', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('keeps the 64 px rail across a reload', async ({ page }) => {
  await gotoWithPreference(page, '/', 'sidebar.rail');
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
  await gotoWithPreference(page, '/', 'sidebar.rail');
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
  const lines = nav.locator(':scope > section > ul > li');
  for (const item of await lines.all()) {
    const shown = clip(await box(item), view);
    if (shown !== null) expect(clip(shown, footer)).toBeNull();
  }
  const signOut = page.getByTestId('console-operator').getByRole('button', { name: 'Sign out' });
  expect(await signOut.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })).toBe(true);

  const last = lines.last();
  await last.scrollIntoViewIfNeeded();
  expect(inside(await box(last), await box(nav))).toBe(true);

  // The tooltip of an entry sits right of the rail, outside the scroll box of the nav.
  await nav.getByRole('link', { name: 'Head check', exact: true }).hover();
  const tip = page.getByRole('tooltip', { name: 'Head check' });
  await expect(tip).toBeVisible();
  expect((await box(tip)).x).toBeGreaterThan(RAIL_WIDTH);

  // A top entry with pages opens a menu of its pages right of the rail, from the keyboard too.
  const reports = nav.getByRole('button', { name: 'Reports', exact: true });
  await reports.focus();
  await page.keyboard.press('ArrowDown');
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveText(['Daily', 'Weekly']);
  expect((await box(menu)).x).toBeGreaterThan(RAIL_WIDTH);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/e2e-reports\/weekly$/);

  // Nothing of a line reaches past the 64 px rail: no label, no chevron and no count pill. The
  // tooltips and the menus sit right of the rail on purpose, so they do not count.
  await page.mouse.move(800, VIEW_HEIGHT / 2);
  const right = await lines.evaluateAll((items) =>
    Math.max(...items.flatMap((li) => [...li.querySelectorAll('*')].filter((el) => el.closest('[role="tooltip"], [role="menu"]') === null).map((el) => el.getBoundingClientRect().right))),
  );
  expect(right).toBeLessThanOrEqual(RAIL_WIDTH);
  await expect(nav.locator('.lw-console-nav-chevron')).toHaveCount(0);
});

test('lights Settings on every tab of its section', async ({ page }) => {
  // The framework has a top entry "Settings" in the group Setup too, so the link is the one of the group Admin.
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
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).locator(':scope > span')).toHaveText(['Overview', 'Users', 'User']);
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

/** Where each colour of the sidebar shows: a part of it and the CSS property. */
const COLOUR_PARTS = [
  ['background', '#lw-console-sidebar', 'background-color'],
  ['foreground', '#lw-console-sidebar', 'color'],
  ['strong', '.lw-console-operator-name', 'color'],
  ['muted', '.lw-console-operator-role', 'color'],
  ['border', '.lw-console-operator', 'border-top-color'],
  ['active', '.lw-console-nav a[aria-current="page"]', 'background-color'],
  ['accent', '.lw-console-nav a[aria-current="page"]', 'color'],
] as const;

async function sidebarColours(page: Page): Promise<Record<string, string>> {
  const read = COLOUR_PARTS.map(async ([role, part, property]) => [role, await page.locator(part).evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property)] as const);
  return Object.fromEntries(await Promise.all(read));
}

test('takes each sidebar colour from its theme variable', async ({ page }) => {
  await page.goto('/e2e-connections');
  await expect(sideNav(page).locator('a[aria-current="page"]')).toBeVisible();
  expect((await sidebarColours(page)).background).toBe('rgb(15, 15, 15)');
  const colours = {
    background: 'rgb(250, 249, 246)',
    foreground: 'rgb(40, 41, 42)',
    strong: 'rgb(1, 2, 3)',
    muted: 'rgb(90, 91, 92)',
    border: 'rgb(200, 201, 202)',
    active: 'rgb(220, 221, 222)',
    accent: 'rgb(9, 90, 180)',
  };
  const lines = Object.entries(colours).map(([role, value]) => `--lw-sidebar-${role}: ${value};`);
  await page.addStyleTag({ content: `:root:root { ${lines.join(' ')} }` });
  await expect.poll(() => sidebarColours(page)).toEqual(colours);
});

test('closes the phone drawer with its close button and skips its links while it is closed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const menu = page.getByRole('button', { name: 'Open the menu' });
  await expect(menu).toBeVisible();
  await expect(page.locator('#lw-console-sidebar')).toHaveAttribute('inert');
  await menu.click();
  const close = page.getByRole('button', { name: 'Close the menu' });
  await expect(close).toBeInViewport();
  await close.click();
  await expect(page.locator('#lw-console-sidebar')).toHaveAttribute('inert');
  await expect(menu).toBeFocused();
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
