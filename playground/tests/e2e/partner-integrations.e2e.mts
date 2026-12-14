// Partner integrations and the partner API in the browser. The seed: the partner program, a
// postbacks integration with one GET postback, a Meta integration on the fake pixel driver, a tag
// on both and on one link, deliveries of the traffic (the first postback answered 500), and a key.
// Each page shows its seeded rows to the partner and to an operator through the twin routes; the
// wizard makes a postback whose test send shows in Deliveries; the links show their tags and filter
// by one; the API switch turns off with the keys still listed; a new key and an app consent work,
// also after a sign-in from a signed-out consent page.
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import type { Page } from '@playwright/test';
import { programPartner, signInOperator } from '../support/e2e-console.mts';

/** The pages of phase 5: the partner path, the view of the operator tab, and a seeded text. */
const PAGES = [
  { path: '/integrations', view: 'integrations', figure: 'Mila tracker' },
  { path: '/integrations', view: 'integrations', figure: 'Meta pixel' },
  { path: '/integrations/deliveries', view: 'deliveries', figure: 'Retrying' },
  { path: '/integrations/deliveries', view: 'deliveries', figure: 'track.example.com' },
  { path: '/integrations/api', view: 'api', figure: 'Reporting' },
  { path: '/integrations/docs', view: 'docs', figure: 'List the links of the partner with their tags and their figures in a range' },
] as const;
const REDIRECT = 'http://127.0.0.1:7777/callback';

/** Opens the partner console of a new partner with the integrations seed, as its owner. */
async function enterSeeded(page: Page): Promise<{ slug: string; origin: string }> {
  const seeded = await programPartner(page, { integrations: true });
  await page.goto(seeded.link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  return { slug: seeded.slug, origin: new URL(page.url()).origin };
}

test('shows the seeded integrations, deliveries, keys, docs and tag counts to the partner', async ({ page }) => {
  const { origin } = await enterSeeded(page);
  for (const p of PAGES) {
    await page.goto(`${origin}${p.path}`);
    await expect(page.getByRole('heading', { name: 'Integrations', level: 1 }).first()).toBeVisible();
    await expect(page.locator('main')).toContainText(p.figure);
  }
  await page.goto(`${origin}/links`);
  await page.getByRole('button', { name: 'Manage tags' }).click();
  // The seeded tag sits on one link and on both integrations.
  const tag = page.getByRole('dialog', { name: 'Manage tags' }).getByRole('row').filter({ hasText: 'tracker' });
  await expect(tag).toContainText(/tracker\s*1\s*2/);
});

test('shows the same seeded rows to an operator on the Integrations tab', async ({ page }) => {
  const seeded = await programPartner(page, { integrations: true });
  await signInOperator(page);
  for (const p of PAGES) {
    await page.goto(`/partners/${seeded.slug}/integrations?view=${p.view}`);
    await expect(page.getByRole('tab', { name: 'Integrations', selected: true }).first()).toBeVisible();
    await expect(page.locator('main')).toContainText(p.figure);
  }
});

test('creates a postback in the wizard and shows its test send in Deliveries', async ({ page }) => {
  const { origin } = await enterSeeded(page);
  await page.goto(`${origin}/integrations`);
  await page.getByRole('button', { name: 'Create integration' }).click();
  const sheet = page.getByRole('dialog', { name: 'New integration' });
  await sheet.getByRole('button', { name: 'Next' }).click();
  await sheet.getByLabel('Name').fill('Spring tracker');
  await sheet.getByRole('button', { name: 'Next' }).click();
  await sheet.getByLabel('Goal 1: First payment').check();
  await sheet.getByRole('button', { name: 'Next' }).click();
  await sheet.getByLabel('Address').fill('https://spring.example.com/pb?cid={click_id}');
  await expect(sheet.getByTestId('preview-url')).toContainText('spring.example.com/pb');
  await sheet.getByRole('button', { name: 'Create' }).click();
  const secret = page.getByRole('dialog', { name: 'Signing secret' });
  await expect(secret.getByTestId('secret-value')).toHaveText(/^lwpb_/);
  await secret.getByRole('button', { name: 'Done' }).click();

  const row = page.getByRole('table', { name: 'Integrations' }).getByRole('row').filter({ hasText: 'Spring tracker' });
  await row.getByRole('button', { name: 'Row actions' }).click();
  await page.getByRole('menuitem', { name: 'Send test event' }).click();
  const testing = page.getByRole('dialog', { name: 'Test Spring tracker' });
  await testing.getByRole('button', { name: 'Send test event' }).click();
  await expect(testing.getByRole('status')).toHaveText('Delivered, 200');

  await page.goto(`${origin}/integrations/deliveries`);
  await expect(page.getByRole('table', { name: 'Deliveries' }).getByRole('row').filter({ hasText: 'spring.example.com' })).toContainText('Delivered');
});

test('creates an API key and shows it once', async ({ page }) => {
  const { origin } = await enterSeeded(page);
  await page.goto(`${origin}/integrations/api`);
  await page.getByRole('button', { name: 'Create key' }).click();
  const making = page.getByRole('dialog', { name: 'New API key' });
  await making.getByLabel('Name').fill('Looker Studio');
  await making.getByRole('button', { name: 'Create key' }).click();
  const shown = page.getByRole('dialog', { name: 'Your API key' });
  await expect(shown.getByTestId('secret-value')).toHaveText(/^lwp_/);
  await shown.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('table', { name: 'Keys' })).toContainText('Looker Studio');
  await page.reload();
  await expect(page.getByRole('table', { name: 'Keys' })).toContainText('Looker Studio');
  await expect(page.getByTestId('secret-value')).toHaveCount(0);
});

