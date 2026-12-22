// The parts that need a layout engine: the loading bar of a refreshing card stays inside the card
// curve, a menu leaves a refreshing widget, each create flow opens in a drawer on the right edge
// with its buttons in view, and the title row keeps its height when its count arrives.
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { type Hold, holdRequests, signInOperator } from '../support/e2e-console.mts';
import { lw } from '../support/playground.mts';

const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
/** Lower than the body of the "Add endpoint" drawer, so the drawer scrolls. */
const SHORT = { width: 1440, height: 320 };
/** The width of a `FormSheet` with no `size`. */
const DRAWER_WIDTH = 576;
/** The side of a compared region, in CSS pixels. */
const REGION = 4;

test.use({ viewport: WIDE });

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

/**
 * `data-bar` of the document stops the bar at one end of the card or hides it. `data-radius` sets
 * the radius token of the theme to 0, or the corners of each card, which the console sets with a
 * token of its own.
 */
const BAR_CSS = `
  html[data-bar] .lw-card__progress::after { animation: none !important; transform: none !important; }
  html[data-bar="right"] .lw-card__progress::after { left: auto !important; right: 0 !important; }
  html[data-bar="hidden"] .lw-card__progress { visibility: hidden !important; }
  html[data-radius="theme"] { --lw-radius-md: 0px !important; }
  html[data-radius="card"] .lw-card { --lw-radius-md: 0px !important; --lw-console-card-radius: 0px !important; }`;

type Bar = 'left' | 'right' | 'hidden';

/** The pixels of the 4 by 4 px region at `x`, `y` with the bar in the state `bar`. */
async function pixels(page: Page, bar: Bar, x: number, y: number): Promise<string> {
  await page.evaluate((state) => void (document.documentElement.dataset['bar'] = state), bar);
  return (await page.screenshot({ clip: { x, y, width: REGION, height: REGION } })).toString('base64');
}

/** The names of the `regions` whose pixels change when the bar shows at `end`. */
async function coloured(page: Page, end: 'left' | 'right', regions: Readonly<Record<string, readonly [number, number]>>): Promise<string[]> {
  const out: string[] = [];
  for (const [name, [x, y]] of Object.entries(regions)) {
    if ((await pixels(page, end, x, y)) !== (await pixels(page, 'hidden', x, y))) out.push(name);
  }
  return out;
}

/** Brings the refreshing `card` into view and gives its outer edges in whole pixels. */
async function edges(page: Page, card: Locator): Promise<{ left: number; top: number; right: number }> {
  await page.evaluate(() => void delete document.documentElement.dataset['bar']);
  await expect(card.locator(':scope > .lw-card__progress')).toBeVisible();
  await page.addStyleTag({ content: BAR_CSS });
  await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const at = await box(card);
  return { left: Math.floor(at.x), top: Math.floor(at.y), right: Math.ceil(at.x + at.width) };
}

/** Proves that the bar colours the top edge of a card with round corners, and no pixel outside the curve. */
async function expectBarInCurve(page: Page, card: Locator): Promise<void> {
  const { left, top, right } = await edges(page, card);
  // A corner region is outside the curve only while the radius is much larger than the region.
  expect(Number.parseFloat(await card.evaluate((el) => getComputedStyle(el).borderTopLeftRadius))).toBeGreaterThanOrEqual(4 * REGION);
  const regions = { 'left corner': [left, top], 'right corner': [right - REGION, top], middle: [Math.round((left + right) / 2), top] } as const;
  for (const end of ['left', 'right'] as const) expect(await coloured(page, end, regions), `the bar at the ${end} end`).toEqual(['middle']);
}

/** Proves that the bar track reaches both corners of a card with square corners, and no pixel outside the border. */
async function expectBarInSquare(page: Page, card: Locator): Promise<void> {
  const { left, top, right } = await edges(page, card);
  await page.evaluate(() => void (document.documentElement.dataset['radius'] = 'card'));
  await expect(card).toHaveCSS('border-top-left-radius', '0px');
  const regions = {
    'left of the card': [left - REGION, top],
    'above the left corner': [left, top - REGION],
    'right of the card': [right, top],
    'above the right corner': [right - REGION, top - REGION],
    'left corner': [left, top],
    'right corner': [right - REGION, top],
  } as const;
  for (const end of ['left', 'right'] as const) expect(await coloured(page, end, regions), `the bar at the ${end} end`).toEqual(['left corner', 'right corner']);
}

/** The Users by source card of the Audience page, with a held read over its old figures. */
async function refreshingCard(page: Page): Promise<{ card: Locator; hold: Hold }> {
  await page.goto('/audience');
  const card = page.locator('[data-card="source"]');
  await expect(card.locator('li.lw-console-bar-row').first()).toBeVisible();
  const hold = await holdRequests(page, /^\/v1\/console\/audience\/(?!options$)/);
  await card.getByLabel('Users by source range').selectOption('7d');
  const frame = card.locator(':scope > .lw-card');
  await expect(frame).toHaveClass(/lw-card--refreshing/);
  return { card: frame, hold };
}

