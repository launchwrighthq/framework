import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveApps } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { appSurfaceEnv, DEV_ENV, devApps, FORWARD_TARGETS_ENV, forwardTargets, parseDevConfig, parsePorts, projectSurfaces, selectSurfaces } from '../../../src/index.mts';
import type { ModuleProcessConfig } from '../../../src/config.mts';
import type { ModuleProcess } from '../../../src/services/module-processes.mts';

const APPS = {
  modules: { queue: {}, auth: {} },
  apps: {
    api: { runtime: 'node' as const, path: 'apps/api', modules: ['auth'] },
    admin: { runtime: 'python' as const, path: 'apps/admin', modules: ['auth'], processes: { serve: { command: 'acme-admin serve', port: true } } },
    reports: {
      runtime: 'python' as const,
      path: 'apps/reports',
      modules: ['queue'],
      processes: { worker: { command: 'acme-worker', lanes: ['task'] }, control: { command: 'acme-control' } },
    },
  },
};

// The preferred port of the first app process: the default of dev.appPortBase.
const BASE = parseDevConfig({}).appPortBase;

describe('projectSurfaces', () => {
  it('gives each app process a surface named <app>.<process> before the dev surfaces', () => {
    const dev = parseDevConfig({ dev: { surfaces: { bot: { cmd: 'node bot.mjs' } } } });
    const { surfaces, targets, groups } = projectSurfaces(dev, resolveApps(APPS));
    expect(Object.keys(surfaces)).toEqual(['api.api', 'admin.serve', 'reports.worker', 'reports.control', 'bot']);
    expect(surfaces['admin.serve']).toEqual({ cmd: 'acme-admin serve', cwd: 'apps/admin', envSlice: 'admin', port: BASE + 1, tunnel: 'never', webhook: false, optional: false, foreground: false });
    expect(surfaces['api.api']?.port).toBe(BASE);
    expect(surfaces['reports.worker']?.port).toBeUndefined();
    expect(targets['reports.control']).toMatchObject({ app: { name: 'reports' }, process: 'control' });
    expect(targets.bot).toBeUndefined();
    expect(groups).toEqual({ api: ['api.api'], admin: ['admin.serve'], reports: ['reports.worker', 'reports.control'] });
  });

  it('applies the dev keys of dev.processes and dev.appPortBase to an app process', () => {
    const [appPortBase, fixed] = [BASE + 500, BASE + 900];
    const dev = parseDevConfig({ dev: { appPortBase, processes: { 'admin.serve': { port: fixed, tunnel: 'always' }, 'reports.worker': { optional: true } } } });
    const { surfaces } = projectSurfaces(dev, resolveApps(APPS));
    expect(surfaces['api.api']?.port).toBe(appPortBase);
    expect(surfaces['admin.serve']).toMatchObject({ port: fixed, tunnel: 'always' });
    expect(surfaces['reports.worker']).toMatchObject({ cmd: 'acme-worker', optional: true });
  });

  it('runs an app process in the cwd of dev.processes, else in its app folder', () => {
    const cwd = 'tools/admin';
    const { surfaces } = projectSurfaces(parseDevConfig({ dev: { processes: { 'admin.serve': { cwd } } } }), resolveApps(APPS));
    expect(surfaces['admin.serve']?.cwd).toBe(cwd);
    expect(surfaces['reports.worker']?.cwd).toBe(APPS.apps.reports.path);
  });

  it('refuses a dev.processes cwd outside the project root', () => {
    for (const cwd of ['..', '../other', 'apps/../../other', '/srv/app']) {
      expect(() => parseDevConfig({ dev: { processes: { 'admin.serve': { cwd } } } })).toThrow(expect.objectContaining({ code: 'dev.config.invalid', message: expect.stringContaining('dev.processes.admin.serve.cwd must be a folder inside the project root') }));
    }
  });

  it('refuses a dev.processes entry of no app process and a dev surface with an app name', () => {
    expect(() => projectSurfaces(parseDevConfig({ dev: { processes: { 'admin.worker': {} } } }), resolveApps(APPS))).toThrow(expect.objectContaining({ code: 'dev.surface.unknown' }));
    expect(() => projectSurfaces(parseDevConfig({ dev: { surfaces: { admin: { cmd: 'x' } } } }), resolveApps(APPS))).toThrow(expect.objectContaining({ code: 'dev.surface.clash' }));
  });

  it('gives a process with count 3 three surfaces, a port each and a replica number', () => {
    const apps = resolveApps({ apps: { jobs: { runtime: 'python', path: 'apps/jobs', processes: { worker: { command: 'w', port: true, count: 3 } } } } });
    const { surfaces, targets, groups } = projectSurfaces(parseDevConfig({}), apps);
    expect(Object.keys(surfaces)).toEqual(['jobs.worker-1', 'jobs.worker-2', 'jobs.worker-3']);
    expect(Object.values(surfaces).map((s) => s.port)).toEqual([BASE, BASE + 1, BASE + 2]);
    expect(Object.values(targets).map((t) => [t.process, t.replica])).toEqual([
      ['worker', 1],
      ['worker', 2],
      ['worker', 3],
    ]);
    expect(groups['jobs.worker']).toEqual(['jobs.worker-1', 'jobs.worker-2', 'jobs.worker-3']);
    expect(selectSurfaces({ ...parseDevConfig({}), surfaces }, { only: ['jobs.worker'] }, groups)).toEqual(['jobs.worker-1', 'jobs.worker-2', 'jobs.worker-3']);
  });

  it('gives a config without section apps no app surface', () => {
    expect(devApps({ modules: {} })).toEqual([]);
    expect(devApps(APPS).map((a) => a.name)).toEqual(['api', 'admin', 'reports']);
  });
});

