// The fixture check of the examples: the recorder of `lw example record` in headless Chromium, and a
// comparison that reads the API calls and the shape of each answer. Two records of the same seed
// differ in every generated id and in each date that the browser puts in a query, so the check
// compares no value: a call that comes or goes, a field that comes or goes, or a type that changes
// is a change of the wire.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Browser, Page } from '@playwright/test';
import type { RecorderBrowser, RecorderPage } from '@launchwrighthq/build';

/** The viewport of each frame of an example, as the recorder of `lw example record` sets it. */
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
const NEXT_PAGE = 'button[aria-label="Next page"]:not([disabled]), a[rel="next"]';
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function recorderPage(page: Page): RecorderPage {
  return {
    onResponse: (listener) =>
      page.on('response', (r) => listener({ method: r.request().method(), url: r.url(), status: r.status(), contentType: r.headers()['content-type'] ?? '', text: () => r.text() })),
    async visit(url) {
      await page.goto(url, { waitUntil: 'networkidle' });
    },
    async nextPage() {
      const next = page.locator(NEXT_PAGE).first();
      if ((await next.count()) === 0) return false;
      await next.click();
      await page.waitForLoadState('networkidle');
      return true;
    },
  };
}

/** The recorder browser of `browser`: one new context per open, with the viewport of the frame. */
export function recorderBrowser(browser: Browser): RecorderBrowser {
  return {
    async open({ frame }) {
      const context = await browser.newContext({ viewport: VIEWPORTS[frame] });
      return recorderPage(await context.newPage());
    },
    close: () => Promise.resolve(),
  };
}

/** The type and the keys of a JSON value, with the shapes of all items of a list joined. No value. */
export function shapeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return `[${[...new Set(value.map(shapeOf))].sort().join('|')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${k}:${shapeOf((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return typeof value;
}

interface Fixture {
  method: string;
  path: string;
  query: string;
  status: number;
  body: unknown;
}

/** The call of a fixture: the method, the path and the query, with each date-time value masked. */
function callOf(f: Fixture): string {
  const query = [...new URLSearchParams(f.query)].map(([k, v]) => `${k}=${DATE_TIME.test(v) ? '<date-time>' : v}`).join('&');
  return `${f.method} ${f.path}${query === '' ? '' : `?${query}`}`;
}

/** The shape of each call of the fixture texts, by call. */
export function callShapes(texts: Iterable<string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const text of texts) {
    const f = JSON.parse(text) as Fixture;
    out.set(callOf(f), `${f.status} ${shapeOf(f.body)}`);
  }
  return out;
}

/** The texts of the committed fixture files of `dir`. */
export async function committedTexts(dir: string): Promise<string[]> {
  const names = (await readdir(dir)).filter((n) => n.endsWith('.json')).sort();
  return Promise.all(names.map((n) => readFile(join(dir, n), 'utf8')));
}

/** One line per call that one side has and the other lacks, or whose shape differs. */
export function shapeChanges(committed: ReadonlyMap<string, string>, recorded: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  for (const [call, shape] of recorded) {
    const old = committed.get(call);
    if (old === undefined) out.push(`added ${call}`);
    else if (old !== shape) out.push(`changed ${call}: ${old} became ${shape}`);
  }
  for (const call of committed.keys()) if (!recorded.has(call)) out.push(`removed ${call}`);
  return out.sort();
}
