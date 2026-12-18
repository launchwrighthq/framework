// The recorder browser: headless Chromium of the `@playwright/test` that the project resolves, and
// the fixture file names of the `@launchwrighthq/http` that the app resolves.
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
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
  waitForFunction<A>(fn: (arg: A) => boolean, arg: A, options: { polling: number; timeout: number }): Promise<unknown>;
}

/** How long the page loads no resource before a list page counts as done, in milliseconds. */
const QUIET_MS = 500;
/** How long a click of the pager may load nothing at all, for a list that pages in memory, in milliseconds. */
const NO_LOAD_MS = 2000;
/** The longest wait for a list page to settle, in milliseconds. */
const PAGE_WAIT_MS = 30_000;

interface QuietArg {
  before: number;
  clickedAt: number;
  quiet: number;
  noLoad: number;
}

/** Runs in the page: the resource count and the time, before a click. It may use no name of this module. */
async function resourceMark(): Promise<{ before: number; clickedAt: number }> {
  performance.setResourceTimingBufferSize(100_000);
  return { before: performance.getEntriesByType('resource').length, clickedAt: performance.now() };
}

/**
 * Runs in the page: true once a resource came in after the click and then none for `quiet`, or
 * none came in for `noLoad`. `waitForLoadState('networkidle')` returns at once on a page that was
 * idle before the click, so the next visit cut the reads of the new page off. It may use no name of this module.
 */
function quietAfterClick(arg: QuietArg): boolean {
  const count = performance.getEntriesByType('resource').length;
  const now = performance.now();
  const seen = (globalThis as unknown as { lwRecorderQuiet?: { count: number; at: number } }).lwRecorderQuiet;
  if (seen === undefined || seen.count !== count) {
    (globalThis as unknown as { lwRecorderQuiet: { count: number; at: number } }).lwRecorderQuiet = { count, at: now };
    return false;
  }
  return count > arg.before ? now - seen.at >= arg.quiet : now - arg.clickedAt >= arg.noLoad;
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

function recorderPage(page: PwPage): RecorderPage {
  return {
    onResponse: (listener) => page.on('response', (r) => listener(seen(r))),
    async visit(url) {
      await page.goto(url, { waitUntil: 'networkidle' });
    },
    async nextPage() {
      const next = page.locator(NEXT_PAGE_SELECTOR).first();
      if ((await next.count()) === 0) return false;
      const mark = await page.evaluate(resourceMark, undefined);
      await next.click();
      await page.waitForFunction(quietAfterClick, { ...mark, quiet: QUIET_MS, noLoad: NO_LOAD_MS }, { polling: 100, timeout: PAGE_WAIT_MS });
      await page.waitForLoadState('networkidle');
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
      return recorderPage(await context.newPage());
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
