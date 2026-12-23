// The keys, the touch targets and the layout of the client controls of both kits in Chromium.
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { type KitFrames, type KitName, serveKitFrames } from '../support/kit-frames.mts';

const KITS: readonly KitName[] = ['react', 'solid'];

test.use({ viewport: { width: 390, height: 700 } });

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

const heightOf = (el: Locator): Promise<number> => el.evaluate((node) => node.getBoundingClientRect().height);
const toRtl = (page: Page): Promise<void> => page.evaluate(() => void (document.documentElement.dir = 'rtl'));

/** True when a press `dy` px above the middle of `el` still reaches it. */
const takesPress = (el: Locator, dy: number): Promise<boolean> =>
  el.evaluate((node, offset) => {
    const box = node.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2 - offset);
    return hit !== null && node.contains(hit);
  }, dy);

for (const kit of KITS) {
  test(`moves the choice of the ${kit} option rows with the arrow keys`, async ({ page }) => {
    await open(page, kit, 'option-row');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('radio', { name: 'English' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('radio', { name: 'Deutsch' })).toBeChecked();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(page.getByRole('radio', { name: 'Español' })).toBeChecked();
  });

  test(`moves the ${kit} slider with the keys, and draws its fill to the thumb in both reading directions`, async ({ page }) => {
    await open(page, kit, 'slider', { value: 25 });
    const slider = page.getByRole('slider', { name: 'Volume' });
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuetext', '26%');
    await page.keyboard.press('Home');
    await expect(slider).toHaveValue('0');
    await page.keyboard.press('End');
    await expect(slider).toHaveValue('100');
    await open(page, kit, 'slider', { value: 25 });
    const side = (): Promise<string> =>
      page.locator('.lw-slider__fill').evaluate((fill) => {
        const box = fill.getBoundingClientRect();
        const rail = (fill.parentElement as HTMLElement).getBoundingClientRect();
        return Math.abs(box.left - rail.left) < 1 ? 'left' : 'right';
      });
    expect(await side()).toBe('left');
    await toRtl(page);
    expect(await side()).toBe('right');
  });

  test(`clears the ${kit} search and keeps the focus in it`, async ({ page }) => {
    await open(page, kit, 'input', { type: 'search', label: 'Search', icon: 'search' });
    const field = page.getByRole('searchbox', { name: 'Search' });
    await field.fill('tea');
    await page.getByRole('button', { name: 'Clear' }).click();
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
    await expect(page.getByRole('button', { name: 'Clear' })).toHaveCount(0);
  });

  test(`grows the ${kit} text area to its most lines and back`, async ({ page }) => {
    await open(page, kit, 'textarea', { rows: 1, autoGrow: true, maxRows: 3 });
    const field = page.getByRole('textbox');
    const heights = [await heightOf(field)];
    for (const text of ['a\nb', 'a\nb\nc', 'a\nb\nc\nd\ne', 'a']) {
      await field.fill(text);
      heights.push(await heightOf(field));
    }
    const [one = 0, two = 0, three = 0, more, back] = heights;
    expect([two > one, three > two, more, back]).toEqual([true, true, three, one]);
  });

  test(`keeps the order of the ${kit} countdown figures in a right-to-left page`, async ({ page }) => {
    await open(page, kit, 'countdown', { locale: 'ar' });
    await toRtl(page);
    const lefts = await page.locator('.lw-countdown__box').evaluateAll((boxes) => boxes.map((box) => box.getBoundingClientRect().left));
    expect(lefts).toEqual([...lefts].sort((a, b) => a - b));
    expect(lefts).toHaveLength(4);
  });

  test(`turns the chevron of the ${kit} rows in a right-to-left page`, async ({ page }) => {
    for (const [story, props, selector] of [
      ['option-row', { kind: 'open' }, '.lw-option-row__mark--chevron'],
      ['list-row', {}, '.lw-list-row__chevron'],
    ] as const) {
      await open(page, kit, story, props);
      await expect(page.locator(selector)).toHaveCSS('transform', 'none');
      await toRtl(page);
      await expect(page.locator(selector)).toHaveCSS('transform', 'matrix(-1, 0, 0, 1, 0, 0)');
    }
  });

  test(`shrinks the ${kit} fitted text before it wraps`, async ({ page }) => {
    await open(page, kit, 'fit-text', { width: 250 });
    const line = page.locator('.lw-fit-text');
    const size = await line.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect([size < 24, size >= 19.2, await line.evaluate((el) => el.scrollWidth <= el.clientWidth)]).toEqual([true, true, true]);
    await expect(line).toHaveCSS('white-space', 'nowrap');
    await open(page, kit, 'fit-text', { width: 160 });
    await expect(line).toHaveCSS('white-space', 'normal');
  });
}

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const kit of KITS) {
    test(`gives each ${kit} control a press area of 44 px`, async ({ page }) => {
      await open(page, kit, 'chip', { size: 'sm' });
      const chip = page.getByRole('button', { name: 'Vegetarian' });
      expect([await heightOf(chip), await takesPress(chip, 21), await takesPress(chip, 24)]).toEqual([24, true, false]);
      await open(page, kit, 'toggle-group', { look: 'segmented' });
      expect(await takesPress(page.getByRole('button', { name: 'Week' }), 21)).toBe(true);
      await open(page, kit, 'input', { type: 'search', label: 'Search' });
      await page.getByRole('searchbox').fill('tea');
      expect(await takesPress(page.getByRole('button', { name: 'Clear' }), 17)).toBe(true);
      for (const [story, selector] of [
        ['option-row', '.lw-option-row'],
        ['choice-tile', '.lw-choice-tile'],
        ['slider', '.lw-slider__field'],
        ['picker-field', '.lw-picker-field'],
        ['accordion', '.lw-accordion__trigger'],
        ['list-row', '.lw-list-row__main'],
      ] as const) {
        await open(page, kit, story);
        const el = page.locator(selector).first();
        expect([story, (await heightOf(el)) >= 44 || (await takesPress(el, 21))]).toEqual([story, true]);
      }
    });
  }
});
