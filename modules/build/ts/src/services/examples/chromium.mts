// The recorder browser: headless Chromium of the `@playwright/test` that the project resolves, and
// the fixture file names of the `@launchwrighthq/http` that the app resolves.
import { join } from 'node:path';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { importFromProject } from './app-import.mts';
import type { ExampleEntry } from './entries.mts';
import type { FixtureNamer } from './fixtures.mts';
import type { RecorderBrowser, RecorderPage, SeenResponse } from './recorder.mts';

/** The next-page control of a list: the console grid pager, or a link with `rel="next"`. */
export const NEXT_PAGE_SELECTOR = 'button[aria-label="Next page"]:not([disabled]), a[rel="next"]';

/** The viewport of each frame, in CSS pixels. */
const VIEWPORTS: Record<ExampleEntry['frame'], { width: number; height: number }> = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
};

/** The members of Playwright that the recorder calls. */
interface PwResponse {
  url(): string;
  status(): number;
  headers(): Record<string, string>;
  text(): Promise<string>;
  request(): { method(): string };
}

interface PwPage {
  on(event: 'response', listener: (response: PwResponse) => void): void;
  goto(url: string, options: { waitUntil: 'networkidle' }): Promise<unknown>;
  waitForLoadState(state: 'networkidle'): Promise<void>;
  locator(selector: string): { first(): { count(): Promise<number>; click(): Promise<void> } };
  screenshot(options: { type: 'png' }): Promise<Uint8Array>;
  evaluate<R, A>(fn: (arg: A) => Promise<R>, arg: A): Promise<R>;
}

/** How long the page loads no resource before a list page counts as done, in milliseconds. */
const QUIET_MS = 500;
/** How long a click of the pager may load nothing at all, for a list that pages in memory, in milliseconds. */
const NO_LOAD_MS = 2000;
/** The longest wait for a list page to settle, in milliseconds. */
const PAGE_WAIT_MS = 30_000;

/** How often the wait for a list page reads the resource count, in milliseconds. */
const POLL_MS = 100;

/** Runs in the page: the count of the resources that it loaded. It may use no name of this module. */
async function resourceCount(): Promise<number> {
  performance.setResourceTimingBufferSize(100_000);
  return performance.getEntriesByType('resource').length;
}

/**
 * Waits until a resource came in after the click and then none for `QUIET_MS`, or none came in for
 * `NO_LOAD_MS`. `waitForLoadState('networkidle')` returns at once on a page that was idle before the
 * click, so the next visit cut the reads of the new page off. `count` reads the resource count of the
 * page. Throws `build.example.page` when the page does not settle in `PAGE_WAIT_MS`.
 */
export async function waitForQuiet(count: () => Promise<number>, clock: Clock, before: number): Promise<void> {
  const clickedAt = clock.now();
  let seen = { count: before, at: clickedAt };
  for (;;) {
    const now = clock.now();
    const current = await count();
    if (current !== seen.count) seen = { count: current, at: now };
    else if (current > before ? now - seen.at >= QUIET_MS : now - clickedAt >= NO_LOAD_MS) return;
    if (now - clickedAt >= PAGE_WAIT_MS) throw new LaunchwrightError('build.example.page', `The list page did not settle within ${PAGE_WAIT_MS} ms of the pager click.`);
    await clock.sleep(POLL_MS);
  }
}

/** How long a page with a busy region may load nothing before it counts as done, in milliseconds. A demo of a loading state stays busy for good. */
const BUSY_QUIET_MS = 5000;

/** What a page shows: the count of the resources that it loaded, and whether a region is `aria-busy`. */
export interface PageLoad {
  resources: number;
  busy: boolean;
}

/** Runs in the page. It may use no name of this module. */
async function pageLoad(): Promise<PageLoad> {
  performance.setResourceTimingBufferSize(100_000);
  const page = globalThis as unknown as { document: { querySelector(selector: string): unknown } };
  return { resources: performance.getEntriesByType('resource').length, busy: page.document.querySelector('[aria-busy="true"]') !== null };
}

/**
 * Waits until no region of an idle page is busy. A page that loads its code first and its data after
 * it leaves the network idle between the two on a slow host. Returns at once for a page with no busy
 * region. Throws `build.example.page` when the page does not settle in `PAGE_WAIT_MS`.
 */
export async function waitForLoaded(read: () => Promise<PageLoad>, clock: Clock): Promise<void> {
  const startedAt = clock.now();
  let seen = await read();
  if (!seen.busy) return;
  let changedAt = startedAt;
  for (;;) {
    await clock.sleep(POLL_MS);
    const now = clock.now();
    const current = await read();
    if (current.resources !== seen.resources || current.busy !== seen.busy) changedAt = now;
    else if (now - changedAt >= (current.busy ? BUSY_QUIET_MS : QUIET_MS)) return;
    seen = current;
    if (now - startedAt >= PAGE_WAIT_MS) throw new LaunchwrightError('build.example.page', `The page did not settle within ${PAGE_WAIT_MS} ms.`);
  }
}

