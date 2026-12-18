// The media client template as the built Client example on a static server with the path rules of
// GitHub Pages, on a phone screen. Each screen opens on each platform with no horizontal scroll and
// no page error, Telegram draws its header bar with back below Home, and the PWA its status area.
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { exampleEntry } from '@launchwrighthq/build';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import projectConfig from '../../launchwright.config.ts';
import { type PagesSite, servePagesSite } from '../support/pages-site.mts';
import { PLAYGROUND, REPO } from '../support/playground.mts';

const SITE = '/framework/';
const PUBLISH = join(REPO, 'tools', 'docs', 'examples-publish.mts');
const PHONE = { width: 390, height: 844 };
/** The eight screens of the template, by path below the base and the heading that shows it loaded. */
const SCREENS: ReadonlyArray<{ path: string; ready: string; home?: boolean }> = [
  { path: '', ready: 'section[aria-label="New releases"]', home: true },
  { path: 'browse', ready: 'h1:has-text("Browse")' },
  { path: 'story?id=quiet-harbor', ready: 'h1:has-text("The Quiet Harbor")' },
  { path: 'library', ready: 'h1:has-text("Library")' },
  { path: 'ranking', ready: 'h1:has-text("The most watched stories")' },
  { path: 'plans', ready: 'h1:has-text("Become Plus")' },
  { path: 'rewards', ready: 'text=Your balance' },
  { path: 'profile', ready: 'h1:has-text("Demo Member")' },
];

test.use({ viewport: PHONE });
test.describe.configure({ mode: 'serial' });

let scratch = '';
let site: PagesSite | undefined;
const base = (): string => exampleEntry(projectConfig.modules as Record<string, unknown>, 'client').base;
const url = (path: string, query: string): string => `${(site as PagesSite).origin}${base()}${path}${path.includes('?') ? '&' : '?'}${query}`;

/** The page errors of `page` from now on. */
function errors(page: Page): string[] {
  const out: string[] = [];
  page.on('pageerror', (error) => void out.push(`${page.url()}: ${error.message}`));
  return out;
}

/** How far the document scrolls sideways, in CSS pixels. */
function overflow(page: Page): Promise<number> {
  return page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth') as Promise<number>;
}

test.beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'lw-media-'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST') && k !== 'TEST' && k !== 'NODE_ENV'));
  const run = spawnSync(process.execPath, ['--import', 'tsx', PUBLISH, 'build', join(scratch, 'framework'), 'client'], { cwd: PLAYGROUND, env, encoding: 'utf8' });
  expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
  site = await servePagesSite(scratch, SITE);
});

test.afterAll(async () => {
  await new Promise((done) => (site === undefined ? done(undefined) : site.server.close(done)));
  await rm(scratch, { recursive: true, force: true });
});

test.describe('the media template on a phone', () => {
  for (const platform of ['web', 'telegram', 'pwa']) {
    test(`opens the eight screens on ${platform} with no sideways scroll`, async ({ page }) => {
      const problems = errors(page);
      const wide: string[] = [];
      for (const screen of SCREENS) {
        await page.goto(url(screen.path, `platform=${platform}&theme=dark`));
        await expect(page.locator(screen.ready).first()).toBeVisible();
        await expect(page.locator('nav[aria-label="Main"] a')).toHaveCount(5);
        if ((await overflow(page)) > 0) wide.push(screen.path || 'home');
      }
      expect(wide).toEqual([]);
      expect(problems).toEqual([]);
    });
  }

  test('draws the Telegram header bar with the title, back below Home and the menu', async ({ page }) => {
    const bar = page.locator('[data-lw-telegram-bar]');
    for (const screen of SCREENS) {
      await page.goto(url(screen.path, 'platform=telegram&theme=dark'));
      await expect(page.locator(screen.ready).first()).toBeVisible();
      await expect(bar.getByText('Stories', { exact: true })).toBeVisible();
      await expect(bar.getByRole('button', { name: 'More' })).toBeVisible();
      await expect(bar.getByRole('button', { name: 'Back' })).toBeVisible({ visible: screen.home !== true });
      await expect(bar.getByRole('button', { name: 'Close' })).toBeVisible({ visible: screen.home === true });
    }
  });

  test('keeps the app bar below the Telegram header bar after a scroll', async ({ page }) => {
    await page.goto(url('', 'platform=telegram&theme=dark'));
    await expect(page.locator('section[aria-label="New releases"]')).toBeVisible();
    await page.mouse.wheel(0, 900);
    await expect.poll(async () => Math.round((await page.locator('.media-top').boundingBox())?.y ?? -1)).toBe(56);
  });

  test('draws the status area above the app bar on pwa and no host chrome on the web', async ({ page }) => {
    await page.goto(url('', 'platform=pwa&theme=dark'));
    await expect(page.locator('body > [data-lw-pwa-status]')).toContainText('9:41');
    await expect(page.locator('[data-lw-telegram-bar]')).toHaveCount(0);
    await page.goto(url('', 'platform=web'));
    await expect(page.locator('.media-top')).toBeVisible();
    await expect(page.locator('[data-lw-pwa-status], [data-lw-telegram-bar]')).toHaveCount(0);
  });

  test('keeps every UI elements group inside the phone width', async ({ page }) => {
    await page.goto(url('ui-elements', 'platform=web'));
    const groups = await page.locator('nav.lw-demo-ui__groups a').evaluateAll((links) => links.map((a) => a.getAttribute('href') ?? ''));
    expect(groups.length).toBeGreaterThan(0);
    const wide: string[] = [];
    for (const href of groups) {
      await page.goto(`${(site as PagesSite).origin}${href}?platform=web`);
      await expect(page.locator('[data-story]').first()).toBeVisible();
      if ((await overflow(page)) > 0) wide.push(href);
    }
    expect(wide).toEqual([]);
  });

  test('moves from a poster to its story and back with the client router', async ({ page }) => {
    await page.goto(url('browse', 'platform=web'));
    await page.locator('.media-grid-card').filter({ hasText: 'Signal Lost' }).click();
    await expect(page.locator('h1', { hasText: 'Signal Lost' })).toBeVisible();
    await page.getByRole('button', { name: 'Save to library' }).click();
    await page.locator('nav[aria-label="Main"]').getByRole('link', { name: 'Library' }).click();
    await expect(page.locator('.media-pills').getByText('Signal Lost')).toBeVisible();
  });
});
