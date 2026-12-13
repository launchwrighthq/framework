// The range of one dashboard widget. The fixture console adds two widgets that each read
// `/v1/console/audience/acquisition` with their own range: `by=source` and `by=engine`
// (`tests/support/e2e-console-main.tsx`).
import type { Request } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { fixtureConsole, preferenceSaved, signInOperator } from '../support/e2e-console.mts';

const ACQUISITION = '/v1/console/audience/acquisition';

/** The `by` value of an acquisition read, or null for another request. */
function readBy(r: Request): string | null {
  const url = new URL(r.url());
  return url.pathname === ACQUISITION ? url.searchParams.get('by') : null;
}

const rangeOf = (r: Request): string | null => new URL(r.url()).searchParams.get('range');

test('keeps the range of one widget in its request and across a reload', async ({ page }) => {
  await fixtureConsole(page);
  await signInOperator(page);
  const engineReads: Request[] = [];
  page.on('request', (r) => {
    if (readBy(r) === 'engine') engineReads.push(r);
  });
  const firstSource = page.waitForRequest((r) => readBy(r) === 'source');
  await page.goto('/');
  expect(rangeOf(await firstSource)).toBe('30d');
  const sources = page.locator('[data-widget="e2e.sources"]');
  const engines = page.locator('[data-widget="e2e.engines"]');
  await expect(sources.locator('.lw-console-stat')).toBeVisible();
  await expect(engines.locator('.lw-console-stat')).toBeVisible();
  const engineReadsBefore = engineReads.length;

  const picked = page.waitForRequest((r) => readBy(r) === 'source');
  const saved = preferenceSaved(page, 'dashboard.layout');
  await sources.getByLabel('New users by source: Range').selectOption('7d');
  expect(rangeOf(await picked)).toBe('7d');
  await saved;
  await expect(sources.locator('.lw-console-stat')).toBeVisible();
  expect(engineReads.length).toBe(engineReadsBefore);
  await expect(engines.getByLabel('New users by engine: Range')).toHaveValue('30d');

  const reloaded = page.waitForRequest((r) => readBy(r) === 'source');
  const engineReloaded = page.waitForRequest((r) => readBy(r) === 'engine');
  await page.reload();
  expect(rangeOf(await reloaded)).toBe('7d');
  expect(rangeOf(await engineReloaded)).toBe('30d');
  await expect(sources.getByLabel('New users by source: Range')).toHaveValue('7d');
});
