// The playground dashboard: the range of one widget, on two real widgets that each declare ranges
// (`audit.recent` of the console module and `notes.shared-users` of `apps/console`), and the kit
// placeholder of each widget while the dashboard answers wait.
import type { Page, Request } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { holdRequests, preferenceSaved, signInOperator } from '../support/e2e-console.mts';

const ACQUISITION = '/v1/console/audience/acquisition';
const AUDIT = '/v1/console/audit';
const LAYOUT = /^\/v1\/console\/preferences\/dashboard\.layout$/;
/** Every console read of the dashboard except the operator and the saved preferences. */
const DASHBOARD_READS = /^\/v1\/console\/(?!me$|preferences\/)/;
/** The widget that shows the operator from `/me`: it reads nothing of its own. */
const OPERATOR_WIDGET = 'console.operator';

const pathOf = (r: Request): string => new URL(r.url()).pathname;
const rangeOf = (r: Request): string | null => new URL(r.url()).searchParams.get('range');
/** The range that the New users widget of the console module always reads, on the same endpoint. */
const FIXED_RANGE = '30d';
/** A read of the shared notes widget after its range left the default. */
const sharesRead = (r: Request): boolean => pathOf(r) === ACQUISITION && rangeOf(r) !== FIXED_RANGE;

/** The `data-widget` key of each widget on the board. */
async function widgetKeys(page: Page): Promise<string[]> {
  return page.locator('[data-widget]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-widget') ?? ''));
}

/** Fails when the page body shows loading text or a spinner. */
async function expectNoLoadingText(page: Page): Promise<void> {
  const body = page.locator('main.lw-console-page');
  expect(await body.innerText()).not.toContain('Loading');
  await expect(body.locator('.lw-spinner')).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  await signInOperator(page);
});

test('mounts the console parts of the audit module on the board and in the sidebar', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-widget="audit.recent"]')).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Console navigation' });
  await nav.getByRole('link', { name: 'Operations', exact: true }).click();
  // The audit log is a tab of the Operations entry, under the page title.
  await page.getByRole('navigation', { name: 'Operations' }).getByRole('link', { name: 'Audit log', exact: true }).click();
  await expect(page).toHaveURL(/\/audit$/);
});

test('keeps the range of one widget in its request and across a reload', async ({ page }) => {
  const auditReads: Request[] = [];
  page.on('request', (r) => {
    if (pathOf(r) === AUDIT) auditReads.push(r);
  });
  const firstShares = page.waitForRequest((r) => pathOf(r) === ACQUISITION);
  const firstAudit = page.waitForRequest((r) => pathOf(r) === AUDIT);
  await page.goto('/');
  expect(rangeOf(await firstShares)).toBe('30d');
  // The range `all` of the audit widget sends no `from`.
  expect(new URL((await firstAudit).url()).searchParams.has('from')).toBe(false);
  const shares = page.locator('[data-widget="notes.shared-users"]');
  const audit = page.locator('[data-widget="audit.recent"]');
  await expect(shares.locator('.lw-console-stat')).toBeVisible();
  await expect(audit.locator('.lw-console-widget-body ul')).toBeAttached();
  const auditReadsBefore = auditReads.length;

  const picked = page.waitForRequest(sharesRead);
  const saved = preferenceSaved(page, 'dashboard.layout');
  await shares.getByLabel('Users from shared notes: Range').selectOption('7d');
  expect(rangeOf(await picked)).toBe('7d');
  await saved;
  await expect(shares.locator('.lw-console-stat')).toBeVisible();
  expect(auditReads.length).toBe(auditReadsBefore);
  await expect(audit.getByLabel('Recent changes: Range')).toHaveValue('all');

  const reloaded = page.waitForRequest(sharesRead);
  const auditReloaded = page.waitForRequest((r) => pathOf(r) === AUDIT);
  await page.reload();
  expect(rangeOf(await reloaded)).toBe('7d');
  expect(new URL((await auditReloaded).url()).searchParams.has('from')).toBe(false);
  await expect(shares.getByLabel('Users from shared notes: Range')).toHaveValue('7d');
});

test('draws the placeholder of each widget while every dashboard answer waits', async ({ page }) => {
  const layout = await holdRequests(page, LAYOUT);
  const reads = await holdRequests(page, DASHBOARD_READS);
  await page.goto('/');
  await expect(page.locator('[data-widget="notes.shared-users"]')).toBeVisible();
  await expect(page.locator('[data-widget="audit.recent"]')).toBeVisible();
  const keys = await widgetKeys(page);

  // The saved layout waits: each frame draws the placeholder of its widget.
  for (const key of keys) await expect(page.locator(`[data-widget="${key}"] .lw-console-widget-body > [aria-busy="true"]`)).toBeVisible();
  await expectNoLoadingText(page);

  // The layout is in, the reads wait: each widget body draws its own placeholder.
  await layout.release();
  // The operator widget draws its figures once the frames take the layout.
  await expect(page.locator(`[data-widget="${OPERATOR_WIDGET}"] dl`)).toBeVisible();
  for (const key of keys.filter((k) => k !== OPERATOR_WIDGET)) {
    await expect(page.locator(`[data-widget="${key}"] .lw-console-widget-body [aria-busy="true"]`)).toBeVisible();
  }
  await expectNoLoadingText(page);
  const held = reads.requests().map(pathOf);
  expect(held).toEqual(expect.arrayContaining([ACQUISITION, AUDIT]));
  await reads.release();
});
