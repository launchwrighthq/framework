import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '../../../src/testing/index.mts';
import { describe, expect, it } from 'vitest';
import { defineConfig, LaunchwrightError, moduleSections, parseProjectConfig, projectSections } from '../../../src/index.mts';

const example = defineConfig({
  name: 'shop',
  modules: {
    auth: { methods: ['magic-link'] },
    rbac: {},
    mail: { driver: 'mailgun' },
    harness: { disable: ['comment-smell'] },
  },
  drivers: {
    production: { queue: 'postgres', cache: 'redis' },
    local: { queue: 'postgres', cache: 'memory' },
  },
  tables: { queue: { jobs: 'tasks' } },
  theme: 'shop',
  locales: { default: 'en', supported: ['en', 'uk'] },
  db: { driver: 'pglite' },
  dev: { surfaces: { api: { cmd: 'node api.mjs' } } },
});

describe('defineConfig', () => {
  it('returns its argument with literal types', () => {
    const name: 'shop' = example.name;
    expect(name).toBe('shop');
  });

  it('parses the example config and fills the defaults', () => {
    const parsed = parseProjectConfig(example);
    expect(parsed.modules.auth).toEqual({ methods: ['magic-link'] });
    expect(parsed.drivers.local).toEqual({ queue: 'postgres', cache: 'memory' });
    expect(parseProjectConfig({})).toEqual({ modules: {}, drivers: {}, tables: {} });
  });

  it('keeps unknown top-level keys as module sections', () => {
    expect(parseProjectConfig(example).db).toEqual({ driver: 'pglite' });
  });

  it('names every bad key', () => {
    let error: unknown;
    try {
      parseProjectConfig({ name: 'Bad Name', modules: { Nope: {} }, locales: { default: 'de', supported: ['en'] } });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(LaunchwrightError);
    const e = error as LaunchwrightError;
    expect(e.code).toBe('kernel.project.invalid');
    expect(e.message).toContain('name must be lower case');
    expect(e.message).toContain('modules.Nope');
    expect(e.message).toContain('locales.default default must be one of supported');
  });

  it('types check.ignore and keeps it out of the module sections', () => {
    const config = parseProjectConfig({ check: { ignore: ['apps/webmail'] }, db: { driver: 'pglite' } });
    expect(config.check).toEqual({ ignore: ['apps/webmail'] });
    expect(parseProjectConfig({ check: {} }).check).toEqual({ ignore: [] });
    expect(projectSections(config)).not.toHaveProperty('check');
    expect(() => parseProjectConfig({ check: { ignore: 'apps/webmail' } })).toThrow(/check\.ignore/);
    expect(() => parseProjectConfig({ check: { skip: [] } })).toThrow(/check/);
  });

  it('rejects a driver that is not a string', () => {
    expect(() => parseProjectConfig({ drivers: { local: { cache: 1 } } })).toThrow(/drivers\.local\.cache/);
  });

  it.each([
    ['stamp', { stamp: { release: '1-abcdef0' } }],
    ['modules.stamp', { modules: { stamp: { release: '1-abcdef0' } } }],
  ])('refuses the key %s with code kernel.config.stamp', (key, raw) => {
    let error: unknown;
    try {
      parseProjectConfig(raw);
    } catch (e) {
      error = e;
    }
    expect(error).toMatchObject({ code: 'kernel.config.stamp', context: { file: 'launchwright.config.ts', key } });
    expect((error as Error).message).toContain('LW_RELEASE');
  });
});

describe('moduleSections', () => {
  it('merges the module sections of a raw config with no other step', () => {
    const raw = { modules: { dev: { project: 'shop', appPortBase: 5000 }, tunnel: { default: 'fake' } }, dev: { appPortBase: 6000 }, apps: { api: { runtime: 'node' } } };
    expect(moduleSections(raw)).toEqual({ dev: { project: 'shop', appPortBase: 6000 }, tunnel: { default: 'fake' } });
    expect(moduleSections({ db: { driver: 'pg' } })).toEqual({ db: { driver: 'pg' } });
  });
});

describe('projectSections', () => {
  it('merges modules.<m> under the top-level section and passes the table map to db', () => {
    const sections = projectSections(parseProjectConfig({ ...example, mail: { from: 'a@b.test', driver: 'smtp' } }));
    expect(sections.mail).toEqual({ driver: 'smtp', from: 'a@b.test' });
    expect(sections.auth).toEqual({ methods: ['magic-link'] });
    expect(sections.harness).toEqual({ disable: ['comment-smell'] });
    expect(sections.db).toEqual({ driver: 'pglite', tables: { queue: { jobs: 'tasks' } } });
    expect(sections.dev).toEqual({ surfaces: { api: { cmd: 'node api.mjs' } } });
    expect(sections).not.toHaveProperty('drivers');
    expect(sections).not.toHaveProperty('locales');
  });

  it('makes the driver picks of one environment the default of each section', () => {
    const config = parseProjectConfig({ ...example, cache: { default: 'none' } });
    expect(projectSections(config, 'local').queue).toEqual({ default: 'postgres' });
    expect(projectSections(config, 'production').cache).toEqual({ default: 'none' });
    expect(projectSections(config)).not.toHaveProperty('queue');
    expect(projectSections(config, 'staging')).not.toHaveProperty('queue');
  });

  it('fills section stamp from the build variables of the given environment', async () => {
    const root = await tmpDir();
    const vars = { LW_VERSION: '1.4.0', LW_RELEASE: '1842-a1b2c3d', LW_COMMIT: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', LW_BUILT_AT: '2026-11-20T10:31:07Z' };
    expect(projectSections(parseProjectConfig(example), 'local', { root, vars }).stamp).toEqual({
      version: '1.4.0',
      release: '1842-a1b2c3d',
      commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
      builtAt: '2026-11-20T10:31:07Z',
    });
  });

  it('fills section stamp from VERSION at the root with release dev', async () => {
    const root = await tmpDir();
    await writeFile(join(root, 'VERSION'), '0.2.0\n');
    const now = new Date('2026-11-20T10:31:07Z');
    expect(projectSections(parseProjectConfig({}), undefined, { root, vars: {}, now }).stamp).toEqual({ version: '0.2.0', release: 'dev', commit: null, builtAt: now.toISOString() });
  });

  it('takes a ready stamp as it is', () => {
    const stamp = { version: '1.0.0', release: 'dev', commit: null, builtAt: '2026-11-20T10:31:07Z' };
    expect(projectSections(parseProjectConfig({}), undefined, { stamp }).stamp).toBe(stamp);
  });

  it('keeps an explicit db.tables', () => {
    const sections = projectSections(parseProjectConfig({ tables: { a: { b: 'c' } }, db: { tables: { x: { y: 'z' } } } }));
    expect(sections.db).toEqual({ tables: { x: { y: 'z' } } });
  });

  it('merges the overlay of the active environment over the sections in deep', () => {
    const config = parseProjectConfig({
      observe: { logs: { levels: { httpx: 'warn' }, drivers: { log: {} } }, metrics: { exporters: ['log'] } },
      environments: {
        production: { observe: { logs: { default: 'victorialogs', drivers: { victorialogs: { url: 'http://logs.test' } } }, metrics: { exporters: ['victoriametrics'] } } },
      },
    });
    expect(projectSections(config, 'production').observe).toEqual({
      logs: { default: 'victorialogs', levels: { httpx: 'warn' }, drivers: { log: {}, victorialogs: { url: 'http://logs.test' } } },
      metrics: { exporters: ['victoriametrics'] },
    });
    expect(projectSections(config, 'local').observe).toEqual({ logs: { levels: { httpx: 'warn' }, drivers: { log: {} } }, metrics: { exporters: ['log'] } });
    expect(projectSections(config).observe).toEqual(projectSections(config, 'local').observe);
    expect(projectSections(config, 'production')).not.toHaveProperty('environments');
  });

  it('applies the environment overlay before the driver picks', () => {
    const config = parseProjectConfig({
      drivers: { production: { cache: 'redis', queue: 'postgres' } },
      environments: { production: { cache: { default: 'memory' }, queue: { retries: 3 } } },
    });
    const sections = projectSections(config, 'production');
    expect(sections.cache).toEqual({ default: 'memory' });
    expect(sections.queue).toEqual({ retries: 3, default: 'postgres' });
  });

  it('refuses an environments key that is not an environment name', () => {
    expect(() => parseProjectConfig({ environments: { Production: { observe: {} } } })).toThrow(/environments\.Production/);
  });

  it('fills section apps and keeps a module out of a runtime it has no package for', () => {
    const stamp = { version: '1.0.0', release: 'dev', commit: null, builtAt: '2026-11-20T10:31:07Z' };
    const config = parseProjectConfig({ modules: { http: {}, gpu: {} }, apps: { api: { runtime: 'node' }, worker: { runtime: 'python' } } });
    const hasPackage = (m: string, runtime: string): boolean => runtime === 'node' || m === 'gpu';
    const apps = projectSections(config, undefined, { stamp }, { hasPackage }).apps as { name: string; modules: string[] }[];
    expect(apps.map((a) => [a.name, a.modules])).toEqual([
      ['api', ['http', 'gpu']],
      ['worker', ['gpu']],
    ]);
  });
});
