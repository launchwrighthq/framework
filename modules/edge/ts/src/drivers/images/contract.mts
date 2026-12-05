import { z } from '@launchwrighthq/kernel';
import type { EdgeDriver } from '../../services/driver.mts';
import type { EdgeState } from '../../services/state.mts';

/** The version of the `images` driver interface. A breaking change bumps it. */
export const IMAGES_SPEC_VERSION = '1';

/** `[images]` settings: image resizing at the edge on or off. */
export const imagesSettings = z.strictObject({
  enabled: z.boolean().default(true),
});
export type ImagesSettings = z.infer<typeof imagesSettings>;

export function imagesState(s: ImagesSettings): EdgeState {
  return { resizing: s.enabled ? 'on' : 'off' };
}

export interface ImageOptions {
  width: number;
  /** 1 to 100. */
  quality?: number;
  /** `auto` picks AVIF or WebP from the `Accept` header where the provider can. */
  format?: 'auto' | 'webp' | 'avif' | 'jpeg';
}

/** Resizes images at the edge. */
export interface ImagesDriver extends EdgeDriver<ImagesSettings> {
  /** The URL of the resized image. `src` is the absolute URL of the original on the CDN host. */
  url(src: string, opts: ImageOptions): string;
}

/** The query form of Fastly Image Optimizer and Bunny Optimizer: `?width=W&quality=Q&format=F`. */
export function queryImageUrl(src: string, opts: ImageOptions, formatName: (f: NonNullable<ImageOptions['format']>) => string | undefined): string {
  const url = new URL(src);
  url.searchParams.set('width', String(opts.width));
  if (opts.quality !== undefined) url.searchParams.set('quality', String(opts.quality));
  const format = opts.format === undefined ? undefined : formatName(opts.format);
  if (format !== undefined) url.searchParams.set('format', format);
  return url.toString();
}
