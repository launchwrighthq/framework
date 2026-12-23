// The parity inventory of the built examples on a static server with the path rules of GitHub
// Pages. Each page of the Admin example at 1440x900 and each screen of the Client example at
// 390x844 on each platform must show its data with no crash, no failed request and no raw control.
// The pages are the sidebar links and the section tab pages. Each primary action and each read
// of actions.json is pressed in the Admin example and must complete.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { exampleEntry, loadExampleAdapter } from '@launchwrighthq/build';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import projectConfig from '../../launchwright.config.ts';
import { type PagesSite, servePagesSite } from '../support/pages-site.mts';
import { PLAYGROUND, REPO } from '../support/playground.mts';

const SITE = '/framework/';
const PUBLISH = join(REPO, 'tools', 'docs', 'examples-publish.mts');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
/** The most top entries that the console nav shows. */
const MAX_TOP_ENTRIES = 14;
/** The toast text of a write that failed, from `console.write.failed`. */
const WRITE_FAILED = 'The change failed:';

interface Action {
  page: string;
  label: string;
  method: string;
  path: string;
}

const entryOf = (name: string) => exampleEntry(projectConfig.modules as Record<string, unknown>, name);

/** The app routes of example `name`, as the recorder visits them. */
async function routesOf(name: string): Promise<string[]> {
  const entry = entryOf(name);
  return (await loadExampleAdapter(PLAYGROUND, entry)).routes({ root: PLAYGROUND, entry });
}

const ADMIN_ROUTES = await routesOf('admin');
const CLIENT_ROUTES = await routesOf('client');
const ACTIONS_FILE = JSON.parse(readFileSync(join(PLAYGROUND, 'examples', 'admin', 'actions.json'), 'utf8')) as { actions: Action[]; reads: Array<Omit<Action, 'method'>> };
/** The actions, then the reads as GET calls, each pressed the same way. */
const ACTIONS: Action[] = [...ACTIONS_FILE.actions, ...ACTIONS_FILE.reads.map((read) => ({ ...read, method: 'GET' }))];

let scratch = '';
let site: PagesSite | undefined;
const origin = (): string => (site as PagesSite).origin;

/** The problems that `page` shows from now on: page errors, failed requests and answers that the demo has no recording for. */
function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => void problems.push(`${page.url()}: ${error.message}`));
  // The site 404.html moves a deep link to the example base with location.replace, which can abort
  // the 404 document while it still loads.
  page.on('requestfailed', (request) => {
    if (!(request.isNavigationRequest() && request.failure()?.errorText === 'net::ERR_ABORTED')) problems.push(`${request.url()} failed: ${request.failure()?.errorText ?? ''}`);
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

/** The raw controls and the layout faults of the page as it shows now, one line each. */
function layoutFaults(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth) out.push(`scrolls sideways by ${doc.scrollWidth - doc.clientWidth} px`);
    for (const input of document.querySelectorAll('input[type="date"], input[type="datetime-local"]')) out.push(`native ${(input as HTMLInputElement).type} input ${input.getAttribute('name') ?? input.id}`);
    for (const set of document.querySelectorAll('fieldset')) if (set.className.trim() === '') out.push(`fieldset with no class: ${set.textContent?.trim().slice(0, 40) ?? ''}`);
    return out;
  });
}

/** The empty states that ask the operator for input: the page before its first use. */
const INPUT_PROMPTS = ['Pick a user to see the network.'];

/** The faults of the data and the title of an admin page: an empty grid or page, a stat strip of zeros, a second title. */
function adminFaults(page: Page): Promise<string[]> {
  return page.evaluate((prompts) => {
    const out: string[] = [];
    const main = document.querySelector('main.lw-console-page');
    if (main === null) return ['no page'];
    for (const grid of main.querySelectorAll('table.lw-console-table[data-state="empty"]')) out.push(`empty grid ${grid.getAttribute('aria-label') ?? ''}`);
    for (const empty of main.querySelectorAll('.lw-console-page-empty, .lw-console-empty')) {
      const text = empty.textContent?.trim() ?? '';
      if (!prompts.some((prompt) => text.startsWith(prompt))) out.push(`empty page: ${text}`);
    }
    for (const strip of main.querySelectorAll('.lw-console-stat-strip')) {
      const values = [...strip.children].map((card) => card.querySelector('[class*="value"]')?.textContent ?? '');
      if (values.length > 0 && values.every((v) => !/[1-9]/.test(v))) out.push(`stat strip ${strip.getAttribute('aria-label') ?? ''} shows zeros only`);
    }
    const title = main.querySelector('.lw-console-title')?.textContent?.trim() ?? '';
    const copies = [...main.querySelectorAll('h1, h2, h3, h4, [class*="title"]')].filter((el) => el.closest('.lw-console-title') === null && el.querySelector('.lw-console-title') === null && el.textContent?.trim() === title);
    if (title !== '' && copies.length > 0) out.push(`the title "${title}" shows ${copies.length + 1} times`);
    return out;
  }, INPUT_PROMPTS);
}

