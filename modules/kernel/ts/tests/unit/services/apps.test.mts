import { describe, expect, it } from 'vitest';
import {
  appsContract,
  checkApps,
  closeOverRequires,
  createApp,
  jsonLogger,
  LaunchwrightError,
  parseProjectConfig,
  processModules,
  provider,
  resolveApps,
  token,
} from '../../../src/index.mts';

const silent = jsonLogger({ write: () => undefined });

const project = parseProjectConfig({
  modules: { auth: {}, rbac: {}, queue: {}, llm: {} },
  apps: {
    api: { runtime: 'node', modules: ['auth', 'rbac'] },
    console: { runtime: 'web', path: 'apps/console' },
    reports: {
      runtime: 'python',
      modules: ['queue', 'llm'],
      processes: { worker: { command: 'acme-worker', lanes: ['task'] }, control: { command: 'acme-control' } },
    },
  },
});

function caught(f: () => unknown): LaunchwrightError {
  try {
    f();
  } catch (err) {
    if (err instanceof LaunchwrightError) return err;
    throw err;
  }
  throw new Error('expected a throw');
}

describe('resolveApps', () => {
  it('fills the path, the default process and the servedBy app', () => {
    const apps = resolveApps(project);
    expect(apps.map((a) => a.name)).toEqual(['api', 'console', 'reports']);
    expect(apps[0]).toEqual({ name: 'api', runtime: 'node', path: 'apps/api', modules: ['auth', 'rbac'], processes: [{ name: 'api', command: 'node --import tsx src/main.mts', port: true }] });
    expect(apps[1]).toMatchObject({ runtime: 'web', modules: [], servedBy: 'api' });
    expect(apps[2]!.processes).toEqual([
      { name: 'worker', command: 'acme-worker', lanes: ['task'] },
      { name: 'control', command: 'acme-control' },
    ]);
  });

  it('gives a project with no apps section the four default apps', () => {
    const apps = resolveApps(parseProjectConfig({ modules: { auth: {} } }));
    expect(apps.map((a) => [a.name, a.runtime, a.path])).toEqual([
      ['api', 'node', 'apps/api'],
      ['client', 'web', 'apps/client'],
      ['console', 'web', 'apps/console'],
      ['ai', 'python', 'apps/ai'],
    ]);
    expect(apps[0]!.modules).toEqual(['auth']);
  });

  it('defaults the modules to the modules with a package for the runtime', () => {
    const apps = resolveApps(parseProjectConfig({ modules: { auth: {}, gpu: {} }, apps: { ai: { runtime: 'python' } } }), { hasPackage: (m) => m === 'gpu' });
    expect(apps[0]!.modules).toEqual(['gpu']);
  });

  it('refuses a module that modules does not hold and two apps with one path', () => {
    const bad = { modules: { auth: {} }, apps: { a: { runtime: 'node' as const, modules: ['mail'] }, b: { runtime: 'python' as const, path: 'apps/a' } } };
    expect(checkApps(bad).map((f) => f.key)).toEqual(['apps.a.modules', 'apps.b.path']);
    const err = caught(() => resolveApps(bad));
    expect(err.code).toBe('kernel.apps.invalid');
    expect(err.message).toContain('module mail');
    expect(err.message).toContain('share the path apps/a');
  });

  it('refuses a web app with no servedBy when the project has two node apps', () => {
    const bad = { apps: { a: { runtime: 'node' as const }, b: { runtime: 'node' as const }, w: { runtime: 'web' as const } } };
    expect(caught(() => resolveApps(bad)).message).toContain('web app w needs servedBy');
  });

  it('refuses a bad shape in parseProjectConfig', () => {
    expect(() => parseProjectConfig({ apps: { api: { runtime: 'go' } } })).toThrow(/apps\.api\.runtime/);
  });
});