describe('projectSurfaces with module processes', () => {
  const proc = (module: string, name: string, config: Partial<ModuleProcessConfig> = {}): ModuleProcess => ({
    module,
    name,
    surface: `${module}.${name}`,
    config: { runtime: 'python', command: `lw-${name}`, port: false, tunnel: 'never', when: 'always', optional: false, worker: false, ...config },
    tunnel: 'never',
    requires: [],
  });

  it('puts the module processes after the app processes and before the dev surfaces', () => {
    const dev = parseDevConfig({ dev: { surfaces: { bot: { cmd: 'node bot.mjs' } } } });
    const { surfaces, processes, groups } = projectSurfaces(dev, resolveApps(APPS), [proc('gpu', 'broker', { port: true }), proc('gpu', 'control', { runtime: 'node', optional: true })]);
    expect(Object.keys(surfaces)).toEqual(['api.api', 'admin.serve', 'reports.worker', 'reports.control', 'gpu.broker', 'gpu.control', 'bot']);
    expect(surfaces['gpu.broker']).toEqual({ cmd: 'uv run --no-sync lw-broker', cwd: '.', port: BASE + 2, tunnel: 'never', webhook: false, optional: false, foreground: false });
    expect(surfaces['gpu.control']).toMatchObject({ cmd: 'lw-control', optional: true });
    expect(processes['gpu.broker']?.module).toBe('gpu');
    expect(groups.gpu).toEqual(['gpu.broker', 'gpu.control']);
  });

  it('runs a module process in the cwd of dev.processes', () => {
    const cwd = 'services/gpu';
    const { surfaces } = projectSurfaces(parseDevConfig({ dev: { processes: { 'gpu.broker': { cwd } } } }), [], [proc('gpu', 'broker')]);
    expect(surfaces['gpu.broker']?.cwd).toBe(cwd);
  });

  it('applies the given dev.processes keys of a module process and keeps the others', () => {
    const fixed = BASE + 700;
    const dev = parseDevConfig({ dev: { processes: { 'gpu.broker': { port: fixed } } } });
    const { surfaces } = projectSurfaces(dev, [], [{ ...proc('gpu', 'broker', { optional: true }), tunnel: 'required' }]);
    expect(surfaces['gpu.broker']).toMatchObject({ port: fixed, tunnel: 'required', optional: true });
  });

  it('accepts dev.processes of a declared module process whose when is false', () => {
    const dev = parseDevConfig({ dev: { processes: { 'gpu.control': { optional: true } } } });
    expect(Object.keys(projectSurfaces(dev, [], [], ['gpu.control']).surfaces)).toEqual([]);
  });

  it('refuses an app or a dev surface with the name of a module with processes', () => {
    const apps = resolveApps({ modules: {}, apps: { gpu: { runtime: 'node' as const, path: 'apps/gpu', modules: [] } } });
    expect(() => projectSurfaces(parseDevConfig({}), apps, [proc('gpu', 'broker')])).toThrow(expect.objectContaining({ code: 'dev.surface.clash' }));
    expect(() => projectSurfaces(parseDevConfig({ dev: { surfaces: { gpu: { cmd: 'x' } } } }), [], [proc('gpu', 'broker')])).toThrow(expect.objectContaining({ code: 'dev.surface.clash' }));
  });
});