/** A grid that still reads. A story preset named `loading` never ends its read, so its grid does not count. */
const READING_GRID = ['[data-state="loading"]', '[aria-busy="true"]'].map((state) => `table.lw-console-table${state}:not([data-preset="loading"] *)`).join(', ');

/** Opens `path` of the Admin example and waits until its grids and its network are done. */
async function openAdmin(page: Page, path: string): Promise<void> {
  await page.goto(`${origin()}${entryOf('admin').base}${path.replace(/^\//, '')}`);
  await expect(page.locator('.lw-console-demo-banner')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.locator(READING_GRID)).toHaveCount(0);
}

/** The first row of the visible grid that holds `text`. */
const row = (page: Page, text: string | RegExp): Locator => page.locator('table.lw-console-table tbody tr', { hasText: text }).first();

/** Opens the row menu of the row that holds `text` and picks `item`. */
async function rowItem(page: Page, text: string | RegExp, item: string): Promise<void> {
  await row(page, text).locator('.lw-console-row-actions button').first().click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

/** Picks `option` in the select filter `label` of the grid. */
async function filterSelect(page: Page, label: string, option: string): Promise<void> {
  await page.getByLabel(label, { exact: true }).selectOption({ label: option });
}

/** Picks `option` in the chips filter `label` of the grid. */
async function filterChip(page: Page, label: string, option: string): Promise<void> {
  await page.getByRole('group', { name: label }).getByRole('button', { name: option, exact: true }).click();
}

/** Presses `label` in the confirm dialog. */
async function confirm(page: Page, label = 'Confirm'): Promise<void> {
  await page.getByRole('alertdialog').getByRole('button', { name: label, exact: true }).click();
}

/** The open dialog or sheet whose title is `title`. */
const overlay = (page: Page, title: string): Locator => page.getByRole('dialog', { name: title });

/** Fills each labelled field of `scope`. */
async function fill(scope: Locator, values: Record<string, string>): Promise<void> {
  for (const [label, value] of Object.entries(values)) await scope.getByLabel(label, { exact: true }).fill(value);
}

/** Opens the broadcast composer of a new campaign and fills the name, a channel and the text. */
async function composeBroadcast(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'New broadcast' }).or(page.getByRole('button', { name: 'New broadcast' })).first().click();
  const composer = page.getByRole('form', { name: 'Composer' }).or(page.locator('[aria-label="Composer"]')).first();
  await fill(composer, { Name: 'Weekend picks', Text: 'Five picks for your weekend.' });
  await composer.getByRole('group', { name: 'Channels' }).getByRole('button').first().click();
}

/** Opens the composer of the first draft campaign. */
async function openDraft(page: Page): Promise<void> {
  await row(page, 'Draft').getByRole('link').first().click();
  await expect(page.locator('[aria-label="Composer"]')).toBeVisible();
}

/** Opens the review of `Stop all GPUs`, which reads the preview, and gives its dialog. */
async function reviewStop(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Stop all GPUs' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('list', { name: 'What happens' })).toBeVisible();
  return dialog;
}

type Press = (page: Page) => Promise<void>;

