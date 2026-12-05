import { Resvg, renderAsync, type ResvgRenderOptions } from '@resvg/resvg-js';
import { BaseDriver, LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import { type TextRenderOptions, TextRasterizer } from '../../services/text-raster.mts';
import {
  DEFAULT_MAX_DIMENSION,
  RASTER_SPEC_VERSION,
  type RasterDriver,
  type RasterOptions,
  refuseExternalImages,
  refuseTooLarge,
} from './contract.mts';

/** Config `renderer.raster.drivers.resvg`. */
export const resvgConfig = z.strictObject({
  /** The largest width or height of an SVG. */
  maxDimension: z.number().int().positive().max(16384).default(DEFAULT_MAX_DIMENSION),
});
export type ResvgConfig = z.infer<typeof resvgConfig>;

/**
 * The `resvg` raster driver (`@resvg/resvg-js`, native). It never loads the machine fonts, so a
 * render on a laptop and a render in a container draw the same glyphs. resvg draws nothing for a
 * WOFF or WOFF2 file, with no error, so the font registry accepts TTF and OTF only.
 *
 * The checks parse the SVG on the calling thread. An SVG without `<text>` renders in
 * `renderAsync`, on the libuv thread pool, with no font: satori draws text as paths. An SVG with
 * `<text>` and font files renders in resvg-wasm on a worker thread, which reads each font file
 * once per process. No render blocks the other requests of the process.
 */
export class ResvgRasterDriver extends BaseDriver implements RasterDriver {
  readonly config: ResvgConfig;
  private readonly text = new TextRasterizer();

  constructor(cfg: Record<string, unknown> = {}) {
    super('resvg', RASTER_SPEC_VERSION, ['text']);
    this.config = resvgConfig.parse(cfg);
  }

  async rasterize(svg: string, opts: RasterOptions = {}): Promise<Uint8Array> {
    refuseExternalImages(svg);
    const options = renderOptions(opts);
    let doc: Resvg;
    try {
      // The checks need no font: the size and the images do not depend on the text.
      doc = new Resvg(svg, options);
    } catch (cause) {
      throw new LaunchwrightError('renderer.svg.invalid', `The SVG cannot be parsed: ${messageOf(cause)}`, { cause });
    }
    refuseTooLarge(doc.width, doc.height, this.config.maxDimension);
    const unresolved = doc.imagesToResolve();
    if (unresolved.length > 0) refuseExternalImages(unresolved.map((h) => `href="${h}"`).join(' '));
    const files = opts.fontFiles ?? [];
    if (TEXT_ELEMENT.test(svg) && files.length > 0) {
      const fonts = { files, ...(opts.defaultFontFamily !== undefined ? { defaultFontFamily: opts.defaultFontFamily } : {}) };
      return new Uint8Array(await this.text.render(svg, fonts, textOptions(opts)));
    }
    let image: Awaited<ReturnType<typeof renderAsync>>;
    try {
      image = await renderAsync(svg, options);
    } catch (cause) {
      throw new LaunchwrightError('renderer.svg.invalid', `The SVG cannot be rendered: ${messageOf(cause)}`, { cause });
    }
    return new Uint8Array(image.asPng());
  }

  /** Stops the text worker. A later render starts a new one. */
  close(): Promise<void> {
    return this.text.close();
  }
}

/** A `<text>` element. Only such an SVG needs a font file. */
const TEXT_ELEMENT = /<text[\s>]/;

function textOptions(opts: RasterOptions): TextRenderOptions {
  return { fitTo: { mode: 'original' }, textRendering: 2, ...(opts.background !== undefined ? { background: opts.background } : {}) };
}

/** The resvg-js options. They name no font file: an SVG with `<text>` and fonts goes to the worker. */
function renderOptions(opts: RasterOptions): ResvgRenderOptions {
  return {
    ...textOptions(opts),
    logLevel: 'off',
    font: {
      loadSystemFonts: false,
      ...(opts.defaultFontFamily !== undefined ? { defaultFontFamily: opts.defaultFontFamily, sansSerifFamily: opts.defaultFontFamily } : {}),
    },
  };
}
