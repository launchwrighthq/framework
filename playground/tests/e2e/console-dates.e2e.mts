// The custom range of the console in a browser: a widget keeps it across a reload, a page keeps it
// in its URL, and the panel fits a phone. With LW_BOARD_CAPTURES set to a folder, the last test
// saves each state there, in light and dark, for a review beside the boards of the spec.
import { join } from 'node:path';
import type { Page, Request } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { fixtureConsole, preferenceSaved, signInOperator } from '../support/e2e-console.mts';

const CAPTURES = process.env['LW_BOARD_CAPTURES'] ?? '';
const AUDIT = '/v1/console/audit';
const FROM = '2026-12-01T00:00:00.000Z';
/** The day after the last picked day: the end is outside the range. */
const TO = '2026-12-15T00:00:00.000Z';
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

test.use({ locale: 'en-GB', timezoneId: 'UTC' });

test.beforeEach(async ({ page }) => {
  await signInOperator(page);
});

/** Opens the panel of the range control `label`, types 1 to 14 December 2026 and applies it. */
async function pickDecember(page: Page, label: string): Promise<void> {
  await page.getByLabel(label, { exact: true }).selectOption('custom');
  const panel = page.getByRole('dialog', { name: label });
  const from = panel.getByRole('textbox', { name: 'From' });
  await from.fill('01/12/2026');
  // Enter reads the start, which also moves an empty end, before the test types the end.
  await from.press('Enter');
  await panel.getByRole('textbox', { name: 'To' }).fill('14/12/2026');
  await panel.getByRole('button', { name: 'Apply' }).click();
  await expect(panel).toBeHidden();
}

const auditRead = (r: Request): boolean => {
  const url = new URL(r.url());
  return url.pathname === AUDIT && url.searchParams.get('from') === FROM;
};

test('keeps the custom range of a widget across a reload', async ({ page }) => {
  await page.goto('/');
  const audit = page.locator('[data-widget="audit.recent"]');
  await expect(audit.locator('.lw-console-widget-body ul')).toBeAttached();
  const read = page.waitForRequest(auditRead);
  const saved = preferenceSaved(page, 'dashboard.layout');
  await pickDecember(page, 'Recent changes: Range');
  await read;
  await saved;
  const again = page.waitForRequest(auditRead);
  await page.reload();
  await again;
  await expect(audit.getByRole('button', { name: /^Recent changes: Range:.*1 Dec.*14 Dec/ })).toBeVisible();
});

test('keeps the custom range of a page in its address', async ({ page }) => {
  await fixtureConsole(page);
  await page.goto('/e2e-dates');
  await pickDecember(page, 'Range');
  expect(new URL(page.url()).searchParams.get('range')).toBe(`${FROM}/${TO}`);
  await page.reload();
  await expect(page.getByRole('button', { name: /^Range:.*1 Dec.*14 Dec/ })).toBeVisible();
});

test('keeps the range panel inside the width of a phone', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await fixtureConsole(page);
  await page.goto('/e2e-dates');
  await page.getByLabel('Conversion range', { exact: true }).selectOption('custom');
  await expect(page.getByRole('dialog', { name: 'Conversion range' })).toBeInViewport();
  expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(PHONE.width);
});

test.describe('for a reader outside UTC', () => {
  test.use({ timezoneId: 'America/New_York' });

  for (const scheme of ['light', 'dark'] as const) {
    for (const [name, size] of Object.entries({ wide: WIDE, phone: PHONE })) {
      test(`draws the UTC note, the panel and the date fields, ${scheme} and ${name}`, async ({ page }) => {
        const shoot = async (state: string): Promise<void> => {
          if (CAPTURES !== '') await page.screenshot({ path: join(CAPTURES, `dates-${state}-${scheme}-${name}.png`), animations: 'disabled' });
        };
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize(size);
        await fixtureConsole(page);
        await page.goto('/e2e-dates');
        await expect(page.getByTitle('The days of this range are UTC days.').first()).toBeVisible();
        await expect(page.getByLabel('Conversion: funnel')).toBeEnabled();
        await shoot('page');
        // The panel of a phone has no typed ends, so the address brings the range.
        await page.goto(`/e2e-dates?range=${FROM}/${TO}`);
        const trigger = page.getByRole('button', { name: /^Conversion range:.*1 Dec/ });
        await expect(trigger).toBeVisible();
        await shoot('custom');
        await trigger.click();
        await expect(page.getByRole('dialog', { name: 'Conversion range' })).toContainText('UTC');
        await shoot('panel');
      });
    }
  }
});
