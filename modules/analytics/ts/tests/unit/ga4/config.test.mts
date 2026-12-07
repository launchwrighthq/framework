import { BootError, createConfigStore } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { analyticsConfig } from '../../../src/config.mts';
import { ga4Config, ga4SurfaceLoader, ga4Tags } from '../../../src/ga4/index.mts';

const TAGS = {
  web: { measurementId: 'G-WEB1234567', surfaces: ['web'], apiSecret: 'web-secret', loader: 'worker' },
  mini: { measurementId: 'G-MINI123456', surfaces: ['mini'], apiSecret: 'mini-secret', loader: 'main', campaign: { source: 'telegram', medium: 'miniapp' } },
  ads: { measurementId: 'AW-123456789', surfaces: ['web'], kind: 'ads' },
};

function issue(input: unknown): { path: string; message: string } {
  const result = ga4Config.safeParse(input);
  if (result.success) return { path: '', message: 'parsed' };
  const first = result.error.issues[0];
  return { path: (first?.path ?? []).join('.'), message: first?.message ?? '' };
}

describe('ga4Config', () => {
  it('applies the defaults of every key', () => {
    expect(ga4Config.parse({})).toEqual({
      mode: 'hybrid',
      loader: { web: 'worker', mini: 'main' },
      start: 'idle',
      startCeilingMs: 8_000,
      vitals: false,
      strict: false,
      events: {},
      consentDefault: 'denied',
      allowEval: false,
      timeoutMs: 5_000,
      endpoint: 'https://www.google-analytics.com',
      default: 'fake',
      drivers: {},
      server: { collectPath: '/v1/analytics/collect', ratePerMinute: 120 },
    });
  });

  it('parses named tags with their surfaces, kind and loader', () => {
    const cfg = ga4Config.parse({ tags: TAGS });
    expect(cfg.tags?.ads).toEqual({ measurementId: 'AW-123456789', surfaces: ['web'], kind: 'ads' });
    expect(cfg.tags?.mini?.campaign).toEqual({ source: 'telegram', medium: 'miniapp' });
  });

  it('gives a tag without surfaces both surfaces and kind ga4', () => {
    expect(ga4Config.parse({ tags: { one: { measurementId: 'G-ONE1234567' } } }).tags?.one).toEqual({ measurementId: 'G-ONE1234567', surfaces: ['web', 'mini'], kind: 'ga4' });
  });

  it('refuses measurementId and tags together with the tags code', () => {
    expect(issue({ measurementId: 'G-ABC1234567', tags: TAGS })).toEqual({ path: 'tags', message: 'analytics.ga4.tags: set measurementId or tags, not both' });
  });

  it('refuses two loaders on one surface with the loader code', () => {
    const tags = { a: { measurementId: 'G-AAA1234567', surfaces: ['web'], loader: 'worker' }, b: { measurementId: 'G-BBB1234567', loader: 'main' } };
    const found = issue({ tags });
    expect(found.path).toBe('tags.b.loader');
    expect(found.message).toMatch(/^analytics\.ga4\.loader: tags a and b of surface web/);
  });

  it.each([
    ['G-lowercase', 'tags.t.measurementId'],
    ['GTM-ABC123', 'tags.t.measurementId'],
    ['UA-12345-1', 'tags.t.measurementId'],
  ])('refuses the measurement id %s', (measurementId, path) => {
    expect(issue({ tags: { t: { measurementId } } }).path).toBe(path);
  });

  it('refuses a kind that does not match the measurement id', () => {
    expect(issue({ tags: { t: { measurementId: 'AW-123456789' } } }).path).toBe('tags.t.kind');
    expect(issue({ tags: { t: { measurementId: 'G-ABC1234567', kind: 'ads' } } }).path).toBe('tags.t.kind');
  });

  it('refuses a short form id that is not a GA4 stream', () => {
    expect(issue({ measurementId: 'AW-123456789' }).path).toBe('measurementId');
  });

  it('refuses a surface named twice and an unknown surface', () => {
    expect(issue({ tags: { t: { measurementId: 'G-ABC1234567', surfaces: ['web', 'web'] } } }).path).toBe('tags.t.surfaces');
    expect(issue({ tags: { t: { measurementId: 'G-ABC1234567', surfaces: ['tv'] } } }).path).toBe('tags.t.surfaces.0');
  });

  it('refuses an event override name that GA4 refuses', () => {
    expect(issue({ events: { 'bad-name': { via: 'server' } } }).path).toBe('events.bad-name');
  });

  it('refuses a collect path with a query', () => {
    expect(issue({ server: { collectPath: '/collect?x=1' } }).path).toBe('server.collectPath');
  });
});

describe('ga4Tags', () => {
  it('turns the short form into one default tag on every surface', () => {
    expect(ga4Tags(ga4Config.parse({ measurementId: 'G-ABC1234567' }))).toEqual([{ name: 'default', measurementId: 'G-ABC1234567', surfaces: ['web', 'mini'], kind: 'ga4' }]);
  });

  it('lists named tags in config order', () => {
    expect(ga4Tags(ga4Config.parse({ tags: TAGS })).map((t) => t.name)).toEqual(['web', 'mini', 'ads']);
  });

  it('gives no tag without measurementId and tags', () => {
    expect(ga4Tags(ga4Config.parse({}))).toEqual([]);
  });
});

describe('ga4SurfaceLoader', () => {
  it('takes the loader that a tag of the surface sets', () => {
    const cfg = ga4Config.parse({ tags: { mini: { measurementId: 'G-MINI123456', surfaces: ['mini'], loader: 'worker' } } });
    expect([ga4SurfaceLoader(cfg, 'mini'), ga4SurfaceLoader(cfg, 'web')]).toEqual(['worker', 'worker']);
  });

  it('falls back to the loader of the section', () => {
    const cfg = ga4Config.parse({ measurementId: 'G-ABC1234567', loader: { web: 'off' } });
    expect([ga4SurfaceLoader(cfg, 'web'), ga4SurfaceLoader(cfg, 'mini')]).toEqual(['off', 'main']);
  });
});

describe('analyticsConfig', () => {
  it('holds the ga4 section with its defaults', () => {
    expect(analyticsConfig.parse({}).ga4.mode).toBe('hybrid');
  });

  it('fails boot with a BootError that names the key and the ga4 code', () => {
    const sections = [{ section: 'analytics', module: 'analytics', schema: analyticsConfig }];
    const run = () => createConfigStore({ analytics: { ga4: { measurementId: 'G-ABC1234567', tags: TAGS } } }, sections, 'test');
    expect(run).toThrow(BootError);
    expect(run).toThrow(/analytics\.ga4\.tags.*analytics\.ga4\.tags: set measurementId or tags, not both/);
  });
});
