import { type Driver, LaunchwrightError } from '@launchwrighthq/kernel';

/** The version of the `raster` driver interface. A breaking change bumps it. */
export const RASTER_SPEC_VERSION = '1';

/** The largest width or height of an SVG, by default. A huge canvas would exhaust the process. */
export const DEFAULT_MAX_DIMENSION = 4096;

export interface RasterOptions {
  /** TTF or OTF files for `<text>` elements, in fallback order. The machine fonts are never loaded. */
  fontFiles?: readonly string[];
  /** The family for a `<text>` that names no loaded family. */
  defaultFontFamily?: string;
  /** A CSS colour under the image. Transparent when absent. */
  background?: string;
}

/**
 * Turns an SVG document into a PNG of the size of the root `width` and `height`.
 * Capability `text`: the driver draws `<text>` elements with `fontFiles`.
 * Errors: `renderer.svg.invalid`, `renderer.svg.too_large`, `renderer.svg.external_image`.
 */
export interface RasterDriver extends Driver {
  rasterize(svg: string, opts?: RasterOptions): Promise<Uint8Array>;
}

/**
 * An `href` that is not a `data:` URI or a fragment. The rasterizer fetches nothing, so such an image
 * would draw a transparent hole, or it would read a local file. The SVG is refused instead.
 */
const EXTERNAL_HREF = /\b(?:xlink:)?href\s*=\s*(["'])\s*(?!data:|#)([^"']*)\1/gi;

/** The `href` values of an SVG that point outside the document. */
export function externalHrefs(svg: string): string[] {
  return [...svg.matchAll(EXTERNAL_HREF)].map((m) => m[2] ?? '');
}

/**
 * A DTD can define entities that expand into elements the href check never sees, so an SVG with a
 * DOCTYPE or an ENTITY declaration is refused before any other check.
 */
const DTD = /<!\s*(?:DOCTYPE|ENTITY)\b/i;

/** Throws `renderer.svg.dtd` for a DTD and `renderer.svg.external_image` for an image outside the SVG. */
export function refuseExternalImages(svg: string): void {
  if (DTD.test(svg)) {
    throw new LaunchwrightError('renderer.svg.dtd', 'The SVG has a DOCTYPE or ENTITY declaration. Remove it; a template never needs one.');
  }
  const hrefs = externalHrefs(svg);
  if (hrefs.length > 0) {
    throw new LaunchwrightError('renderer.svg.external_image', `The SVG names ${hrefs.length} image(s) outside itself. Embed each image as a data: URI.`, {
      context: { hrefs: hrefs.slice(0, 5).map((h) => h.slice(0, 120)) },
    });
  }
}

/** Throws `renderer.svg.too_large` when a side is above `max`. */
export function refuseTooLarge(width: number, height: number, max: number): void {
  if (width > max || height > max) {
    throw new LaunchwrightError('renderer.svg.too_large', `The SVG is ${width}x${height}, above the limit of ${max} on a side`, {
      context: { width, height, max },
    });
  }
}