interface PwBrowser {
  newContext(options: { viewport: { width: number; height: number } }): Promise<{ newPage(): Promise<PwPage> }>;
  close(): Promise<void>;
}

interface PlaywrightModule {
  chromium: { launch(options: { executablePath?: string }): Promise<PwBrowser> };
}

export interface LaunchChromiumOptions {
  /** A Chromium binary to run in place of the one that Playwright pins, such as a `chrome-headless-shell` of the browser cache. */
  executablePath?: string;
  /** The clock of the wait for a list page. Default: the system clock. */
  clock?: Clock;
}

/** The double-submit CSRF cookie and header of `http`, which the recorder repeats on each action. */
const CSRF = { cookie: '__Host-lw_csrf', header: 'x-csrf-token' } as const;

interface SendArg {
  method: string;
  url: string;
  body: string | null;
  csrf: typeof CSRF;
}

/** Runs in the page: a same-origin fetch with the CSRF header. It may use no name of this module. */
async function sendInPage(arg: SendArg): Promise<{ status: number; contentType: string; text: string }> {
  const prefix = `${arg.csrf.cookie}=`;
  const page = globalThis as unknown as { document: { cookie: string } };
  const cookie = page.document.cookie.split('; ').find((c) => c.startsWith(prefix));
  const headers: Record<string, string> = { accept: 'application/json' };
  if (arg.body !== null) headers['content-type'] = 'application/json';
  if (cookie !== undefined) headers[arg.csrf.header] = decodeURIComponent(cookie.slice(prefix.length));
  const res = await fetch(arg.url, { method: arg.method, headers, credentials: 'same-origin', ...(arg.body === null ? {} : { body: arg.body }) });
  return { status: res.status, contentType: res.headers.get('content-type') ?? '', text: await res.text() };
}

function seen(response: PwResponse): SeenResponse {
  return {
    method: response.request().method(),
    url: response.url(),
    status: response.status(),
    contentType: response.headers()['content-type'] ?? '',
    text: () => response.text(),
  };
}

function recorderPage(page: PwPage, clock: Clock): RecorderPage {
  const loaded = (): Promise<void> => waitForLoaded(() => page.evaluate(pageLoad, undefined), clock);
  return {
    onResponse: (listener) => page.on('response', (r) => listener(seen(r))),
    async visit(url) {
      await page.goto(url, { waitUntil: 'networkidle' });
      await loaded();
    },
    async nextPage() {
      const next = page.locator(NEXT_PAGE_SELECTOR).first();
      if ((await next.count()) === 0) return false;
      const count = (): Promise<number> => page.evaluate(resourceCount, undefined);
      const before = await count();
      await next.click();
      await waitForQuiet(count, clock, before);
      await page.waitForLoadState('networkidle');
      await loaded();
      return true;
    },
    screenshot: () => page.screenshot({ type: 'png' }),
    async send({ method, url, body }) {
      const answer = await page.evaluate(sendInPage, { method, url, body: body === undefined ? null : JSON.stringify(body), csrf: CSRF });
      return { method, url, status: answer.status, contentType: answer.contentType, text: async () => answer.text };
    },
  };
}

/**
 * The recorder browser: headless Chromium of the `@playwright/test` that `root` resolves, with one
 * new context of the frame viewport per page. Throws `build.example.playwright` without it.
 */
export async function launchChromium(root: string, options: LaunchChromiumOptions = {}): Promise<RecorderBrowser> {
  const hint = 'lw example record needs @playwright/test in the project. Add it, then run playwright install chromium.';
  const pw = await importFromProject<PlaywrightModule>('@playwright/test', root, { code: 'build.example.playwright', hint });
  const browser = await pw.chromium.launch(options.executablePath === undefined ? {} : { executablePath: options.executablePath });
  return {
    async open({ frame }) {
      const context = await browser.newContext({ viewport: VIEWPORTS[frame] });
      return recorderPage(await context.newPage(), options.clock ?? systemClock);
    },
    close: () => browser.close(),
  };
}

/** `fixtureFileName` of the `@launchwrighthq/http/demo` that the app of `entry` resolves. */
export async function loadFixtureNamer(root: string, entry: ExampleEntry): Promise<FixtureNamer> {
  const hint = `The fixture names come from @launchwrighthq/http/demo: add @launchwrighthq/http to ${entry.app}.`;
  const demo = await importFromProject<{ fixtureFileName?: unknown }>('@launchwrighthq/http/demo', join(root, entry.app), { code: 'build.example.http', hint });
  if (typeof demo.fixtureFileName !== 'function') throw new LaunchwrightError('build.example.http', '@launchwrighthq/http/demo exports no fixtureFileName function.');
  return demo.fixtureFileName as FixtureNamer;
}
