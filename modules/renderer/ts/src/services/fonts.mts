import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { svgOf } from './satori.mts';
import { h } from './template.mts';

/** A font weight that satori accepts. */
export type FontWeight = 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;

/** The scripts with a built-in ink sample. A font can name another script and give its own sample. */
export const INK_SAMPLES: Readonly<Record<string, string>> = {
  latin: 'Hamburgefonstiv',
  cyrillic: 'Шрифтжэ',
  greek: 'Γραμματοσειρά',
  cjk: '字体漢',
  arabic: 'خطب',
  hebrew: 'גופן',
  devanagari: 'कखग',
  bengali: 'কখগ',
  tamil: 'கஙச',
  telugu: 'కఖగ',
  thai: 'กขค',
};

const LOCALE_SCRIPT: Readonly<Record<string, string>> = {
  ja: 'cjk',
  zh: 'cjk',
  ko: 'cjk',
  ar: 'arabic',
  fa: 'arabic',
  ur: 'arabic',
  he: 'hebrew',
  ru: 'cyrillic',
  uk: 'cyrillic',
  be: 'cyrillic',
  bg: 'cyrillic',
  sr: 'cyrillic',
  mk: 'cyrillic',
  kk: 'cyrillic',
  ky: 'cyrillic',
  mn: 'cyrillic',
  el: 'greek',
  hi: 'devanagari',
  mr: 'devanagari',
  ne: 'devanagari',
  bn: 'bengali',
  ta: 'tamil',
  te: 'telugu',
  th: 'thai',
};

/** The script of a locale by its language subtag: `ru-RU` gives `cyrillic`, `pt-BR` gives `latin`. */
export function scriptOfLocale(locale: string): string {
  const lang = locale.toLowerCase().split(/[-_]/)[0] ?? '';
  return LOCALE_SCRIPT[lang] ?? 'latin';
}

export interface FontSpec {
  /** The family name that templates use in `fontFamily`. */
  family: string;
  /** The scripts that the font draws, for example `['latin', 'cyrillic']`. */
  scripts: readonly string[];
  /** A TTF or OTF file. A relative path starts at the working directory. resvg draws SVG `<text>` only from a path. */
  path?: string;
  /** The font bytes, when no path is given. */
  data?: Uint8Array;
  weight?: FontWeight;
  style?: 'normal' | 'italic';
}

export interface RegisteredFont {
  readonly family: string;
  readonly scripts: readonly string[];
  readonly path?: string;
  readonly data: Uint8Array;
  readonly weight: FontWeight;
  readonly style: 'normal' | 'italic';
}

/** The satori font entry. */
export interface SatoriFont {
  name: string;
  data: Buffer;
  weight: FontWeight;
  style: 'normal' | 'italic';
}

/**
 * Throws `renderer.font.format` unless the bytes are a TTF or an OTF. resvg draws nothing for a
 * WOFF or WOFF2 glyph and reports no error, and satori cannot read WOFF2 or a collection.
 */
export function assertFontFormat(data: Uint8Array, where: string): 'ttf' | 'otf' {
  const tag = data.length >= 4 ? Buffer.from(data.subarray(0, 4)).toString('latin1') : '';
  if (tag === '\x00\x01\x00\x00' || tag === 'true') return 'ttf';
  if (tag === 'OTTO') return 'otf';
  const named: Record<string, string> = { wOFF: 'WOFF', wOF2: 'WOFF2', ttcf: 'a font collection (TTC)' };
  const what = named[tag] ?? 'not a font file';
  throw new LaunchwrightError('renderer.font.format', `${where} is ${what}. Give a TTF or an OTF file: resvg draws nothing for WOFF glyphs.`, {
    context: { font: where },
  });
}

/** A code point that no font has: satori draws the notdef glyph of the first font for it. */
const NOTDEF_PROBE = '\u{10FFFD}';
/** Marks and joiners have no ink of their own, so the ink check skips them, as it skips white space. */
const NO_INK = /[\p{M}\p{Cf}\s]/u;

export interface InkResult {
  /** The characters that draw as the notdef box or draw nothing. */
  missing: string[];
}

/**
 * The fonts of the renderer, by script, with fallbacks. `forLocale` orders the fonts for a locale:
 * the fonts of its script first, then the Latin fonts, then the rest, each group in the order of
 * registration. Satori takes a missing glyph from the next font of that list.
 */
export class FontRegistry {
  private readonly fonts: RegisteredFont[] = [];
  private readonly drawn = new Map<string, string>();

  /** Adds a font. Throws `renderer.font.read` for a file that cannot be read and `renderer.font.format` for a WOFF. */
  register(spec: FontSpec): RegisteredFont {
    const where = spec.path ?? `font "${spec.family}"`;
    let data = spec.data;
    let path: string | undefined;
    if (data === undefined) {
      if (spec.path === undefined) {
        throw new LaunchwrightError('renderer.font.read', `Font "${spec.family}" needs a path or data`, { context: { family: spec.family } });
      }
      path = resolve(spec.path);
      try {
        data = new Uint8Array(readFileSync(path));
      } catch (cause) {
        throw new LaunchwrightError('renderer.font.read', `Cannot read font file ${spec.path}: ${messageOf(cause)}`, {
          cause,
          context: { path: spec.path },
        });
      }
    } else if (spec.path !== undefined) {
      path = resolve(spec.path);
    }
    assertFontFormat(data, where);
    if (spec.scripts.length === 0) {
      throw new LaunchwrightError('renderer.font.scripts', `Font "${spec.family}" names no script`, { context: { family: spec.family } });
    }
    const font: RegisteredFont = {
      family: spec.family,
      scripts: [...spec.scripts],
      ...(path !== undefined ? { path } : {}),
      data,
      weight: spec.weight ?? 400,
      style: spec.style ?? 'normal',
    };
    this.fonts.push(font);
    this.drawn.clear();
    return font;
  }

