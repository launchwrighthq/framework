import { describe, expect, it } from 'vitest';
import { loadProjectConfig, parseDevConfig, projectConfig, projectName, selectSurfaces } from '../../../src/index.mts';
import { installedModules, moduleSection } from '../../../src/services/project.mts';
import { rejection } from '../../support/process.mts';
import { FIXTURE } from '../../support/project.mts';

/** The api port in launchwright.config.ts of the fixture project. */
const FIXTURE_API_PORT = 47100;
/** A config value of a refused key: no test binds it. */
const MAILPIT_SMTP = 1025;

describe('dev config', () => {
  it('loads launchwright.config.ts of the fixture project', async () => {
    const config = await loadProjectConfig(FIXTURE);
    const dev = parseDevConfig(config);
    expect(Object.keys(dev.surfaces)).toEqual(['api', 'web', 'admin']);
    expect(dev.surfaces.api).toEqual({ cmd: 'node surfaces/server.mjs', cwd: '.', port: FIXTURE_API_PORT, envSlice: 'api', tunnel: 'never', webhook: false, optional: false, foreground: false });
    expect(dev.envFiles).toEqual({ local: 'fixture.env', named: 'fixture-{name}.env' });
    expect(dev.services.postgres).toEqual({ when: 'DATABASE_URL is loopback', migrate: false, optional: false });
  });

  it('gives defaults for an empty section', () => {
    expect(parseDevConfig({})).toEqual({
      envFiles: { local: '.env.local', named: '.env.local-{name}' },
      services: {},
      surfaces: {},
      processes: {},
      appPortBase: 4100,
      git: {},
      watch: { polling: 'auto' },
      sleepLock: true,
      remoteDbKey: 'REMOTE_DB',
      createDatabase: true,
      restartOnEnvChange: true,
      fleet: { watch: true, watchDebounceMs: 10_000, resumeGraceSeconds: 900, commandTimeoutMs: 600_000, controlStopMs: 60_000, releaseWaitMs: 240_000 },
      limits: {
        tunnelCloseMs: 10_000,
        composeTimeoutMs: 900_000,
        beforeTimeoutMs: 1_800_000,
        logRotateBytes: 10_485_760,
        gitTimeoutMs: 60_000,
        killAfterMs: 10_000,
        reloadTimeoutMs: 300_000,
        reloadSlackMs: 600_000,
        runStopWaitMs: 30_000,
        psTimeoutMs: 10_000,
        requestPollMs: 500,
        tailnetLoginMs: 600_000,
      },
      before: [],
      groups: {},
      defaults: {},
    });
  });

  it('reads dev.limits.psTimeoutMs from the section', () => {
    expect(parseDevConfig({ dev: { limits: { psTimeoutMs: 2500 } } }).limits.psTimeoutMs).toBe(2500);
  });

  it('names each bad key', () => {
    const err = (() => {
      try {
        parseDevConfig({ dev: { surfaces: { api: { port: 0 } }, services: { postgres: { when: 'sometimes' } } } });
      } catch (e) {
        return e as Error & { code: string };
      }
      throw new Error('expected an error');
    })();
    expect(err.code).toBe('dev.config.invalid');
    expect(err.message).toContain('dev.surfaces.api.cmd');
    expect(err.message).toContain('dev.surfaces.api.port');
    expect(err.message).toContain('dev.services.postgres.when');
  });

  it('refuses a tunnelInstance that is not a dev tailnet instance name', () => {
    expect(parseDevConfig({ dev: { surfaces: { web: { cmd: 'vite', tunnelInstance: 'shop-web' } } } }).surfaces.web?.tunnelInstance).toBe('shop-web');
    expect(() => parseDevConfig({ dev: { surfaces: { web: { cmd: 'vite', tunnelInstance: '../Shop' } } } })).toThrow(/dev\.surfaces\.web\.tunnelInstance/);
  });

  it('rejects an unknown service kind', () => {
    expect(() => parseDevConfig({ dev: { services: { mysql: {} } } })).toThrow(/dev\.services\.mysql|dev\.services/);
  });

  it('accepts a service of any image with its ports, env, volumes and health check', () => {
    const clickhouse = { image: 'clickhouse/clickhouse-server:25.8', ports: { http: 8123 }, env: { CLICKHOUSE_URL: 'http://127.0.0.1:{port.http}' }, volumes: { data: '/var/lib/clickhouse' }, health: { cmd: 'true' } };
    expect(parseDevConfig({ dev: { services: { clickhouse } } }).services.clickhouse).toEqual({ ...clickhouse, when: 'always', migrate: false, optional: false });
  });

  it('refuses the keys of an image service on a built-in kind and the reverse', () => {
    const message = (dev: unknown) => {
      try {
        parseDevConfig({ dev });
      } catch (e) {
        return (e as Error).message;
      }
      throw new Error('expected an error');
    };
    expect(message({ services: { postgres: { ports: { pg: 5432 } } } })).toContain('dev.services.postgres.ports is not a key of the built-in kind postgres');
    expect(message({ services: { mailpit: { image: 'axllent/mailpit:v1.27', port: MAILPIT_SMTP } } })).toContain('dev.services.mailpit.port is a key of the built-in kinds only');
    expect(message({ services: { mailpit: { image: 'axllent/mailpit:v1.27', user: 'mail' } } })).toContain('dev.services.mailpit.user is a key of the built-in kinds only');
    expect(parseDevConfig({ dev: { services: { postgres: { user: 'acme', shmSize: '256m' } } } }).services.postgres).toMatchObject({ user: 'acme', shmSize: '256m' });
  });

  it('fails to load a missing config file with dev.config.load', async () => {
    const err = await rejection(loadProjectConfig('/nonexistent/project'));
    expect(err.code).toBe('dev.config.load');
  });

  it('names the project after the main checkout, so worktrees share it', () => {
    const dev = parseDevConfig({});
    expect(projectName(dev, { root: '/w/shop/.claude/worktrees/x', commonDir: '/w/shop/.git' })).toBe('shop');
    expect(projectName(dev, { root: '/w/Plain Dir', commonDir: '/w/Plain Dir' })).toBe('plain-dir');
    expect(projectName(parseDevConfig({ dev: { project: 'named' } }), { root: '/a', commonDir: '/a/.git' })).toBe('named');
  });
});