/** How each action of actions.json is pressed in the page, by its method and path. */
const PRESSES: Record<string, Press> = {
  'PUT /v1/console/preferences/:id': async (page) => {
    await page.getByRole('button', { name: 'Show icons only' }).click();
    await expect(page.locator('aside.lw-console-sidebar[data-rail="true"]')).toBeVisible();
  },
  'POST /v1/console/payments/:id/refund': async (page) => {
    await rowItem(page, 'succeeded', 'Refund');
    await fill(page.getByRole('alertdialog'), { Reason: 'Asked by the buyer' });
    await confirm(page, 'Refund');
  },
  'POST /v1/console/users/:id/sign-out': async (page) => {
    await rowItem(page, 'victor.shaw@example.com', 'Sign out everywhere');
    await confirm(page);
  },
  'POST /v1/console/referrals/claims/:id/release': async (page) => {
    await filterChip(page, 'State', 'Held');
    await row(page, 'Held').getByRole('button', { name: 'Release' }).click();
  },
  'POST /v1/console/referrals/claims/:id/reject': async (page) => {
    await filterChip(page, 'State', 'Pending');
    await row(page, 'Pending').getByRole('button', { name: 'Reject' }).click();
    const dialog = overlay(page, 'Reject this claim?');
    await fill(dialog, { Reason: 'The same device signed up twice.' });
    await dialog.getByRole('button', { name: 'Reject', exact: true }).click();
  },
  'POST /v1/console/broadcasts': async (page) => {
    await composeBroadcast(page);
    await page.getByRole('button', { name: 'Save draft' }).click();
  },
  'PATCH /v1/console/broadcasts/:id': async (page) => {
    await openDraft(page);
    await page.getByRole('button', { name: 'Save draft' }).click();
  },
  'POST /v1/console/broadcasts/audience/count': async (page) => {
    await composeBroadcast(page);
    await expect(page.locator('[aria-label="Audience"]')).toBeVisible();
  },
  'POST /v1/console/broadcasts/:id/send': async (page) => {
    await openDraft(page);
    await page.getByRole('button', { name: 'Send now' }).click();
  },
  'POST /v1/console/broadcasts/:id/pause': (page) => rowItem(page, 'Sending', 'Pause'),
  'POST /v1/console/broadcasts/:id/resume': (page) => rowItem(page, 'Paused', 'Resume'),
  'POST /v1/console/broadcasts/:id/cancel': (page) => rowItem(page, 'Scheduled', 'Cancel'),
  'PUT /v1/console/abtests/:id': async (page) => {
    await rowItem(page, 'notes.layout', 'Edit split');
    const dialog = overlay(page, 'Split of notes.layout');
    await fill(dialog, { Reason: 'Start the test' });
    await dialog.getByRole('button', { name: 'Save split' }).click();
  },
  'POST /v1/console/partners': async (page) => {
    await page.getByRole('button', { name: 'New partner' }).click();
    const dialog = overlay(page, 'New partner');
    await fill(dialog, { 'Owner account': 'ava.thompson@example.com', Slug: 'maple-reads', Name: 'Maple Reads' });
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  },
  'POST /v1/console/partners/:id/active': async (page) => {
    await row(page, 'Active').locator('td').first().click();
    await page.getByRole('switch', { name: 'Active', exact: true }).click();
    await confirm(page, 'Turn off');
  },
  'POST /v1/console/partner-requests/:id/approve': async (page) => {
    await filterSelect(page, 'Type', 'Payout');
    await row(page, 'Open').locator('td').first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve', exact: true }).click();
  },
  'POST /v1/console/partner-requests/:id/reject': async (page) => {
    await filterSelect(page, 'Type', 'Bot');
    await row(page, 'Open').locator('td').first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Reject…' }).click();
    await fill(page.getByRole('dialog').last(), { Reason: 'The landing names another brand.' });
    await page.getByRole('dialog').last().getByRole('button', { name: 'Reject', exact: true }).click();
  },
  'POST /v1/console/partner-bots/:id/create': async (page) => {
    const sheet = await openBot(page);
    await sheet.getByRole('button', { name: 'Approve and create' }).click();
    await expect(sheet.getByRole('region', { name: 'Create link' }).locator('code')).toBeVisible();
  },
  'POST /v1/console/partner-bots/:id/assign': async (page) => {
    const sheet = await openBot(page);
    await sheet.getByRole('button', { name: 'Approve and create' }).click();
    await sheet.getByRole('region', { name: 'Free bots' }).getByRole('button', { name: 'Assign' }).first().click();
  },
  'POST /v1/console/api-keys': async (page) => {
    await page.getByRole('button', { name: 'Create key' }).click();
    const sheet = overlay(page, 'New API key');
    await fill(sheet, { Name: 'Nightly export' });
    await sheet.getByRole('group', { name: 'Scopes' }).getByRole('button', { name: 'audit.read', exact: true }).click();
    await sheet.getByRole('button', { name: 'Create key' }).click();
  },
  'POST /v1/console/api-keys/:id/revoke': async (page) => {
    await rowItem(page, 'Status page', 'Revoke');
    await confirm(page);
  },
  'POST /v1/console/queue/jobs/:id/pause': (page) => jobAction(page, 'queued', 'Pause'),
  'POST /v1/console/queue/jobs/:id/resume': (page) => jobAction(page, 'paused', 'Resume'),
  'POST /v1/console/queue/jobs/:id/replay': (page) => jobAction(page, 'dead', 'Replay'),
  'POST /v1/console/queue/jobs/:id/cancel': (page) => jobAction(page, 'failed', 'Cancel'),
  'POST /v1/console/approvals/:id/review': async (page) => {
    await filterSelect(page, 'Kind', 'partners.bot_update');
    await row(page, 'partners.bot_update').locator('td').first().click();
    await page.getByRole('button', { name: 'Reject', exact: true }).click();
    await confirm(page);
  },
  'POST /v1/console/llm/prices': async (page) => {
    await page.getByRole('button', { name: 'New rate' }).click();
    const sheet = overlay(page, 'New rate');
    await fill(sheet, { Driver: 'openai', Model: 'gpt-4.1-nano', 'Input, USD per million tokens': '0.1', 'Output, USD per million tokens': '0.4', Reason: 'Price list of the provider' });
    await sheet.getByRole('button', { name: 'Add rate' }).click();
  },
  'POST /v1/console/webhooks': async (page) => {
    await page.getByRole('button', { name: 'Add endpoint' }).click();
    const dialog = overlay(page, 'Add endpoint');
    await fill(dialog, { URL: 'https://hooks.example.com/orders', Events: 'payments.*', Description: 'Order system' });
    await dialog.getByRole('button', { name: 'Add endpoint' }).click();
  },
  'POST /v1/console/webhooks/:id/delete': async (page) => {
    await rowItem(page, 'Off', 'Delete');
    await confirm(page);
  },
  'POST /v1/console/bots/:id/menu-sync': (page) => rowItem(page, /./, 'Sync menu'),
  'PUT /v1/console/settings/:id': async (page) => {
    const setting = page.getByRole('region', { name: 'notes.page_size' });
    await fill(setting, { Value: '30', Reason: 'Longer lists on the notes page' });
    await setting.getByRole('button', { name: 'Save', exact: true }).click();
  },
  'POST /v1/console/admins/assign': async (page) => {
    await page.getByRole('button', { name: 'Add operator' }).click();
    const dialog = overlay(page, 'Add operator');
    await fill(dialog, { 'User id': 'victor.shaw' });
    await dialog.getByLabel('Role', { exact: true }).selectOption({ label: 'Support' });
    await dialog.getByRole('button', { name: 'Add operator' }).click();
  },
  'POST /v1/console/tenants': async (page) => {
    await page.getByRole('button', { name: 'New tenant' }).click();
    const dialog = overlay(page, 'New tenant');
    await fill(dialog, { Name: 'Maple Books', Slug: 'maple-books' });
    await dialog.getByRole('button', { name: 'Create tenant' }).click();
  },
  'POST /v1/console/gpu/preview': async (page) => void (await reviewStop(page)),
  'POST /v1/console/gpu/changes': async (page) => {
    const dialog = await reviewStop(page);
    await dialog.getByLabel('Reason').fill('The supplier bill is under review');
    await dialog.locator('button[type="submit"]').click();
  },
  'POST /v1/console/roles': async (page) => {
    await page.getByRole('button', { name: 'New role' }).click();
    const dialog = overlay(page, 'New role');
    await fill(dialog, { Label: 'Auditor', Slug: 'auditor' });
    await dialog.getByRole('button', { name: 'Create role' }).click();
  },
  'POST /v1/console/roles/:id/grant': async (page) => {
    await row(page, 'viewer').locator('td').first().click();
    const sheet = overlay(page, 'Viewer');
    await sheet.locator('button[aria-pressed="false"]').first().click();
    await sheet.getByRole('button', { name: 'Save permissions' }).click();
  },
  'POST /v1/console/sessions/:id/revoke': async (page) => {
    await rowItem(page, 'Safari on iPhone', 'Sign out');
    await confirm(page);
  },
  'POST /v1/console/domains': async (page) => {
    await page.getByRole('button', { name: 'Add domain' }).click();
    const dialog = overlay(page, 'Add domain');
    await fill(dialog, { Hostname: 'blog.example.com' });
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    const record = overlay(page, 'Create this record for blog.example.com');
    await expect(record.locator('dl.lw-console-dns-record dd').first()).toHaveText('TXT');
  },
  'POST /v1/console/domains/:id/verify': (page) => rowItem(page, 'Waiting for DNS', 'Check now'),
  'POST /v1/console/domains/:id/remove': async (page) => {
    await rowItem(page, 'Failed', 'Remove');
    await confirm(page);
  },
  'PUT /v1/console/referrals/rates': async (page) => {
    await page.getByRole('button', { name: 'Change rates' }).click();
    const dialog = overlay(page, 'Change the rates');
    await fill(dialog, { 'Level 1 (%)': '15.00', 'Level 2 (%)': '5.00', Reason: 'Raise the first level for the summer promotion' });
    await dialog.getByRole('button', { name: 'Save rates' }).click();
  },
  'POST /v1/console/notes': async (page) => {
    await page.getByRole('button', { name: 'New note' }).click();
    const dialog = overlay(page, 'New note');
    await fill(dialog, { Title: 'Team offsite agenda' });
    await dialog.getByRole('button', { name: 'Create note' }).click();
  },
  'GET /v1/console/broadcasts/:id': openDraft,
  'GET /v1/console/queue/jobs/:id': async (page) => {
    await filterSelect(page, 'State', 'failed');
    await row(page, 'failed').locator('td').first().click();
    await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  },
  'GET /v1/console/partner-bots/:id': async (page) => {
    await openBot(page);
  },
  'GET /v1/console/llm/prompts/versions?path=chat/reply.prompt': (page) => openVersions(page, 'chat/reply.prompt'),
  'GET /v1/console/llm/prompts/versions?path=chat/_tone.prompt': (page) => openVersions(page, 'chat/_tone.prompt'),
  'GET /v1/console/llm/prompts/versions?path=chat/labels.yaml': (page) => openVersions(page, 'chat/labels.yaml'),
  'GET /v1/console/broadcasts/:id/stats': async (page) => {
    await rowItem(page, 'Sending', 'Stats');
    await expect(page.getByRole('dialog', { name: /^Stats of / }).locator('table.lw-console-table tbody tr').first()).toBeVisible();
  },
  'GET /v1/console/abtests/:id': async (page) => {
    await page.getByRole('link', { name: 'notes.layout', exact: true }).click();
    await expect(page.locator('table.lw-console-table[aria-label="People of notes.layout"] tbody tr').first()).toBeVisible();
  },
  'GET /v1/console/bots/:id': async (page) => {
    await row(page, /./).locator('td').first().click();
    await expect(page.getByRole('dialog', { name: /^Bot / }).locator('.lw-console-checklist li').first()).toBeVisible();
  },
  'GET /v1/console/approvals/:id': async (page) => {
    await filterSelect(page, 'Kind', 'partners.bot_update');
    await row(page, 'partners.bot_update').locator('td').first().click();
    await expect(page.getByRole('button', { name: 'Reject', exact: true })).toBeVisible();
  },
  'GET /v1/console/partner-requests/:id': async (page) => {
    for (const type of ['Payout', 'Bot']) {
      await filterSelect(page, 'Type', type);
      await row(page, 'Open').locator('td').first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
    }
  },
  'GET /v1/console/users/:id': openUser,
  'GET /v1/console/users/:id/devices': openUser,
  'GET /v1/console/referrals/network/:id': async (page) => {
    await row(page, /./).getByRole('link').first().click();
    await expect(page.getByText(/^Network of /)).toBeVisible();
  },
};

