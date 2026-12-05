import { describe, expect, it } from 'vitest';
import {
  appsContract,
  checkApps,
  createApp,
  DEFAULT_APPS,
  devStamp,
  jsonLogger,
  LaunchwrightError,
  parseProjectConfig,
  projectSections,
  resolveApps,
  resolveSsr,
  RUNNING_APP,
  SERVER_ENTRY_FILE,
  servedWebApps,
  ssrOutDirs,
} from '../../../src/index.mts';

const silent = jsonLogger({ write: () => undefined });

function caught(f: () => unknown): LaunchwrightError {
  try {
    f();
  } catch (err) {
    if (err instanceof LaunchwrightError) return err;
    throw err;
  }
  throw new Error('expected a throw');
}

describe('resolveApps ssr', () => {
  it('turns SSR on for a web app with no ssr key', () => {
    const [, web] = resolveApps({ apps: { api: { runtime: 'node' }, web: { runtime: 'web' } } });
    expect(web!.ssr).toEqual({ enabled: true, stream: true });
    expect(web).not.toHaveProperty('miniApp');
  });

  it('keeps SSR off for the console of the default apps', () => {
    const apps = resolveApps({});
    expect(DEFAULT_APPS.console!.ssr).toBe(false);
    expect(apps.map((a) => [a.name, a.ssr?.enabled])).toEqual([
      ['api', undefined],
      ['client', true],
      ['console', false],
      ['ai', undefined],
    ]);
  });

  it('fills the defaults of the object form', () => {
    const [, web] = resolveApps({ apps: { api: { runtime: 'node' }, web: { runtime: 'web', ssr: { fallback: 'shell', stream: false } } } });
    expect(web!.ssr).toEqual({ enabled: true, fallback: 'shell', stream: false });
    expect(resolveSsr({ enabled: false })).toEqual({ enabled: false, stream: true });
  });

  it('gives miniApp true the default mount and the ssr of the app', () => {
    const [, web] = resolveApps({ apps: { api: { runtime: 'node' }, web: { runtime: 'web', ssr: { stream: false }, miniApp: true } } });
    expect(web!.miniApp).toEqual({ mount: '/tg/', ssr: { enabled: true, stream: false } });
  });

  it('gives the miniApp object its own mount and ssr', () => {
    const [, web] = resolveApps({ apps: { api: { runtime: 'node' }, web: { runtime: 'web', miniApp: { mount: '/mini/', ssr: false } } } });
    expect(web!.miniApp).toEqual({ mount: '/mini/', ssr: { enabled: false, stream: true } });
  });

  it('refuses a mount that does not end with a slash', () => {
    expect(() => parseProjectConfig({ apps: { web: { runtime: 'web', miniApp: { mount: '/tg' } } } })).toThrow(/apps\.web\.miniApp/);
  });

  it('refuses ssr and miniApp on an app that is not web', () => {
    const bad = { apps: { api: { runtime: 'node' as const, ssr: true, miniApp: true } } };
    expect(checkApps(bad).map((f) => f.key)).toEqual(['apps.api.ssr', 'apps.api.miniApp']);
    expect(caught(() => resolveApps(bad)).message).toContain('ssr applies to a web app only');
  });

  it('refuses SSR on a web app with no node app to serve it', () => {
    const bad = { apps: { web: { runtime: 'web' as const }, ai: { runtime: 'python' as const } } };
    expect(checkApps(bad)).toEqual([
      { key: 'apps.web.servedBy', message: 'web app web renders on the server, and the project has no node app to serve it: add servedBy, or set ssr: false' },
    ]);
    expect(checkApps({ apps: { web: { runtime: 'web', ssr: false } } })).toEqual([]);
  });
});

describe('servedWebApps', () => {
  const apps = resolveApps({
    apps: { api: { runtime: 'node' }, admin: { runtime: 'node' }, web: { runtime: 'web', servedBy: 'api' }, panel: { runtime: 'web', servedBy: 'admin' } },
  });

  it('gives the web apps that one node app serves', () => {
    expect(servedWebApps(apps, 'api').map((a) => a.name)).toEqual(['web']);
  });

  it('gives every served web app with no node app', () => {
    expect(servedWebApps(apps, undefined).map((a) => a.name)).toEqual(['web', 'panel']);
  });
});

describe('ssrOutDirs', () => {
  it('names the four build folders of a web app', () => {
    expect(ssrOutDirs('client')).toEqual({ client: 'dist/client/client', server: 'dist/client/server', miniClient: 'dist/client/mini/client', miniServer: 'dist/client/mini/server' });
    expect(SERVER_ENTRY_FILE).toBe('entry-server.mjs');
  });
});

describe('appsContract ssr', () => {
  it('writes ssr and miniApp of a web app and neither of a node app', () => {
    const json = appsContract(resolveApps({ apps: { api: { runtime: 'node' }, web: { runtime: 'web', miniApp: true } } }));
    expect(json.apps.web).toMatchObject({ ssr: { enabled: true, stream: true }, miniApp: { mount: '/tg/', ssr: { enabled: true, stream: true } } });
    expect(json.apps.api).not.toHaveProperty('ssr');
  });
});

describe('RUNNING_APP', () => {
  const project = parseProjectConfig({ apps: { api: { runtime: 'node' } } });

  it('sets dev from LW_DEV=1 in the vars of projectSections', () => {
    const on = createApp({ providers: [], config: projectSections(project, undefined, { stamp: devStamp(), vars: { LW_DEV: '1' } }), logger: silent });
    const off = createApp({ providers: [], config: projectSections(project, undefined, { stamp: devStamp(), vars: {} }), logger: silent });
    expect([on.get(RUNNING_APP).dev, off.get(RUNNING_APP).dev]).toEqual([true, false]);
  });

  it('names the app part of the app option', () => {
    const named = createApp({ providers: [], config: {}, logger: silent, app: 'api', project });
    const bare = createApp({ providers: [], config: {}, logger: silent });
    expect([named.get(RUNNING_APP).name, bare.get(RUNNING_APP).name]).toEqual(['api', undefined]);
  });
});
