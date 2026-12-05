import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { MOTION_SPEC_VERSION, type MotionDriver } from '../drivers/motion/contract.mts';
import { RASTER_SPEC_VERSION, type RasterDriver } from '../drivers/raster/contract.mts';
import { pngSize, solidPng } from '../services/png.mts';

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LaunchwrightError);
  return (err as LaunchwrightError).code;
}

const svg = (w: number, h: number, body = '<rect x="0" y="0" width="10" height="10" fill="#c00"/>'): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;

/**
 * The contract suite of the `raster` driver kind. Every raster driver runs it, `fake` included.
 * A project runs it on its own driver with `runContract(rasterContract, () => new MyDriver())`.
 */
export const rasterContract = defineContract<RasterDriver>('raster', RASTER_SPEC_VERSION, [
  {
    name: 'rasterize gives a PNG of the root width and height',
    async run(d) {
      const png = await d.rasterize(svg(120, 63));
      expect(pngSize(png)).toEqual({ width: 120, height: 63 });
    },
  },
  {
    name: 'an embedded data: image and a fragment reference are accepted',
    async run(d) {
      const data = `data:image/png;base64,${Buffer.from(solidPng(2, 2)).toString('base64')}`;
      const body = `<defs><rect id="r" width="4" height="4"/></defs><use href="#r"/><image href="${data}" width="2" height="2"/>`;
      expect(pngSize(await d.rasterize(svg(20, 20, body)))).toEqual({ width: 20, height: 20 });
    },
  },
  {
    name: 'an image outside the document is refused with renderer.svg.external_image',
    async run(d) {
      for (const href of ['https://example.com/a.png', '/etc/hostname', 'file:///etc/hostname']) {
        expect(await codeOf(d.rasterize(svg(20, 20, `<image href="${href}" width="10" height="10"/>`)))).toBe('renderer.svg.external_image');
      }
      expect(await codeOf(d.rasterize(svg(20, 20, `<image xlink:href='https://example.com/a.png' width="10" height="10"/>`)))).toBe('renderer.svg.external_image');
    },
  },
  {
    name: 'an SVG above the size limit is refused with renderer.svg.too_large',
    async run(d) {
      expect(await codeOf(d.rasterize(svg(20000, 20)))).toBe('renderer.svg.too_large');
    },
  },
  {
    name: 'text that is not an SVG is refused with renderer.svg.invalid',
    async run(d) {
      expect(await codeOf(d.rasterize('not an svg'))).toBe('renderer.svg.invalid');
      expect(await codeOf(d.rasterize('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">'))).toBe('renderer.svg.invalid');
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/raster.cases.json') });

const frame = (w = 8, h = 6): Uint8Array => solidPng(w, h, [10, 20, 30, 255]);

/**
 * The contract suite of the `motion` driver kind. Every motion driver runs it, `fake` included.
 * The `ffmpeg` driver runs it with a fake process runner.
 */
export const motionContract = defineContract<MotionDriver>('motion', MOTION_SPEC_VERSION, [
  {
    name: 'encode gives bytes for each format',
    async run(d) {
      for (const format of ['mp4', 'webm', 'gif'] as const) {
        const out = await d.encode({ frames: [frame(), frame()], fps: 24, format });
        expect(out.length).toBeGreaterThan(0);
      }
    },
  },
  {
    name: 'no frame is refused with renderer.motion.frames',
    async run(d) {
      expect(await codeOf(d.encode({ frames: [], fps: 24, format: 'mp4' }))).toBe('renderer.motion.frames');
    },
  },
  {
    name: 'frames of two sizes and a frame that is not a PNG are refused with renderer.motion.frames',
    async run(d) {
      expect(await codeOf(d.encode({ frames: [frame(8, 6), frame(6, 8)], fps: 24, format: 'mp4' }))).toBe('renderer.motion.frames');
      expect(await codeOf(d.encode({ frames: [new Uint8Array([1, 2, 3])], fps: 24, format: 'mp4' }))).toBe('renderer.motion.frames');
    },
  },
  {
    name: 'an fps outside 1 to 60 is refused with renderer.motion.fps',
    async run(d) {
      expect(await codeOf(d.encode({ frames: [frame()], fps: 0, format: 'mp4' }))).toBe('renderer.motion.fps');
      expect(await codeOf(d.encode({ frames: [frame()], fps: 61, format: 'mp4' }))).toBe('renderer.motion.fps');
      expect(await codeOf(d.encode({ frames: [frame()], fps: 2.5, format: 'mp4' }))).toBe('renderer.motion.fps');
    },
  },
  {
    name: 'an unknown format is refused with renderer.motion.format',
    async run(d) {
      expect(await codeOf(d.encode({ frames: [frame()], fps: 24, format: 'avi' as 'mp4' }))).toBe('renderer.motion.format');
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/motion.cases.json') });
