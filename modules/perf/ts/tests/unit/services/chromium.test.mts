import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { CHROMIUM_INSTALL, findChromium, playwrightBrowsers } from '../../../src/index.mts';

async function touch(path: string): Promise<string> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, '');
  return path;
}

describe('findChromium', () => {
  it('throws perf.chromium.missing with the install command when CHROME_PATH is empty and Playwright has none', async () => {
    const home = await tmpDir();
    const err = await findChromium({ env: { CHROME_PATH: '' }, home, platform: 'linux' }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'perf.chromium.missing', context: { install: CHROMIUM_INSTALL } });
    expect((err as Error).message).toContain(CHROMIUM_INSTALL);
  });

  it('returns CHROME_PATH when it names a file', async () => {
    const chrome = await touch(join(await tmpDir(), 'bin', 'chrome'));
    expect(await findChromium({ env: { CHROME_PATH: chrome }, home: await tmpDir(), platform: 'linux' })).toBe(chrome);
  });

  it('throws perf.chromium.missing when CHROME_PATH names no file', async () => {
    const missing = join(await tmpDir(), 'no-chrome');
    await expect(findChromium({ env: { CHROME_PATH: missing }, home: await tmpDir(), platform: 'linux' })).rejects.toMatchObject({ code: 'perf.chromium.missing', context: { looked: [missing] } });
  });

  it('takes the newest Chromium revision of the Playwright cache', async () => {
    const home = await tmpDir();
    const cache = join(home, '.cache', 'ms-playwright');
    await touch(join(cache, 'chromium-1200', 'chrome-linux', 'chrome'));
    const newest = await touch(join(cache, 'chromium-1255', 'chrome-linux64', 'chrome'));
    await touch(join(cache, 'chromium_headless_shell-1300', 'chrome-linux64', 'chrome'));
    expect(await findChromium({ env: {}, home, platform: 'linux' })).toBe(newest);
  });

  it('reads PLAYWRIGHT_BROWSERS_PATH before the cache folder', async () => {
    const browsers = await tmpDir();
    const chrome = await touch(join(browsers, 'chromium-1100', 'chrome-win64', 'chrome.exe'));
    expect(await findChromium({ env: { PLAYWRIGHT_BROWSERS_PATH: browsers }, home: await tmpDir(), platform: 'win32' })).toBe(chrome);
  });
});

describe('playwrightBrowsers', () => {
  it('gives the Playwright cache folder of each platform', () => {
    expect(playwrightBrowsers({ env: {}, home: '/h', platform: 'linux' })).toBe(join('/h', '.cache', 'ms-playwright'));
    expect(playwrightBrowsers({ env: {}, home: '/h', platform: 'darwin' })).toBe(join('/h', 'Library', 'Caches', 'ms-playwright'));
    expect(playwrightBrowsers({ env: { PLAYWRIGHT_BROWSERS_PATH: '0' }, home: '/h', platform: 'win32' })).toBe(join('/h', 'AppData', 'Local', 'ms-playwright'));
  });
});
