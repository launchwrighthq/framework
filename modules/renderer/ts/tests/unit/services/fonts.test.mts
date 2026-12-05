import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assertFontFormat, FontRegistry, scriptOfLocale } from '../../../src/index.mts';
import { FONT } from '../../support/renderer.mts';

const bytes = new Uint8Array(readFileSync(FONT));

describe('FontRegistry', () => {
  it('registers a TTF by path and keeps the absolute path for resvg', () => {
    const fonts = new FontRegistry();
    const f = fonts.register({ family: 'Noto Sans', path: FONT, scripts: ['latin'] });
    expect(f.path).toBe(FONT);
    expect(f.weight).toBe(400);
    expect(fonts.fontFiles('en')).toEqual([FONT]);
  });

  it('refuses WOFF, WOFF2, a collection and a file that is not a font with renderer.font.format', () => {
    for (const tag of ['wOFF', 'wOF2', 'ttcf', '<svg']) {
      const data = new Uint8Array([...Buffer.from(tag, 'latin1'), 0, 0, 0, 0]);
      expect(() => new FontRegistry().register({ family: 'X', data, scripts: ['latin'] })).toThrow(expect.objectContaining({ code: 'renderer.font.format' }));
    }
    expect(assertFontFormat(bytes, 'fixture')).toBe('ttf');
  });

  it('refuses a missing file with renderer.font.read', () => {
    expect(() => new FontRegistry().register({ family: 'X', path: '/nonexistent/font.ttf', scripts: ['latin'] })).toThrow(
      expect.objectContaining({ code: 'renderer.font.read' }),
    );
  });

  it('orders fonts by the script of the locale, then Latin, then the rest', () => {
    const fonts = new FontRegistry();
    fonts.register({ family: 'Arabic', data: bytes, scripts: ['arabic'] });
    fonts.register({ family: 'Latin', data: bytes, scripts: ['latin'] });
    fonts.register({ family: 'Cjk', data: bytes, scripts: ['cjk'] });
    fonts.register({ family: 'Cyrillic', data: bytes, scripts: ['cyrillic'] });
    expect(fonts.forLocale('ja-JP').map((f) => f.family)).toEqual(['Cjk', 'Latin', 'Arabic', 'Cyrillic']);
    expect(fonts.forLocale('ru').map((f) => f.family)).toEqual(['Cyrillic', 'Latin', 'Arabic', 'Cjk']);
    expect(fonts.forLocale('pt-BR').map((f) => f.family)).toEqual(['Latin', 'Arabic', 'Cjk', 'Cyrillic']);
    expect(fonts.fontFamily('ar')).toBe("'Arabic', 'Latin', 'Cjk', 'Cyrillic'");
    expect(fonts.fontFiles('en')).toEqual([]);
  });

  it('maps a locale to its script', () => {
    expect(scriptOfLocale('zh-TW')).toBe('cjk');
    expect(scriptOfLocale('uk_UA')).toBe('cyrillic');
    expect(scriptOfLocale('fa')).toBe('arabic');
    expect(scriptOfLocale('de-DE')).toBe('latin');
  });
});

describe('ink check', () => {
  const fonts = new FontRegistry();
  fonts.register({ family: 'Noto Sans', path: FONT, scripts: ['latin', 'cyrillic'] });

  it('finds ink for Latin and Cyrillic text and skips white space', async () => {
    expect(await fonts.inkCheck('Hello, world! Привет, мир')).toEqual({ missing: [] });
    await fonts.assertInk('Съешь же ещё этих мягких булок', 'ru');
  });

  it('reports a CJK, Arabic or Greek character as tofu: it draws the notdef box', async () => {
    expect(await fonts.inkCheck('Hi 字体 خط Ω')).toEqual({ missing: ['字', '体', 'خ', 'ط', 'Ω'] });
    await expect(fonts.assertInk('Price: 字', 'en')).rejects.toThrow(/locale en draws no glyph for U\+5B57 字/);
  });

  it('fails a font that names a script it cannot draw', async () => {
    const wrong = new FontRegistry();
    const f = wrong.register({ family: 'Noto Sans', path: FONT, scripts: ['latin', 'cjk'] });
    await expect(wrong.checkFont(f)).rejects.toThrow(expect.objectContaining({ code: 'renderer.font.tofu' }));
    await wrong.checkFont(f, { cjk: 'ABC' });
  });

  it('passes the checks of each script the fixture font names', async () => {
    await expect(fonts.checkScripts()).resolves.toBeUndefined();
  });
});
