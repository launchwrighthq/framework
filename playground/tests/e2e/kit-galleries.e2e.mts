// The static Kit frames of both kits in Chromium. `lw lab kit build` writes each kit under its docs
// base into a scratch folder, a static server serves that folder, and each group gallery must show
// no text squashed to one letter per line, no element past its tile, no raw browser control and
// no console error.
import { createServer, type Server } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from '@launchwrighthq/testing/playwright/test';
import { lw } from '../support/playground.mts';

const KITS = ['react', 'solid'] as const;
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png' };

/** The base of a kit, as the docs site serves it. */
const baseOf = (kit: string): string => `/framework/kit/${kit}/`;

/** A static file server of `dir` on a loopback port: a folder path gives its index.html. */
function serveStatic(dir: string): Promise<{ origin: string; server: Server }> {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://kit.invalid').pathname);
    const file = normalize(join(dir, path.endsWith('/') ? `${path}index.html` : path));
    if (!file.startsWith(dir)) {
      res.statusCode = 403;
      res.end();
      return;
    }
    readFile(file).then(
      (body) => {
        res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
        res.end(body);
      },
      () => {
        res.statusCode = 404;
        res.end(`no file ${path}`);
      },
    );
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server })));
}

// The browser code is text, not a function: the TypeScript loader adds a helper call to a named
// function, and the page does not have that helper. A text of 4 or more letters with at least 3
// lines and half as many lines as letters is squashed. An element past its tile has no clipping
// box between it and the tile stage; a fixed overlay and a box of 1 pixel or less are left out.
const FINDINGS = `(() => {
  const out = [];
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const clips = (el) => getComputedStyle(el).overflowX !== 'visible';
  for (const tile of document.querySelectorAll('.lw-kit-tile')) {
    const caption = tile.querySelector('.lw-kit-tile__caption')?.textContent ?? '?';
    const stage = tile.querySelector('.lw-kit-tile__stage');
    const box = stage.getBoundingClientRect();
    const walker = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const letters = node.textContent.replace(/\\s/g, '').length;
      if (letters < 4 || !shown(node.parentElement)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const lines = new Set(Array.from(range.getClientRects()).filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
      if (lines >= 3 && lines * 2 >= letters) out.push(caption + ': "' + node.textContent.trim().slice(0, 30) + '" wraps one letter per line (' + lines + ' lines)');
    }
    const past = [];
    for (const el of stage.querySelectorAll('*')) {
      if (!shown(el) || past.some((p) => p.contains(el)) || el.closest('[data-fixed-overlay]')) continue;
      const style = getComputedStyle(el);
      if (style.position === 'fixed') {
        el.setAttribute('data-fixed-overlay', '');
        continue;
      }
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      let clipped = false;
      for (let up = el.parentElement; up !== null && up !== stage; up = up.parentElement) if (clips(up)) clipped = true;
      if (clipped) continue;
      if (r.left < box.left - 1 || r.right > box.right + 1) {
        past.push(el);
        out.push(caption + ': <' + el.tagName.toLowerCase() + ' class="' + el.className + '"> runs past its tile (' + Math.round(r.left - box.left) + ' to ' + Math.round(r.right - box.left) + ' of ' + Math.round(box.width) + ' px)');
      }
    }
    for (const el of stage.querySelectorAll('button, input, select, textarea')) {
      if (el.type === 'hidden' || Array.from(el.classList).some((c) => c.startsWith('lw-'))) continue;
      out.push(caption + ': a raw <' + el.tagName.toLowerCase() + '> with no lw- class');
    }
  }
  return out;
})()`;

/** Keeps the stories of the catalogue message that the frame posts to its own window. */
const CATALOGUE = `window.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'catalogue') window.kitStories = event.data.stories;
});`;

/** Keeps each height that the frame posts to its own window. */
const HEIGHTS = `window.kitHeights = [];
window.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'height') window.kitHeights.push(event.data.px);
});`;

interface CatalogueStory {
  id: string;
  group: string;
  presets: Record<string, unknown>;
}

