// The monogram drawings and the theme brand set of `lw theme brand`, moved here from `ui`.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { defineTheme } from '@launchwrighthq/ui/theme';
import { beforeAll, describe, expect, it } from 'vitest';
import { brandOutputs, icoSizes, maskableReach, openFont, pngSize, syncBrandFiles, type BrandOutput } from '../../../../src/build/index.mts';
import { FONT } from '../../../support/paths.mts';

const theme = defineTheme({ name: 'acme', seed: '#c2185b', variant: 'Vibrant' });

async function errorOf(run: () => unknown): Promise<LaunchwrightError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof LaunchwrightError) return error;
    throw error;
  }
  throw new Error('expected a LaunchwrightError');
}

describe('openFont', () => {
  it('outlines text as one path with its ink box', () => {
    const outline = openFont(FONT).outline('Acme', 100, 0, 100);
    expect(outline.d).toMatch(/^M[\d. -]+L/);
    expect(outline.left).toBeGreaterThanOrEqual(0);
    expect(outline.top).toBeGreaterThan(20);
    expect(outline.bottom).toBeGreaterThanOrEqual(100);
    expect(outline.bottom).toBeLessThan(103);
    expect(outline.right).toBeGreaterThan(150);
  });

  it('names a letter the font lacks (the ink check)', async () => {
    const error = await errorOf(() => openFont(FONT).outline('Café', 100, 0, 0));
    expect(error.code).toBe('brand.glyph');
    expect(error.message).toBe('the font has no glyph for "é"');
  });

  it('refuses a WOFF2 font and bytes that are no font', async () => {
    expect((await errorOf(() => openFont(new TextEncoder().encode('wOF2xxxx')))).message).toContain('decompress it to TTF');
    expect((await errorOf(() => openFont(new TextEncoder().encode('hello')))).code).toBe('brand.font');
  });
});

describe('brandOutputs (lw theme brand)', () => {
  let outputs: BrandOutput[];
  let dir: string;

  beforeAll(async () => {
    outputs = brandOutputs({ theme, text: 'Acme', font: FONT });
    dir = mkdtempSync(join(tmpdir(), 'lw-brand-'));
    await syncBrandFiles(dir, outputs);
  });

  it('lists the wordmark, mark, favicon, app, maskable and og files', () => {
    expect(outputs.map((o) => o.path)).toEqual([
      'wordmark.svg',
      'wordmark-dark.svg',
      'mark.svg',
      'favicon.ico',
      'icon-192.png',
      'icon-512.png',
      'apple-touch-icon.png',
      'icon-maskable-192.png',
      'icon-maskable-512.png',
      'og-base.svg',
      'og-base.png',
    ]);
  });

  it('draws the wordmark and the mark in the theme colours, with outlined text and no font reference', () => {
    const word = readFileSync(join(dir, 'wordmark.svg'), 'utf8');
    expect(word).toContain(`fill="${theme.tokens.light.primary}"`);
    expect(readFileSync(join(dir, 'wordmark-dark.svg'), 'utf8')).toContain(`fill="${theme.tokens.dark.primary}"`);
    expect(word).not.toMatch(/<text|font-family/);
    const mark = readFileSync(join(dir, 'mark.svg'), 'utf8');
    expect(mark).toContain('width="96" height="96"');
    expect(mark).toContain(`fill="${theme.tokens.light.primary}"`);
    expect(mark).toContain(`fill="${theme.tokens.light['on-primary']}"`);
  });

  it('writes a favicon.ico of 16, 32 and 48 px and PNGs of the stated sizes', () => {
    expect(icoSizes(readFileSync(join(dir, 'favicon.ico')))).toEqual([16, 32, 48]);
    const sizes: Record<string, number> = { 'icon-192.png': 192, 'icon-512.png': 512, 'apple-touch-icon.png': 180, 'icon-maskable-192.png': 192, 'icon-maskable-512.png': 512 };
    for (const [path, px] of Object.entries(sizes)) expect(pngSize(readFileSync(join(dir, path)))).toEqual({ width: px, height: px });
    expect(pngSize(readFileSync(join(dir, 'og-base.png')))).toEqual({ width: 1200, height: 630 });
  });

  it('keeps the maskable letter inside the 40 % safe circle', () => {
    const font = openFont(FONT);
    for (const px of [192, 512]) expect(maskableReach(font, 'W', px)).toBeLessThanOrEqual(px * 0.4);
  });

  it('a check passes on fresh files and names a stale or missing one, byte for byte', async () => {
    // Its own folder: the other tests read the files of `dir`, and the test order is random.
    const own = mkdtempSync(join(tmpdir(), 'lw-brand-'));
    await syncBrandFiles(own, outputs);
    expect((await syncBrandFiles(own, outputs, { check: true })).stale).toEqual([]);
    writeFileSync(join(own, 'mark.svg'), '<svg/>');
    const png = readFileSync(join(own, 'icon-192.png'));
    png[png.length - 20] = (png[png.length - 20] ?? 0) ^ 0xff;
    writeFileSync(join(own, 'icon-192.png'), png);
    const result = await syncBrandFiles(own, outputs, { check: true });
    expect(result.stale).toEqual([
      { path: 'mark.svg', reason: 'differs' },
      { path: 'icon-192.png', reason: 'differs' },
    ]);
    expect(result.written).toEqual([]);
    expect((await syncBrandFiles(mkdtempSync(join(tmpdir(), 'lw-brand-')), outputs.slice(0, 1), { check: true })).stale).toEqual([{ path: 'wordmark.svg', reason: 'missing' }]);
  });

  it('a brand seed change changes the drawn colours', () => {
    const other = defineTheme({ name: 'acme', seed: '#2e7d32', variant: 'Vibrant' });
    const next = brandOutputs({ theme: other, text: 'Acme', font: FONT });
    const mark = next.find((o) => o.path === 'mark.svg');
    expect(mark && 'text' in mark ? mark.text : '').toContain(`fill="${other.tokens.light.primary}"`);
    expect(other.tokens.light.primary).not.toBe(theme.tokens.light.primary);
  });

  it('refuses an empty text and a letter the font lacks', async () => {
    expect((await errorOf(() => brandOutputs({ theme, text: '  ', font: FONT }))).code).toBe('brand.text');
    expect((await errorOf(() => brandOutputs({ theme, text: 'Ωmega', font: FONT }))).message).toContain('"Ω"');
  });
});
