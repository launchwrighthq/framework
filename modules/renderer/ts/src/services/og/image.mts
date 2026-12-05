// Images in og templates: a `data:` URI (the rasterizer fetches nothing) with a focal point. The
// cover crop keeps the focal point inside the box, as `object-fit: cover` with a smart position.
import { messageOf, z } from '@launchwrighthq/kernel';
import { pngSize } from '../png.mts';
import type { RenderNode } from '../template.mts';
import { h } from '../template.mts';
import { assertSafeSvg } from './brand.mts';

const DATA_URI = /^data:(image\/(?:png|jpeg|svg\+xml));base64,([A-Za-z0-9+/]+={0,2})$/;

/** The intrinsic size of a PNG, a JPEG or an SVG, or null when the bytes do not say it. */
export function imageSize(type: string, bytes: Buffer): { width: number; height: number } | null {
  if (type === 'image/png') return pngSize(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  if (type === 'image/jpeg') return jpegSize(bytes);
  return svgIntrinsic(bytes.toString('utf8'));
}

function jpegSize(b: Buffer): { width: number; height: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1] as number;
    const length = b.readUInt16BE(i + 2);
    // SOF0 to SOF15, without DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    }
    i += 2 + length;
  }
  return null;
}

function svgIntrinsic(svg: string): { width: number; height: number } | null {
  const root = /<svg\b[^>]*>/.exec(svg)?.[0] ?? '';
  const w = Number(/\swidth="([\d.]+)(?:px)?"/.exec(root)?.[1]);
  const hh = Number(/\sheight="([\d.]+)(?:px)?"/.exec(root)?.[1]);
  if (w > 0 && hh > 0) return { width: w, height: hh };
  const box = /\sviewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*"/.exec(root);
  if (box !== null && Number(box[1]) > 0 && Number(box[2]) > 0) return { width: Number(box[1]), height: Number(box[2]) };
  return null;
}

/** An image prop: a base64 `data:` URI of a PNG, a JPEG or an SVG, with a focal point from 0 to 1. */
export const ogImageSchema = z
  .object({
    src: z.string().max(4_000_000).regex(DATA_URI, 'must be a base64 data: URI of a PNG, a JPEG or an SVG'),
    /** The point to keep in a cover crop: `x` from the left, `y` from the top, each from 0 to 1. */
    focus: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).default({ x: 0.5, y: 0.5 }),
  })
  .superRefine((img, ctx) => {
    const m = DATA_URI.exec(img.src);
    if (m === null) return;
    const bytes = Buffer.from(m[2] ?? '', 'base64');
    if (m[1] === 'image/svg+xml') {
      try {
        assertSafeSvg(bytes.toString('utf8'));
      } catch (err) {
        ctx.addIssue({ code: 'custom', path: ['src'], message: messageOf(err) });
        return;
      }
    }
    if (imageSize(m[1] ?? '', bytes) === null) ctx.addIssue({ code: 'custom', path: ['src'], message: 'the image has no readable width and height' });
  });
export type OgImage = z.output<typeof ogImageSchema>;
export type OgImageInput = z.input<typeof ogImageSchema>;

/** A base64 `data:` URI of an SVG document. */
export function svgDataUri(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

/**
 * The image scaled to cover a box, placed so that the focal point is as near the centre of the box
 * as the edges allow. The box clips the overflow. `style` goes on the box.
 */
export function cover(img: OgImage, box: { width: number; height: number }, style: Record<string, string | number> = {}): RenderNode {
  const m = DATA_URI.exec(img.src);
  const size = m === null ? null : imageSize(m[1] ?? '', Buffer.from(m[2] ?? '', 'base64'));
  const iw = size?.width ?? box.width;
  const ih = size?.height ?? box.height;
  const scale = Math.max(box.width / iw, box.height / ih);
  const w = Math.ceil(iw * scale);
  const hh = Math.ceil(ih * scale);
  const place = (len: number, boxLen: number, f: number): number => Math.round(Math.min(0, Math.max(boxLen - len, boxLen / 2 - f * len)));
  return h(
    'div',
    { style: { display: 'flex', position: 'relative', overflow: 'hidden', width: box.width, height: box.height, ...style } },
    h('img', {
      src: img.src,
      width: w,
      height: hh,
      style: { position: 'absolute', left: place(w, box.width, img.focus.x), top: place(hh, box.height, img.focus.y), width: w, height: hh },
    }),
  );
}
