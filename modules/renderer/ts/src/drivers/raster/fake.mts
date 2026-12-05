import { BaseDriver, LaunchwrightError } from '@launchwrighthq/kernel';
import { solidPng } from '../../services/png.mts';
import {
  DEFAULT_MAX_DIMENSION,
  RASTER_SPEC_VERSION,
  type RasterDriver,
  type RasterOptions,
  refuseExternalImages,
  refuseTooLarge,
} from './contract.mts';

const ROOT = /^\s*(?:<\?xml[^>]*\?>\s*)?<svg\b([^>]*)>/;

function attribute(attrs: string, name: string): number | undefined {
  const m = new RegExp(`\\b${name}\\s*=\\s*["']\\s*([0-9.]+)(?:px)?\\s*["']`).exec(attrs);
  return m?.[1] === undefined ? undefined : Number(m[1]);
}

/**
 * The `fake` raster driver for tests. It reads the root `width` and `height`, applies the same
 * refusals as `resvg`, and gives a white PNG of that size. It records each call.
 */
export class FakeRasterDriver extends BaseDriver implements RasterDriver {
  readonly calls: Array<{ svg: string; opts: RasterOptions }> = [];
  private readonly maxDimension: number;

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', RASTER_SPEC_VERSION, ['text']);
    this.maxDimension = typeof cfg['maxDimension'] === 'number' ? cfg['maxDimension'] : DEFAULT_MAX_DIMENSION;
  }

  async rasterize(svg: string, opts: RasterOptions = {}): Promise<Uint8Array> {
    this.calls.push({ svg, opts });
    refuseExternalImages(svg);
    const root = ROOT.exec(svg);
    const width = root?.[1] === undefined ? undefined : attribute(root[1], 'width');
    const height = root?.[1] === undefined ? undefined : attribute(root[1], 'height');
    if (width === undefined || height === undefined || width < 1 || height < 1 || !svg.trimEnd().endsWith('</svg>')) {
      throw new LaunchwrightError('renderer.svg.invalid', 'The SVG cannot be parsed: the root svg element needs a width, a height and an end tag');
    }
    refuseTooLarge(width, height, this.maxDimension);
    return solidPng(Math.ceil(width), Math.ceil(height));
  }
}