describe('appsContract', () => {
  it('writes the shape that launchwright.kernel.load_apps reads', () => {
    const json = appsContract(resolveApps(project));
    expect(json.apps.reports).toEqual({
      runtime: 'python',
      path: 'apps/reports',
      modules: ['queue', 'llm'],
      processes: { worker: { command: 'acme-worker', port: false, lanes: ['task'], count: 1 }, control: { command: 'acme-control', port: false, lanes: [], count: 1 } },
    });
  });
});

describe('closeOverRequires', () => {
  it('adds each required module that keep accepts, transitively', () => {
    const requires: Record<string, string[]> = { api: ['kernel', 'http', 'audit'], audit: ['db'], http: [] };
    expect(closeOverRequires(['api'], (m) => requires[m] ?? [], (m) => m !== 'audit')).toEqual({ modules: ['api', 'http'], added: ['http'] });
    expect(closeOverRequires(['api'], (m) => requires[m] ?? [], () => true)).toEqual({ modules: ['api', 'http', 'audit', 'db'], added: ['http', 'audit', 'db'] });
  });
});

describe('resolveApps with requires', () => {
  const requires = (m: string): string[] => (m === 'auth' ? ['kernel', 'db', 'http'] : []);

  it('closes each app over requires and names the added modules', () => {
    const apps = resolveApps({ modules: { auth: {}, db: {}, http: {} }, apps: { api: { runtime: 'node', modules: ['auth'] } } }, { requires });
    expect([apps[0]!.modules, apps[0]!.added]).toEqual([
      ['auth', 'db', 'http'],
      ['db', 'http'],
    ]);
  });

  it('adds no module without a package for the runtime', () => {
    const apps = resolveApps({ modules: { auth: {}, db: {}, http: {} }, apps: { ai: { runtime: 'python', modules: ['auth'] } } }, { requires, hasPackage: (m) => m !== 'http' });
    expect([apps[0]!.modules, apps[0]!.added]).toEqual([
      ['auth', 'db'],
      ['db'],
    ]);
  });

  it('adds no added key when nothing joins', () => {
    expect(resolveApps(project, { requires: () => [] })[0]).not.toHaveProperty('added');
  });
});

describe('process modules', () => {
  const split = { modules: { queue: {}, llm: {} }, apps: { jobs: { runtime: 'python' as const, modules: ['queue', 'llm'], processes: { worker: { command: 'w', modules: ['queue'] }, all: { command: 'a' } } } } };

  it('gives a process its own modules, else the modules of the app', () => {
    const [jobs] = resolveApps(split);
    expect([processModules(jobs!, 'worker'), processModules(jobs!, 'all'), processModules(jobs!)]).toEqual([['queue'], ['queue', 'llm'], ['queue', 'llm']]);
  });

  it('writes the modules of a process that sets them into the contract', () => {
    expect(appsContract(resolveApps(split)).apps.jobs).toMatchObject({
      processes: { worker: { command: 'w', port: false, lanes: [], count: 1, modules: ['queue'] }, all: { command: 'a', port: false, lanes: [], count: 1 } },
    });
  });

  it('closes the modules of a process over requires inside the modules of its app', () => {
    const requires = (m: string): string[] => ({ audit: ['kernel', 'secrets'], secrets: ['db'] })[m] ?? [];
    const fleet = { modules: { audit: {}, secrets: {}, db: {}, llm: {} }, apps: { fleet: { runtime: 'node' as const, modules: ['audit', 'secrets', 'llm'], processes: { broker: { command: 'b', modules: ['audit'] } } } } };
    const [app] = resolveApps(fleet, { requires });
    expect([app!.modules, app!.processes[0]!.modules, app!.processes[0]!.added]).toEqual([
      ['audit', 'secrets', 'llm', 'db'],
      ['audit', 'secrets', 'db'],
      ['secrets', 'db'],
    ]);
    expect(appsContract([app!]).apps.fleet).toMatchObject({ processes: { broker: { modules: ['audit', 'secrets', 'db'] } } });
  });

  it('refuses a process module that its app does not hold', () => {
    const bad = { modules: { queue: {}, llm: {} }, apps: { jobs: { runtime: 'python' as const, modules: ['queue'], processes: { worker: { command: 'w', modules: ['llm'] } } } } };
    const err = caught(() => resolveApps(bad));
    expect([err.code, err.context]).toEqual(['kernel.apps.invalid', { keys: ['apps.jobs.processes.worker.modules'] }]);
  });
});

