// The playground dashboard: the range of one widget, on two real widgets that each declare ranges
// (`audit.recent` of the console module and `notes.shared-users` of `apps/console`), and the kit
// placeholder of each widget while the dashboard answers wait. Then the edit mode of the board by
// pointer and keyboard, each change across a reload, and the board on a phone. With
// LW_BOARD_CAPTURES set to a folder, the last tests save each state there, in light and dark.
import { join } from 'node:path';
import type { Locator, Page, Request } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { fixtureConsole, holdRequests, preferenceSaved, signInOperator } from '../support/e2e-console.mts';

const ACQUISITION = '/v1/console/audience/acquisition';
const AUDIT = '/v1/console/audit';
const CAPTURES = process.env['LW_BOARD_CAPTURES'] ?? '';
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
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
  await nav.getByRole('button', { name: 'Operations', exact: true }).click();
  // The audit log is a page of the Operations entry, a child link under it in the sidebar.
  await nav.getByRole('link', { name: 'Audit log', exact: true }).click();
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
  // The list, or the empty state when no test of this worker wrote an audit entry before.
  await expect(audit.locator('.lw-console-recent').or(audit.getByText('No changes in this range'))).toBeVisible();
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

interface Cell {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The column, row and size of a widget in tiles, as the board draws it. */
async function cellOf(page: Page, key: string): Promise<Cell> {
  const text = (await page.locator(`[data-widget="${key}"]`).getAttribute('data-cell')) ?? '';
  const [x = -1, y = -1, w = -1, h = -1] = text.split(/[ ,x]/).map(Number);
  return { x, y, w, h };
}

async function boxOf(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const found = await locator.boundingBox();
  if (found === null) throw new Error(`${locator.toString()} has no box`);
  return found;
}

/** Presses on the middle of `handle` and moves the pointer by `dx, dy`. The button stays down. */
async function pull(page: Page, handle: Locator, dx: number, dy: number): Promise<void> {
  await handle.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await boxOf(handle);
  const from = { x: x + width / 2, y: y + height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 12 });
}

/** Opens the dashboard in edit mode with every figure in, so no widget changes its height later. */
async function editBoard(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('[data-widget="notes.shared-users"] .lw-console-stat')).toBeVisible();
  await expect(page.locator('.lw-console-widget-body [aria-busy="true"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit layout' }).click();
}

const grip = (page: Page, title: string): Locator => page.getByRole('button', { name: `Move ${title}`, exact: true });
const corner = (page: Page, title: string): Locator => page.getByRole('button', { name: `Resize ${title}`, exact: true });

