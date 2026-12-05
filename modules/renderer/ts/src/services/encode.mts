import sharp from 'sharp';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';

export interface EncodeOptions {
  /** JPEG quality, 1 to 100. */
  jpegQuality: number;
  /** WebP quality, 1 to 100. */
  webpQuality: number;
  /** The colour under a transparent pixel of a JPEG. */
  background: string;
}

/** Turns a PNG into a JPEG or a WebP with sharp. A PNG passes through. */
export async function encodeStill(png: Uint8Array, format: 'png' | 'jpeg' | 'webp', opts: EncodeOptions): Promise<Uint8Array> {
  if (format === 'png') return png;
  try {
    const image = sharp(png);
    const out =
      format === 'jpeg'
        ? await image.flatten({ background: opts.background }).jpeg({ quality: opts.jpegQuality, mozjpeg: true }).toBuffer()
        : await image.webp({ quality: opts.webpQuality }).toBuffer();
    return new Uint8Array(out);
  } catch (cause) {
    throw new LaunchwrightError('renderer.encode.failed', `sharp cannot encode the image as ${format}: ${messageOf(cause)}`, {
      cause,
      context: { format },
    });
  }
}