describe('appsContract sections', () => {
  it('writes the sections that the caller passes for the Python loader', () => {
    const sections = { db: { url: { $env: 'DATABASE_URL' } } };
    expect(appsContract(resolveApps(project), sections).sections).toEqual(sections);
    expect(appsContract(resolveApps(project))).not.toHaveProperty('sections');
  });
});

describe('process count', () => {
  it('carries the count of a process into the contract', () => {
    const apps = resolveApps({ apps: { jobs: { runtime: 'python', processes: { worker: { command: 'acme-worker', count: 3 } } } } });
    expect(apps[0]!.processes).toEqual([{ name: 'worker', command: 'acme-worker', count: 3 }]);
    expect(appsContract(apps).apps.jobs).toMatchObject({ processes: { worker: { command: 'acme-worker', port: false, lanes: [], count: 3 } } });
  });

  it('refuses a process count below one', () => {
    expect(() => parseProjectConfig({ apps: { jobs: { runtime: 'python', processes: { worker: { command: 'w', count: 0 } } } } })).toThrow(/apps\.jobs\.processes\.worker\.count/);
  });
});

describe('createApp with an app', () => {
  const AUTH = token<string>('auth');
  const QUEUE = token<string>('queue.jobs');
  const providers = [
    provider({ name: 'auth', register: (app) => app.instance(AUTH, 'auth') }),
    provider({ name: 'queue', register: (app) => app.instance(QUEUE, 'queue') }),
    provider({ name: 'llm', register: () => undefined }),
    provider({ name: 'product', register: () => undefined }),
  ];

  it('starts only the modules of the app and keeps providers that are not project modules', async () => {
    const app = createApp({ providers, config: {}, logger: silent, app: 'reports', project });
    await app.boot();
    expect(app.get(QUEUE)).toBe('queue');
    const err = caught(() => app.get(AUTH));
    expect(err.code).toBe('kernel.module.not_in_app');
    expect(err.context).toMatchObject({ app: 'reports', module: 'auth' });
  });

  it('starts a module that a listed module requires', async () => {
    const needsAuth = provider({ name: 'queue', requires: ['auth'], register: () => undefined });
    const app = createApp({ providers: [providers[0]!, needsAuth, providers[2]!], config: {}, logger: silent, app: 'reports', project });
    await app.boot();
    expect(app.get(AUTH)).toBe('auth');
  });

  it('refuses at creation a listed module without a provider', () => {
    const err = caught(() => createApp({ providers: [providers[1]!], config: {}, logger: silent, app: 'reports', project }));
    expect([err.code, err.context]).toEqual(['kernel.module.not_in_app', { app: 'reports', module: 'llm' }]);
  });

  it('starts only the modules that a process lists', async () => {
    const split = parseProjectConfig({
      modules: { queue: {}, llm: {} },
      apps: { reports: { runtime: 'python', modules: ['queue', 'llm'], processes: { worker: { command: 'w', modules: ['queue'] } } } },
    });
    const app = createApp({ providers: [providers[1]!], config: {}, logger: silent, app: 'reports.worker', project: split });
    await app.boot();
    expect(app.get(QUEUE)).toBe('queue');
  });

  it('needs the project config with an app', () => {
    expect(caught(() => createApp({ providers, config: {}, logger: silent, app: 'api' })).code).toBe('kernel.apps.project');
  });
});
