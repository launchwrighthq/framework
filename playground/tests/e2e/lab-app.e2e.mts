// The Lab app in Chromium on a copy of the playground experiments: one shell for every type, the
// live frames of the ui experiment with each switcher and focus mode, the custom page and its page
// SDK, the extension slots, and the shots that a pick takes. `lw lab open --root <copy>` serves it.
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FrameLocator, Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { childEnv, copyLab, type OpenLab, openLab } from '../support/lab.mts';
import { builtLw, PLAYGROUND } from '../support/playground.mts';

const SLUGS = ['notes-summary', 'notes-summary-2', 'notes-board', 'notes-ranking', 'notes-tags', 'reply-model', 'reminder-copy'];
/** A text of each variant of notes-summary in the state `many`. */
const TEXTS: Record<string, string> = { current: 'Many notes are in this workspace.', a: 'Open your notes', b: 'Banner: many notes' };

let scratch = '';
let root = '';
let lab: OpenLab;

test.beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'lw-lab-e2e-'));
  root = await copyLab(scratch, SLUGS);
  lab = await openLab(root);
});

test.afterAll(async () => {
  await lab?.close();
  await rm(scratch, { recursive: true, force: true });
});

function cell(page: Page, variant: string, device: string) {
  return page.locator(`iframe[src*="/lab/cell/notes-summary/${variant}?"][src*="device=${device}"]`);
}

async function frameText(page: Page, variant: string, device: string): Promise<FrameLocator> {
  const iframe = cell(page, variant, device);
  await iframe.scrollIntoViewIfNeeded();
  return iframe.contentFrame();
}

test('opens every type in the same shell with the sidebar, the header and the view', async ({ page }) => {
  for (const slug of SLUGS) {
    await page.goto(`${lab.url}${slug}/`);
    await expect(page.getByRole('navigation', { name: 'Experiments' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('.lab-region')).toBeVisible();
  }
});

test('shows current, a and b of the ui experiment live on phone and desktop', async ({ page }) => {
  await page.goto(`${lab.url}notes-summary/?state=many`);
  for (const variant of Object.keys(TEXTS)) {
    for (const device of ['phone', 'desktop']) {
      await expect((await frameText(page, variant, device)).getByText(TEXTS[variant] as string)).toBeVisible();
    }
  }
});

test('reloads the frames with each switcher choice and keeps the choices in the URL', async ({ page }) => {
  await page.goto(`${lab.url}notes-summary/`);
  await page.getByRole('group', { name: 'Platform' }).getByRole('button', { name: 'Telegram' }).click();
  await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Dark' }).click();
  await page.getByRole('group', { name: 'Locale' }).getByRole('button', { name: 'ru' }).click();
  await page.getByRole('group', { name: 'State' }).getByRole('button', { name: 'many' }).click();
  await page.getByRole('group', { name: 'Device' }).getByRole('button', { name: 'Desktop' }).click();
  await expect(page).toHaveURL(/platform=telegram/);
  await page.reload();
  await expect(cell(page, 'current', 'desktop')).toHaveCount(0);
  const src = await cell(page, 'current', 'phone').getAttribute('src');
  expect(src).toMatch(/platform=telegram/);
  expect(src).toMatch(/theme=dark/);
  expect(src).toMatch(/locale=ru/);
  expect(src).toMatch(/state=empty/);
  const frame = await frameText(page, 'current', 'phone');
  await expect(frame.locator('html[data-lab-platform="telegram"][data-theme="dark"][lang="ru"]')).toBeAttached();
  await expect(frame.getByText('No notes yet. Write the first one.')).toBeVisible();
  await expect(page.locator('.lab-tg-bar').first()).toBeVisible();
});

test('lists the states that the variant files export when meta.json names none', async ({ page }) => {
  await page.goto(`${lab.url}notes-summary-2/`);
  const frames = (variant: string, state: string) => page.locator(`iframe[src*="/lab/cell/notes-summary-2/${variant}?"][src*="state=${state}"]`);
  // The first frame of c names no state. Once it loads, it reports the states of c and the grid
  // replaces it with one frame per state, so the scroll runs in the page with no wait for a stable frame.
  await page.locator('iframe[src*="/lab/cell/notes-summary-2/c?"]').first().evaluate((frame) => frame.scrollIntoView());
  const states = page.getByRole('group', { name: 'State' }).getByRole('button');
  await expect(states).toHaveText(['many', 'one', 'empty']);
  for (const button of await states.all()) await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(frames('a', 'one')).toHaveCount(2);
  await expect(frames('c', 'empty')).toHaveCount(2);
  await expect(frames('a', 'empty')).toHaveCount(0);
  await frames('c', 'empty').first().scrollIntoViewIfNeeded();
  await expect(frames('c', 'empty').first().contentFrame().getByText('No notes yet. Write the first one.')).toBeVisible();
  await page.getByRole('group', { name: 'State' }).getByRole('button', { name: 'one' }).click();
  await expect(page).toHaveURL(/state=many%2Cempty/);
  await expect(frames('a', 'one')).toHaveCount(0);
});

test('shows one frame in focus mode and changes the variant with the keys 1 to 3', async ({ page }) => {
  await page.goto(`${lab.url}notes-summary/?mode=focus&state=many`);
  await expect(page.locator('.lab-focus iframe')).toHaveCount(1);
  for (const [key, variant] of [['2', 'a'], ['3', 'b'], ['1', 'current']] as const) {
    await page.keyboard.press(key);
    await expect(page.locator('.lab-focus-count')).toHaveText(new RegExp(`^${variant}, ${key} of 3$`));
    await expect(page.locator('.lab-focus iframe').contentFrame().getByText(TEXTS[variant] as string)).toBeVisible();
  }
});

test('shows the custom page in the device frames and answers through the page SDK', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('lab.person', 'eve'));
  await page.goto(`${lab.url}notes-board/`);
  await expect(page.getByRole('complementary', { name: 'Answer' })).toBeVisible();
  const pages = page.locator('iframe[src*="/lab/files/lab/notes-board/index.html"]');
  await expect(pages.first()).toBeVisible();
  for (const device of ['phone', 'desktop']) {
    const frame = page.locator(`iframe[src*="/lab/files/lab/notes-board/index.html"][src*="device=${device}"]`).first();
    await frame.scrollIntoViewIfNeeded();
    await expect(frame.contentFrame().locator('#device')).toHaveText(device);
  }
  const first = pages.first().contentFrame();
  await first.getByRole('button', { name: 'I would use the board' }).click();
  await expect(first.getByRole('status')).toHaveText('Saved for eve');
  const saved = JSON.parse(await readFile(join(root, 'lab', 'notes-board', 'answers', 'eve', 'main.json'), 'utf8')) as Record<string, unknown>;
  expect(saved).toMatchObject({ item: 'main', kind: 'choice', value: 'board', person: 'eve' });
});