test('allows an app on the consent screen and returns a code to its redirect', async ({ page }) => {
  const { origin } = await enterSeeded(page);
  const registered = await page.request.post(`${origin}/v1/partner-console/oauth/register`, { data: { client_name: 'Agent', redirect_uris: [REDIRECT] } });
  expect(registered.ok(), await registered.text()).toBe(true);
  const clientId = ((await registered.json()) as { client_id: string }).client_id;
  await page.route(`${REDIRECT}**`, (route) => route.fulfill({ contentType: 'text/html', body: '<p>Back in the app</p>' }));
  const query = new URLSearchParams({ client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256', state: 's-1' });
  await page.goto(`${origin}/oauth/authorize?${query.toString()}`);
  await expect(page.locator('main')).toContainText('Authorize Agent');
  await page.getByRole('button', { name: 'Allow' }).click();
  await page.waitForURL((url) => url.href.startsWith(REDIRECT));
  const back = new URL(page.url());
  expect([back.searchParams.get('state'), (back.searchParams.get('code') ?? '').length > 0]).toEqual(['s-1', true]);
});

test('brings a signed-out person back to the consent screen after the sign-in link', async ({ page }) => {
  const { link } = await programPartner(page, { integrations: true });
  const origin = new URL(link).origin;
  const registered = await page.request.post(`${origin}/v1/partner-console/oauth/register`, { data: { client_name: 'Agent', redirect_uris: [REDIRECT] } });
  expect(registered.ok(), await registered.text()).toBe(true);
  const clientId = ((await registered.json()) as { client_id: string }).client_id;
  await page.route(`${REDIRECT}**`, (route) => route.fulfill({ contentType: 'text/html', body: '<p>Back in the app</p>' }));
  const query = new URLSearchParams({ client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256', state: 's-2' });
  await page.goto(`${origin}/oauth/authorize?${query.toString()}`);
  await expect(page.getByTestId('console-signed-out')).toContainText('Open a new sign-in link');

  await page.goto(link);
  await expect(page.locator('main')).toContainText('Authorize Agent');
  const consent = new URL(page.url());
  expect([consent.pathname, consent.searchParams.get('state'), consent.searchParams.get('client_id')]).toEqual(['/oauth/authorize', 's-2', clientId]);
  await page.getByRole('button', { name: 'Allow' }).click();
  await page.waitForURL((url) => url.href.startsWith(REDIRECT));
  const back = new URL(page.url());
  expect([back.searchParams.get('state'), (back.searchParams.get('code') ?? '').length > 0]).toEqual(['s-2', true]);
});

test('shows the tags of the links and keeps the links of the Tags filter', async ({ page }) => {
  const { origin } = await enterSeeded(page);
  await page.goto(`${origin}/links`);
  const grid = page.getByRole('table', { name: 'Links' });
  // The seed tags the first link only.
  await expect(grid.getByRole('row').filter({ hasText: 'Video description' })).toContainText('tracker');
  await expect(grid.getByRole('row').filter({ hasText: 'Newsletter' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Tags' }).selectOption('tracker');
  await expect(grid.getByRole('row').filter({ hasText: 'Newsletter' })).toHaveCount(0);
  await expect(grid.getByRole('row').filter({ hasText: 'Video description' })).toBeVisible();
});

test('turns the API off on the API and apps page and still lists the key to revoke', async ({ page }) => {
  const { origin } = await enterSeeded(page);
  await page.goto(`${origin}/integrations/api`);
  const toggle = page.getByRole('switch', { name: 'API' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await page.getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByText(/The API is off/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole('switch', { name: 'API' })).toHaveAttribute('aria-checked', 'false');
  const keys = page.getByRole('table', { name: 'Keys' });
  await expect(keys).toContainText('Reporting');
  await keys.getByRole('button', { name: 'Row actions' }).click();
  await page.getByRole('menuitem', { name: 'Revoke' }).click();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(keys.getByRole('row').filter({ hasText: 'Reporting' })).toHaveCount(0);
  await page.getByRole('switch', { name: 'API' }).click();
  await expect(page.getByRole('switch', { name: 'API' })).toHaveAttribute('aria-checked', 'true');
});
