// The pixel comparison of the two screenshots of one URL: the page with scripts off and the
// hydrated page. A masked rectangle, such as a `data-lw-volatile` element, is left out.
import { requirePeer } from '../../services/peers.mts';

/** A rectangle in page pixels. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A decoded image: `channels` bytes per pixel, row by row. */
export interface RawImage {
  width: number;
  height: number;
  channels: number;
  data: Uint8Array;
}

/** The result of one comparison. `ratio` is `differing / compared`, 0 when nothing was compared. */
export interface Difference {
  differing: number;
  compared: number;
  ratio: number;
}

/** The largest difference of one channel that still counts as the same pixel. It absorbs rounding of the rasterizer. */
export const CHANNEL_TOLERANCE = 2;

interface SharpImage {
  ensureAlpha(): SharpImage;
  raw(): SharpImage;
  toBuffer(opts: { resolveWithObject: true }): Promise<{ data: Uint8Array; info: { width: number; height: number; channels: number } }>;
}

type Sharp = (input: Uint8Array) => SharpImage;

async function loadSharp(): Promise<Sharp> {
  const mod = await requirePeer<{ default: Sharp }>('sharp', 'qa.ssr.sharp', 'lw qa ssr compares the screenshots with sharp, which is not installed. Add sharp as a dev dependency.');
  return mod.default;
}

/** Decodes a PNG into RGBA bytes. */
export async function decodePng(png: Uint8Array): Promise<RawImage> {
  const sharp = await loadSharp();
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, channels: info.channels, data };
}

/** One byte per pixel of a `width` x `height` area: 1 where a rectangle of `masks` covers the pixel. */
function maskGrid(width: number, height: number, masks: readonly Rect[]): Uint8Array {
  const grid = new Uint8Array(width * height);
  for (const m of masks) {
    const x0 = Math.max(0, Math.floor(m.x));
    const y0 = Math.max(0, Math.floor(m.y));
    const x1 = Math.min(width, Math.ceil(m.x + m.width));
    const y1 = Math.min(height, Math.ceil(m.y + m.height));
    for (let y = y0; y < y1; y += 1) grid.fill(1, y * width + x0, y * width + Math.max(x0, x1));
  }
  return grid;
}

function samePixel(a: RawImage, b: RawImage, x: number, y: number): boolean {
  const ia = (y * a.width + x) * a.channels;
  const ib = (y * b.width + x) * b.channels;
  for (let c = 0; c < Math.min(a.channels, b.channels); c += 1) {
    if (Math.abs((a.data[ia + c] ?? 0) - (b.data[ib + c] ?? 0)) > CHANNEL_TOLERANCE) return false;
  }
  return true;
}

/**
 * Counts the pixels that differ between `a` and `b` over the larger of the two areas. A pixel that
 * only one image has differs. A pixel under a mask is not compared.
 */
export function compareRaw(a: RawImage, b: RawImage, masks: readonly Rect[] = []): Difference {
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const grid = maskGrid(width, height, masks);
  let differing = 0;
  let compared = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (grid[y * width + x] === 1) continue;
      compared += 1;
      const inBoth = x < a.width && y < a.height && x < b.width && y < b.height;
      if (!inBoth || !samePixel(a, b, x, y)) differing += 1;
    }
  }
  return { differing, compared, ratio: compared === 0 ? 0 : differing / compared };
}

/** `compareRaw` of two PNG screenshots. */
export async function comparePngs(a: Uint8Array, b: Uint8Array, masks: readonly Rect[] = []): Promise<Difference> {
  return compareRaw(await decodePng(a), await decodePng(b), masks);
}