test('mounts the extension in the toolbar, tab and below slots with the switcher values', async ({ page }) => {
  await page.goto(`${lab.url}notes-summary-2/`);
  await expect(page.locator('[data-lab-ext="toolbar"]')).toHaveText('Frame: phone, desktop');
  await expect(page.locator('[data-lab-ext="below"]')).toHaveText('Mode: grid');
  await page.getByRole('group', { name: 'Mode' }).getByRole('button', { name: 'Focus' }).click();
  await expect(page.locator('[data-lab-ext="below"]')).toHaveText('Mode: focus');
  await page.getByRole('tab', { name: 'Sizes' }).click();
  await expect(page.locator('[data-lab-ext="tab"]')).toContainText('390 x 844');
});

test('shows a build error of the extension in its slot and keeps the type view', async ({ page }) => {
  await page.route('**/notes-summary-2/extend.tsx*', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: 'export const toolbar = ;\n' }));
  await page.goto(`${lab.url}notes-summary-2/`);
  await expect(page.getByRole('alert').first()).toContainText('extend.tsx');
  await expect(page.locator('iframe[src*="/lab/cell/notes-summary-2/a?"]').first()).toBeAttached();
});

test('writes one shot per frame when a pick takes the shots first', async () => {
  const own = await mkdtemp(join(tmpdir(), 'lw-lab-shots-'));
  try {
    await copyLab(own, ['notes-summary']);
    const run = spawnSync(process.execPath, [builtLw(), 'lab', 'pick', 'notes-summary', 'a', '--note', 'the card', '--root', own], { cwd: PLAYGROUND, env: childEnv(), encoding: 'utf8' });
    expect(run.status, run.stdout + run.stderr).toBe(0);
    const shots = (await readdir(join(own, 'lab', 'notes-summary', 'shots'))).sort();
    const expected = ['current', 'a', 'b'].flatMap((v) => ['empty', 'many'].flatMap((s) => ['phone', 'desktop'].map((d) => `${v}-${s}-${d}-web.webp`))).sort();
    expect(shots).toEqual(expected);
    expect(JSON.parse(await readFile(join(own, 'lab', 'notes-summary', 'meta.json'), 'utf8'))).toMatchObject({ status: 'picked', picked: ['a'], note: 'the card' });
  } finally {
    await rm(own, { recursive: true, force: true });
  }
});