/** Opens the user of actions.json from the user list, on the Devices tab. */
async function openUser(page: Page): Promise<void> {
  await row(page, 'victor.shaw@example.com').getByRole('link').first().click();
  await expect(page.getByRole('tab', { name: 'Devices' })).toBeVisible();
}

async function openVersions(page: Page, path: string): Promise<void> {
  await row(page, path).getByRole('button', { name: 'Versions' }).click();
  await expect(overlay(page, path).locator('table.lw-console-table tbody tr').first()).toBeVisible();
}

/** Opens the sheet of the requested partner bot that actions.json names. */
async function openBot(page: Page): Promise<Locator> {
  await row(page, 'night_shift_2_bot').locator('td').first().click();
  const sheet = page.getByRole('dialog', { name: 'Night Shift' });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Opens the first job in `state` and presses `label` in its actions. */
async function jobAction(page: Page, state: string, label: string): Promise<void> {
  await filterSelect(page, 'State', state);
  await row(page, state).locator('td').first().click();
  await page.getByRole('button', { name: label, exact: true }).click();
  await confirm(page);
}

test.beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'lw-parity-'));
  site = await servePagesSite(scratch, SITE);
});

test.afterAll(async () => {
  await new Promise((done) => (site === undefined ? done(undefined) : site.server.close(done)));
  await rm(scratch, { recursive: true, force: true });
});

