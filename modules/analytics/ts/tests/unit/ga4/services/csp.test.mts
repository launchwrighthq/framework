import { describe, expect, it } from 'vitest';
import { ga4Config, ga4CspSources, ga4PageSettings, ga4PublicSettings } from '../../../../src/ga4/index.mts';

const COLLECT = ['https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://www.googletagmanager.com'];
const MAIN = { script: ['https://www.googletagmanager.com'], worker: [], connect: COLLECT, img: COLLECT };
const WORKER = { ...MAIN, worker: ["'self'", 'blob:'] };
const NONE = { script: [], worker: [], connect: [], img: [] };

const TAGS = {
  web: { measurementId: 'G-WEB1234567', surfaces: ['web'], loader: 'worker' },
  mini: { measurementId: 'G-MINI123456', surfaces: ['mini'], loader: 'main' },
  ads: { measurementId: 'AW-123456789', surfaces: ['web'], kind: 'ads' },
};

const cfg = (input: Record<string, unknown>) => ga4Config.parse({ measurementId: 'G-ABC1234567', ...input });

describe('ga4CspSources', () => {
  it('gives the tag script and the collect hosts for the main loader in client and hybrid modes', () => {
    for (const mode of ['client', 'hybrid']) {
      expect(ga4CspSources(cfg({ mode, loader: { web: 'main', mini: 'main' } }))).toEqual(MAIN);
    }
  });

  it('adds worker self and blob to the main sources for the worker loader', () => {
    expect(ga4CspSources(cfg({ mode: 'hybrid', loader: { web: 'worker', mini: 'worker' } }))).toEqual(WORKER);
  });

  it('gives no source in server mode', () => {
    expect(ga4CspSources(cfg({ mode: 'server', loader: { web: 'worker', mini: 'main' } }))).toEqual(NONE);
  });

  it('gives no source for a surface with loader off or with no tag', () => {
    expect(ga4CspSources(cfg({ loader: { web: 'off', mini: 'off' } }))).toEqual(NONE);
    expect(ga4CspSources(ga4Config.parse({}))).toEqual(NONE);
    expect(ga4CspSources(ga4Config.parse({ tags: { web: TAGS.web } }), { surface: 'mini' })).toEqual(NONE);
  });

  it('gives the sources of the loader of each surface', () => {
    const tagged = ga4Config.parse({ tags: TAGS });
    expect([ga4CspSources(tagged, { surface: 'web' }), ga4CspSources(tagged, { surface: 'mini' })]).toEqual([WORKER, MAIN]);
  });

  it('gives the union of every surface with no repeat when no surface is named', () => {
    expect(ga4CspSources(ga4Config.parse({ tags: TAGS }))).toEqual(WORKER);
  });

  it('reads public settings and page settings the same way as the config', () => {
    const settings = ga4PublicSettings(ga4Config.parse({ tags: TAGS }));
    expect([ga4CspSources(settings, { surface: 'mini' }), ga4CspSources(ga4PageSettings(settings, 'web')), ga4CspSources(ga4PageSettings(settings, 'web'), { surface: 'mini' })]).toEqual([
      MAIN,
      WORKER,
      NONE,
    ]);
  });

  it('adds unsafe-eval to script only when allowEval is true and the loader is worker', () => {
    const allowed = cfg({ allowEval: true, loader: { web: 'worker', mini: 'main' } });
    expect([ga4CspSources(allowed, { surface: 'web' }).script, ga4CspSources(allowed, { surface: 'mini' }).script, ga4CspSources(cfg({ loader: { web: 'worker', mini: 'main' } })).script]).toEqual([
      ['https://www.googletagmanager.com', "'unsafe-eval'"],
      ['https://www.googletagmanager.com'],
      ['https://www.googletagmanager.com'],
    ]);
    const settings = ga4PublicSettings(allowed);
    expect([ga4CspSources(settings).script, ga4CspSources(settings, { allowEval: true }).script]).toEqual([['https://www.googletagmanager.com'], ['https://www.googletagmanager.com', "'unsafe-eval'"]]);
  });

  it('adds the origin of the server container to connect', () => {
    const sources = ga4CspSources(cfg({ serverContainerUrl: 'https://sgtm.example.test/path', loader: { web: 'main', mini: 'main' } }));
    expect(sources.connect).toEqual([...COLLECT, 'https://sgtm.example.test']);
  });
});
