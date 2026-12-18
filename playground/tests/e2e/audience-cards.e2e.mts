// The Audience page on the playground audience seed (`packages/db/seeds/audience.mts`), which the
// app server writes, classifies and snapshots before the first operator exists. Each card shows on
// range `all` the counts that the seed gives, and "See who" opens the users page filtered.
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { signInOperator } from '../support/e2e-console.mts';

test.use({ viewport: { width: 1440, height: 900 } });

/** The seed: user `i` of 40 takes door `i % 8`, device mix `i % 3` and locale `i % 3`. */
const SEED_USERS = 40;
const DOORS = { google: 0, bing: 1, xSocial: 2, noteShare: 3, email: 4, website: 5, invite: 6 } as const;
/** Mix 0: a desktop browser in DE. Mix 1: an Android PWA in US. Mix 2: a Mini App on iOS and a desktop browser in BR. */
const MIXES = { desktopDe: 0, pwaUs: 1, miniAppBr: 2 } as const;
const LOCALES = { en: 0, ru: 1, ptBr: 2 } as const;

const users = (pick: (i: number) => boolean): number => Array.from({ length: SEED_USERS }, (_, i) => i).filter(pick).length;
const byDoor = (...doors: number[]): number => users((i) => doors.includes(i % 8));
const byThird = (...thirds: number[]): number => users((i) => thirds.includes(i % 3));

/** The figure of the bar row `key` of `scope`: the count before the share. */
async function expectFigure(scope: Locator, key: string, value: number): Promise<void> {
  await expect(scope.locator(`li.lw-console-bar-row[data-key="${key}"] .lw-console-bar-value`).first()).toHaveText(new RegExp(`^${value}( · |$)`));
}

/** Picks range `all` on a card and waits for its answer to show. */
async function allTime(page: Page, card: Locator, label: string, endpoint: string): Promise<void> {
  const answered = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === `/v1/console/audience/${endpoint}` && url.searchParams.get('range') === 'all';
  });
  await card.getByLabel(`${label} range`).selectOption('all');
  expect((await answered).ok()).toBe(true);
  await expect(card.locator(':scope > .lw-card')).not.toHaveClass(/lw-card--refreshing/);
  for (const others of await card.locator('button.lw-console-bar-others[aria-expanded="false"]').all()) await others.click();
}

test.beforeEach(async ({ page }) => {
  await signInOperator(page);
  await page.goto('/audience');
});

test('shows the seeded countries on the Geo card', async ({ page }) => {
  const card = page.locator('[data-card="geo"]');
  await allTime(page, card, 'Geo', 'geo');
  await expectFigure(card, 'DE', byThird(MIXES.desktopDe));
  await expectFigure(card, 'US', byThird(MIXES.pwaUs));
  await expectFigure(card, 'BR', byThird(MIXES.miniAppBr));
});

test('shows the seeded engines on the search engine card', async ({ page }) => {
  const card = page.locator('[data-card="engine"]');
  await allTime(page, card, 'Users by search engine', 'acquisition');
  await expectFigure(card, 'google', byDoor(DOORS.google));
  await expectFigure(card, 'bing', byDoor(DOORS.bing));
});

test('shows the seeded network on the social media card', async ({ page }) => {
  const card = page.locator('[data-card="social"]');
  await allTime(page, card, 'Users by social media', 'acquisition');
  await expectFigure(card, 'x', byDoor(DOORS.xSocial));
});

test('shows the seeded sources on the source card', async ({ page }) => {
  const card = page.locator('[data-card="source"]');
  await allTime(page, card, 'Users by source', 'acquisition');
  await expectFigure(card, 'search', byDoor(DOORS.google, DOORS.bing));
  await expectFigure(card, 'social', byDoor(DOORS.xSocial));
  await expectFigure(card, 'note-share', byDoor(DOORS.noteShare));
  await expectFigure(card, 'email', byDoor(DOORS.email));
  await expectFigure(card, 'websites', byDoor(DOORS.website));
  await expectFigure(card, 'invite', byDoor(DOORS.invite));
});

test('shows the seeded channels on the channel card', async ({ page }) => {
  const card = page.locator('[data-card="channel"]');
  await allTime(page, card, 'Users by channel', 'acquisition');
  await expectFigure(card, 'google', byDoor(DOORS.google));
  await expectFigure(card, 'bing', byDoor(DOORS.bing));
  await expectFigure(card, 'x', byDoor(DOORS.xSocial));
  // The product rule `note-share` takes the UTM medium of the link, `telegram`, as its channel.
  await expectFigure(card, 'telegram', byDoor(DOORS.noteShare));
  await expectFigure(card, 'invite', byDoor(DOORS.invite));
});

test('shows the seeded surfaces and systems on the Devices card', async ({ page }) => {
  const card = page.locator('[data-card="devices"]');
  await allTime(page, card, 'Devices', 'devices');
  await expectFigure(card.getByRole('region', { name: 'Telegram' }), 'ios', byThird(MIXES.miniAppBr));
  await expectFigure(card.getByRole('region', { name: 'Installed PWA' }), 'android', byThird(MIXES.pwaUs));
  await expectFigure(card.getByRole('region', { name: 'Web' }), 'desktop', byThird(MIXES.desktopDe, MIXES.miniAppBr));
});

test('shows the seeded reach on the Notifications card', async ({ page }) => {
  // The seed gives no user an email, a push subscription or a Telegram row.
  const card = page.locator('[data-card="reach"]');
  await expectFigure(card, 'telegram', 0);
  await expectFigure(card, 'webpush', 0);
  await expectFigure(card, 'email', 0);
  await expectFigure(card.getByRole('region', { name: 'Telegram bot' }), 'none', SEED_USERS);
});

test('shows the seeded locales on the Languages card', async ({ page }) => {
  const column = page.locator('[data-card="languages"]').getByRole('region', { name: 'Interface' });
  await expectFigure(column, 'en', byThird(LOCALES.en));
  await expectFigure(column, 'ru', byThird(LOCALES.ru));
  await expectFigure(column, 'pt-BR', byThird(LOCALES.ptBr));
});

test('leaves out the search console cards with no engine configured', async ({ page }) => {
  // The playground configures no search console site, so the SEO answers name no engine.
  await expect(page.locator('[data-card="geo"] li.lw-console-bar-row').first()).toBeVisible();
  await expect(page.locator('[data-card="seo-queries"]')).toBeEmpty();
  await expect(page.locator('[data-card="seo-pages"]')).toBeEmpty();
});

test('opens the users page filtered from See who', async ({ page }) => {
  // The stat strip of the users page counts with reads of page size 1; the grid read is the other one.
  const filtered = page.waitForRequest((r) => new URL(r.url()).pathname === '/v1/console/users' && new URL(r.url()).searchParams.get('pageSize') !== '1');
  await page.locator('[data-card="reach"]').getByRole('link', { name: 'See who: None' }).click();
  await expect(page).toHaveURL(/\/users\?telegram=none$/);
  const request = await filtered;
  expect(new URL(request.url()).searchParams.get('telegram')).toBe('none');
  expect((await request.response())?.ok()).toBe(true);
  await expect(page.getByLabel('Telegram', { exact: true })).toHaveValue('none');
  await expect(page.getByRole('table', { name: 'Users' }).getByRole('link', { name: /Audience \d+/ }).first()).toBeVisible();
});
