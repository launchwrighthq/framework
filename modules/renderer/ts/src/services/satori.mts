import satori from 'satori';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import type { SatoriFont } from './fonts.mts';
import type { RenderNode } from './template.mts';

export interface SvgOptions {
  width: number;
  /** Without a height, satori computes it from the content. */
  height?: number;
  /** In fallback order. Satori needs one font or more. */
  fonts: readonly SatoriFont[];
}

/**
 * Lays out an element tree with satori and gives an SVG. Satori draws text as paths, so the SVG
 * needs no font to rasterize. The tree is plain objects (`{ type, props }`), so no React runtime is needed.
 * Errors: `renderer.font.none`, `renderer.satori.failed`.
 */
export async function svgOf(node: RenderNode, opts: SvgOptions): Promise<string> {
  if (opts.fonts.length === 0) {
    throw new LaunchwrightError('renderer.font.none', 'No font is registered. Add one to config renderer.fonts or call fonts.register().');
  }
  try {
    return await satori(node as unknown as Parameters<typeof satori>[0], {
      width: opts.width,
      ...(opts.height !== undefined ? { height: opts.height } : {}),
      fonts: opts.fonts.map((f) => ({ ...f })),
    });
  } catch (cause) {
    throw new LaunchwrightError('renderer.satori.failed', `satori cannot lay out the element tree: ${messageOf(cause)}`, {
      cause,
    });
  }
}

/** The size of an SVG root from its `width` and `height` attributes. */
export function svgSize(svg: string): { width: number; height: number } {
  const root = /<svg\b[^>]*>/.exec(svg)?.[0] ?? '';
  const width = Number(/\swidth="([\d.]+)"/.exec(root)?.[1] ?? Number.NaN);
  const height = Number(/\sheight="([\d.]+)"/.exec(root)?.[1] ?? Number.NaN);
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    throw new LaunchwrightError('renderer.satori.failed', 'satori gave an SVG without a width and a height');
  }
  return { width, height };
}