/** The shared notes widget of the dashboard, with a held read over its old figure. */
async function refreshingWidget(page: Page): Promise<{ card: Locator; hold: Hold }> {
  await page.goto('/');
  const widget = page.locator('[data-widget="notes.shared-users"]');
  await expect(widget.locator('.lw-console-stat')).toBeVisible();
  const hold = await holdRequests(page, /^\/v1\/console\/audience\/acquisition$/);
  await widget.getByLabel('Users from shared notes: Range').selectOption('7d');
  const frame = widget.locator('.lw-console-widget-frame');
  await expect(frame).toHaveClass(/lw-card--refreshing/);
  return { card: frame, hold };
}

test.describe('the loading bar of the console', () => {
  test.beforeEach(async ({ page }) => {
    await signInOperator(page);
  });

  test('stays inside the border of a refreshing audience card', async ({ page }) => {
    const { card, hold } = await refreshingCard(page);
    await expectBarInCurve(page, card);
    await expectBarInSquare(page, card);
    await hold.release();
  });

  test('stays inside the border of a refreshing dashboard widget', async ({ page }) => {
    const { card, hold } = await refreshingWidget(page);
    await expectBarInCurve(page, card);
    await expectBarInSquare(page, card);
    await hold.release();
  });

  test('follows the console card corners under a theme with another radius', async ({ page }) => {
    const { card, hold } = await refreshingCard(page);
    await page.evaluate(() => void (document.documentElement.dataset['radius'] = 'theme'));
    await expectBarInCurve(page, card);
    await hold.release();
  });

  test('moves, and stands still at the full width with reduced motion', async ({ page }) => {
    const { card, hold } = await refreshingCard(page);
    const progress = card.locator(':scope > .lw-card__progress');
    const running = (): Promise<number> => progress.evaluate((el) => el.getAnimations({ subtree: true }).length);
    expect(await running()).toBe(1);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await running()).toBe(0);
    const [bar, whole] = await progress.evaluate((el) => [getComputedStyle(el, '::after').width, getComputedStyle(el).width]);
    expect(bar).toBe(whole);
    await hold.release();
  });

  test('lets the menu of a refreshing widget open past the card edge and take a click there', async ({ page }) => {
    const { card, hold } = await refreshingWidget(page);
    await page.getByRole('button', { name: 'Edit layout' }).click();
    // A frame shorter than its menu: the card cuts its content at this edge, and not the menu.
    await card.evaluate((el) => {
      el.style.height = '48px';
    });
    await card.getByRole('button', { name: 'Users from shared notes: menu' }).click();
    const item = page.getByRole('menuitem', { name: 'Remove' });
    await expect(item).toBeVisible();
    const frame = await box(card);
    const target = await box(item);
    const past = target.y + target.height - (frame.y + frame.height);
    expect(past).toBeGreaterThan(REGION);
    await expect(card).toHaveClass(/lw-card--refreshing/);
    await page.mouse.click(target.x + target.width / 2, target.y + target.height - Math.min(past, target.height) / 2);
    await expect(page.locator('[data-widget="notes.shared-users"]')).toHaveCount(0);
    await hold.release();
  });
});

test.describe('the loading bar of the Solid kit', () => {
  const ORIGIN = 'http://kit.invalid';
  let site = '';

  test.beforeAll(async () => {
    site = await mkdtemp(join(tmpdir(), 'lw-console-parts-'));
    const run = lw(['lab', 'kit', 'build', '--kit', 'solid', '--base', '/', '--out', site]);
    expect(run.status, run.stdout + run.stderr).toBe(0);
  });

  test.afterAll(async () => {
    await rm(site, { recursive: true, force: true });
  });

  test('stays inside the border of a refreshing card', async ({ page }) => {
    await page.route(`${ORIGIN}/**`, (route) => route.fulfill({ path: join(site, new URL(route.request().url()).pathname) }));
    await page.goto(`${ORIGIN}/~kit/index.html?story=card&preset=refreshing&theme=light`);
    await expect(page.locator('html[data-lab-ready="true"]')).toBeAttached();
    const card = page.locator('.lw-card--refreshing');
    await expectBarInCurve(page, card);
    await expectBarInSquare(page, card);
  });
});

