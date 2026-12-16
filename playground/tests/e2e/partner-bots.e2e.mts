// Partner bots and partner broadcasts in the browser. The seed, on the fake Bot API: a bot request
// (Night Shift), an active bot (Morning Cast) with the bot link "Show notes" and three starts, a
// free bot in the pool, and a broadcast draft through the active bot. The partner and an operator
// see them through the twin routes, a bot request that the partner sends reaches the queue of the
// operator, and the page of the bot link shows the card of its bot.
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import type { Page } from '@playwright/test';
import { programPartner, signInOperator } from '../support/e2e-console.mts';

const REQUESTED = 'Night Shift';
const ACTIVE = 'Morning Cast';
const BOT_LINK = 'Show notes';
const BROADCAST = 'New episode';

/** Opens the partner console of a new partner with the bots seed, as its owner. */
async function enterSeeded(page: Page): Promise<{ slug: string; origin: string }> {
  const seeded = await programPartner(page, { bots: true });
  await page.goto(seeded.link);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 }).first()).toBeVisible();
  return { slug: seeded.slug, origin: new URL(page.url()).origin };
}

test('shows the seeded bots with their states on the Bots tab', async ({ page }) => {
  const { origin } = await enterSeeded(page);
  await page.goto(`${origin}/links/bots`);
  const grid = page.getByRole('table', { name: 'Bots' });
  await expect(grid.getByRole('row').filter({ hasText: REQUESTED })).toContainText('Pending review');
  // Three readers started the active bot: two through its link, one with no payload.
  const active = grid.getByRole('row').filter({ hasText: ACTIVE });
  await expect(active).toContainText('Active');
  await expect(active).toContainText('@morning_cast_');
});

test('opens the bot page with its links and its readers', async ({ page }) => {
  const { origin } = await enterSeeded(page);
  await page.goto(`${origin}/links/bots`);
  await page.getByRole('table', { name: 'Bots' }).getByRole('row').filter({ hasText: ACTIVE }).getByRole('button', { name: 'Row actions' }).click();
  await page.getByRole('menuitem', { name: 'Open bot page' }).click();
  await expect(page.getByRole('heading', { name: ACTIVE }).first()).toBeVisible();
  await expect(page.getByRole('table', { name: 'Bot links' })).toContainText(BOT_LINK);
  // The figure card of the readers counts the three seeded starts.
  await expect(page.getByRole('region', { name: 'Readers' }).filter({ hasText: /^Readers\s*3$/ })).toBeVisible();
});

test('sends a bot request from the form to the queue of the operator', async ({ page }) => {
  const { slug, origin } = await enterSeeded(page);
  await page.goto(`${origin}/links/bots`);
  await page.getByRole('button', { name: 'Request a bot' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Request a bot' });
  await dialog.getByLabel('Bot name').fill('Late Talk');
  await dialog.getByLabel('Username').fill(`late_talk_${slug.slice(-6)}_bot`);
  await dialog.getByRole('button', { name: 'Send request' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('table', { name: 'Bots' }).getByRole('row').filter({ hasText: 'Late Talk' })).toContainText('Pending review');

  await signInOperator(page);
  await page.goto('/partner-requests');
  const queue = page.getByRole('table', { name: 'Partner requests' });
  // The seed filed one bot request too, so the partner holds two open bot requests.
  await expect(queue.getByRole('row').filter({ hasText: `Partner ${slug}` })).toHaveCount(2);
  await queue.getByRole('row').filter({ hasText: `Partner ${slug}` }).first().click();
  await expect(page.getByRole('dialog', { name: 'Bot' })).toBeVisible();
});

test('shows the partner bots and the free bot of the pool to an operator', async ({ page }) => {
  const seeded = await programPartner(page, { bots: true });
  await signInOperator(page);
  await page.goto('/partner-bots');
  await expect(page.getByRole('table', { name: 'Partner bots' })).toContainText(seeded.slug);
  await expect(page.getByRole('table', { name: 'In our pool' })).toContainText('@pod_pool_');
  await page.goto(`/partners/${seeded.slug}/bots`);
  await expect(page.getByRole('tab', { name: 'Bots', selected: true }).first()).toBeVisible();
  const grid = page.getByRole('table', { name: 'Bots' });
  await expect(grid.getByRole('row').filter({ hasText: REQUESTED })).toBeVisible();
  await expect(grid.getByRole('row').filter({ hasText: ACTIVE })).toBeVisible();
});

test('shows the broadcast draft to the partner and to an operator', async ({ page }) => {
  const { slug, origin } = await enterSeeded(page);
  await page.goto(`${origin}/broadcasts`);
  await expect(page.getByRole('heading', { name: 'Broadcasts' }).first()).toBeVisible();
  await expect(page.getByRole('table', { name: 'Logs' }).getByRole('row').filter({ hasText: BROADCAST })).toBeVisible();

  await signInOperator(page);
  await page.goto(`/partners/${slug}/broadcasts`);
  await expect(page.getByRole('tab', { name: 'Broadcasts', selected: true }).first()).toBeVisible();
  await expect(page.getByRole('table', { name: 'Logs' }).getByRole('row').filter({ hasText: BROADCAST })).toBeVisible();
});

test('draws the users per day of the bot links on the bot page', async ({ page }) => {
  const { origin } = await enterSeeded(page);
  await page.goto(`${origin}/links/bots`);
  await page.getByRole('table', { name: 'Bots' }).getByRole('row').filter({ hasText: ACTIVE }).getByRole('button', { name: 'Row actions' }).click();
  await page.getByRole('menuitem', { name: 'Open bot page' }).click();
  // The listener of the seed signed up through the bot link, so the chart has a day.
  await expect(page.getByRole('region', { name: 'Users per day' }).getByRole('img', { name: 'Users of the bot per UTC day' })).toBeVisible();
});

test('narrows the Overview to the links of one bot with the bot filter', async ({ page }) => {
  await enterSeeded(page);
  const byLink = page.locator('[data-widget="partner.by-link"]');
  await expect(byLink).toContainText('Video description');
  await page.getByLabel('Bot', { exact: true }).selectOption({ label: ACTIVE });
  await expect(page).toHaveURL(/[?&]bot=/);
  await expect(byLink).toContainText(BOT_LINK);
  await expect(byLink).not.toContainText('Video description');
});

test('shows the bot card with its username and starts on the page of the bot link', async ({ page }) => {
  const { origin } = await enterSeeded(page);
  await page.goto(`${origin}/links`);
  await page.getByRole('row', { name: new RegExp(BOT_LINK) }).getByRole('button', { name: 'Row actions' }).click();
  await page.getByRole('menuitem', { name: 'Open' }).click();
  const linkPage = page.getByRole('region', { name: `Link ${BOT_LINK}` });
  await expect(linkPage.getByRole('heading', { name: 'Bot' })).toBeVisible();
  await expect(linkPage).toContainText('@morning_cast_');
  // Three readers started the bot: two through this link, one with no payload.
  await expect(linkPage.getByRole('group', { name: 'Bot figures' }).getByRole('region', { name: 'Starts' })).toContainText('3');
});
