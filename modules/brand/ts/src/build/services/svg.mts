// Text operations on master SVG files: the checks a master must pass, its box, nesting it in
// another drawing, and the tile of `logo-square.svg`.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { num } from './outline.mts';

/** The box and the content of an SVG document. */
export interface SvgBox {
  /** The viewBox: x, y, width, height. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Everything between the root `<svg ...>` and `</svg>`. */
  inner: string;
}

const ROOT = /<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/;

function attr(attrs: string, name: string): string | undefined {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(attrs)?.[1];
}

/**
 * Throws LaunchwrightError `brand.master` when `text` cannot be a master: no root `<svg>`, a
 * `<text>` element (resvg loads no machine font, so the text would vanish), or a link to a file
 * or URL (the build reads nothing but the masters).
 */
export function assertMaster(text: string, where: string): void {
  const fail = (reason: string): never => {
    throw new LaunchwrightError('brand.master', `${where}: ${reason}`, { context: { file: where } });
  };
  if (!ROOT.test(text)) fail('has no root <svg> element');
  if (/<text\b/.test(text)) fail('holds a <text> element; outline the text, because the build loads no font');
  const external = /\b(?:xlink:)?href="(?!#|data:)([^"]*)"/.exec(text);
  if (external) fail(`links to ${external[1]}; embed the image as a data: URI or draw it`);
}

/** The viewBox and the content of `text`. Throws `brand.master` when the box cannot be read. */
export function svgBox(text: string, where: string): SvgBox {
  const root = ROOT.exec(text);
  if (!root) throw new LaunchwrightError('brand.master', `${where}: has no root <svg> element`, { context: { file: where } });
  const attrs = root[1] ?? '';
  const inner = root[2] ?? '';
  const view = attr(attrs, 'viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (view && view.length === 4 && view.every(Number.isFinite)) {
    const [x, y, w, h] = view as [number, number, number, number];
    if (w > 0 && h > 0) return { x, y, w, h, inner };
  }
  const w = Number.parseFloat(attr(attrs, 'width') ?? '');
  const h = Number.parseFloat(attr(attrs, 'height') ?? '');
  if (w > 0 && h > 0) return { x: 0, y: 0, w, h, inner };
  throw new LaunchwrightError('brand.master', `${where}: the root <svg> has no viewBox and no width and height`, { context: { file: where } });
}

/** `box` drawn into the rectangle (x, y, w, h) of another drawing, keeping its aspect. */
export function nest(box: SvgBox, x: number, y: number, w: number, h: number): string {
  return `<svg x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" viewBox="${num(box.x)} ${num(box.y)} ${num(box.w)} ${num(box.h)}" preserveAspectRatio="xMidYMid meet">${box.inner}</svg>`;
}

/** The width of `box` drawn at height `h`. */
export const widthAt = (box: SvgBox, h: number): number => (box.w * h) / box.h;

/** The tile `<rect>` of `logo-square.svg`: the first rect with an `rx`. */
function tileRect(text: string, where: string): { match: string; index: number } {
  const rect = /<rect\b[^>]*\srx="[^"]*"[^>]*\/?>/.exec(text);
  if (!rect) {
    throw new LaunchwrightError('brand.master', `${where}: has no tile <rect> with rx; the square logo is a rounded tile that carries the mark`, {
      context: { file: where },
    });
  }
  return { match: rect[0], index: rect.index };
}

/** `logo-square.svg` with its tile corners squared: iOS and Android crop the corners themselves. */
export function squareTile(text: string, where: string): string {
  const { match, index } = tileRect(text, where);
  const squared = match.replace(/\srx="[^"]*"/, ' rx="0"').replace(/\sry="[^"]*"/, ' ry="0"');
  return text.slice(0, index) + squared + text.slice(index + match.length);
}

/** The fill of the tile `<rect>` of `logo-square.svg`, as written (a colour or a `url(#id)`). */
export function tileFill(text: string, where: string): string {
  const fill = attr(` ${tileRect(text, where).match.slice(5)}`, 'fill');
  if (fill === undefined) throw new LaunchwrightError('brand.master', `${where}: the tile <rect> has no fill`, { context: { file: where } });
  return fill;
}

/** `logo-square.svg` without its tile, so a render shows the ink of the mark alone. */
export function withoutTile(text: string, where: string): string {
  const { match, index } = tileRect(text, where);
  return text.slice(0, index) + text.slice(index + match.length);
}

/** An SVG as a CSS `url()` with a data URI. */
export function cssDataUri(text: string): string {
  return `url("data:image/svg+xml,${encodeURIComponent(text.trim())}")`;
}
