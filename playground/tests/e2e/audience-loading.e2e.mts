// The loading states of the Audience page: with every audience answer held, each framework card
// draws the kit placeholder of its shape, with no loading text and no spinner; the card keeps its
// height when the data arrives; a range change dims the old figures under the progress bar.
import type { Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { holdRequests, signInOperator } from '../support/e2e-console.mts';

test.use({ viewport: { width: 1440, height: 900 } });

const AUDIENCE_API = /^\/v1\/console\/audience\//;
/** The card reads only: the range options of the page pass, so the cards draw and their heights can be read. */
const CARD_API = /^\/v1\/console\/audience\/(?!options$)/;
/** The most that a card may grow or shrink when its data arrives, in CSS pixels. */
const HEIGHT_SLACK = 4;

/** The placeholders of each framework card that the playground shows, by `data-card`. */
const PLACEHOLDERS: Readonly<Record<string, readonly string[]>> = {
  geo: ['.lw-map-skeleton', '.lw-list-skeleton'],
  engine: ['.lw-list-skeleton', '.lw-chart-skeleton'],
  social: ['.lw-list-skeleton', '.lw-chart-skeleton'],
  source: ['.lw-list-skeleton', '.lw-chart-skeleton'],
  channel: ['.lw-list-skeleton', '.lw-chart-skeleton'],
  devices: ['.lw-list-skeleton'],
  reach: ['.lw-list-skeleton'],
  languages: ['.lw-list-skeleton'],
};
const CARDS = Object.keys(PLACEHOLDERS);

/** The height of each framework card, by `data-card`. */
async function cardHeights(page: Page): Promise<Record<string, number>> {
  const heights: Record<string, number> = {};
  for (const key of CARDS) heights[key] = (await page.locator(`[data-card="${key}"] > .lw-card`).boundingBox())?.height ?? Number.NaN;
  return heights;
}

test.beforeEach(async ({ page }) => {
  await signInOperator(page);
});

test('draws the placeholder of each card shape while every answer waits', async ({ page }) => {
  const hold = await holdRequests(page, AUDIENCE_API);
  await page.goto('/audience');
  for (const [key, shapes] of Object.entries(PLACEHOLDERS)) {
    for (const shape of shapes) await expect(page.locator(`[data-card="${key}"] ${shape}`).first()).toBeVisible();
  }
  const body = page.locator('main.lw-console-page');
  expect(await body.innerText()).not.toContain('Loading');
  await expect(body.locator('.lw-spinner')).toHaveCount(0);
  expect(hold.requests().length).toBeGreaterThan(0);
  await hold.release();
});

test('keeps each card height within 4 px when its data arrives', async ({ page }) => {
  const hold = await holdRequests(page, CARD_API);
  await page.goto('/audience');
  await expect(page.locator('[data-card="languages"] .lw-list-skeleton')).toBeVisible();
  // The lazy world map draws its own placeholder; wait for it so the Geo card has its final shape.
  await expect(page.locator('[data-card="geo"] .lw-map-skeleton svg')).toBeVisible();
  const before = await cardHeights(page);
  await hold.release();
  await expect(page.locator('main.lw-console-page [aria-busy="true"]')).toHaveCount(0);
  const after = await cardHeights(page);
  const jumps = CARDS.filter((key) => !(Math.abs((after[key] ?? 0) - (before[key] ?? 0)) <= HEIGHT_SLACK)).map((key) => ({ key, before: before[key], after: after[key] }));
  expect(jumps).toEqual([]);
});

test('dims the old figures under the progress bar on a range change', async ({ page }) => {
  await page.goto('/audience');
  const card = page.locator('[data-card="source"]');
  const frame = card.locator(':scope > .lw-card');
  const rows = card.locator('li.lw-console-bar-row');
  await expect(rows.first()).toBeVisible();
  const shown = await rows.allInnerTexts();

  const hold = await holdRequests(page, CARD_API);
  await card.getByLabel('Users by source range').selectOption('7d');
  await expect(frame).toHaveClass(/lw-card--refreshing/);
  await expect(frame.locator(':scope > .lw-card__progress')).toBeVisible();
  await expect(frame.locator(':scope > .lw-card__body')).toHaveCSS('opacity', '0.6');
  expect(await rows.allInnerTexts()).toEqual(shown);
  await expect(card.locator('.lw-list-skeleton, .lw-chart-skeleton')).toHaveCount(0);
  await hold.release();
  await expect(frame).not.toHaveClass(/lw-card--refreshing/);
});