test.describe('the edit mode of the dashboard', () => {
  test.use({ viewport: WIDE });

  test('moves and sizes a widget by pointer and keeps both across a reload', async ({ page }) => {
    await editBoard(page);
    const key = 'console.operator';
    const before = await cellOf(page, key);
    const column = (await boxOf(page.locator('.lw-console-board-grid'))).width / 4;
    const saved = preferenceSaved(page, 'dashboard.layout');
    await pull(page, corner(page, 'Signed in'), before.x > 2 ? -column : column, 110);
    await expect(page.locator('.lw-console-board-tiles [data-tile="taken"]').first()).toBeVisible();
    await page.mouse.up();
    await expect(page.locator('.lw-console-board-tiles')).toHaveCount(0);
    await saved;
    const sized = await cellOf(page, key);
    expect(sized.h).toBeGreaterThan(before.h);

    const moved = preferenceSaved(page, 'dashboard.layout');
    await pull(page, grip(page, 'Signed in'), sized.x > 0 ? -column : column, 0);
    await expect(page.locator(`[data-widget="${key}"]`)).toHaveAttribute('data-held', 'move');
    await page.mouse.up();
    await moved;
    const after = await cellOf(page, key);
    expect(after.x).not.toBe(sized.x);
    await page.reload();
    await expect.poll(() => cellOf(page, key)).toEqual(after);
  });

  test('moves a widget by keyboard and puts it back on Escape', async ({ page }) => {
    await editBoard(page);
    const key = 'console.operator';
    const before = await cellOf(page, key);
    const arrow = before.x > 0 ? 'ArrowLeft' : 'ArrowRight';
    await grip(page, 'Signed in').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press(arrow);
    expect((await cellOf(page, key)).x).not.toBe(before.x);
    await page.keyboard.press('Escape');
    expect(await cellOf(page, key)).toEqual(before);

    const saved = preferenceSaved(page, 'dashboard.layout');
    await page.keyboard.press('Enter');
    await page.keyboard.press(arrow);
    await page.keyboard.press('Enter');
    await saved;
    await expect(grip(page, 'Signed in')).toBeFocused();
    const after = await cellOf(page, key);
    await page.reload();
    await expect.poll(() => cellOf(page, key)).toEqual(after);
  });

  test('removes a widget, puts it back with Undo, and drags it in from the drawer', async ({ page }) => {
    await editBoard(page);
    const online = page.locator('[data-widget="analytics.online"]');
    const before = await cellOf(page, 'analytics.online');
    const remove = async (): Promise<void> => {
      await online.locator('.lw-console-widget-menu .lw-menu__trigger').click();
      await page.getByRole('menuitem', { name: 'Remove' }).click();
      await expect(online).toHaveCount(0);
    };
    await remove();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(online).toBeVisible();
    expect(await cellOf(page, 'analytics.online')).toEqual(before);

    await remove();
    await page.getByRole('button', { name: 'Add a widget' }).click();
    const drawer = page.getByRole('dialog', { name: 'Add a widget' });
    await expect(drawer.getByRole('textbox', { name: 'Search widgets' })).toBeFocused();
    // The save of the removal can still wait here, so the test waits for the save that places the widget.
    const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && LAYOUT.test(new URL(r.url()).pathname) && (r.request().postData() ?? '').includes('"id":"analytics.online"'));
    await drawer.locator('[data-option="analytics.online"]').dragTo(page.locator('.lw-console-board-grid'), { targetPosition: { x: 120, y: 40 } });
    await expect(online).toBeVisible();
    expect((await saved).ok()).toBe(true);
    expect(await cellOf(page, 'analytics.online')).toMatchObject({ x: 0, y: 0 });
    await page.reload();
    await expect.poll(() => cellOf(page, 'analytics.online')).toMatchObject({ x: 0, y: 0 });
  });

  test('opens a layout of the ordered form with every shown widget, and saves it with places', async ({ page }) => {
    const old = { order: ['audit.recent', 'gone.module', 'console.operator', 'analytics.online'], hidden: ['analytics.online'], widgets: { 'audit.recent': { range: '7d' } } };
    await page.route(
      (url) => LAYOUT.test(url.pathname),
      (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { key: 'dashboard.layout', value: old } }) : route.continue()),
    );
    await editBoard(page);
    const keys = await widgetKeys(page);
    expect(keys).toEqual(expect.arrayContaining(['audit.recent', 'console.operator', 'notes.shared-users']));
    expect(keys).not.toContain('analytics.online');
    expect(await cellOf(page, 'audit.recent')).toMatchObject({ x: 0, y: 0, w: 2 });
    await expect(page.getByLabel('Recent changes: Range')).toHaveValue('7d');

    const put = page.waitForRequest((r) => r.method() === 'PUT' && LAYOUT.test(pathOf(r)));
    await corner(page, 'Recent changes').focus();
    for (const key of ['Enter', 'ArrowRight', 'Enter']) await page.keyboard.press(key);
    const { value } = (await put).postDataJSON() as { value: { items: Array<{ id: string }>; removed: string[]; widgets: unknown } };
    expect(value.items.map((i) => i.id).sort()).toEqual([...keys, 'gone.module'].sort());
    expect(value.removed).toEqual(['analytics.online']);
    expect(value.widgets).toEqual(old.widgets);
  });

  test('gives each widget the height of its content', async ({ page }) => {
    await editBoard(page);
    // Each body shows whole, inside its frame and below its head.
    const bad = await page.locator('.lw-console-widget-frame').evaluateAll((frames) =>
      frames
        .filter((frame) => {
          const [head, body] = ['.lw-section-head', '.lw-console-widget-body'].map((part) => frame.querySelector(part));
          if (!head || !body) return true;
          const { top, bottom } = body.getBoundingClientRect();
          return head.getBoundingClientRect().bottom > top + 1 || bottom > frame.getBoundingClientRect().bottom || body.scrollHeight > body.clientHeight + 1;
        })
        .map((frame) => frame.closest('[data-widget]')?.getAttribute('data-widget')),
    );
    expect(bad).toEqual([]);
  });
});

