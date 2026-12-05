// The monogram drawings: the wordmark outlined from a font, the mark (the first letter on a
// primary tile), and the theme brand set of `lw theme brand` (wordmark, mark, favicon, app icons,
// maskable icons, og base). It moved here from `ui`. `lw brand new` draws the
// template masters with the same functions.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { ColorRoles, Theme } from '@launchwrighthq/ui';
import { num, openFont, type BrandFont, type Outline } from './outline.mts';
import { encodeIco, renderPixels, renderPng } from './raster.mts';

/** One brand file. A text output and a binary output are both compared byte for byte. */
export type BrandOutput = { path: string; text: string } | { path: string; render: () => Buffer };

export interface BrandInput {
  theme: Theme;
  /** The wordmark text, for example the product name. Its first letter is the mark. */
  text: string;
  /** A TTF or OTF font. */
  font: Uint8Array;
}

/** The mark's box: 96 units. */
export const MARK_BOX = 96;
/** Android keeps a circle of 80 % of the side; the maskable letter must stay inside it. */
export const SAFE_RADIUS = 0.4;
/** The maskable letter's ink height as a share of the side. */
export const MASKABLE_INK = 0.36;

export const svg = (width: number, height: number, body: string, viewBox = `0 0 ${width} ${height}`): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${num(width)}" height="${num(height)}" viewBox="${viewBox}">${body}</svg>\n`;

/** `letter` moved so its ink box is centred on (cx, cy), with ink height `inkHeight`. */
export function centred(font: BrandFont, letter: string, inkHeight: number, cx: number, cy: number): Outline {
  const probe = font.outline(letter, 100, 0, 0);
  const size = (100 * inkHeight) / (probe.bottom - probe.top);
  const placed = font.outline(letter, size, 0, 0);
  const dx = cx - (placed.left + placed.right) / 2;
  const dy = cy - (placed.top + placed.bottom) / 2;
  return font.outline(letter, size, dx, dy);
}

/** The letter on a tile, as SVG elements. `rx` 0 is full bleed (iOS and maskable icons crop the corners). */
export function tileBody(font: BrandFont, letter: string, roles: ColorRoles, side: number, inkShare: number, rx: number): string {
  const glyph = centred(font, letter, side * inkShare, side / 2, side / 2);
  return `<rect width="${side}" height="${side}" rx="${num(rx)}" fill="${roles.primary}"/><path d="${glyph.d}" fill="${roles['on-primary']}"/>`;
}

const tile = (font: BrandFont, letter: string, roles: ColorRoles, side: number, inkShare: number, rx: number): string =>
  svg(side, side, tileBody(font, letter, roles, side, inkShare, rx));

/** The first letter of `text`, the letter of the mark. */
export function markLetter(text: string): string {
  return Array.from(text.trim())[0] ?? '?';
}

/**
 * The furthest inked pixel of the maskable letter from the centre, in pixels, at side `px`.
 * The maskable icon is valid while it stays inside the safe circle (radius 40 % of the side).
 */
export function maskableReach(font: BrandFont, letter: string, px: number): number {
  const glyph = centred(font, letter, px * MASKABLE_INK, px / 2, px / 2);
  return inkReach(svg(px, px, `<path d="${glyph.d}" fill="#000"/>`), px);
}

/** The furthest inked pixel of `source` from its centre, in pixels, rendered `px` wide. */
export function inkReach(source: string, px: number): number {
  const { width, height, pixels } = renderPixels(source, px);
  let reach = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (pixels[(y * width + x) * 4 + 3] === 0) continue;
      reach = Math.max(reach, Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2));
    }
  }
  return reach;
}

/** The wordmark: the text outlined at 64 px, with an 8 px margin round its ink. */
export function wordmark(font: BrandFont, text: string, fill: string): string {
  const probe = font.outline(text, 64, 0, 0);
  const word = font.outline(text, 64, 8 - probe.left, 8 - probe.top);
  return svg(Math.ceil(word.right + 8), Math.ceil(word.bottom + 8), `<path d="${word.d}" fill="${fill}"/>`);
}

/** The og card base: the surface, a primary band, the mark and the wordmark. The renderer adds the text. */
function ogBase(font: BrandFont, theme: Theme, text: string): string {
  const { width, height, padding } = theme.og;
  const roles = theme.tokens.light;
  const markSide = 96;
  const mark = tileBody(font, markLetter(text), roles, markSide, 0.5, 22);
  const word = font.outline(text, 56, 0, 0);
  const wordX = padding + markSide + 24 - word.left;
  const wordY = padding + markSide / 2 - (word.top + word.bottom) / 2;
  const placed = font.outline(text, 56, wordX, wordY);
  return svg(
    width,
    height,
    `<rect width="${width}" height="${height}" fill="${theme.og.background}"/>` +
      `<rect y="${height - 16}" width="${width}" height="16" fill="${theme.og.accent}"/>` +
      `<g transform="translate(${padding} ${padding})">${mark}</g>` +
      `<path d="${placed.d}" fill="${theme.og.foreground}"/>`,
  );
}

/** Throws LaunchwrightError `brand.maskable` when the maskable letter of `font` leaves the safe circle. */
export function assertMaskable(font: BrandFont, letter: string): void {
  for (const px of [192, 512]) {
    const reach = maskableReach(font, letter, px);
    if (reach > px * SAFE_RADIUS) {
      throw new LaunchwrightError('brand.maskable', `the maskable letter reaches ${reach.toFixed(1)} px, past the ${px * SAFE_RADIUS} px safe circle at ${px} px`, {
        context: { letter, px, reach },
      });
    }
  }
}

/**
 * Every file of `lw theme brand`, by path relative to the output folder. Throws LaunchwrightError
 * `brand.glyph` when the font lacks a letter of the text, and `brand.maskable` when the maskable
 * letter leaves the safe circle.
 */
export function brandOutputs(input: BrandInput): BrandOutput[] {
  const text = input.text.trim();
  if (text === '') throw new LaunchwrightError('brand.text', 'the wordmark text is empty');
  const font = openFont(input.font);
  const letter = markLetter(text);
  const { light, dark } = input.theme.tokens;
  assertMaskable(font, letter);

  const markBody = tileBody(font, letter, light, MARK_BOX, 0.5, 22);
  const mark = svg(MARK_BOX, MARK_BOX, markBody);
  const markPng = (px: number) => renderPng(mark, px);
  const square = (path: string, render: () => Buffer): BrandOutput => ({ path, render });
  const og = ogBase(font, input.theme, text);

  return [
    { path: 'wordmark.svg', text: wordmark(font, text, light.primary) },
    { path: 'wordmark-dark.svg', text: wordmark(font, text, dark.primary) },
    { path: 'mark.svg', text: mark },
    { path: 'favicon.ico', render: () => encodeIco([16, 32, 48].map((size) => ({ size, png: markPng(size) }))) },
    square('icon-192.png', () => markPng(192)),
    square('icon-512.png', () => markPng(512)),
    square('apple-touch-icon.png', () => renderPng(tile(font, letter, light, 180, 0.5, 0), 180, light.primary)),
    square('icon-maskable-192.png', () => renderPng(tile(font, letter, light, 192, MASKABLE_INK, 0), 192, light.primary)),
    square('icon-maskable-512.png', () => renderPng(tile(font, letter, light, 512, MASKABLE_INK, 0), 512, light.primary)),
    { path: 'og-base.svg', text: og },
    { path: 'og-base.png', render: () => renderPng(og, input.theme.og.width, input.theme.og.background) },
  ];
}
