// One URL at one width in Chromium: screenshot A of the server document, screenshot B of the
// hydrated page, then the comparison. A Mini App run launches through the fake Telegram host,
// blocks only the app's own scripts in A, and holds the initData exchange until B is taken.
import type { Browser, BrowserContext, BrowserContextOptions, Page, Request, Route } from '@playwright/test';
import { messageOf } from '@launchwrighthq/kernel';
import { comparePngs, type Rect } from './compare.mts';
import { FONTS_EXPRESSION, KEEP_BOXES_EXPRESSION, MEASURE_EXPRESSION, MOVED_EXPRESSION, OBSERVER_SCRIPT, REMOVED_EXPRESSION } from './page-scripts.mts';
import { type Resize, verdictOf, type Verdict } from './verdict.mts';
import type { SessionCookie } from './web-session.mts';

/** The signed fake launch of a Mini App run. */
export interface MiniLaunch {
  /** The URL hash of the launch, without `#`. */
  hash: string;
  /** The script that installs the fake Telegram host before any page script. */
  launchScript: string;
  /** The path of the initData exchange, held until screenshot B. */
  holdPath: string;
}

export interface ProbeOptions {
  origin: string;
  /** The viewport height, in CSS pixels. The screenshots cover the full page. */
  height: number;
  mini?: MiniLaunch;
  /** The session cookies of a web run with a signed-in persona. */
  cookies?: readonly SessionCookie[];
}

/** What one probe gives, before the screenshots are written. */
export interface ProbeOutcome extends Verdict {
  diffRatio: number;
  removedNodes: number;
  removedSamples: string[];
  consoleErrors: string[];
  resized: Resize[];
  moved?: number;
  /** Gaps that do not fail the URL, such as a client entry that sets no hydration mark. */
  notes: string[];
  pngs: { a: Uint8Array; b: Uint8Array };
}

interface Measure {
  volatile: Rect[];
  clientOnly: Rect[];
  hydrated: boolean;
}

interface Removed {
  removed: number;
  samples: string[];
  installed: boolean;
}

/** How long the network must stay quiet before a screenshot, and how long a probe waits for that. */
const QUIET_MS = 500;
const SETTLE_LIMIT_MS = 30_000;
const POLL_MS = 100;

function contextOptions(width: number, o: ProbeOptions, javaScriptEnabled: boolean): BrowserContextOptions {
  return {
    viewport: { width, height: o.height },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    colorScheme: 'light',
    locale: 'en-US',
    timezoneId: 'UTC',
    javaScriptEnabled,
    ...(o.cookies === undefined ? {} : { storageState: { cookies: o.cookies.map((c) => ({ ...c, expires: -1, sameSite: 'Lax' as const })), origins: [] } }),
  };
}

const address = (url: string, o: ProbeOptions): string => `${o.origin}${url}${o.mini === undefined ? '' : `#${o.mini.hash}`}`;

/** The requests of a context that have not ended, without the held ones. */
function trackRequests(ctx: BrowserContext, held: ReadonlySet<Request>): () => number {
  const open = new Set<Request>();
  ctx.on('request', (r) => void open.add(r));
  ctx.on('requestfinished', (r) => void open.delete(r));
  ctx.on('requestfailed', (r) => void open.delete(r));
  return () => [...open].filter((r) => !held.has(r)).length;
}

/** Waits until no request is open for `QUIET_MS`. Returns false when that does not happen within `SETTLE_LIMIT_MS`. */
async function settle(page: Page, busy: () => number): Promise<boolean> {
  let quiet = 0;
  for (let waited = 0; waited < SETTLE_LIMIT_MS; waited += POLL_MS) {
    quiet = busy() === 0 ? quiet + POLL_MS : 0;
    if (quiet >= QUIET_MS) return true;
    await page.waitForTimeout(POLL_MS);
  }
  return false;
}

async function screenshot(page: Page): Promise<Uint8Array> {
  await page.evaluate(FONTS_EXPRESSION);
  return page.screenshot({ fullPage: true, animations: 'disabled' });
}

/** Screenshot A: scripts off, or, in a Mini App run, every script of the app origin blocked. */
async function serverShot(browser: Browser, url: string, width: number, o: ProbeOptions): Promise<{ png: Uint8Array; measure: Measure }> {
  const ctx = await browser.newContext(contextOptions(width, o, o.mini !== undefined));
  try {
    if (o.mini !== undefined) {
      await ctx.addInitScript(o.mini.launchScript);
      await ctx.route('**/*', (route) => {
        const req = route.request();
        return req.resourceType() === 'script' && new URL(req.url()).origin === o.origin ? route.abort() : route.fallback();
      });
    }
    const page = await ctx.newPage();
    await page.goto(address(url, o), { waitUntil: 'load' });
    const measure = (await page.evaluate(MEASURE_EXPRESSION)) as Measure;
    return { png: await screenshot(page), measure };
  } finally {
    await ctx.close();
  }
}

