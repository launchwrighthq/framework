import { describe, expect, it } from 'vitest';
import { ga4Config, ga4PageSettings, ga4PublicSettings, readGa4Settings } from '../../../../src/ga4/index.mts';

const TAGS = {
  web: { measurementId: 'G-WEB1234567', surfaces: ['web'], apiSecret: 'web-secret', loader: 'worker' },
  mini: { measurementId: 'G-MINI123456', surfaces: ['mini'], apiSecret: 'mini-secret', loader: 'main', campaign: { source: 'telegram', medium: 'miniapp' } },
  ads: { measurementId: 'AW-123456789', surfaces: ['web'], kind: 'ads', events: ['purchase'] },
};

/** A document with one page payload script, as the client page renderer writes it. */
function page(payload: unknown): Pick<Document, 'getElementById'> {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return { getElementById: (id: string) => (id === '__lw_page' ? ({ textContent: text } as HTMLElement) : null) };
}

describe('ga4PublicSettings', () => {
  it('gives each surface its own tags without the API secret', () => {
    const settings = ga4PublicSettings(ga4Config.parse({ tags: TAGS, start: 'signal', vitals: true }));
    expect(settings.surfaces).toEqual({
      web: {
        loader: 'worker',
        tags: [
          { name: 'web', measurementId: 'G-WEB1234567', kind: 'ga4' },
          { name: 'ads', measurementId: 'AW-123456789', kind: 'ads', events: ['purchase'] },
        ],
      },
      mini: { loader: 'main', tags: [{ name: 'mini', measurementId: 'G-MINI123456', kind: 'ga4', campaign: { source: 'telegram', medium: 'miniapp' } }] },
    });
    expect(JSON.stringify(settings)).not.toContain('secret');
  });

  it('carries the mode, start, vitals and collect path of the section', () => {
    const cfg = ga4Config.parse({ measurementId: 'G-ABC1234567', mode: 'server', start: 'consent', vitals: true, strict: true, events: { purchase: { via: 'server' } }, server: { collectPath: '/c' } });
    const { surfaces, ...rest } = ga4PublicSettings(cfg);
    expect(rest).toEqual({ measurementId: 'G-ABC1234567', mode: 'server', start: 'consent', startCeilingMs: 8_000, vitals: true, strict: true, events: { purchase: { via: 'server' } }, collectPath: '/c' });
    expect(surfaces.mini.tags).toEqual([{ name: 'default', measurementId: 'G-ABC1234567', kind: 'ga4' }]);
  });

  it('carries the server container address when the section sets one', () => {
    const cfg = ga4Config.parse({ measurementId: 'G-ABC1234567', serverContainerUrl: 'https://sgtm.example.test' });
    expect(ga4PublicSettings(cfg).serverContainerUrl).toBe('https://sgtm.example.test');
  });
});

describe('ga4PageSettings', () => {
  it('flattens the settings of one surface', () => {
    const page = ga4PageSettings(ga4PublicSettings(ga4Config.parse({ tags: TAGS })), 'mini');
    expect([page.surface, page.loader, page.tags.map((t) => t.name), page.mode]).toEqual(['mini', 'main', ['mini'], 'hybrid']);
  });
});

describe('readGa4Settings', () => {
  const publicSettings = ga4PublicSettings(ga4Config.parse({ tags: TAGS }));

  it('reads the web surface from the page payload', () => {
    const read = readGa4Settings(page({ settings: { parts: { ga4: publicSettings } } }));
    expect(read).toEqual(ga4PageSettings(publicSettings, 'web'));
  });

  it('reads the mini surface in a Mini App payload', () => {
    expect(readGa4Settings(page({ mini: true, settings: { parts: { ga4: publicSettings } } }))?.surface).toBe('mini');
  });

  it('carries the base path of a Mini App mount', () => {
    expect(readGa4Settings(page({ mini: true, base: '/tg/', settings: { parts: { ga4: publicSettings } } }))?.base).toBe('/tg/');
  });

  it('gives undefined without a payload, a part or valid JSON', () => {
    expect(readGa4Settings({ getElementById: () => null })).toBeUndefined();
    expect(readGa4Settings(page({ settings: { telegramAuthPath: '/auth' } }))).toBeUndefined();
    expect(readGa4Settings(page('{not json'))).toBeUndefined();
    expect(readGa4Settings(undefined)).toBeUndefined();
  });
});
