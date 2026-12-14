// A screenshot of a PropellerAds export, read by OCR in Chromium. The test renders the report table
// in a second page and takes its screenshot, so the image comes from a real renderer. The partner
// console loads the Tesseract worker, the core and the language data from its own origin, where
// `spendImportAssets()` of the console Vite config serves them.
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import type { Page } from '@playwright/test';
import { programPartner } from '../support/e2e-console.mts';

const DAY_MS = 86_400_000;
const CAMPAIGN = 'Spring push';
/** Three days inside the seeded campaign, which runs over the last 7 UTC days, with their USD spend. */
const ROWS = [
  { ago: 3, spent: '4.80' },
  { ago: 2, spent: '5.40' },
  { ago: 1, spent: '4.40' },
] as const;

const daysAgo = (n: number): string => new Date(Date.now() - n * DAY_MS).toISOString().slice(0, 10);

/** The report as a PNG: a plain table in large dark type, as an export page shows it. */
async function reportScreenshot(page: Page): Promise<Buffer> {
  const shot = await page.context().newPage();
  await shot.setViewportSize({ width: 900, height: 260 });
  const rows = ROWS.map((r) => `<tr><td>${daysAgo(r.ago)}</td><td>7788001</td><td>12000</td><td>410</td><td>${r.spent}</td></tr>`).join('');
  await shot.setContent(
    `<style>body{margin:24px;font:26px Arial,sans-serif;color:#111;background:#fff}td,th{padding:8px 22px;text-align:left}</style>` +
      `<table><tr><th>Date</th><th>Campaign ID</th><th>Impressions</th><th>Clicks</th><th>Spent</th></tr>${rows}</table>`,
  );
  const png = await shot.screenshot({ type: 'png' });
  await shot.close();
  return png;
}

test('reads the days of a PropellerAds screenshot in the spend import', async ({ page }) => {
  const png = await reportScreenshot(page);
  const seeded = await programPartner(page, { campaigns: true });
  await page.goto(seeded.link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  await page.goto(`${new URL(page.url()).origin}/campaigns`);
  await page.getByRole('table', { name: 'Campaigns' }).getByRole('row').filter({ hasText: CAMPAIGN }).getByRole('button', { name: 'Row actions' }).click();
  await page.getByRole('menuitem', { name: 'Import spend' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import spend' });
  await dialog.getByLabel('Spend file').setInputFiles({ name: 'propellerads.png', mimeType: 'image/png', buffer: png });
  const days = dialog.getByRole('table', { name: 'Spend days' });
  await expect(days).toBeVisible();
  for (const r of ROWS) await expect(days.locator(`[data-day="${daysAgo(r.ago)}"]`)).toBeVisible();
  // 4.80 + 5.40 + 4.40 USD, which needs no rate.
  await expect(dialog.getByLabel('Total spend')).toContainText('$14.60');
  await expect(dialog.getByRole('button', { name: 'Save 3 days' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Columns' }).click();
  await expect(dialog.getByLabel('Network')).toHaveValue('propellerads');
});