describe('projectConfig', () => {
  it('merges a modules.dev block under section dev, and a top-level key wins', async () => {
    const config = { modules: { dev: { project: 'from-modules', appPortBase: 5000 }, tunnel: { default: 'fake' } }, dev: { appPortBase: 6000 } };
    const merged = await projectConfig({ root: '/p', commonDir: '/p/.git', config });
    const dev = parseDevConfig(merged);
    expect([dev.project, dev.appPortBase]).toEqual(['from-modules', 6000]);
    expect(merged.tunnel).toEqual({ default: 'fake' });
  });
});

describe('selectSurfaces', () => {
  const dev = parseDevConfig({
    dev: { surfaces: { api: { cmd: 'a' }, web: { cmd: 'w' }, admin: { cmd: 'x', optional: true } } },
  });

  it('runs every surface that is not optional by default', () => {
    expect(selectSurfaces(dev, {})).toEqual(['api', 'web']);
  });

  it('adds an optional surface with --with and drops one with --without', () => {
    expect(selectSurfaces(dev, { with: ['admin'], without: ['web'] })).toEqual(['api', 'admin']);
  });

  it('runs exactly the named surfaces', () => {
    expect(selectSurfaces(dev, { surfaces: ['admin'] })).toEqual(['admin']);
  });

  it('refuses an unknown surface and an empty selection', () => {
    expect(() => selectSurfaces(dev, { surfaces: ['nope'] })).toThrow(/Unknown surface nope/);
    expect(() => selectSurfaces(dev, { without: ['api', 'web'] })).toThrow(/No surface to run/);
  });
});

describe('moduleSection', () => {
  it('merges the top-level section over the options in modules', () => {
    const config = { modules: { gpu: { budget: { daily: 5 }, mode: 'a' }, queue: {} }, gpu: { mode: 'b' } };
    expect(moduleSection(config, 'gpu')).toEqual({ budget: { daily: 5 }, mode: 'b' });
    expect([moduleSection(config, 'queue'), moduleSection(config, 'mail')]).toEqual([{}, undefined]);
    expect(installedModules(config)).toEqual(['gpu', 'queue']);
  });
});
