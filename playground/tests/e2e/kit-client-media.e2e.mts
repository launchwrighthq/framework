// The scroll, the mouse drag and the snap of the client components of both kits in Chromium.
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { type KitFrames, type KitName, serveKitFrames } from '../support/kit-frames.mts';

const KITS: readonly KitName[] = ['react', 'solid'];

test.use({ viewport: { width: 900, height: 700 } });

let frames: KitFrames | undefined;

test.beforeAll(async () => {
  frames = await serveKitFrames(KITS);
});

test.afterAll(async () => {
  await frames?.stop();
});

async function open(page: Page, kit: KitName, story: string, props: Record<string, unknown> = {}): Promise<void> {
  await page.goto((frames as KitFrames).storyUrl(kit, story, props));
  await expect(page.locator('html[data-lab-ready="true"]')).toBeAttached();
}

/** Drags the mouse over `el` by `dx` pixels and lets it rest before the release, so no flick adds way. */
async function drag(page: Page, el: Locator, dx: number): Promise<void> {
  const box = await el.boundingBox();
  if (box === null) throw new Error('the element has no box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 12 });
  // Moves of no way bring the speed to 0.
  for (let i = 0; i < 12; i += 1) await page.mouse.move(x + dx, y + (i % 2));
  await page.mouse.up();
}

const scrollLeft = (track: Locator): Promise<number> => track.evaluate((el) => Math.round(el.scrollLeft));
const toRtl = (page: Page): Promise<void> => page.evaluate(() => void (document.documentElement.dir = 'rtl'));

for (const kit of KITS) {
  test(`drags the ${kit} carousel to the next slide and back from a short drag`, async ({ page }) => {
    await open(page, kit, 'carousel');
    const track = page.locator('.lw-carousel__track');
    const width = await track.evaluate((el) => el.clientWidth);
    await drag(page, track, -width * 0.3);
    await expect.poll(() => scrollLeft(track)).toBe(width);
    await expect(page.getByRole('button', { name: '2 of 5' })).toHaveAttribute('aria-current', 'true');
    await drag(page, track, -width * 0.1);
    await expect.poll(() => scrollLeft(track)).toBe(width);
    await drag(page, track, width * 0.3);
    await expect.poll(() => scrollLeft(track)).toBe(0);
    await expect(page.getByRole('button', { name: '1 of 5' })).toHaveAttribute('aria-current', 'true');
  });

  test(`drags the ${kit} carousel the other way in a right-to-left page`, async ({ page }) => {
    await open(page, kit, 'carousel');
    await toRtl(page);
    const track = page.locator('.lw-carousel__track');
    const width = await track.evaluate((el) => el.clientWidth);
    await drag(page, track, width * 0.3);
    await expect.poll(() => scrollLeft(track)).toBe(-width);
    await expect(page.getByRole('button', { name: '2 of 5' })).toHaveAttribute('aria-current', 'true');
    await track.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => scrollLeft(track)).toBe(0);
  });

  test(`moves the ${kit} carousel to a dot and over its end`, async ({ page }) => {
    await open(page, kit, 'carousel');
    const track = page.locator('.lw-carousel__track');
    const width = await track.evaluate((el) => el.clientWidth);
    await page.getByRole('button', { name: '4 of 5' }).click();
    await expect.poll(() => scrollLeft(track)).toBe(width * 3);
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByRole('button', { name: 'Next' }).click();
    await expect.poll(() => scrollLeft(track)).toBe(0);
    await expect(page.getByRole('button', { name: '1 of 5' })).toHaveAttribute('aria-current', 'true');
  });

  test(`holds the ${kit} autoplay on the keyboard focus and turns after it`, async ({ page }) => {
    await open(page, kit, 'carousel', { autoplayMs: 1500, indicator: 'bars' });
    await page.keyboard.press('Tab');
    await expect(page.locator('.lw-carousel__track')).toBeFocused();
    const fill = page.locator('.lw-page-indicator__fill');
    await expect(fill).toHaveCSS('animation-play-state', 'paused');
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await expect(fill).toHaveCSS('animation-play-state', 'running');
    await expect(page.getByRole('button', { name: '2 of 5' })).toHaveAttribute('aria-current', 'true');
  });

  test(`drags the ${kit} scroll row to a snap point and clicks no item`, async ({ page }) => {
    await open(page, kit, 'scroll-row');
    const track = page.locator('.lw-scroll-row__track');
    await expect(page.locator('.lw-scroll-row')).toHaveAttribute('data-overflow', 'end');
    await expect(page.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await drag(page, track, -300);
    // An item of 160 px with its gap of 12 px.
    await expect.poll(() => scrollLeft(track)).toBe(344);
    await expect(page.locator('.lw-scroll-row')).toHaveAttribute('data-overflow', 'both');
    expect(new URL(page.url()).hash).toBe('');
  });

  test(`pages the ${kit} scroll row by whole items in both reading directions`, async ({ page }) => {
    await open(page, kit, 'scroll-row');
    const track = page.locator('.lw-scroll-row__track');
    const next = page.getByRole('button', { name: 'Next' });
    const step = Math.floor(((await track.evaluate((el) => el.clientWidth)) - 8 + 12) / 172) * 172;
    await next.click();
    await expect.poll(() => scrollLeft(track)).toBe(step);
    await page.getByRole('button', { name: 'Previous' }).click();
    await expect.poll(() => scrollLeft(track)).toBe(0);
    await toRtl(page);
    await next.click();
    await expect.poll(() => scrollLeft(track)).toBe(-step);
  });

  test(`shows art of another shape whole over a blurred copy in the ${kit} kit`, async ({ page }) => {
    await open(page, kit, 'image', { fit: 'auto' });
    await expect(page.locator('.lw-image__art')).toHaveJSProperty('complete', true);
    await expect(page.locator('.lw-image--blur')).toHaveCount(0);
    await open(page, kit, 'image', { fit: 'auto', ratio: '1 / 2' });
    await expect(page.locator('.lw-image--blur .lw-image__wash')).toBeAttached();
  });

  test(`scrolls back to the start with the ${kit} button`, async ({ page }) => {
    await open(page, kit, 'scroll-to-top', { placement: 'fixed' });
    await page.evaluate(() => {
      document.body.style.height = '4000px';
      window.scrollTo({ top: 2000, behavior: 'instant' });
    });
    await page.getByRole('button', { name: 'Back to top' }).click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });
}
