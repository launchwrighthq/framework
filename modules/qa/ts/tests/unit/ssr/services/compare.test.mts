import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { CHANNEL_TOLERANCE, compareRaw, comparePngs, type RawImage } from '../../../../src/ssr/services/compare.mts';

function filled(width: number, height: number, value: number): RawImage {
  return { width, height, channels: 4, data: new Uint8Array(width * height * 4).fill(value) };
}

/** `image` with the pixels of `rect` set to black. */
function withBlock(image: RawImage, rect: { x: number; y: number; width: number; height: number }): RawImage {
  const data = new Uint8Array(image.data);
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) data.fill(0, (y * image.width + x) * 4, (y * image.width + x) * 4 + 3);
  }
  return { ...image, data };
}

const png = (width: number, height: number, background: string): Promise<Buffer> => sharp({ create: { width, height, channels: 4, background } }).png().toBuffer();

describe('compareRaw', () => {
  it('counts each pixel that differs and gives the share of compared pixels', () => {
    const a = filled(10, 10, 255);
    expect(compareRaw(a, withBlock(a, { x: 2, y: 3, width: 2, height: 5 }))).toEqual({ differing: 10, compared: 100, ratio: 0.1 });
  });

  it('leaves the pixels under a mask out of the comparison', () => {
    const a = filled(10, 10, 255);
    const block = { x: 2, y: 3, width: 2, height: 5 };
    expect(compareRaw(a, withBlock(a, block), [block])).toEqual({ differing: 0, compared: 90, ratio: 0 });
  });

  it('counts the rows that only the taller image has as differing', () => {
    expect(compareRaw(filled(10, 10, 255), filled(10, 12, 255))).toEqual({ differing: 20, compared: 120, ratio: 20 / 120 });
  });

  it('treats a channel difference within the tolerance as the same pixel', () => {
    expect(compareRaw(filled(4, 4, 100), filled(4, 4, 100 + CHANNEL_TOLERANCE)).differing).toBe(0);
    expect(compareRaw(filled(4, 4, 100), filled(4, 4, 101 + CHANNEL_TOLERANCE)).differing).toBe(16);
  });
});

describe('comparePngs', () => {
  it('decodes two PNG screenshots and compares their pixels', async () => {
    const white = await png(20, 10, '#ffffff');
    expect((await comparePngs(white, await png(20, 10, '#ffffff'))).ratio).toBe(0);
    expect((await comparePngs(white, await png(20, 10, '#000000'))).ratio).toBe(1);
  });
});