describe('projectSurfaces copies', () => {
  const proc = (count?: number): ModuleProcess => ({
    module: 'mail',
    name: 'sender',
    surface: 'mail.sender',
    config: { runtime: 'node', command: 'send', port: false, tunnel: 'never', when: 'always', optional: false, worker: true, ...(count === undefined ? {} : { count }) },
    tunnel: 'never',
    requires: [],
  });

  it('gives a module process with count its copies with a copy number each', () => {
    const { surfaces, processes, groups, replicas } = projectSurfaces(parseDevConfig({}), [], [proc(2)]);
    expect(Object.keys(surfaces)).toEqual(['mail.sender-1', 'mail.sender-2']);
    expect(Object.keys(processes)).toEqual(['mail.sender-1', 'mail.sender-2']);
    expect(groups).toEqual({ mail: ['mail.sender-1', 'mail.sender-2'], 'mail.sender': ['mail.sender-1', 'mail.sender-2'] });
    expect(replicas).toEqual({ 'mail.sender-1': 1, 'mail.sender-2': 2 });
  });

  it('gives a dev.surfaces entry with count one port per copy', () => {
    const dev = parseDevConfig({ dev: { surfaces: { web: { cmd: 'w', port: BASE, count: 2 } } } });
    const { surfaces, replicas } = projectSurfaces(dev, []);
    expect(Object.entries(surfaces).map(([name, s]) => [name, s.port])).toEqual([
      ['web-1', BASE],
      ['web-2', BASE + 1],
    ]);
    expect(replicas).toEqual({ 'web-1': 1, 'web-2': 2 });
  });

  it('lets --scale of a surface or a module win over count', () => {
    const dev = parseDevConfig({ dev: { processes: { 'mail.sender': { count: 3 } }, surfaces: { web: { cmd: 'w' } } } });
    expect(Object.keys(projectSurfaces(dev, [], [proc(2)]).surfaces)).toEqual(['mail.sender-1', 'mail.sender-2', 'mail.sender-3', 'web']);
    expect(Object.keys(projectSurfaces(dev, [], [proc(2)], undefined, { mail: 1, web: 2 }).surfaces)).toEqual(['mail.sender', 'web-1', 'web-2']);
  });

  it('refuses a --scale name of no surface and a count over the maximum', () => {
    expect(() => projectSurfaces(parseDevConfig({}), [], [proc()], undefined, { nope: 2 })).toThrow(expect.objectContaining({ code: 'dev.replicas.unknown' }));
    const apps = resolveApps({ apps: { jobs: { runtime: 'node', path: '.', processes: { worker: { command: 'w', count: 17 } } } } });
    expect(() => projectSurfaces(parseDevConfig({}), apps)).toThrow(expect.objectContaining({ code: 'dev.replicas.count' }));
  });
});