test.describe('the dashboard on a phone', () => {
  test.use({ viewport: PHONE });

  test('draws one column in the page width and sizes the height alone', async ({ page }) => {
    await editBoard(page);
    await expect(page.locator('.lw-console-board-grid')).toHaveAttribute('data-cols', '1');
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(PHONE.width);
    const before = await cellOf(page, 'console.operator');
    const saved = preferenceSaved(page, 'dashboard.layout');
    await corner(page, 'Signed in').focus();
    for (const key of ['Enter', 'ArrowDown', 'Enter']) await page.keyboard.press(key);
    await saved;
    expect((await cellOf(page, 'console.operator')).h).toBeGreaterThan(before.h);
    await page.getByRole('button', { name: 'Add a widget' }).click();
    expect((await boxOf(page.getByRole('dialog', { name: 'Add a widget' }))).width).toBeCloseTo(PHONE.width, 1);
  });
});

test('adds one widget per client after the operator picks the client', async ({ page }) => {
  await fixtureConsole(page);
  await page.goto('/e2e-board');
  await page.getByRole('button', { name: 'Edit layout' }).click();
  await page.getByRole('button', { name: 'Add a widget' }).click();
  await page.getByRole('button', { name: 'Add Revenue of a client' }).click();
  const dialog = page.getByRole('dialog', { name: 'Revenue of a client' });
  const add = dialog.getByRole('button', { name: 'Add', exact: true });
  await expect(add).toBeDisabled();
  await dialog.getByRole('combobox', { name: 'Client' }).click();
  await page.getByRole('option', { name: 'Blue Harbor Ltd' }).click();
  const saved = preferenceSaved(page, 'dashboard.layout');
  await add.click();
  await expect(page.locator('[data-widget="fixture.client#c-2"]')).toContainText('Figures of Blue Harbor Ltd');
  await saved;
  await page.reload();
  await expect(page.locator('[data-widget="fixture.client#c-2"]')).toContainText('Figures of Blue Harbor Ltd');
});

test('draws the board of another operator with no edit control', async ({ page }) => {
  await fixtureConsole(page);
  await page.goto('/e2e-board-read-only');
  await expect(page.locator('[data-widget]')).toHaveCount(3);
  await expect(page.getByText('The board of Mara Okafor')).toBeVisible();
  for (const name of ['Edit layout', 'Move To the edges', 'Resize To the edges', 'To the edges: menu']) await expect(page.getByRole('button', { name })).toHaveCount(0);
  const [frame, body] = [page.getByRole('region', { name: 'To the edges' }), page.locator('[data-widget="fixture.bleed"] .lw-console-widget-body')];
  expect((await boxOf(body)).width).toBeGreaterThanOrEqual((await boxOf(frame)).width - 2);
});

for (const scheme of ['light', 'dark'] as const) {
  for (const [name, size] of Object.entries({ wide: WIDE, phone: PHONE })) {
    test(`draws the board, its edit mode and its drawer, ${scheme} and ${name}`, async ({ page }) => {
      const shoot = async (state: string): Promise<void> => {
        if (CAPTURES !== '') await page.screenshot({ path: join(CAPTURES, `board-${state}-${scheme}-${name}.jpg`), type: 'jpeg', quality: 70, animations: 'disabled' });
      };
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(size);
      await page.goto('/');
      await expect(page.locator('[data-widget="notes.shared-users"] .lw-console-stat')).toBeVisible();
      await shoot('view');
      await editBoard(page);
      await shoot('edit');
      await pull(page, grip(page, 'Signed in'), size === WIDE ? -300 : 0, size === WIDE ? 0 : -120);
      await expect(page.locator('.lw-console-board-tiles')).toBeVisible();
      await shoot('move');
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await expect(page.locator('.lw-console-board-tiles')).toHaveCount(0);
      await page.getByRole('button', { name: 'Add a widget' }).click();
      await expect(page.getByRole('dialog', { name: 'Add a widget' })).toBeVisible();
      await shoot('drawer');
      await fixtureConsole(page);
      await page.goto('/e2e-board-read-only');
      await expect(page.locator('[data-widget]')).toHaveCount(3);
      await shoot('read-only');
      await page.goto('/e2e-board');
      await page.getByRole('button', { name: 'Edit layout' }).click();
      if (size === WIDE) {
        await page.setViewportSize({ width: 800, height: 900 });
        await expect(page.locator('.lw-console-board-grid')).toHaveAttribute('data-cols', '2');
        await shoot('two-columns');
      }
      await page.getByRole('button', { name: 'Add a widget' }).click();
      await page.getByRole('button', { name: 'Add Revenue of a client' }).click();
      await page.getByRole('combobox', { name: 'Client' }).click();
      await expect(page.getByRole('option', { name: 'Northwind Studio' })).toBeVisible();
      await shoot('entity');
    });
  }
}
