// The template masters of `lw brand new <slug>`: a monogram mark, the square tile, the two
// lockups and a splash ground, drawn from the brand name, a font and the palette. They are a
// start. A designer replaces each file; the build then derives from the new bytes.
import type { ThemeTokens } from '@launchwrighthq/ui';
import { assertMaskable, markLetter, MARK_BOX, svg, tileBody } from './monogram.mts';
import { openFont, type BrandFont } from './outline.mts';

/** The template font: Noto Sans, Basic Latin, under the SIL Open Font License. */
export const TEMPLATE_FONT = new URL('../../../templates/fonts/NotoSans-Subset.ttf', import.meta.url);
export const TEMPLATE_FONT_LICENCE = new URL('../../../templates/fonts/OFL.txt', import.meta.url);
export const TEMPLATE_FONT_FAMILY = 'Noto Sans';

/** The lockup: the tile at 64 units and the name with an ink height of 36, 20 units apart. */
function lockup(font: BrandFont, text: string, tokens: ThemeTokens, ink: string): string {
  const tile = 64;
  const gap = 20;
  const probe = font.outline(text, 100, 0, 0);
  const size = (100 * 36) / (probe.bottom - probe.top);
  const sized = font.outline(text, size, 0, 0);
  const word = font.outline(text, size, tile + gap - sized.left, tile / 2 - (sized.top + sized.bottom) / 2);
  const width = Math.ceil(word.right);
  return svg(width, tile, `${tileBody(font, markLetter(text), tokens.light, tile, 0.5, 14)}<path d="${word.d}" fill="${ink}"/>`);
}

/** A vertical splash ground: the dark surface into the dark primary container. */
function splashGround(tokens: ThemeTokens): string {
  return svg(
    1080,
    1920,
    '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">' +
      `<stop offset="0" stop-color="${tokens.dark.surface}"/><stop offset="1" stop-color="${tokens.dark['primary-container']}"/>` +
      '</linearGradient></defs><rect width="1080" height="1920" fill="url(#g)"/>',
  );
}

/**
 * The master files of a new brand, by path in its folder. Throws `brand.glyph` when the font has
 * no glyph for a letter of the name, and `brand.maskable` when the mark leaves the safe circle.
 */
export function templateMasters(name: string, font: Uint8Array, tokens: ThemeTokens): Array<{ path: string; text: string }> {
  const face = openFont(font);
  const letter = markLetter(name);
  assertMaskable(face, letter);
  return [
    { path: 'logo-light.svg', text: lockup(face, name, tokens, tokens.dark['on-surface']) },
    { path: 'logo-dark.svg', text: lockup(face, name, tokens, tokens.light['on-surface']) },
    { path: 'mark.svg', text: svg(MARK_BOX, MARK_BOX, tileBody(face, letter, tokens.light, MARK_BOX, 0.5, 22)) },
    { path: 'logo-square.svg', text: svg(256, 256, tileBody(face, letter, tokens.light, 256, 0.5, 56)) },
    { path: 'splash/ground.svg', text: splashGround(tokens) },
  ];
}
