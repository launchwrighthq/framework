// `lw lab shot`: opens each live frame of a `ui` experiment in headless Chromium at the real
// viewport and scale of its device, and writes `shots/<variant>-<state>-<device>-<platform>.webp`.
// Chromium encodes the WebP from its own PNG capture. A frame that fails stops the shots.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError, optionalPeer } from '@launchwrighthq/kernel';
import type { LabDevice } from '../../config.mts';
import { experimentDir, experimentVariants, loadMeta, namesIn } from '../../services/folder.mts';

// `@playwright/test` is an optional peer. It loads through a variable specifier, so the `tsc` of a
// project without it passes, and these interfaces list only the members that the shots call.
const PLAYWRIGHT = '@playwright/test';

/** The members of a Playwright `Page` that the shots call. */
export interface ShotPage {
  goto(url: string): Promise<unknown>;
  waitForSelector(selector: string, options: { state: 'attached' }): Promise<unknown>;
  getAttribute(selector: string, name: string): Promise<string | null>;
  screenshot(options: { type: 'png' }): Promise<Buffer>;
  evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>;
}

/** The members of a Playwright `Browser` that the shots call. */
export interface ShotBrowser {
  newPage(): Promise<ShotPage>;
  newContext(options: { viewport: { width: number; height: number }; deviceScaleFactor: number }): Promise<{ newPage(): Promise<ShotPage>; close(): Promise<void> }>;
  close(): Promise<void>;
}

interface PlaywrightPeer {
  chromium: { launch(): Promise<ShotBrowser> };
}

/** The state name of a variant without `states`. */
export const NO_STATE = 'default';

export interface ShotCell {
  variant: string;
  state: string;
  device: string;
  platform: string;
}

export interface ShotOptions {
  /** The base URL of the running Lab server, such as `http://127.0.0.1:4801`. */
  url: string;
  devices: Readonly<Record<string, LabDevice>>;
  /** Starts the browser. Default: Chromium of `@playwright/test`. */
  launch?: () => Promise<ShotBrowser>;
}

export function shotName(cell: ShotCell): string {
  return `${cell.variant}-${cell.state}-${cell.device}-${cell.platform}.webp`;
}

/** The URL of the frame of one cell, in the light theme. */
export function cellUrl(base: string, slug: string, cell: ShotCell): string {
  const query = new URLSearchParams({ device: cell.device, platform: cell.platform, theme: 'light' });
  if (cell.state !== NO_STATE) query.set('state', cell.state);
  return `${base.replace(/\/$/, '')}/lab/cell/${slug}/${cell.variant}?${query.toString()}`;
}

async function launchChromium(): Promise<ShotBrowser> {
  const pw = await optionalPeer<PlaywrightPeer>(PLAYWRIGHT, () => import(/* @vite-ignore */ PLAYWRIGHT) as Promise<PlaywrightPeer>);
  if (pw === undefined) throw new LaunchwrightError('lab.shot.playwright', 'lw lab shot needs @playwright/test. Add it, then run playwright install chromium.');
  return pw.chromium.launch();
}

/** Loads a frame and waits for `data-lab-ready`. A frame error throws `lab.shot.frame` with its message. */
async function openFrame(page: ShotPage, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForSelector('html[data-lab-ready], html[data-lab-error]', { state: 'attached' });
  const error = await page.getAttribute('html', 'data-lab-error');
  if (error !== null) throw new LaunchwrightError('lab.shot.frame', `The frame ${url} failed: ${error}`, { context: { url } });
}

async function toWebp(page: ShotPage, png: Buffer): Promise<Buffer> {
  const data = await page.evaluate(async (b64: string) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d')?.drawImage(img, 0, 0);
    return canvas.toDataURL('image/webp', 0.9);
  }, png.toString('base64'));
  if (!data.startsWith('data:image/webp;base64,')) throw new LaunchwrightError('lab.shot.webp', 'The browser cannot encode WebP. Use the Chromium of Playwright.');
  return Buffer.from(data.slice('data:image/webp;base64,'.length), 'base64');
}

/** The cells of one device: every variant, state and platform. `states` names the states of a variant. */
async function deviceCells(slug: string, device: string, variants: string[], platforms: string[], states: (variant: string) => Promise<string[]>): Promise<ShotCell[]> {
  const cells: ShotCell[] = [];
  for (const variant of variants) {
    for (const state of await states(variant)) for (const platform of platforms) cells.push({ variant, state, device, platform });
  }
  return cells;
}

/**
 * Writes one shot per cell of the first view of `meta.json` `ui` (devices `phone` and `desktop`,
 * platform `web` and every state by default), then deletes the shots of cells that are gone.
 * Returns the written file names.
 */
export async function takeShots(root: string, slug: string, opts: ShotOptions): Promise<string[]> {
  const { meta } = await loadMeta(root, slug);
  const dir = experimentDir(root, slug);
  const variants = (await experimentVariants(dir, meta)).map((v) => v.id);
  const devices = meta.ui?.devices ?? ['phone', 'desktop'];
  const platforms = meta.ui?.platforms ?? ['web'];
  const unknown = devices.filter((d) => opts.devices[d] === undefined);
  if (unknown.length > 0) throw new LaunchwrightError('lab.shot.device', `lab/${slug} meta.json ui.devices names unknown device ${unknown.join(', ')}.`, { context: { slug } });
  const browser = await (opts.launch ?? launchChromium)();
  const written: string[] = [];
  try {
    const scratch = await browser.newPage();
    await mkdir(join(dir, 'shots'), { recursive: true });
    for (const device of devices) {
      const { width, height, scale } = opts.devices[device] as LabDevice;
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale });
      const page = await context.newPage();
      const states = async (variant: string): Promise<string[]> => {
        if (meta.ui?.states) return meta.ui.states;
        await openFrame(page, cellUrl(opts.url, slug, { variant, state: NO_STATE, device, platform: platforms[0] ?? 'web' }));
        const names = JSON.parse((await page.getAttribute('html', 'data-lab-states')) ?? '[]') as string[];
        return names.length > 0 ? names : [NO_STATE];
      };
      for (const cell of await deviceCells(slug, device, variants, platforms, states)) {
        await openFrame(page, cellUrl(opts.url, slug, cell));
        await writeFile(join(dir, 'shots', shotName(cell)), await toWebp(scratch, await page.screenshot({ type: 'png' })));
        written.push(shotName(cell));
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
  for (const old of await namesIn(join(dir, 'shots'), 'file')) if (old.endsWith('.webp') && !written.includes(old)) await rm(join(dir, 'shots', old));
  return written;
}
