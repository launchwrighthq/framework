// The dialog of a new tracking link in the browser: the partner searches for an item that the first
// page of the picker does not show, gives an offer, turns on a parameter and saves. The copy button
// then gives the address that an ad network fills in.
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { partnerLink } from '../support/e2e-console.mts';
import { SHOWS } from '../support/e2e-shows.mts';

const LATE = SHOWS[32] as (typeof SHOWS)[number];
const CREDITS = 15;

test('makes a link to an item past the first page with an offer and a parameter', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(await partnerLink(page, 'owner'));
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  await page.goto(`${new URL(page.url()).origin}/links`);
  await page.getByRole('button', { name: 'New link' }).first().click();

  const dialog = page.getByRole('dialog', { name: 'New tracking link' });
  await dialog.getByLabel('Name', { exact: true }).fill('Late show');
  await dialog.getByLabel('Opens').selectOption({ label: 'Radio show' });
  const picker = dialog.getByRole('combobox', { name: 'Radio show' });
  await picker.click();
  await expect(page.getByRole('option', { name: 'Radio show 1', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: LATE.title, exact: true })).toHaveCount(0);
  await picker.fill(LATE.title);
  await page.getByRole('option', { name: LATE.title, exact: true }).click();

  await dialog.getByLabel('Offer', { exact: true }).selectOption({ label: 'Welcome credits' });
  await dialog.getByLabel('Credits').fill(String(CREDITS));
  await dialog.getByRole('button', { name: 'Add parameter' }).click();
  await dialog.getByLabel('Name of parameter 2').fill('utm_source');
  const saved = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/v1/partner-console/links'));
  await dialog.getByRole('button', { name: 'Create link' }).click();
  expect(await (await saved).json()).toMatchObject({ target: { kind: 'radio_show', key: LATE.key }, offer: { kind: 'welcome_credits', fields: { credits: CREDITS } } });
  await expect(dialog).toBeHidden();

  const row = page.getByRole('row', { name: /Late show/ });
  await expect(row).toContainText('Direct, Radio show');
  await expect(row).toContainText('Welcome credits, 0 taken');
  await row.getByRole('button', { name: 'Copy', exact: true }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^https:\/\/t\.me\/playground_bot\?startapp=r_[A-Za-z0-9]+__p_utm_source-\{utm_source\}__c_\{click_id\}$/);
});