/** Opens the drawer of the create button `button` and proves its place: the right edge, the full height, the default width. */
async function openDrawer(page: Page, path: string, button: string): Promise<Locator> {
  await page.goto(path);
  await page.locator('.lw-console-title-row').getByRole('button', { name: button, exact: true }).click();
  const drawer = page.getByRole('dialog', { name: button });
  await expect(drawer).toBeVisible();
  const view = page.viewportSize() ?? WIDE;
  const width = Math.min(DRAWER_WIDTH, view.width);
  // The drawer slides in, so its box holds only when the motion ends.
  await expect.poll(() => box(drawer)).toEqual({ x: view.width - width, y: 0, width, height: view.height });
  return drawer;
}

/** Creates a role in its drawer and gives its label. */
async function createRole(page: Page, id: string): Promise<string> {
  const label = `Night shift ${id}`;
  const drawer = await openDrawer(page, '/roles', 'New role');
  await drawer.getByLabel('Label', { exact: true }).fill(label);
  await drawer.getByLabel('Slug', { exact: true }).fill(`night-${id}`);
  await drawer.getByRole('button', { name: 'Create role' }).click();
  await expect(drawer).toHaveCount(0);
  return label;
}

test.describe('the drawer of each create flow', () => {
  let userId = '';
  /** A part of each created name: the tests of one worker share its database. */
  let id = '';

  test.beforeEach(async ({ page }) => {
    userId = await signInOperator(page);
    id = randomUUID().slice(0, 8);
  });

  test('creates a role, and an operator who holds it', async ({ page }) => {
    const label = await createRole(page, id);
    // Each signed-in operator adds a role, so the new one can sit on a later page of the grid.
    await page.getByRole('searchbox', { name: 'Search roles' }).fill(label);
    await expect(page.getByRole('table', { name: 'Roles' }).getByRole('row').filter({ hasText: label })).toBeVisible();

    const operator = randomUUID();
    const drawer = await openDrawer(page, '/admins', 'Add operator');
    await drawer.getByLabel('User id').fill(operator);
    await drawer.getByLabel('Role', { exact: true }).selectOption({ label });
    await drawer.getByRole('button', { name: 'Add operator' }).click();
    await expect(drawer).toHaveCount(0);
    await page.getByRole('searchbox', { name: 'Search operators' }).fill(operator);
    await expect(page.getByRole('table', { name: 'Operators' }).getByRole('row').filter({ hasText: label })).toBeVisible();
  });

  test('creates a domain and shows its record', async ({ page }) => {
    const hostname = `app-${id}.example.com`;
    const drawer = await openDrawer(page, '/domains', 'Add domain');
    await drawer.getByLabel('Hostname').fill(hostname);
    await drawer.getByRole('button', { name: 'Add', exact: true }).click();
    const record = page.getByRole('dialog', { name: `Create this record for ${hostname}` });
    await expect(record).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('table', { name: 'Custom domains' }).getByRole('row').filter({ hasText: hostname })).toBeVisible();
  });

  test('creates a tenant in its drawer', async ({ page }) => {
    const drawer = await openDrawer(page, '/tenants', 'New tenant');
    await drawer.getByLabel('Name', { exact: true }).fill(`Tenant ${id}`);
    await drawer.getByLabel('Slug', { exact: true }).fill(`tenant-${id}`);
    await drawer.getByRole('button', { name: 'Create tenant' }).click();
    await expect(drawer).toHaveCount(0);
    await expect(page.getByRole('table', { name: 'Tenants' }).getByRole('row').filter({ hasText: `tenant-${id}` })).toBeVisible();
  });

  test('creates a webhook endpoint and shows its secret', async ({ page }) => {
    // A public address as the host, so the URL check asks no DNS server.
    const url = `https://8.8.8.8/hooks/${id}`;
    const drawer = await openDrawer(page, '/webhooks', 'Add endpoint');
    await drawer.getByLabel('URL', { exact: true }).fill(url);
    await drawer.getByRole('button', { name: 'Add endpoint' }).click();
    await expect(page.getByRole('dialog', { name: 'Copy the signing secret now' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('table', { name: 'Webhook endpoints' }).getByRole('row').filter({ hasText: url })).toBeVisible();
  });

  test('shows a refusal once in the drawer, with no toast, and keeps the input', async ({ page }) => {
    const drawer = await openDrawer(page, '/roles', 'New role');
    // The slug of the role that the operator sign-in creates.
    const taken = `e2e-${userId.slice(-8)}`;
    await expect(drawer.getByLabel('Label', { exact: true })).toBeFocused();
    await drawer.getByLabel('Label', { exact: true }).fill('Second lead');
    await drawer.getByLabel('Slug', { exact: true }).fill(taken);
    await drawer.getByRole('button', { name: 'Create role' }).click();
    await expect(drawer.getByRole('alert')).toHaveText('A role with this slug exists.');
    await expect(page.getByText('A role with this slug exists.')).toHaveCount(1);
    await expect(page.locator('.lw-toast')).toHaveCount(0);
    await expect(drawer.getByLabel('Label', { exact: true })).toHaveValue('Second lead');
    await expect(drawer.getByLabel('Slug', { exact: true })).toHaveValue(taken);
  });

  test('keeps both buttons in view before and after a scroll of a long body', async ({ page }) => {
    await page.setViewportSize(SHORT);
    const drawer = await openDrawer(page, '/webhooks', 'Add endpoint');
    const body = drawer.locator('.lw-sheet__body');
    const buttons = [drawer.getByRole('button', { name: 'Cancel' }), drawer.getByRole('button', { name: 'Add endpoint' })];
    const expectInView = async (): Promise<void> => {
      for (const button of buttons) {
        await expect(button).toBeInViewport({ ratio: 1 });
        // The topmost element at the center: a trial click would scroll the drawer.
        const onTop = await button.evaluate((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        });
        expect(onTop).toBe(true);
      }
    };
    expect(await body.evaluate((el) => [el.scrollTop, el.scrollHeight > el.clientHeight])).toEqual([0, true]);
    await expectInView();
    expect(await body.evaluate((el) => el.scrollTop)).toBe(0);
    await body.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    expect(await body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await expectInView();
  });

  test('fills the screen at phone width', async ({ page }) => {
    await page.setViewportSize(PHONE);
    const drawer = await openDrawer(page, '/webhooks', 'Add endpoint');
    await expect(drawer.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 });
    await expect(drawer.getByRole('button', { name: 'Add endpoint' })).toBeInViewport({ ratio: 1 });
  });
});

/**
 * Draws a console with one page whose `PageHeader` counts projects, in place of the playground
 * console: no playground page has a count. `modules` are the URLs of React, React DOM and the
 * console package that the page already loaded, so the parts share one React. The code is text,
 * because the TypeScript loader adds a helper call to a named function, which the page lacks.
 */
const countConsole = (modules: readonly string[], title: string): string => `(async () => {
  const [react, dom, kit] = await Promise.all(${JSON.stringify(modules)}.map((url) => import(url)));
  const { createElement, useState } = react.default;
  function Projects() {
    const [count, setCount] = useState(null);
    window.answerCount = setCount;
    return createElement(kit.PageHeader, { count });
  }
  history.replaceState(null, '', '/e2e-count');
  document.getElementById('root').remove();
  const root = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'root' }));
  const meta = kit.consolePage({ path: '/e2e-count', permission: null, title: ${JSON.stringify(title)} });
  dom.default.createRoot(root).render(createElement(kit.ConsoleApp, { pages: [{ page: { meta, default: Projects } }] }));
})()`;

/** Signs in and opens the counting console with the page title `title`. */
async function openCountConsole(page: Page, title: string): Promise<void> {
  await signInOperator(page);
  const loaded: string[] = [];
  page.on('request', (r) => void loaded.push(r.url()));
  await page.goto('/');
  await expect(page.locator('.lw-console-title-row')).toBeVisible();
  const modules = [/\/deps\/react\.js/, /\/deps\/react-dom_client\.js/, /\/console\/ts\/src\/react\/index\.mts/].map((wanted) => {
    const url = loaded.find((u) => wanted.test(u));
    if (url === undefined) throw new Error(`the console loaded no module ${String(wanted)}`);
    return url;
  });
  await page.evaluate(countConsole(modules, title));
}

test('keeps the count beside a long title on a phone', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openCountConsole(page, 'Projects of the whole northern region');
  await expect(page.locator('.lw-console-title-row .lw-count--loading')).toBeVisible();
  await page.evaluate('window.answerCount(1284)');
  const row = page.locator('.lw-console-title-row');
  const pill = row.locator('.lw-count');
  await expect(pill).toContainText('1,284');
  const [title, count] = [await box(row.getByRole('heading', { level: 1 })), await box(pill)];
  expect(count.x).toBeGreaterThanOrEqual(title.x + title.width);
  expect(count.y + count.height).toBeLessThanOrEqual(title.y + title.height);
  expect(count.x + count.width).toBeLessThanOrEqual(PHONE.width);
});

for (const [name, viewport] of [
  ['wide', WIDE],
  ['phone', PHONE],
] as const) {
  test(`keeps the title row height when the count arrives, ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openCountConsole(page, 'Projects');

    const row = page.locator('.lw-console-title-row');
    const title = row.getByRole('heading', { level: 1 });
    await expect(title).toContainText('Projects');
    await expect(row.locator('.lw-count--loading')).toBeVisible();
    const before = [await box(row), await box(title)].map((b) => b.height);
    await page.evaluate('window.answerCount(1284)');
    await expect(row.locator('.lw-count')).toContainText('1,284');
    await expect(row.locator('.lw-count--loading')).toHaveCount(0);
    expect([await box(row), await box(title)].map((b) => b.height)).toEqual(before);
  });
}
