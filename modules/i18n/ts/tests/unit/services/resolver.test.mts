import { LaunchwrightError } from '@launchwrighthq/kernel';
import { sweep } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { createLocaleResolver, parseAcceptLanguage } from '../../../src/index.mts';
import { fixture, type SegmentCases } from '../../support/paths.mts';

const CASES = fixture<SegmentCases>('segment-cases.json');

/** The interface that `http` declares, written out here. The resolver must fit it by shape. */
interface HttpLocaleResolver {
  supported: string[];
  resolve(req: { path: string; cookie?: string; acceptLanguage?: string }): string;
  segment(locale: string): string;
  fromSegment(segment: string): string | undefined;
}

function resolverFor(name: string) {
  const set = CASES.sets[name]!;
  return createLocaleResolver({ locales: set.locales, legacy: set.legacy, defaultLocale: set.defaultLocale });
}

describe('locale resolver', () => {
  it('fits the LocaleResolver interface of http', () => {
    const resolver: HttpLocaleResolver = resolverFor('regional');
    expect(resolver.supported).toHaveLength(30);
    expect(resolver.segment('zh-TW')).toBe('zh-tw');
    expect(resolver.fromSegment('zh')).toBe('zh-TW');
  });

  it('resolves path, then stored choice, then Accept-Language, then the default', async () => {
    await sweep(CASES.resolve, (c) => {
      const req = { path: c.path, ...(c.cookie ? { cookie: c.cookie } : {}), ...(c.acceptLanguage ? { acceptLanguage: c.acceptLanguage } : {}) };
      expect(resolverFor(c.set).resolve(req)).toBe(c.expected);
    });
  });

  it('widens a free-form tag to a supported locale', () => {
    for (const [name, set] of Object.entries(CASES.sets)) {
      const resolver = resolverFor(name);
      for (const [tag, expected] of Object.entries(set.match)) expect(resolver.match(tag), `${name} ${tag}`).toBe(expected ?? undefined);
    }
  });

  it('parses Accept-Language by weight, then by order, without q=0 and *', () => {
    expect(parseAcceptLanguage('de;q=0.5, fr, en;q=0.5, *;q=0.1, ru;q=0')).toEqual(['fr', 'de', 'en']);
    expect(parseAcceptLanguage(`${'xx,'.repeat(5000)}de`)).toEqual(Array(32).fill('xx'));
  });

  it('uses the first locale as the default and the lw_locale cookie by default', () => {
    const resolver = createLocaleResolver({ locales: ['ru-RU', 'en-US'] });
    expect(resolver.defaultLocale).toBe('ru-RU');
    expect(resolver.cookieName).toBe('lw_locale');
    expect(resolver.resolve({ path: '/' })).toBe('ru-RU');
    expect(resolver.dir('ru-RU')).toBe('ltr');
  });

  it('reads the stored choice from a named cookie', () => {
    const resolver = createLocaleResolver({ locales: ['en', 'de'], cookie: 'lang' });
    expect(resolver.resolve({ path: '/', cookie: 'lw_locale=en; lang=de' })).toBe('de');
  });

  it('refuses a default that is not supported, with the config key', () => {
    let error: unknown;
    try {
      createLocaleResolver({ locales: ['en'], defaultLocale: 'de' });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as LaunchwrightError).context.key).toBe('i18n.defaultLocale');
  });
});