test.describe('the built Admin example at 1440x900', () => {
  test.use({ viewport: DESKTOP });
  test.beforeAll(() => publish('admin'));

  test('shows at most 14 top nav entries, each with its own icon, with no sidebar scroll', async ({ page }) => {
    await openAdmin(page, '/');
    const nav = page.locator('nav.lw-console-nav');
    const icons = await nav
      .locator(':scope > section > ul > li > :is(a, button)')
      .evaluateAll((lines) => lines.map((line) => `${line.querySelector('svg[data-icon]')?.getAttribute('data-icon') ?? 'none'} ${line.querySelector('.lw-console-nav-label')?.textContent?.trim() ?? ''}`));
    expect.soft(icons.length, icons.join('\n')).toBeLessThanOrEqual(MAX_TOP_ENTRIES);
    const byIcon = new Map<string, string[]>();
    for (const line of icons) byIcon.set(line.split(' ')[0] as string, [...(byIcon.get(line.split(' ')[0] as string) ?? []), line]);
    expect.soft([...byIcon.values()].filter((lines) => lines.length > 1)).toEqual([]);
    const scrolls = await page.locator('aside.lw-console-sidebar, nav.lw-console-nav').evaluateAll((els) => els.filter((el) => el.scrollHeight > el.clientHeight).map((el) => el.className));
    expect(scrolls).toEqual([]);
  });

  for (const route of ADMIN_ROUTES) {
    test(`opens ${route} with its data, one title and no raw control`, async ({ page }) => {
      const problems = watch(page);
      await openAdmin(page, route);
      await expect(page.getByTestId('console-crash')).toHaveCount(0);
      const faults = [...(await layoutFaults(page)), ...(route.startsWith('/ui-elements/') ? [] : await adminFaults(page))];
      expect({ faults, problems }).toEqual({ faults: [], problems: [] });
    });
  }

  for (const action of ACTIONS) {
    const key = `${action.method} ${action.path}`;
    test(`presses ${action.label} on ${action.page} (${key}) with no failed request`, async ({ page }) => {
      const press = PRESSES[key];
      expect(press, `actions.json names ${key}, which this test cannot press`).toBeDefined();
      const problems = watch(page);
      await openAdmin(page, action.page);
      await (press as Press)(page);
      await page.waitForLoadState('networkidle');
      await expect(page.getByTestId('console-crash')).toHaveCount(0);
      expect({ toasts: await page.getByText(WRITE_FAILED).allTextContents(), problems }).toEqual({ toasts: [], problems: [] });
    });
  }
});

test.describe('the built Client example at 390x844', () => {
  test.use({ viewport: PHONE });
  test.beforeAll(() => publish('client'));

  for (const platform of entryOf('client').platforms ?? []) {
    for (const route of CLIENT_ROUTES) {
      test(`opens ${route} on ${platform} with no failed request and no raw control`, async ({ page }) => {
        const problems = watch(page);
        await page.goto(`${origin()}${entryOf('client').base}${route.replace(/^\//, '')}?platform=${platform}`);
        await expect(page.locator(`html[data-lw-platform="${platform}"]`)).toBeAttached();
        await page.waitForLoadState('networkidle');
        await expect(page.getByText(/^This screen (did not load|does not exist)$/)).toHaveCount(0);
        expect({ faults: await layoutFaults(page), problems }).toEqual({ faults: [], problems: [] });
      });
    }
  }
});
