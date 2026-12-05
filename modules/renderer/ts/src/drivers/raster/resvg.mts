import { Resvg, renderAsync, type ResvgRenderOptions } from '@resvg/resvg-js';
import { BaseDriver, LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import {
  DEFAULT_MAX_DIMENSION,
  RASTER_SPEC_VERSION,
  type RasterDriver,
  type RasterOptions,
  refuseExternalImages,
  refuseTooLarge,
} from './contract.mts';

/** Config `renderer.raster.drivers.resvg`. */
export const resvgConfig = z.object({
  /** The largest width or height of an SVG. */
  maxDimension: z.number().int().positive().max(16384).default(DEFAULT_MAX_DIMENSION),
});
export type ResvgConfig = z.infer<typeof resvgConfig>;

/**
 * The `resvg` raster driver (`@resvg/resvg-js`, native). It never loads the machine fonts, so a
 * render on a laptop and a render in a container draw the same glyphs. resvg draws nothing for a
 * WOFF or WOFF2 file, with no error, so the font registry accepts TTF and OTF only.
 *
 * The checks parse the SVG on the calling thread. The render runs in `renderAsync`, on the libuv
 * thread pool, so a large render never blocks other requests. An SVG without `<text>` gets no
 * font file: satori draws text as paths, so an og render reads no font file per request.
 */
export class ResvgRasterDriver extends BaseDriver implements RasterDriver {
  readonly config: ResvgConfig;

  constructor(cfg: Record<string, unknown> = {}) {
    super('resvg', RASTER_SPEC_VERSION, ['text']);
    this.config = resvgConfig.parse(cfg);
  }

  async rasterize(svg: string, opts: RasterOptions = {}): Promise<Uint8Array> {
    refuseExternalImages(svg);
    const options = renderOptions(svg, opts);
    let doc: Resvg;
    try {
      // The checks need no font: the size and the images do not depend on the text.
      doc = new Resvg(svg, { ...options, font: { loadSystemFonts: false } });
    } catch (cause) {
      throw new LaunchwrightError('renderer.svg.invalid', `The SVG cannot be parsed: ${messageOf(cause)}`, { cause });
    }
    refuseTooLarge(doc.width, doc.height, this.config.maxDimension);
    const unresolved = doc.imagesToResolve();
    if (unresolved.length > 0) refuseExternalImages(unresolved.map((h) => `href="${h}"`).join(' '));
    let image: Awaited<ReturnType<typeof renderAsync>>;
    try {
      image = await renderAsync(svg, options);
    } catch (cause) {
      throw new LaunchwrightError('renderer.svg.invalid', `The SVG cannot be rendered: ${messageOf(cause)}`, { cause });
    }
    return new Uint8Array(image.asPng());
  }
}

/** A `<text>` element. Only such an SVG needs a font file. */
const TEXT_ELEMENT = /<text[\s>]/;

function renderOptions(svg: string, opts: RasterOptions): ResvgRenderOptions {
  const text = TEXT_ELEMENT.test(svg);
  return {
    fitTo: { mode: 'original' },
    textRendering: 2,
    logLevel: 'off',
    ...(opts.background !== undefined ? { background: opts.background } : {}),
    font: {
      loadSystemFonts: false,
      fontFiles: text ? [...(opts.fontFiles ?? [])] : [],
      ...(opts.defaultFontFamily !== undefined ? { defaultFontFamily: opts.defaultFontFamily, sansSerifFamily: opts.defaultFontFamily } : {}),
    },
  };
}
