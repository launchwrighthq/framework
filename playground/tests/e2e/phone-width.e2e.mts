// The kit tab list and the control rows of the kit and the console at phone width, in the page of
// the playground console, which loads the theme and the console style sheets. The parts go into
// the page as markup, so the test needs no product page that holds all of them.
import { expect, test } from '@launchwrighthq/testing/playwright/test';

const PHONE = { width: 390, height: 844 };
/** More parts than one row of a phone holds. */
const PARTS = 12;

test.use({ viewport: PHONE });

interface Layout {
  pageOverflow: number;
  pageRight: number;
  tabs: { rows: number; hidden: number };
  toggle: { rows: number; right: number };
  tools: { rows: number; right: number };
  scrollBoxHoldsChild: boolean;
}

function many(html: (n: number) => string): string {
  return Array.from({ length: PARTS }, (_, i) => html(i + 1)).join('');
}

const FIXTURE = `
  <div class="lw-tabs"><div class="lw-tabs__list" role="tablist">${many((n) => `<button type="button" role="tab" class="lw-tabs__tab">Section ${n}</button>`)}</div></div>
  <div><div class="lw-toggle-group" role="group">${many((n) => `<button type="button" class="lw-button lw-button--secondary lw-button--md lw-toggle-group__item">Choice ${n}</button>`)}</div></div>
  <div class="lw-console-grid-toolbar"><div class="lw-console-grid-tools">${many((n) => `<button type="button" class="lw-button lw-button--secondary lw-button--md">Tool ${n}</button>`)}</div></div>
  <div class="lw-console-scroll"><span data-far style="position: absolute; left: 2000px;">far</span></div>`;

// The browser code is text, not a function: the TypeScript loader adds a helper call to a named
// function, and the page does not have that helper.
const MEASURE = `(() => {
  const host = document.querySelector('.lw-console-page');
  const fixture = document.createElement('div');
  fixture.innerHTML = ${JSON.stringify(FIXTURE)};
  host.append(fixture);
  const one = (selector) => fixture.querySelector(selector);
  const rows = (el) => new Set(Array.from(el.children, (child) => Math.round(child.getBoundingClientRect().top))).size;
  const tabs = one('.lw-tabs__list');
  const toggle = one('.lw-toggle-group');
  const tools = one('.lw-console-grid-tools');
  return {
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    pageRight: host.getBoundingClientRect().right,
    tabs: { rows: rows(tabs), hidden: tabs.scrollWidth - tabs.clientWidth },
    toggle: { rows: rows(toggle), right: toggle.getBoundingClientRect().right },
    tools: { rows: rows(tools), right: tools.getBoundingClientRect().right },
    scrollBoxHoldsChild: one('[data-far]').offsetParent === one('.lw-console-scroll'),
  };
})()`;

test('keeps the tab list and the control rows inside a page of phone width', async ({ page }, testInfo) => {
  await page.goto('/__e2e/sign-in');
  await page.goto('/');
  await expect(page.locator('.lw-console-page')).toBeVisible();

  const layout = (await page.evaluate(MEASURE)) as Layout;
  await testInfo.attach('phone-width.png', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

  expect(layout.pageOverflow).toBe(0);
  expect(layout.tabs.rows).toBe(1);
  expect(layout.tabs.hidden).toBeGreaterThan(0);
  expect(layout.toggle.rows).toBeGreaterThan(1);
  expect(layout.toggle.right).toBeLessThanOrEqual(layout.pageRight);
  expect(layout.tools.rows).toBeGreaterThan(1);
  expect(layout.tools.right).toBeLessThanOrEqual(layout.pageRight);
  expect(layout.scrollBoxHoldsChild).toBe(true);
});
