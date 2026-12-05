// Text to one SVG path, shaped with harfbuzzjs from a TTF or OTF font. It moved here from `ui`.
// A WOFF2 font must be decompressed first.
import * as hb from 'harfbuzzjs';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** One path and its ink box, in the units of the caller (pixels of the SVG). */
export interface Outline {
  d: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** A font that draws text as outlines. */
export interface BrandFont {
  /** `text` at `size` px, its baseline starting at (x, baseline). */
  outline(text: string, size: number, x: number, baseline: number): Outline;
}

/** A number for SVG output: two decimals, no negative zero. */
export const num = (n: number): string => `${Math.round(n * 100) / 100 || 0}`;

/** Opens a TTF or OTF font. Throws LaunchwrightError `brand.font` when the bytes are not a font. */
export function openFont(data: Uint8Array): BrandFont {
  const tag = String.fromCharCode(...data.subarray(0, 4));
  if (tag !== '\0\u0001\0\0' && tag !== 'OTTO' && tag !== 'true') {
    const hint = tag === 'wOF2' || tag === 'wOFF' ? ' (a WOFF font: decompress it to TTF first)' : '';
    throw new LaunchwrightError('brand.font', `the font is not a TTF or OTF file${hint}`, { context: { tag } });
  }
  const face = new hb.Face(new hb.Blob(data));
  const font = new hb.Font(face);
  return {
    outline(text, size, x, baseline) {
      const buffer = new hb.Buffer();
      buffer.addText(text);
      buffer.guessSegmentProperties();
      hb.shape(font, buffer);
      const glyphs = buffer.getGlyphInfosAndPositions();
      // A cluster is a UTF-16 index (harfbuzzjs adds the text as UTF-16). Glyph 0 is .notdef.
      const missing = glyphs.filter((g) => g.codepoint === 0).map((g) => String.fromCodePoint(text.codePointAt(g.cluster) ?? 0xfffd));
      if (missing.length > 0) {
        throw new LaunchwrightError('brand.glyph', `the font has no glyph for ${missing.map((c) => JSON.stringify(c)).join(', ')}`, {
          context: { text, missing },
        });
      }
      const s = size / face.upem;
      const ink = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
      let pen = 0;
      let d = '';
      for (const glyph of glyphs) {
        for (const command of font.glyphToJson(glyph.codepoint)) {
          const values: string[] = [];
          for (let i = 0; i + 1 < command.values.length; i += 2) {
            const px = x + (pen + (glyph.xOffset ?? 0) + (command.values[i] ?? 0)) * s;
            const py = baseline - ((glyph.yOffset ?? 0) + (command.values[i + 1] ?? 0)) * s;
            ink.left = Math.min(ink.left, px);
            ink.right = Math.max(ink.right, px);
            ink.top = Math.min(ink.top, py);
            ink.bottom = Math.max(ink.bottom, py);
            values.push(num(px), num(py));
          }
          d += command.type + values.join(' ');
        }
        pen += glyph.xAdvance ?? 0;
      }
      if (d === '') throw new LaunchwrightError('brand.glyph', `the text ${JSON.stringify(text)} has no ink`, { context: { text } });
      return { d, ...ink };
    },
  };
}
