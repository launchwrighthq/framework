// The parity run: every URL of the targets at every width, with the screenshots written to `out`.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Browser } from '@playwright/test';
import { requirePeer } from '../../services/peers.mts';
import { type MiniLaunch, probeUrl } from './probe.mts';
import type { ParityTarget } from './targets.mts';
import type { Resize, Verdict } from './verdict.mts';
import type { SessionCookie } from './web-session.mts';

/** The widths of the check, in CSS pixels: a phone and a desktop. */
export const DEFAULT_WIDTHS: readonly number[] = [390, 1440];
/** The viewport height, in CSS pixels. */
export const VIEWPORT_HEIGHT = 900;

export interface ParityOptions {
  /** The origin that serves the app, such as `http://127.0.0.1:4100`. */
  origin: string;
  targets: readonly ParityTarget[];
  widths?: readonly number[];
  /** The folder of the screenshots. */
  out: string;
  mini?: MiniLaunch;
  /** The session cookies of a signed-in web run. */
  cookies?: readonly SessionCookie[];
  /** A launched browser, which the run leaves open. Default: Chromium of `@playwright/test`, closed at the end. */
  browser?: Browser;
  /** One line per probed URL. */
  log?: (line: string) => void;
}

/** The result of one URL at one width. Screenshot paths are relative to `out`. */
export interface UrlResult extends Verdict {
  url: string;
  page: string;
  width: number;
  diffRatio: number;
  removedNodes: number;
  removedSamples: string[];
  consoleErrors: string[];
  resized: Resize[];
  moved?: number;
  notes: string[];
  screenshots: { a: string; b: string };
}

type Playwright = Pick<typeof import('@playwright/test'), 'chromium'>;

async function launchChromium(): Promise<Browser> {
  const pw = await requirePeer<Playwright>('@playwright/test', 'qa.ssr.playwright', 'lw qa ssr drives Chromium through @playwright/test, which is not installed. Add it as a dev dependency.');
  return pw.chromium.launch({ headless: true });
}

/** A file name part of `url`: `/` gives `root`, `/items/1` gives `items-1`. */
export function urlSlug(url: string): string {
  const slug = url
    .replace(/[?#].*$/, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? 'root' : slug;
}

/** Probes every URL of `opts.targets` with status `visit`, at every width, one after the other. */
export async function runParity(opts: ParityOptions): Promise<UrlResult[]> {
  const browser = opts.browser ?? (await launchChromium());
  const widths = opts.widths ?? DEFAULT_WIDTHS;
  const results: UrlResult[] = [];
  await mkdir(opts.out, { recursive: true });
  try {
    let n = 0;
    for (const target of opts.targets.filter((t) => t.status === 'visit')) {
      for (const url of target.urls) {
        n += 1;
        for (const width of widths) {
          const { pngs, ...outcome } = await probeUrl(browser, url, width, {
            origin: opts.origin,
            height: VIEWPORT_HEIGHT,
            ...(opts.mini === undefined ? {} : { mini: opts.mini }),
            ...(opts.cookies === undefined ? {} : { cookies: opts.cookies }),
          });
          const base = `${String(n).padStart(2, '0')}-${urlSlug(url)}-${width}`;
          const screenshots = { a: `${base}-a.png`, b: `${base}-b.png` };
          await writeFile(join(opts.out, screenshots.a), pngs.a);
          await writeFile(join(opts.out, screenshots.b), pngs.b);
          results.push({ url, page: target.page, width, ...outcome, screenshots });
          opts.log?.(`${outcome.pass ? 'pass' : 'FAIL'} ${width} ${url}${outcome.pass ? '' : `: ${outcome.reasons.join('; ')}`}`);
        }
      }
    }
  } finally {
    if (opts.browser === undefined) await browser.close();
  }
  return results;
}