describe('selectSurfaces with apps', () => {
  const dev = parseDevConfig({ dev: { processes: { 'reports.control': { optional: true } }, surfaces: { bot: { cmd: 'node bot.mjs' } } } });
  const { surfaces, groups } = projectSurfaces(dev, resolveApps(APPS));
  const cfg = { ...dev, surfaces };

  it('runs every process of an app that --only names', () => {
    expect(selectSurfaces(cfg, { only: ['reports'] }, groups)).toEqual(['reports.worker', 'reports.control']);
    expect(selectSurfaces(cfg, { only: ['admin.serve', 'bot'] }, groups)).toEqual(['admin.serve', 'bot']);
  });

  it('expands an app name in --with and --without', () => {
    expect(selectSurfaces(cfg, { without: ['reports', 'api'] }, groups)).toEqual(['admin.serve', 'bot']);
    expect(selectSurfaces(cfg, { surfaces: ['api'], with: ['reports.control'] }, groups)).toEqual(['api.api', 'reports.control']);
  });

  it('names the apps when it refuses an unknown name', () => {
    expect(() => selectSurfaces(cfg, { only: ['billing'] }, groups)).toThrow('Unknown surface billing. Surfaces: api.api, admin.serve, reports.worker, reports.control, bot. Apps and modules: api, admin, reports.');
  });
});

describe('dev.groups', () => {
  const groups = { backend: ['api', 'reports.worker'], tools: ['bot'] };
  const dev = parseDevConfig({ dev: { groups, processes: { 'reports.control': { optional: true } }, surfaces: { bot: { cmd: 'node bot.mjs', optional: true } } } });
  const surfaces = projectSurfaces(dev, resolveApps(APPS));
  const cfg = { ...dev, surfaces: surfaces.surfaces };
  const select = (opts: Parameters<typeof selectSurfaces>[1]) => selectSurfaces(cfg, opts, surfaces.groups);

  it('expands each group to the surfaces of its members', () => {
    expect(surfaces.groups.backend).toEqual(['api.api', 'reports.worker']);
    expect(surfaces.groups.tools).toEqual(['bot']);
  });

  it('runs the members of a group named as a surface or in --only', () => {
    expect(select({ surfaces: ['backend'] })).toEqual(['api.api', 'reports.worker']);
    expect(select({ only: ['backend', 'tools'] })).toEqual(['api.api', 'reports.worker', 'bot']);
  });

  it('adds a group with --with and leaves one out with --without', () => {
    expect(select({ with: ['tools'] })).toEqual(['api.api', 'admin.serve', 'reports.worker', 'bot']);
    expect(select({ without: ['backend'] })).toEqual(['admin.serve']);
  });

  it('refuses a group with the name of a surface, an app or a module', () => {
    const clash = (name: string) => () => projectSurfaces(parseDevConfig({ dev: { groups: { [name]: ['bot'] }, surfaces: { bot: { cmd: 'b' } } } }), resolveApps(APPS), [], ['gpu.broker']);
    expect(clash('bot')).toThrow(expect.objectContaining({ code: 'dev.group.clash', message: 'dev.groups.bot has the name of surface bot. Rename the group.' }));
    expect(clash('admin')).toThrow(expect.objectContaining({ code: 'dev.group.clash', message: 'dev.groups.admin has the name of app admin. Rename the group.' }));
    expect(clash('gpu')).toThrow(expect.objectContaining({ code: 'dev.group.clash', message: 'dev.groups.gpu has the name of module gpu. Rename the group.' }));
  });

  it('refuses a group member that names no surface, app or process', () => {
    const run = () => projectSurfaces(parseDevConfig({ dev: { groups: { backend: ['api', 'billing'] } } }), resolveApps(APPS));
    expect(run).toThrow(expect.objectContaining({ code: 'dev.surface.unknown', context: { unknown: ['backend: billing'] } }));
  });
});

