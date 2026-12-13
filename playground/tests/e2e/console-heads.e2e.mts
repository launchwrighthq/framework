// The section heads of the page title row and of a card, on the fixture page `/e2e-head`: a page
// description, two buttons through `PageActions`, and a card with a description and a button.
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { fixtureConsole, signInOperator } from '../support/e2e-console.mts';

/** The most that the center line of the first action may sit off the title line, in CSS pixels. */
const CENTER_SLACK = 2;
/** Below 480 px of head width the actions wrap; this viewport makes the page head narrower than that. */
const NARROW = { width: 400, height: 900 };
const WIDE = { width: 1440, height: 900 };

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

const centerY = (b: Box): number => b.y + b.height / 2;

function pageHead(page: Page): { title: Locator; action: Locator } {
  const row = page.locator('.lw-console-title-row');
  return { title: row.getByRole('heading', { level: 1, name: 'Reports' }), action: row.getByRole('button', { name: 'Create report' }) };
}

function cardHead(page: Page): { title: Locator; action: Locator } {
  const card = page.getByRole('region', { name: 'Report card' });
  return { title: card.getByRole('heading', { level: 2, name: 'Report card' }), action: card.getByRole('button', { name: 'Refresh card' }) };
}

test.beforeEach(async ({ page }) => {
  await fixtureConsole(page);
  await signInOperator(page);
});

for (const [name, head] of [
  ['page title row', pageHead],
  ['card head', cardHead],
] as const) {
  test(`centers the first action of the ${name} on the title line`, async ({ page }) => {
    await page.setViewportSize(WIDE);
    await page.goto('/e2e-head');
    const { title, action } = head(page);
    await expect(action).toBeVisible();
    expect(Math.abs(centerY(await box(action)) - centerY(await box(title)))).toBeLessThanOrEqual(CENTER_SLACK);
  });

  test(`puts the actions of the ${name} under the title when narrow`, async ({ page }) => {
    await page.setViewportSize(NARROW);
    await page.goto('/e2e-head');
    const { title, action } = head(page);
    await expect(action).toBeVisible();
    const t = await box(title);
    const a = await box(action);
    expect(a.y).toBeGreaterThanOrEqual(t.y + t.height);
    expect(Math.round(a.x)).toBe(Math.round(t.x));
  });
}

test('shows the page description under the title', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/e2e-head');
  const row = page.locator('.lw-console-title-row');
  const description = row.getByText('One line under the page title.');
  await expect(description).toBeVisible();
  expect((await box(description)).y).toBeGreaterThanOrEqual((await box(pageHead(page).title)).y + (await box(pageHead(page).title)).height);
});