  list(): readonly RegisteredFont[] {
    return this.fonts;
  }

  /** The scripts that at least one font draws. */
  scripts(): string[] {
    return [...new Set(this.fonts.flatMap((f) => f.scripts))];
  }

  /** The fonts in fallback order for a locale. */
  forLocale(locale: string): RegisteredFont[] {
    const script = scriptOfLocale(locale);
    const first = this.fonts.filter((f) => f.scripts.includes(script));
    const latin = this.fonts.filter((f) => !first.includes(f) && f.scripts.includes('latin'));
    return [...first, ...latin, ...this.fonts.filter((f) => !first.includes(f) && !latin.includes(f))];
  }

  /** A CSS `font-family` value for a locale: the families in fallback order, each quoted. */
  fontFamily(locale: string): string {
    return [...new Set(this.forLocale(locale).map((f) => f.family))].map((f) => `'${f.replaceAll("'", '')}'`).join(', ');
  }

  /** The satori fonts for a locale, in fallback order. */
  satoriFonts(locale: string): SatoriFont[] {
    return this.forLocale(locale).map(toSatori);
  }

  /** The font files for resvg, in fallback order for a locale. A font without a path is left out. */
  fontFiles(locale: string): string[] {
    return this.forLocale(locale).flatMap((f) => (f.path === undefined ? [] : [f.path]));
  }

  /**
   * Draws each character of `text` alone and compares its outline with the outline of a code point
   * that no font has (the notdef box). A character that draws the notdef box, or draws nothing, is
   * missing. White space, marks and format characters are skipped.
   */
  async inkCheck(text: string, opts: { locale?: string; fonts?: readonly RegisteredFont[] } = {}): Promise<InkResult> {
    const fonts = opts.fonts ?? this.forLocale(opts.locale ?? 'en');
    if (fonts.length === 0) {
      throw new LaunchwrightError('renderer.font.none', 'No font is registered. Add one to config renderer.fonts or call fonts.register().');
    }
    const satori = fonts.map(toSatori);
    const set = fonts.map((f) => `${f.family}/${f.weight}/${f.style}/${f.path ?? f.data.byteLength}`).join('|');
    const outline = async (ch: string): Promise<string> => {
      const key = `${set}\n${ch}`;
      const known = this.drawn.get(key);
      if (known !== undefined) return known;
      const svg = await svgOf(h('div', { style: { display: 'flex', fontSize: 48, color: '#000' } }, ch), { width: 64, height: 64, fonts: satori });
      const paths = [...svg.matchAll(/\sd="([^"]*)"/g)].map((m) => m[1]).join('|');
      this.drawn.set(key, paths);
      return paths;
    };
    const notdef = await outline(NOTDEF_PROBE);
    const chars = [...new Set([...text])].filter((ch) => !NO_INK.test(ch));
    const drawn = await Promise.all(chars.map(async (ch) => ({ ch, paths: await outline(ch) })));
    return { missing: drawn.filter((d) => d.paths === '' || d.paths === notdef).map((d) => d.ch) };
  }

  /** Throws `renderer.font.tofu` when a character of `text` has no glyph in the fonts of the locale. */
  async assertInk(text: string, locale = 'en'): Promise<void> {
    const { missing } = await this.inkCheck(text, { locale });
    if (missing.length > 0) throw tofuError(missing, `locale ${locale}`);
  }

  /**
   * Checks each font against the ink sample of each script it names. A font that names a script
   * it cannot draw, or a file that draws nothing, throws `renderer.font.tofu`.
   */
  async checkScripts(samples: Readonly<Record<string, string>> = {}): Promise<void> {
    for (const font of this.fonts) await this.checkFont(font, samples);
  }

  /** Checks one font against the ink sample of each script it names. A script without a sample is skipped. */
  async checkFont(font: RegisteredFont, samples: Readonly<Record<string, string>> = {}): Promise<void> {
    for (const script of font.scripts) {
      const sample = samples[script] ?? INK_SAMPLES[script];
      if (sample === undefined) continue;
      const { missing } = await this.inkCheck(sample, { fonts: [font] });
      if (missing.length > 0) throw tofuError(missing, `font "${font.family}" (${font.path ?? 'data'}) for script ${script}`);
    }
  }
}

function toSatori(f: RegisteredFont): SatoriFont {
  return { name: f.family, data: Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength), weight: f.weight, style: f.style };
}

function tofuError(missing: string[], where: string): LaunchwrightError {
  const list = missing.map((ch) => `U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')} ${ch}`);
  return new LaunchwrightError('renderer.font.tofu', `${where} draws no glyph for ${list.join(', ')}`, {
    context: { missing: missing.map((ch) => ch.codePointAt(0)) },
  });
}
