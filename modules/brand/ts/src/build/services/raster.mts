// SVG to PNG with resvg, and the .ico container. resvg gives the same bytes on every platform for
// one resvg version, so `lw brand check` compares PNG files byte for byte. It never loads the
// machine fonts: a master must hold outlines, not text.
import { createRequire } from 'node:module';
import { Resvg, type ResvgRenderOptions } from '@resvg/resvg-js';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';

function resvg(svg: string, width: number, background?: string): Resvg {
  const opts: ResvgRenderOptions = { fitTo: { mode: 'width', value: width }, font: { loadSystemFonts: false }, logLevel: 'off' };
  if (background !== undefined) opts.background = background;
  try {
    return new Resvg(svg, opts);
  } catch (cause) {
    throw new LaunchwrightError('brand.svg', `resvg cannot parse the SVG: ${messageOf(cause)}`, { cause });
  }
}

/** The SVG as a PNG `width` pixels wide (the height follows the SVG's aspect). */
export function renderPng(svg: string, width: number, background?: string): Buffer {
  return Buffer.from(resvg(svg, width, background).render().asPng());
}

/** The SVG rendered `width` pixels wide, as RGBA pixels. */
export function renderPixels(svg: string, width: number): { width: number; height: number; pixels: Buffer } {
  const image = resvg(svg, width).render();
  return { width: image.width, height: image.height, pixels: Buffer.from(image.pixels) };
}

/** The width and height in the IHDR chunk of a PNG. Throws when the bytes are not a PNG. */
export function pngSize(png: Buffer): { width: number; height: number } {
  if (png.length < 24 || png.toString('latin1', 1, 4) !== 'PNG' || png.toString('latin1', 12, 16) !== 'IHDR') {
    throw new LaunchwrightError('brand.png', 'the file is not a PNG');
  }
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/** An .ico of PNG payloads, one directory entry per size. */
export function encodeIco(images: Array<{ size: number; png: Buffer }>): Buffer {
  const dir = Buffer.alloc(6 + images.length * 16);
  dir.writeUInt16LE(0, 0);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(images.length, 4);
  let offset = dir.length;
  images.forEach(({ size, png: payload }, i) => {
    const at = 6 + i * 16;
    dir.writeUInt8(size % 256, at);
    dir.writeUInt8(size % 256, at + 1);
    dir.writeUInt8(0, at + 2);
    dir.writeUInt8(0, at + 3);
    dir.writeUInt16LE(1, at + 4);
    dir.writeUInt16LE(32, at + 6);
    dir.writeUInt32LE(payload.length, at + 8);
    dir.writeUInt32LE(offset, at + 12);
    offset += payload.length;
  });
  return Buffer.concat([dir, ...images.map((image) => image.png)]);
}

/** The sizes in an .ico's directory. Throws when the file is not an icon. */
export function icoSizes(file: Buffer): number[] {
  if (file.length < 6 || file.readUInt16LE(2) !== 1) throw new LaunchwrightError('brand.ico', 'the file is not an .ico');
  return Array.from({ length: file.readUInt16LE(4) }, (_, i) => file.readUInt8(6 + i * 16) || 256);
}

/** The machine that renders: `render-env.json` records it beside the masters. */
export interface RenderEnv {
  platform: string;
  arch: string;
  resvg: string;
}

/** The render environment of this process. */
export function renderEnv(): RenderEnv {
  const require = createRequire(import.meta.url);
  const pkg = require('@resvg/resvg-js/package.json') as { version: string };
  return { platform: process.platform, arch: process.arch, resvg: pkg.version };
}

/** One line for a message, for example `linux/x64 resvg@2.6.2`. */
export function renderIdentity(env: RenderEnv): string {
  return `${env.platform}/${env.arch} resvg@${env.resvg}`;
}
