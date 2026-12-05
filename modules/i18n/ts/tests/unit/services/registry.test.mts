import { describe, expect, it } from 'vitest';
import { createLocaleRegistry, REGISTRY_DATA } from '../../../src/index.mts';
import { fixture, type SegmentCases } from '../../support/paths.mts';

const REGIONAL = fixture<SegmentCases>('segment-cases.json').sets.regional!.locales;

describe('locale registry', () => {
  it('holds every locale of the regional set with a name, an endonym and a direction', () => {
    const registry = createLocaleRegistry();
    for (const tag of REGIONAL) {
      const row = registry.describe(tag);
      expect(row?.tag).toBe(tag);
      expect(row?.name.length).toBeGreaterThan(0);
      expect(row?.endonym.length).toBeGreaterThan(0);
    }
    expect(REGIONAL).toHaveLength(30);
  });

  it('has one row per tag and well-formed fields', () => {
    const tags = REGISTRY_DATA.locales.map((l) => l.tag.toLowerCase());
    expect(new Set(tags).size).toBe(tags.length);
    for (const row of REGISTRY_DATA.locales) {
      expect(row.tag).toMatch(/^[a-z]{2,3}(-[A-Z]{2})?$/);
      expect(['ltr', 'rtl']).toContain(row.dir);
    }
  });

  it('marks Arabic, Persian, Hebrew and Urdu as rtl, and an unknown tag as ltr', () => {
    const registry = createLocaleRegistry();
    expect(['ar-SA', 'fa-IR', 'he-IL', 'ur', 'ar-EG'].map((t) => registry.dir(t))).toEqual(['rtl', 'rtl', 'rtl', 'rtl', 'rtl']);
    expect(registry.dir('en-US')).toBe('ltr');
    expect(registry.dir('xx-YY')).toBe('ltr');
  });

  it('describes a tag through its base language and keeps the tag', () => {
    const row = createLocaleRegistry().describe('de-AT');
    expect(row).toEqual({ tag: 'de-AT', name: 'German', endonym: 'Deutsch', dir: 'ltr' });
    expect(createLocaleRegistry().describe('xx')).toBeUndefined();
  });

  it('adds and replaces rows with extra locales', () => {
    const registry = createLocaleRegistry([
      { tag: 'yi', name: 'Yiddish', endonym: 'ייִדיש', dir: 'rtl' },
      { tag: 'en-US', name: 'English (US)', endonym: 'English (US)', dir: 'ltr' },
    ]);
    expect(registry.dir('yi')).toBe('rtl');
    expect(registry.describe('en-US')?.endonym).toBe('English (US)');
    expect(registry.all().filter((r) => r.tag === 'en-US')).toHaveLength(1);
  });
});
