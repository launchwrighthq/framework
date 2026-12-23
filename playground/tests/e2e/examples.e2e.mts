// The built example apps on a static server with the path rules of GitHub Pages. The Pages step of
// the docs workflow (tools/docs/examples-publish.mts) builds each example into a scratch site, and
// each route must open from the fixtures with no failed request, no page error and no API call
// that misses its fixture. A deep link opens through the `404.html` of the site root.
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { exampleEntry, loadExampleAdapter } from '@launchwrighthq/build';
import { kebab } from '@launchwrighthq/kernel/text';
import { loadStoryCatalogue } from '@launchwrighthq/lab';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import projectConfig from '../../launchwright.config.ts';
import { type PagesSite, servePagesSite } from '../support/pages-site.mts';
import { PLAYGROUND, REPO } from '../support/playground.mts';

const SITE = '/framework/';
const PUBLISH = join(REPO, 'tools', 'docs', 'examples-publish.mts');
/** The story groups that every kit has. */
const KIT_GROUPS = ['Content', 'Controls', 'Feedback', 'Inputs', 'Navigation', 'Overlays'];
/** The count of the tests that share the routes of one example. */
const ROUTE_TESTS = 4;
/** The count of the tests that share the story groups of one kit. */
const STORY_TESTS = 3;

let scratch = '';
let site: PagesSite | undefined;

const entryOf = (name: string) => exampleEntry(projectConfig.modules as Record<string, unknown>, name);
const origin = (): string => (site as PagesSite).origin;

/** The problems that `page` shows from now on: page errors, failed requests and fixture misses. */
function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => void problems.push(`${page.url()}: ${error.message}`));
  // The site 404.html moves a deep link to the example base with location.replace, which can abort
  // the 404 document while it still loads.
  page.on('requestfailed', (request) => {
    if (!(request.isNavigationRequest() && request.failure()?.errorText === 'net::ERR_ABORTED')) problems.push(`${request.url()} failed`);
  });
  page.on('console', (message) => {
    if (message.text().startsWith('demoFetch:')) problems.push(`${page.url()}: ${message.text()}`);
  });
  // A deep link answers 404 with the site 404.html, as GitHub Pages does; every other answer is a fault.
  page.on('response', (response) => {
    if (response.status() >= 400 && !(response.request().isNavigationRequest() && response.status() === 404)) problems.push(`${response.status()} ${response.url()}`);
  });
  return problems;
}

/** Builds example `name` into the scratch site with the Pages step of the docs workflow. */
function publish(name: string): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST') && k !== 'TEST' && k !== 'NODE_ENV'));
  const run = spawnSync(process.execPath, ['--import', 'tsx', PUBLISH, 'build', join(scratch, 'framework'), name], { cwd: PLAYGROUND, env, encoding: 'utf8' });
  expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
}

/** The app routes of example `name`, as the recorder visits them. */
async function routesOf(name: string): Promise<string[]> {
  const entry = entryOf(name);
  return (await loadExampleAdapter(PLAYGROUND, entry)).routes({ root: PLAYGROUND, entry });
}

/**
 * Tests that open the routes of an example, one full page load each, in `ROUTE_TESTS` parts so no
 * test runs past the test time limit. `query` follows each route; `ready` shows when the app runs.
 */
function routeTests(name: string, query: string, ready: string): void {
  const base = entryOf(name).base;
  let routes: string[] = [];
  test.beforeAll(async () => {
    routes = await routesOf(name);
  });
  for (let part = 0; part < ROUTE_TESTS; part += 1) {
    test(`opens part ${part + 1} of the ${name} routes from the fixtures with no failed request`, async ({ page }) => {
      expect(routes.length).toBeGreaterThan(0);
      const problems = watch(page);
      for (const route of routes.filter((_, i) => i % ROUTE_TESTS === part)) {
        await page.goto(`${origin()}${base}${route.slice(1)}${query}`);
        await expect(page.locator(ready)).toBeVisible();
        await page.waitForLoadState('networkidle');
      }
      expect(problems).toEqual([]);
    });
  }
}

/** The cases that a UI elements page shows per story of `kit`: the default, then each preset. */
async function expectedCases(kit: 'react' | 'solid'): Promise<Map<string, { group: string; cases: number }>> {
  const stories = await loadStoryCatalogue({ root: PLAYGROUND, kit });
  return new Map(stories.map((s) => [s.id, { group: s.group, cases: 1 + Object.keys(s.presets).length }]));
}

/** The story ids and their case counts on the UI elements page that `page` shows. */
function shownCases(page: Page): Promise<Record<string, number>> {
  return page.locator('[data-story]').evaluateAll((cards) => Object.fromEntries(cards.map((card) => [card.getAttribute('data-story') ?? '', card.querySelectorAll('[data-preset]').length])));
}

