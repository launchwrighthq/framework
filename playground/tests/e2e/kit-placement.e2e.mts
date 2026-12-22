// The place of the floating panels of both kits in Chromium: the menu, its sub-menu, the popover and
// the tooltips. Each story moves into a small box with `overflow: hidden` at an edge of the
// viewport, and each open panel must show whole, on top, and 8 px from every edge.
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { type KitFrames, type KitName, serveKitFrames } from '../support/kit-frames.mts';

const KITS: readonly KitName[] = ['react', 'solid'];
const VIEW = { width: 900, height: 700 };
const MARGIN = 8;

/** Where the clipped box stands: the CSS of its corner or edge. */
const EDGES: Record<string, Record<string, string>> = {
  'top left': { top: '0', left: '0' },
  'top right': { top: '0', right: '0' },
  'bottom left': { bottom: '0', left: '0' },
  'bottom right': { bottom: '0', right: '0' },
};

test.use({ viewport: VIEW });

let frames: KitFrames | undefined;

test.beforeAll(async () => {
  frames = await serveKitFrames(KITS);
});

test.afterAll(async () => {
  await frames?.stop();
});

/** Opens one story and clips it in a box that is as large as its trigger. */
async function openClipped(page: Page, kit: KitName, story: string, edge: Record<string, string>, props: Record<string, unknown> = {}): Promise<Locator> {
  await page.goto((frames as KitFrames).storyUrl(kit, story, props));
  await expect(page.locator('html[data-lab-ready="true"]')).toBeAttached();
  const cell = page.locator('#lab-cell');
  await cell.evaluate((el, at) => Object.assign((el as HTMLElement).style, { position: 'fixed', width: 'max-content', overflow: 'hidden', ...at }), edge);
  return cell;
}

/** Fails unless the panel is whole inside the viewport margin and nothing covers or clips its corners. */
async function expectWhole(panel: Locator): Promise<void> {
  await expect(panel).toBeVisible();
  // The place comes after the panel shows, so the check runs until the box stands.
  await expect(async () => {
    const box = await panel.boundingBox();
    expect(box).not.toBeNull();
    const { x, y, width, height } = box as { x: number; y: number; width: number; height: number };
    expect(Math.min(width, height)).toBeGreaterThan(16);
    expect(Math.min(x, y)).toBeGreaterThanOrEqual(MARGIN);
    expect(x + width).toBeLessThanOrEqual(VIEW.width - MARGIN);
    expect(y + height).toBeLessThanOrEqual(VIEW.height - MARGIN);
  }).toPass();
  const covered = await panel.evaluate((el) => {
    // A tooltip lets the pointer through, which also hides it from the hit test.
    const before = (el as HTMLElement).style.pointerEvents;
    (el as HTMLElement).style.pointerEvents = 'auto';
    const r = el.getBoundingClientRect();
    const inset = 6;
    const corners = [
      [r.left + inset, r.top + inset],
      [r.right - inset, r.top + inset],
      [r.left + inset, r.bottom - inset],
      [r.right - inset, r.bottom - inset],
    ] as const;
    const out = corners.filter(([x, y]) => !el.contains(document.elementFromPoint(x, y)));
    (el as HTMLElement).style.pointerEvents = before;
    return out;
  });
  expect(covered).toEqual([]);
}

for (const kit of KITS) {
  for (const [name, edge] of Object.entries(EDGES)) {
    test(`shows the ${kit} menu and its sub-menu whole from a clipped box at the ${name}`, async ({ page }) => {
      const cell = await openClipped(page, kit, 'menu', edge);
      await cell.getByRole('button', { name: 'Actions' }).click();
      const menu = page.getByRole('menu', { name: 'Actions' });
      await expectWhole(menu);
      await menu.getByRole('menuitem', { name: 'Assign to' }).press('ArrowRight');
      const sub = page.getByRole('menu', { name: 'Assign to' });
      await expectWhole(sub);
      await expect(sub.getByRole('menuitemradio', { name: 'Dana Novak' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(sub).toHaveCount(0);
      await expect(menu).toBeVisible();
    });

    test(`shows the ${kit} popover whole from a clipped box at the ${name}`, async ({ page }) => {
      const cell = await openClipped(page, kit, 'popover', edge);
      await cell.getByRole('button', { name: 'Filters' }).click();
      await expectWhole(page.getByRole('dialog', { name: 'Filters' }));
    });

    test(`shows the ${kit} tooltips whole from a clipped box at the ${name}`, async ({ page }) => {
      for (const side of ['top', 'right', 'bottom', 'left']) {
        for (const [story, trigger] of [
          ['tooltip', '.lw-button'],
          ['info-tooltip', '.lw-info-tooltip'],
          ['overflow-text', '.lw-overflow-text'],
        ] as const) {
          const cell = await openClipped(page, kit, story, edge, { side });
          await cell.locator(trigger).hover();
          await expectWhole(page.getByRole('tooltip'));
          await page.keyboard.press('Escape');
          await expect(page.getByRole('tooltip')).toBeHidden();
        }
      }
    });
  }

  test(`puts the ${kit} tooltip on each side of a trigger with room`, async ({ page }) => {
    const middle = { top: '300px', left: '400px' };
    for (const [side, taken] of [
      ['top', 'above'],
      ['right', 'right'],
      ['bottom', 'below'],
      ['left', 'left'],
    ] as const) {
      const cell = await openClipped(page, kit, 'tooltip', middle, { side });
      await cell.locator('.lw-button').focus();
      await expect(page.getByRole('tooltip')).toHaveAttribute('data-side', taken);
      await expectWhole(page.getByRole('tooltip'));
    }
  });

  test(`shows the ${kit} menu above a modal dialog that holds it`, async ({ page }) => {
    await openClipped(page, kit, 'menu', { position: 'static' });
    // The classes of the kit dialog give the scrim and the panel their real layer.
    await page.evaluate(() => {
      const scrim = document.createElement('div');
      scrim.className = 'lw-dialog__backdrop';
      const dialog = document.createElement('div');
      dialog.className = 'lw-dialog';
      dialog.append(document.getElementById('lab-cell') as HTMLElement);
      scrim.append(dialog);
      document.body.append(scrim);
    });
    await page.getByRole('button', { name: 'Actions' }).click();
    await expectWhole(page.getByRole('menu', { name: 'Actions' }));
  });
}

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true });

  for (const kit of KITS) {
    test(`opens the ${kit} info tooltip on a tap and closes it on the next one`, async ({ page }) => {
      const cell = await openClipped(page, kit, 'info-tooltip', { top: '0', right: '0' });
      const button = cell.getByRole('button');
      const tip = page.getByRole('tooltip');
      await button.tap();
      await expectWhole(tip);
      await button.tap();
      await expect(tip).toBeHidden();
      await button.tap();
      await expect(tip).toBeVisible();
      await page.touchscreen.tap(VIEW.width / 2, VIEW.height / 2);
      await expect(tip).toBeHidden();
    });
  }
});
