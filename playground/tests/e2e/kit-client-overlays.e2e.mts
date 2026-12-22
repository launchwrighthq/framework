// The drags that close a sheet and a full screen layer, and the context menu, of both kits in Chromium with touch.
import type { CDPSession, Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { type KitFrames, type KitName, serveKitFrames } from '../support/kit-frames.mts';

const KITS: readonly KitName[] = ['react', 'solid'];
const VIEW = { width: 390, height: 844 };

test.use({ viewport: VIEW, hasTouch: true, isMobile: true });

let frames: KitFrames | undefined;

test.beforeAll(async () => {
  frames = await serveKitFrames(KITS);
});

test.afterAll(async () => {
  await frames?.stop();
});

async function open(page: Page, kit: KitName, story: string, props: Record<string, unknown>): Promise<CDPSession> {
  await page.goto((frames as KitFrames).storyUrl(kit, story, props));
  await expect(page.locator('html[data-lab-ready="true"]')).toBeAttached();
  return page.context().newCDPSession(page);
}

type Point = readonly [x: number, y: number];

const touch = (cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', at?: Point): Promise<unknown> =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at === undefined ? [] : [{ x: at[0], y: at[1] }] });

/** Drags one finger from a point to another in 12 moves. */
async function swipe(cdp: CDPSession, from: Point, to: Point): Promise<void> {
  await touch(cdp, 'touchStart', from);
  for (let at = 1; at <= 12; at += 1) await touch(cdp, 'touchMove', [from[0] + ((to[0] - from[0]) * at) / 12, from[1] + ((to[1] - from[1]) * at) / 12]);
  await touch(cdp, 'touchEnd');
}

/** Waits for the entrance of `selector` to end, so a drag starts on a panel at rest. */
async function atRest(page: Page, selector: string): Promise<{ x: number; y: number; width: number; height: number }> {
  const panel = page.locator(selector);
  await panel.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.finished));
  });
  const box = await panel.boundingBox();
  if (box === null) throw new Error(`${selector} has no box`);
  return box;
}

for (const kit of KITS) {
  test(`throws the ${kit} bottom sheet off the screen with a finger`, async ({ page }) => {
    const cdp = await open(page, kit, 'sheet', { open: true, side: 'bottom', drag: true });
    const box = await atRest(page, '.lw-sheet');
    expect(Math.round(box.y + box.height)).toBe(VIEW.height);
    await swipe(cdp, [195, box.y + 40], [195, box.y + 40 + box.height * 0.7]);
    await expect(page.locator('.lw-sheet')).toHaveCount(0);
  });

  test(`takes the ${kit} bottom sheet home after a short drag`, async ({ page }) => {
    const cdp = await open(page, kit, 'sheet', { open: true, side: 'bottom', drag: true });
    const box = await atRest(page, '.lw-sheet');
    await touch(cdp, 'touchStart', [195, box.y + 40]);
    for (const way of [12, 20, 30, 30]) await touch(cdp, 'touchMove', [195, box.y + 40 + way]);
    await expect.poll(async () => ((await page.locator('.lw-sheet').boundingBox())?.y ?? 0) > box.y).toBe(true);
    await touch(cdp, 'touchEnd');
    await expect.poll(async () => Math.round((await page.locator('.lw-sheet').boundingBox())?.y ?? 0)).toBe(Math.round(box.y));
  });

  test(`scrolls the body of a long ${kit} sheet with the finger and keeps the sheet`, async ({ page }) => {
    const cdp = await open(page, kit, 'sheet', { open: true, side: 'bottom', drag: true, fields: 16 });
    await atRest(page, '.lw-sheet');
    const body = page.locator('.lw-sheet__body');
    await body.evaluate((el) => el.scrollTo({ top: 300, behavior: 'instant' }));
    await swipe(cdp, [20 + 180, 500], [20 + 180, 620]);
    await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeLessThan(300);
    await expect(page.locator('.lw-sheet')).toHaveCount(1);
  });

  test(`closes the ${kit} full screen layer with the back swipe of each reading direction`, async ({ page }) => {
    let cdp = await open(page, kit, 'full-screen', { open: true, drag: true });
    await atRest(page, '.lw-full-screen');
    await swipe(cdp, [6, 400], [300, 400]);
    await expect(page.locator('.lw-full-screen')).toHaveCount(0);
    cdp = await open(page, kit, 'full-screen', { open: true, drag: true });
    await page.evaluate(() => void (document.documentElement.dir = 'rtl'));
    await atRest(page, '.lw-full-screen');
    await swipe(cdp, [VIEW.width - 6, 400], [90, 400]);
    await expect(page.locator('.lw-full-screen')).toHaveCount(0);
  });

  test(`opens the ${kit} context menu at a long press and keeps it after the finger lifts`, async ({ page }) => {
    const cdp = await open(page, kit, 'menu', { context: true });
    const area = await page.locator('.lw-menu__area').boundingBox();
    if (area === null) throw new Error('the area has no box');
    const at: Point = [area.x + 30, area.y + 20];
    const list = page.getByRole('menu').first();
    await touch(cdp, 'touchStart', at);
    await expect(list).toBeVisible();
    await touch(cdp, 'touchEnd');
    await expect(list).toBeVisible();
    const box = await list.boundingBox();
    expect(Math.abs((box?.x ?? 0) - at[0])).toBeLessThanOrEqual(1);
  });

  test(`shows the ${kit} sheet with no motion under reduced motion`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, kit, 'sheet', { open: true, side: 'bottom', drag: true });
    await expect(page.locator('.lw-sheet')).toHaveCSS('animation-name', 'none');
    // The CSS minifier writes 0ms as 0s.
    expect(await page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lw-motion')))).toBe(0);
    await page.locator('.lw-sheet__close').click();
    await expect(page.locator('.lw-sheet')).toHaveCount(0);
  });
}
