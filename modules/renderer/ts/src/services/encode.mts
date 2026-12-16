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

/** The side in pixels of a square avatar. Telegram shows a profile photo at 640 by 640. */
const AVATAR_SIDE = 640;

/**
 * Turns a picture (PNG, WebP, JPEG, or the first frame of a GIF) into a square JPEG of 640 by 640
 * pixels. It crops the longer side, keeps the centre, and puts white under a transparent pixel.
 */
export async function squareJpeg(picture: Uint8Array): Promise<Uint8Array> {
  try {
    const out = await sharp(picture)
      .rotate()
      .resize(AVATAR_SIDE, AVATAR_SIDE, { fit: 'cover', position: 'centre' })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 90, mozjpeg: true })
      .toBuffer();
    return new Uint8Array(out);
  } catch (cause) {
    throw new LaunchwrightError('renderer.encode.failed', `sharp cannot turn the picture into a square JPEG: ${messageOf(cause)}`, { cause, context: { format: 'jpeg' } });
  }
}
