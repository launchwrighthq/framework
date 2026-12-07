// Finds the Chromium that Lighthouse drives: `CHROME_PATH`, else the newest Chromium of the
// Playwright install that the gate already makes.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';

/** The command that installs the Chromium of Playwright. */
export const CHROMIUM_INSTALL = 'npx playwright install chromium';

export interface ChromiumSource {
  /** The process environment. `CHROME_PATH` and `PLAYWRIGHT_BROWSERS_PATH` are read. */
  env: Readonly<Record<string, string | undefined>>;
  /** The home folder of the user. */
  home: string;
  platform: NodeJS.Platform;
}

/** The binary inside a `chromium-<revision>` folder of Playwright, per platform, newest layout first. */
const BINARIES: Partial<Record<NodeJS.Platform, string[]>> = {
  linux: ['chrome-linux64/chrome', 'chrome-linux/chrome'],
  darwin: [
    'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium',
    'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
  ],
  win32: ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe'],
};

/** The browsers folder of Playwright: `PLAYWRIGHT_BROWSERS_PATH`, else the cache folder of the platform. */
export function playwrightBrowsers(src: ChromiumSource): string {
  const set = src.env.PLAYWRIGHT_BROWSERS_PATH;
  if (set !== undefined && set !== '' && set !== '0') return set;
  if (src.platform === 'darwin') return join(src.home, 'Library', 'Caches', 'ms-playwright');
  if (src.platform === 'win32') return join(src.home, 'AppData', 'Local', 'ms-playwright');
  return join(src.home, '.cache', 'ms-playwright');
}

function missing(message: string, looked: string[]): LaunchwrightError {
  return new LaunchwrightError('perf.chromium.missing', `perf.chromium.missing: ${message}. Install it with \`${CHROMIUM_INSTALL}\`, or set CHROME_PATH to a Chrome or Chromium binary.`, {
    context: { looked, install: CHROMIUM_INSTALL },
  });
}

/** The `chromium-<revision>` folders of the browsers folder, newest revision first. */
async function revisions(dir: string): Promise<string[]> {
  if ((await pathKind(dir)) !== 'dir') return [];
  const found = (await readdir(dir)).flatMap((name) => {
    const m = /^chromium-(\d+)$/.exec(name);
    return m ? [{ name, rev: Number(m[1]) }] : [];
  });
  return found.sort((a, b) => b.rev - a.rev).map((f) => join(dir, f.name));
}

/**
 * The path of the Chromium binary. A non-empty `CHROME_PATH` must name a file. Without it, the
 * newest Playwright Chromium. Throws `perf.chromium.missing` with the install command when none exists.
 */
export async function findChromium(src: ChromiumSource): Promise<string> {
  const set = src.env.CHROME_PATH;
  if (set !== undefined && set !== '') {
    if ((await pathKind(set)) === 'file') return set;
    throw missing(`CHROME_PATH names ${set}, which is not a file`, [set]);
  }
  const browsers = playwrightBrowsers(src);
  const looked: string[] = [];
  for (const dir of await revisions(browsers)) {
    for (const binary of BINARIES[src.platform] ?? []) {
      const path = join(dir, binary);
      looked.push(path);
      if ((await pathKind(path)) === 'file') return path;
    }
  }
  throw missing(`no Chromium in CHROME_PATH or in the Playwright browsers folder ${browsers}`, looked.length > 0 ? looked : [browsers]);
}
