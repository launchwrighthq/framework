// The playground screens that match the boards of the console spec, at 1440 px wide. With
// LW_BOARD_CAPTURES set to a folder, each test saves `built-<board>.png` there, for a review beside
// its board. Without it, each test only checks that its screen draws. The last test checks a fix
// that the review beside the boards asked for: a narrow widget keeps its menu on the title line.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { fixtureConsole, holdRequests, signInOperator } from '../support/e2e-console.mts';

const WIDTH = 1440;
const HEIGHT = 900;
const CAPTURES = process.env['LW_BOARD_CAPTURES'] ?? '';
/** The width of the sidebar in rail mode, in CSS pixels. */
const RAIL_WIDTH = 64;
/** The most that a popup or a menu may sit off the line of its anchor, in CSS pixels. */
const CENTER_SLACK = 2;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

test.use({ viewport: { width: WIDTH, height: HEIGHT } });

// Text, not a function: the TypeScript loader adds a helper call that the page does not have.
const TWO_FRAMES = 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))';

/** The sticky sidebar is 100vh tall, so the viewport takes the page height before the capture. */
async function capture(page: Page, board: string): Promise<void> {
  if (CAPTURES === '') return;
  const height = (await page.evaluate('document.documentElement.scrollHeight')) as number;
  await page.setViewportSize({ width: WIDTH, height: Math.max(height, HEIGHT) });
  await page.evaluate(TWO_FRAMES);
  await mkdir(CAPTURES, { recursive: true });
  await page.screenshot({ path: join(CAPTURES, `built-${board}.png`), fullPage: true, animations: 'disabled' });
}

/** Waits until no region of the page body is busy. */
async function settled(page: Page): Promise<void> {
  await expect(page.locator('main.lw-console-page')).toBeVisible();
  await expect(page.locator('main.lw-console-page [aria-busy="true"]')).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  await signInOperator(page);
});

test('draws the Audience page on the seeded data', async ({ page }) => {
  await page.goto('/audience');
  await settled(page);
  await expect(page.locator('[data-card="geo"] .lw-console-map svg')).toBeVisible();
  await expect(page.locator('[data-card="geo"] li.lw-console-bar-row').first()).toBeVisible();
  await capture(page, 'desktop-audience');
});

test('draws the Audience placeholders while every answer waits', async ({ page }) => {
  const hold = await holdRequests(page, /^\/v1\/console\/audience\//);
  await page.goto('/audience');
  await expect(page.locator('[data-card="geo"] .lw-map-skeleton svg')).toBeVisible();
  await expect(page.locator('[data-card="languages"] .lw-list-skeleton')).toBeVisible();
  await capture(page, 'desktop-loading');
  await hold.release();
});

test('draws the dashboard with every widget answered', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-widget="audit.recent"]')).toBeVisible();
  await settled(page);
  await capture(page, 'desktop-dashboard');
});

test('draws a page head and a card head with their actions', async ({ page }) => {
  await fixtureConsole(page);
  await page.goto('/e2e-head');
  await expect(page.locator('.lw-console-title-row').getByRole('button', { name: 'Create report' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Report card' })).toBeVisible();
  await capture(page, 'desktop-overview');
});

test('draws the users grid with its rows', async ({ page }) => {
  await page.goto('/users');
  await expect(page.getByRole('table', { name: 'Users' })).toHaveAttribute('data-state', 'ready');
  await capture(page, 'desktop-connections');
});

test('draws the users grid skeleton while the rows load', async ({ page }) => {
  const hold = await holdRequests(page, /^\/v1\/console\/users$/);
  await page.goto('/users');
  await expect(page.getByRole('table', { name: 'Users' })).toHaveAttribute('data-state', 'loading');
  await capture(page, 'desktop-connections-loading');
  await hold.release();
});

test('draws the sidebar on a section tab, on a parent entry, with a closed group and as a rail', async ({ page }) => {
  await fixtureConsole(page);
  const sidebar = page.locator('#lw-console-sidebar');
  const shots: Array<{ label: string; png: Buffer }> = [];
  // The pointer leaves the sidebar first, so no hover colour shows in the capture.
  const shoot = async (label: string): Promise<void> => {
    await page.mouse.move(WIDTH / 2, HEIGHT / 2);
    if (CAPTURES !== '') shots.push({ label, png: await sidebar.screenshot({ animations: 'disabled' }) });
  };

  await page.goto('/e2e-connections');
  const settings = page.getByRole('navigation', { name: 'Console navigation' }).getByRole('region', { name: 'Admin' }).getByRole('link', { name: 'Settings', exact: true });
  await expect(settings).toHaveAttribute('aria-current', 'page');
  await settings.scrollIntoViewIfNeeded();
  await shoot('Section tab: Settings stays lit');

  const nav = page.getByRole('navigation', { name: 'Console navigation' });
  const parent = nav.getByRole('button', { name: 'Reports', exact: true });
  const daily = nav.getByRole('link', { name: 'Daily', exact: true });
  await parent.click();
  await expect(page).toHaveURL(/\/e2e-reports\/daily$/);
  await expect(daily).toHaveAttribute('aria-current', 'page');
  await shoot('Parent entry: its pages show under it');

  const group = nav.getByRole('heading', { name: 'Content', exact: true }).getByRole('button');
  await group.click();
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await expect(daily).toHaveAttribute('aria-current', 'page');
  await shoot('Closed group: the lit entry stays');

  await page.getByRole('button', { name: 'Show icons only' }).click();
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(RAIL_WIDTH);
  await shoot('Rail mode');

  if (CAPTURES === '') return;
  const figures = shots.map((s) => `<figure><figcaption>${s.label}</figcaption><img src="data:image/png;base64,${s.png.toString('base64')}"></figure>`);
  await page.setContent(
    `<body style="margin:0;padding:32px 48px;display:flex;gap:72px;align-items:flex-start;background:#f2f2f0;font:600 15px sans-serif">${figures.join('').replaceAll('<figure>', '<figure style="margin:0">').replaceAll('<figcaption>', '<figcaption style="margin-bottom:16px">')}</body>`,
  );
  await mkdir(CAPTURES, { recursive: true });
  await writeFile(join(CAPTURES, 'built-desktop-sidebar-states.png'), await page.screenshot({ fullPage: true }));
});

test('keeps the menu of a narrow widget on its title line', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit layout' }).click();
  const frame = page.locator('[data-widget="console.operator"]');
  const title = frame.getByRole('heading', { level: 3 });
  const menu = frame.locator('.lw-console-widget-menu .lw-menu__trigger');
  await expect(menu).toBeVisible();
  const t = await box(title);
  const m = await box(menu);
  expect(Math.abs(m.y + m.height / 2 - (t.y + t.height / 2))).toBeLessThanOrEqual(CENTER_SLACK);
  expect(m.x).toBeGreaterThan(t.x + t.width);
});

async function box(locator: Locator): Promise<Box> {
  const found = await locator.boundingBox();
  if (found === null) throw new Error(`${locator.toString()} has no box`);
  return found;
}
