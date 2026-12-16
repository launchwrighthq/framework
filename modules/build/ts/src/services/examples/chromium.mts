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
      await next.click();
      await page.waitForLoadState('networkidle');
      return true;
    },
    screenshot: () => page.screenshot({ type: 'png' }),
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
