// The square JPEG of an avatar: any picture becomes a JPEG of 640 by 640 pixels that keeps the centre.
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { squareJpeg } from '../../../src/services/encode.mts';
import { solidPng } from '../../../src/services/png.mts';

describe('squareJpeg', () => {
  it('turns a wide transparent PNG into a square JPEG on white', async () => {
    const out = await squareJpeg(solidPng(40, 20, [0, 0, 0, 0]));
    expect([...out.slice(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(await sharp(out).metadata()).toMatchObject({ format: 'jpeg', width: 640, height: 640 });
    const { data } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(250);
  });

  it('refuses bytes that are not a picture with renderer.encode.failed', async () => {
    await expect(squareJpeg(new Uint8Array([1, 2, 3]))).rejects.toMatchObject({ code: 'renderer.encode.failed' });
  });
});