describe('forwardTargets', () => {
  it('maps each app process of the run with a port to its loopback address', () => {
    const { targets } = projectSurfaces(parseDevConfig({}), resolveApps(APPS));
    const ports: Record<string, number> = { 'api.api': BASE, 'admin.serve': BASE + 1, bot: BASE + 2 };
    expect(forwardTargets(targets, ['api.api', 'admin.serve', 'reports.worker', 'bot'], (n) => ports[n])).toEqual({
      'api.api': `http://127.0.0.1:${BASE}`,
      'admin.serve': `http://127.0.0.1:${BASE + 1}`,
    });
  });
});

describe('parsePorts', () => {
  it('takes a port for an app process surface', () => {
    expect(parsePorts(`api=${BASE},admin.serve=${BASE + 1}`)).toEqual({ api: BASE, 'admin.serve': BASE + 1 });
    expect(() => parsePorts(`a.b.c=${BASE}`)).toThrow(expect.objectContaining({ code: 'dev.port.option' }));
  });
});

describe('projectSurfaces with server-rendered web apps', () => {
  const WEB = {
    apps: {
      api: { runtime: 'node' as const, path: 'apps/api' },
      client: { runtime: 'web' as const, path: 'apps/client', servedBy: 'api' },
      console: { runtime: 'web' as const, path: 'apps/console', servedBy: 'api', ssr: false },
    },
  };

  it('gives a web app with SSR on no surface, and its name starts the serving node app', () => {
    const { surfaces, targets, groups } = projectSurfaces(parseDevConfig({}), resolveApps(WEB));
    expect(Object.keys(surfaces)).toEqual(['api.api', 'console.console']);
    expect(targets['client.client']).toBeUndefined();
    expect(groups.client).toEqual(['api.api']);
    expect(selectSurfaces({ ...parseDevConfig({}), surfaces }, { only: ['client'] }, groups)).toEqual(['api.api']);
  });

  it('keeps the own surface of a web app with SSR off, or with no node app in the project', () => {
    const { surfaces } = projectSurfaces(parseDevConfig({}), resolveApps(WEB));
    expect(surfaces['console.console']).toMatchObject({ cmd: 'vite --configLoader runner', cwd: 'apps/console' });
    const alone = resolveApps({ apps: { client: { runtime: 'web', path: 'apps/client', ssr: false } } });
    expect(Object.keys(projectSurfaces(parseDevConfig({}), alone).surfaces)).toEqual(['client.client']);
  });

  it('gives a web app with SSR off on the generated entries to the serving node app', async () => {
    // client has no index.html, so it is on the generated entries; console loads its own module script.
    const root = await tmpDir();
    await mkdir(join(root, 'apps/client'), { recursive: true });
    await mkdir(join(root, 'apps/console'), { recursive: true });
    await writeFile(join(root, 'apps/console/index.html'), '<body><script type="module" src="/src/main.tsx"></script></body>');
    const apps = resolveApps({ apps: { ...WEB.apps, client: { ...WEB.apps.client, ssr: false } } });
    const { surfaces, groups } = projectSurfaces(parseDevConfig({}), apps, [], [], {}, root);
    expect(Object.keys(surfaces)).toEqual(['api.api', 'console.console']);
    expect(groups.client).toEqual(['api.api']);
  });

  it('keeps a process that the web app declares itself', () => {
    const apps = resolveApps({ apps: { api: { runtime: 'node' }, client: { runtime: 'web', servedBy: 'api', processes: { storybook: { command: 'storybook dev', port: true } } } } });
    expect(Object.keys(projectSurfaces(parseDevConfig({}), apps).surfaces)).toEqual(['api.api', 'client.storybook']);
  });

  it('gives each app surface LW_DEV=1, and the node surface the forward targets', () => {
    const { targets } = projectSurfaces(parseDevConfig({}), resolveApps(WEB));
    expect(appSurfaceEnv(targets['api.api'], '{}')).toEqual({ [DEV_ENV]: '1', [FORWARD_TARGETS_ENV]: '{}' });
    expect(appSurfaceEnv(targets['console.console'], '{}')).toEqual({ LW_DEV: '1' });
    expect(appSurfaceEnv(undefined, '{}')).toEqual({});
  });
});