type StoryCases = Awaited<ReturnType<typeof expectedCases>>;

/**
 * Tests that open the UI elements page of each story group of `kit`, in `STORY_TESTS` parts so no
 * test runs past the test time limit. `groupsOf` gives the label and the path of each group.
 */
function storyTests(name: string, kit: 'react' | 'solid', groupsOf: (page: Page, expected: StoryCases) => Promise<string[][]>): void {
  let expected: StoryCases;
  test.beforeAll(async () => {
    expected = await expectedCases(kit);
  });
  for (let part = 0; part < STORY_TESTS; part += 1) {
    test(`shows part ${part + 1} of the stories of the ${name} kit at each preset in the UI elements pages`, async ({ page }) => {
      const groups = await groupsOf(page, expected);
      expect(groups.map(([label]) => label)).toEqual(expect.arrayContaining(KIT_GROUPS));
      for (const [label, href] of groups.filter((_, i) => i % STORY_TESTS === part)) {
        await page.goto(`${origin()}${href}`);
        await expect(page.locator('[data-story]').first()).toBeVisible();
        const want = Object.fromEntries([...expected].filter(([, s]) => s.group === label).map(([id, s]) => [id, s.cases]));
        expect(await shownCases(page), label).toEqual(want);
      }
    });
  }
}

test.beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'lw-examples-'));
  site = await servePagesSite(scratch, SITE);
});

test.afterAll(async () => {
  await new Promise((done) => (site === undefined ? done(undefined) : site.server.close(done)));
  await rm(scratch, { recursive: true, force: true });
});

test.describe('the built Admin example app', () => {
  test.describe.configure({ mode: 'serial' });
  const base = entryOf('admin').base;
  test.beforeAll(() => publish('admin'));

  test('keeps a new tenant in the grid until a reload', async ({ page }) => {
    const problems = watch(page);
    await page.goto(`${origin()}${base}tenants`);
    await page.getByRole('button', { name: 'New tenant' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Slug', { exact: true }).fill('demo-two');
    await dialog.getByLabel('Name', { exact: true }).fill('Demo two');
    await dialog.getByRole('button', { name: 'Create tenant' }).click();
    await expect(page.getByRole('cell', { name: 'Demo two', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('cell', { name: 'Default', exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Demo two', exact: true })).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test('opens the users page on a reload of its deep link', async ({ page }) => {
    // The person cell of the demo operator that examples/server.mts signs in: the name over the email.
    const operator = page.locator('table.lw-console-table td .lw-console-person', { hasText: 'Demo Operator' }).locator('.lw-console-cut-text');
    await page.goto(`${origin()}${base}users`);
    await expect(operator).toHaveText(['Demo Operator', 'demo.operator@example.com']);
    await page.reload();
    expect(new URL(page.url()).pathname).toBe(`${base}users`);
    await expect(operator).toHaveText(['Demo Operator', 'demo.operator@example.com']);
  });

  storyTests('admin', 'react', async (_page, expected) => {
    // The sidebar links of the UI elements pages: one per story group, at `/ui-elements/<kebab group>`.
    const slugs = new Set((await routesOf('admin')).filter((r) => r.startsWith('/ui-elements/')).map((r) => r.slice('/ui-elements/'.length)));
    const groups = [...new Set([...expected.values()].map((s) => s.group))].filter((g) => slugs.has(kebab(g))).map((g) => [g, `${base}ui-elements/${kebab(g)}`]);
    expect(groups).toHaveLength(slugs.size);
    return groups;
  });

  routeTests('admin', '', '.lw-console-demo-banner');
});

test.describe('the built Client example app', () => {
  test.describe.configure({ mode: 'serial' });
  const entry = entryOf('client');
  test.beforeAll(() => publish('client'));

  for (const platform of entry.platforms ?? []) {
    test(`renders the profile on the ${platform} platform`, async ({ page }) => {
      const problems = watch(page);
      await page.goto(`${origin()}${entry.base}profile?platform=${platform}`);
      await expect(page.locator(`html[data-lw-platform="${platform}"]`)).toBeAttached();
      await expect(page.getByText('Demo Member')).toBeVisible();
      const back = page.locator('[data-lw-telegram-bar] button[aria-label="Back"]');
      if (platform === 'telegram') await expect(back).toBeVisible();
      else await expect(back).toHaveCount(0);
      expect(problems).toEqual([]);
    });
  }

  storyTests('client', 'solid', async (page) => {
    await page.goto(`${origin()}${entry.base}ui-elements?platform=web`);
    return page.locator('nav.lw-demo-ui__groups a').evaluateAll((links) => links.map((a) => [a.textContent?.trim() ?? '', a.getAttribute('href') ?? '']));
  });

  routeTests('client', '?platform=web', '[data-lw-demo-banner]');
});
