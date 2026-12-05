import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { i18nCommand } from '../../../src/commands/i18n.command.mts';
import { createLocaleRegistry, createSegmentRule, REGISTRY_DATA, type SegmentRule } from '../../../src/index.mts';
import { CATALOGS, fixture, type SegmentCases } from '../../support/paths.mts';

interface Standalone {
  SUPPORTED_LOCALES: readonly string[];
  DEFAULT_LOCALE: string;
  RTL_LOCALES: readonly string[];
  localeSegment(locale: string): string | undefined;
  localeFromSegment(segment: unknown): string | undefined;
  allLocaleSegments(): Array<{ locale: string; segment: string }>;
}

const CASES = fixture<SegmentCases>('segment-cases.json');

async function generate(set: { locales: string[]; legacy: Record<string, string>; defaultLocale: string }): Promise<{ mod: Standalone; file: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'lw-i18n-segments-'));
  const file = join(dir, 'segments.mjs');
  const legacy = Object.entries(set.legacy).map(([k, v]) => `${k}=${v}`).join(',');
  const args = ['segments', '--locales', set.locales.join(','), '--default', set.defaultLocale, '--out', file];
  if (legacy) args.push('--legacy', legacy);
  const out: string[] = [];
  const code = await i18nCommand.run(args, { cwd: dir, out: (l) => out.push(l), err: (l) => out.push(l) });
  expect({ code, out }).toMatchObject({ code: 0 });
  return { mod: (await import(pathToFileURL(file).href)) as Standalone, file };
}

/** Every input worth asking: each tag, segment, base and legacy key, in three casings, and some plain words. */
function inputs(rule: SegmentRule, legacy: Record<string, string>): string[] {
  const words = new Set<string>(['', 'profile', 'constructor', '__proto__', 'toString', 'hasOwnProperty', 'x', 'en-xx']);
  for (const tag of [...rule.locales, ...REGISTRY_DATA.locales.map((l) => l.tag), ...Object.keys(legacy)]) {
    for (const word of [tag, rule.segment(tag), tag.split('-')[0]!]) {
      words.add(word);
      words.add(word.toUpperCase());
      words.add(word.toLowerCase());
    }
  }
  return [...words];
}

describe('lw i18n segments: the standalone file', () => {
  for (const [name, set] of Object.entries(CASES.sets)) {
    it(`agrees with the module on every supported locale and every input (set ${name})`, async () => {
      const rule = createSegmentRule({ locales: set.locales, legacy: set.legacy });
      const { mod } = await generate(set);
      expect(mod.SUPPORTED_LOCALES).toEqual(set.locales);
      expect(mod.DEFAULT_LOCALE).toBe(set.defaultLocale);
      expect(set.locales.map((l) => [l, mod.localeSegment(l)])).toEqual(set.locales.map((l) => [l, rule.segment(l)]));
      expect(mod.allLocaleSegments()).toEqual(rule.all());
      const words = inputs(rule, set.legacy);
      expect(words.map((w) => [w, mod.localeFromSegment(w)])).toEqual(words.map((w) => [w, rule.fromSegment(w)]));
      const registry = createLocaleRegistry();
      expect(mod.RTL_LOCALES).toEqual(set.locales.filter((l) => registry.dir(l) === 'rtl'));
    });
  }

  it('has no import and answers undefined for a value that is not a string', async () => {
    const { mod, file } = await generate(CASES.sets.regional!);
    expect(readFileSync(file, 'utf8')).not.toMatch(/\bimport\b|\brequire\(/);
    expect(mod.localeFromSegment(undefined)).toBeUndefined();
    expect(mod.localeFromSegment(42)).toBeUndefined();
  });

  it('reads the locales from the catalog folders when --locales is not given', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-i18n-segments-'));
    const file = join(dir, 'out', 'segments.mjs');
    const out: string[] = [];
    const catalogs = CATALOGS;
    const code = await i18nCommand.run(['segments', '--dir', catalogs, '--default', 'en-US', '--out', file], {
      cwd: dir,
      out: (l) => out.push(l),
      err: (l) => out.push(l),
    });
    expect(code).toBe(0);
    expect(out).toEqual([`wrote ${file} (3 locales)`]);
    const mod = (await import(pathToFileURL(file).href)) as Standalone;
    expect(mod.SUPPORTED_LOCALES).toEqual(['de-DE', 'en-US', 'ru-RU']);
  });
});
