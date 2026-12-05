import { LaunchwrightError } from '@launchwrighthq/kernel';
import { sweep } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { createSegmentRule } from '../../../src/index.mts';
import { fixture, type SegmentCases } from '../../support/paths.mts';

const CASES = fixture<SegmentCases>('segment-cases.json');

function errorOf(fn: () => unknown): LaunchwrightError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(LaunchwrightError);
    return error as LaunchwrightError;
  }
  throw new Error('expected a LaunchwrightError');
}

describe('segment rule', () => {
  for (const [name, set] of Object.entries(CASES.sets)) {
    describe(`set ${name}`, () => {
      const rule = createSegmentRule({ locales: set.locales, legacy: set.legacy });

      it('gives the canonical segment of every locale', () => {
        expect(Object.fromEntries(rule.all().map((r) => [r.locale, r.segment]))).toEqual(set.segments);
        for (const locale of set.locales) expect(rule.segment(locale)).toBe(set.segments[locale]);
      });

      it('reads a segment in any case, as a full tag and as a legacy segment', async () => {
        await sweep(Object.entries(set.fromSegment), ([input, expected]) => expect(rule.fromSegment(input)).toBe(expected ?? undefined));
      });

      it('round-trips every locale through its segment', () => {
        for (const locale of set.locales) expect(rule.fromSegment(rule.segment(locale))).toBe(locale);
      });
    });
  }

  it('spells a shared base in full and keeps a unique base short', () => {
    const rule = createSegmentRule({ locales: ['en-US', 'en-GB', 'de-DE'] });
    expect(rule.all()).toEqual([
      { locale: 'en-US', segment: 'en-us' },
      { locale: 'en-GB', segment: 'en-gb' },
      { locale: 'de-DE', segment: 'de' },
    ]);
    expect(rule.ambiguousBase('EN')).toBe(true);
    expect(rule.fromSegment('en')).toBeUndefined();
  });

  it('refuses an empty list, a bad tag and a duplicate with the config key', () => {
    expect(errorOf(() => createSegmentRule({ locales: [] })).context.key).toBe('i18n.locales');
    expect(errorOf(() => createSegmentRule({ locales: ['en US'] })).code).toBe('i18n.locales.invalid');
    expect(errorOf(() => createSegmentRule({ locales: ['en', 'EN'] })).code).toBe('i18n.locales.duplicate');
  });

  it('refuses a legacy entry that names an unknown locale or shadows a live segment', () => {
    const unknown = errorOf(() => createSegmentRule({ locales: ['zh-CN', 'zh-TW'], legacy: { zh: 'zh-HK' } }));
    expect(unknown.context.key).toBe('i18n.legacy.zh');
    const shadowed = errorOf(() => createSegmentRule({ locales: ['ru-RU', 'de-DE'], legacy: { ru: 'de-DE' } }));
    expect(shadowed.code).toBe('i18n.legacy.shadowed');
  });
});