/** The stories of the kit, from the catalogue message of a frame with no query. */
async function storiesOf(page: Page, origin: string, kit: string): Promise<CatalogueStory[]> {
  await page.addInitScript(CATALOGUE);
  await page.goto(`${origin}${baseOf(kit)}~kit/index.html`);
  return (await (await page.waitForFunction('window.kitStories')).jsonValue()) as CatalogueStory[];
}

let scratch = '';
let site: { origin: string; server: Server } | undefined;

test.beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'lw-kit-galleries-'));
  site = await serveStatic(scratch);
});

test.afterAll(async () => {
  await new Promise((resolve) => (site === undefined ? resolve(undefined) : site.server.close(resolve)));
  await rm(scratch, { recursive: true, force: true });
});

for (const kit of KITS) {
  test.describe(`the ${kit} kit`, () => {
    test.beforeAll(() => {
      const run = lw(['lab', 'kit', 'build', '--kit', kit, '--base', baseOf(kit), '--out', join(scratch, 'framework', 'kit', kit)]);
      expect(run.status, run.stdout + run.stderr).toBe(0);
    });

    test(`renders every ${kit} group gallery with no squashed text, overflow, raw control or console error`, async ({ page }) => {
      const origin = (site as { origin: string }).origin;
      const errors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(`${page.url()}: ${message.text()}`);
      });
      page.on('pageerror', (error) => void errors.push(`${page.url()}: ${error.message}`));
      page.on('requestfailed', (request) => void errors.push(`${request.url()} failed`));
      const groups = [...new Set((await storiesOf(page, origin, kit)).map((s) => s.group))];
      expect(groups.length).toBeGreaterThanOrEqual(6);
      const findings: string[] = [];
      for (const group of groups) {
        await page.goto(`${origin}${baseOf(kit)}~kit/index.html?gallery=group:${encodeURIComponent(group)}&theme=light`);
        await expect(page.locator('html[data-lab-ready="true"], html[data-lab-error]')).toBeAttached();
        const error = await page.locator('html').getAttribute('data-lab-error');
        if (error !== null) findings.push(`${group}: the gallery failed: ${error}`);
        await page.evaluate('document.fonts.ready.then(() => undefined)');
        findings.push(...((await page.evaluate(FINDINGS)) as string[]).map((f) => `${group} / ${f}`));
      }
      expect([...findings, ...errors]).toEqual([]);
    });

    test(`renders one ${kit} story at a preset in the dark theme from the URL alone`, async ({ page }) => {
      const origin = (site as { origin: string }).origin;
      const button = (await storiesOf(page, origin, kit)).find((s) => s.id === 'button');
      const preset = Object.keys(button?.presets ?? {})[0] as string;
      await page.goto(`${origin}${baseOf(kit)}~kit/index.html?story=button&preset=${preset}&theme=dark`);
      await expect(page.locator('html[data-theme="dark"][data-kit-mode="single"][data-lab-ready="true"]')).toBeAttached();
      await expect(page.locator('#lab-cell button.lw-button')).toBeVisible();
    });

    test(`posts the ${kit} stage height of one story for a docs iframe`, async ({ page }) => {
      // The body fills the viewport, so a page height would never shrink an iframe; the stage height does.
      const origin = (site as { origin: string }).origin;
      await page.addInitScript(HEIGHTS);
      await page.goto(`${origin}${baseOf(kit)}~kit/index.html?story=button&theme=light`);
      await expect(page.locator('html[data-kit-mode="single"][data-lab-ready="true"]')).toBeAttached();
      const posted = (await (await page.waitForFunction('window.kitHeights.at(-1)')).jsonValue()) as number;
      const stage = await page.evaluate(
        "(() => { const body = getComputedStyle(document.body); return document.getElementById('lab-cell').getBoundingClientRect().height + parseFloat(body.paddingTop) + parseFloat(body.paddingBottom); })()",
      );
      expect([posted, posted < (page.viewportSize()?.height ?? 0)]).toEqual([Math.ceil(stage as number), true]);
    });
  });
}