/** The initData exchange of a Mini App run: each request waits until `release`. */
interface Hold {
  held: Set<Request>;
  seen(): number;
  release(): void;
  install(ctx: BrowserContext, errors: string[]): Promise<void>;
}

function holdExchange(path: string): Hold {
  const held = new Set<Request>();
  let seen = 0;
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return {
    held,
    seen: () => seen,
    release: () => open(),
    async install(ctx, errors) {
      await ctx.route(
        (u) => u.pathname === path,
        async (route: Route) => {
          seen += 1;
          held.add(route.request());
          await gate;
          held.delete(route.request());
          try {
            await route.continue();
          } catch (err) {
            // The page can close before the exchange resumes; the URL then fails with this line.
            errors.push(`the held initData exchange did not resume: ${messageOf(err)}`);
          }
        },
      );
    },
  };
}

/** A console error with the URL that it names, when the text has none: a failed load says only its status. */
function consoleLine(text: string, url: string): string {
  return url === '' || text.includes(url) ? text : `${text} (${url})`;
}

interface HydratedShot {
  png: Uint8Array;
  measure: Measure;
  removed: Removed;
  errors: string[];
  notes: string[];
  moved?: number;
}

/** Screenshot B: scripts on, after hydration and a quiet network. */
async function hydratedShot(browser: Browser, url: string, width: number, o: ProbeOptions): Promise<HydratedShot> {
  const ctx = await browser.newContext(contextOptions(width, o, true));
  const errors: string[] = [];
  const notes: string[] = [];
  const hold = o.mini === undefined ? undefined : holdExchange(o.mini.holdPath);
  try {
    await ctx.addInitScript(OBSERVER_SCRIPT);
    if (o.mini !== undefined) await ctx.addInitScript(o.mini.launchScript);
    await hold?.install(ctx, errors);
    const busy = trackRequests(ctx, hold?.held ?? new Set());
    const page = await ctx.newPage();
    page.on('console', (m) => void (m.type() === 'error' && errors.push(consoleLine(m.text(), m.location().url))));
    page.on('pageerror', (e) => void errors.push(e.message));
    await page.goto(address(url, o), { waitUntil: 'load' });
    if (!(await settle(page, busy))) notes.push(`the network did not settle within ${SETTLE_LIMIT_MS} ms`);
    const measure = (await page.evaluate(MEASURE_EXPRESSION)) as Measure;
    if (!measure.hydrated) notes.push('the client entry set no hydration mark; the check waited for a quiet network instead');
    const removed = (await page.evaluate(REMOVED_EXPRESSION)) as Removed;
    const png = await screenshot(page);
    const shot: HydratedShot = { png, measure, removed, errors, notes };
    if (hold === undefined) return shot;
    await page.evaluate(KEEP_BOXES_EXPRESSION);
    hold.release();
    if (!(await settle(page, busy))) notes.push(`the network did not settle within ${SETTLE_LIMIT_MS} ms after the sign-in`);
    if (hold.seen() === 0) notes.push('the page made no initData exchange');
    return { ...shot, moved: (await page.evaluate(MOVED_EXPRESSION)) as number };
  } finally {
    hold?.release();
    await ctx.close();
  }
}

/** The `ClientOnly` boxes whose width or height changed by more than half a pixel. */
export function resizedBoxes(before: readonly Rect[], after: readonly Rect[]): Resize[] {
  const out: Resize[] = [];
  for (let i = 0; i < Math.min(before.length, after.length); i += 1) {
    const a = before[i] as Rect;
    const b = after[i] as Rect;
    if (Math.abs(a.width - b.width) > 0.5 || Math.abs(a.height - b.height) > 0.5) {
      out.push({ index: i, before: { width: a.width, height: a.height }, after: { width: b.width, height: b.height } });
    }
  }
  return out;
}

/**
 * Probes `url` at `width`. The volatile elements and the `ClientOnly` boxes of both pages are
 * masked: their content may change, and the size of a `ClientOnly` box is checked on its own.
 */
export async function probeUrl(browser: Browser, url: string, width: number, o: ProbeOptions): Promise<ProbeOutcome> {
  const a = await serverShot(browser, url, width, o);
  const b = await hydratedShot(browser, url, width, o);
  const masks = [...a.measure.volatile, ...b.measure.volatile, ...a.measure.clientOnly, ...b.measure.clientOnly];
  const diff = await comparePngs(a.png, b.png, masks);
  const notes = [...b.notes, ...(b.removed.installed ? [] : ['the removal counter did not install'])];
  const facts = {
    diffRatio: diff.ratio,
    removedNodes: b.removed.removed,
    consoleErrors: b.errors,
    resized: resizedBoxes(a.measure.clientOnly, b.measure.clientOnly),
    ...(b.moved === undefined ? {} : { moved: b.moved }),
  };
  return { ...facts, ...verdictOf(facts), removedSamples: b.removed.samples, notes, pngs: { a: a.png, b: b.png } };
}
