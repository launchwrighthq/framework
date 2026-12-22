// `lw gpu` through uv, and the `lw doctor` checks.
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { resolveApps } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appEnv, pickPythonCommand, pythonCommandSpecs, pythonModules } from '../../../src/commands/python.mts';
import { main } from '../../../src/main.mts';
import { capture, temp } from '../../support/cli.mts';

const STAMP = { version: '1.4.0', release: '1842-a1b2c3d', commit: null, builtAt: '2026-11-20T10:31:07.000Z' };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('lw gpu', () => {
  async function gpuProject(): Promise<string> {
    const root = await temp();
    await writeFile(join(root, 'launchwright.config.ts'), 'export default {};\n');
    await writeFile(join(root, 'package.json'), '{"name":"p","private":true}\n');
    await writeFile(join(root, 'pyproject.toml'), '[project]\nname = "p"\ndependencies = ["launchwright-gpu-image>=0.1"]\n\n[dependency-groups]\nml = ["launchwright-weights"]\n');
    return root;
  }

  it('finds the Python modules in pyproject.toml and package.json', async () => {
    const root = await gpuProject();
    expect([...(await pythonModules(root))].sort()).toEqual(['gpu-image', 'weights']);
  });

  it('maps lw gpu and lw gpu weights to the console scripts', () => {
    const both = new Set(['gpu-image', 'weights']);
    expect(pickPythonCommand(['build', '--push'], both)).toMatchObject({ cmd: { script: 'lw-gpu' }, rest: ['build', '--push'] });
    expect(pickPythonCommand(['weights', 'fetch', 'whisper'], both)).toMatchObject({ cmd: { script: 'lw-weights' }, rest: ['fetch', 'whisper'] });
    expect(pickPythonCommand(['weights', 'verify'], new Set(['gpu-image']))).toMatchObject({ cmd: { script: 'lw-gpu' }, rest: ['weights', 'verify'] });
    expect(pickPythonCommand(['build'], new Set(['weights']))).toBeNull();
  });

  it('runs uv run <script> from the project root with the project env', async () => {
    const root = await gpuProject();
    const calls: Array<{ cmd: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number | 'none' }> = [];
    const { specs } = await pythonCommandSpecs(root, new Set(), {
      spawner: async (cmd, args, opts) => {
        calls.push({ cmd, args, ...opts });
        return 3;
      },
      env: async () => ({ LW_TEST_MARK: 'x' }),
    });
    expect(await specs[0]!.run(['weights', 'lock', './models', '--name', 'w'], {})).toBe(3);
    expect(await specs[0]!.run(['pull', 'gpu'], {})).toBe(3);
    expect(calls.map((c) => [c.cmd, ...c.args])).toEqual([
      ['uv', 'run', 'lw-weights', 'lock', './models', '--name', 'w'],
      ['uv', 'run', 'lw-gpu', 'pull', 'gpu'],
    ]);
    expect(calls[0]!.cwd).toBe(root);
    expect(calls[0]!.env).toEqual({ LW_TEST_MARK: 'x' });
  });

  it('completes the subcommands from the manifests', async () => {
    const root = await gpuProject();
    let io = capture();
    await main(['__complete', '--', 'gpu', ''], { cwd: root });
    const words = io.out.join('').split('\n').map((l) => l.split('\t')[0]);
    expect(words).toEqual(expect.arrayContaining(['build', 'pull', 'update', 'prune', 'weights']));
    vi.restoreAllMocks();
    io = capture();
    await main(['__complete', '--', 'gpu', 'weights', ''], { cwd: root });
    expect(io.out.join('').split('\n').map((l) => l.split('\t')[0])).toEqual(expect.arrayContaining(['verify', 'fetch', 'lock']));
  });

  it('runs lw fleet as uv run lw-fleet with the gpu, queue, storage, db, config and stamp sections as a private --config file', async () => {
    const root = await temp();
    await writeFile(join(root, 'launchwright.config.ts'), 'export default {};\n');
    await writeFile(join(root, 'package.json'), '{"name":"p","private":true,"dependencies":{"@launchwrighthq/gpu":"^0.1.0"}}\n');
    const calls: Array<{ args: string[]; config: string | null; mode: number | null }> = [];
    const { specs, completion } = await pythonCommandSpecs(root, new Set(), {
      spawner: async (_cmd, args) => {
        const at = args.indexOf('--config');
        const file = at >= 0 && args[at + 1] !== 'own.toml' ? (args[at + 1] as string) : null;
        calls.push({ args, config: file ? await readFile(file, 'utf8') : null, mode: file ? (await stat(file)).mode & 0o777 : null });
        return 0;
      },
      env: async () => ({}),
      sections: async () => ({ gpu: { fleet: { default: 'fake' } }, queue: { default: 'memory' }, db: { url: 'postgresql://x', schema: null }, config: { document: 'contracts/config.json' }, stamp: STAMP, mail: { from: 'a@b' } }),
    });
    const fleet = specs.find((s) => s.name === 'fleet')!;
    expect(specs.map((s) => s.name)).toEqual(['fleet']);
    expect(await fleet.run(['status'], {})).toBe(0);
    expect(await fleet.run(['--config', 'own.toml', 'shapes'], {})).toBe(0);
    expect(calls[0]!.args.slice(0, 3)).toEqual(['run', 'lw-fleet', '--config']);
    expect(calls[0]!.args.at(-1)).toBe('status');
    expect(calls[0]!.mode).toBe(0o600);
    expect(parseToml(calls[0]!.config!)).toEqual({ gpu: { fleet: { default: 'fake' } }, queue: { default: 'memory' }, db: { url: 'postgresql://x' }, config: { document: 'contracts/config.json' }, stamp: { version: '1.4.0', release: '1842-a1b2c3d', builtAt: STAMP.builtAt } });
    expect(existsSync(calls[0]!.args[3] as string)).toBe(false);
    expect(calls[1]!.args).toEqual(['run', 'lw-fleet', '--config', 'own.toml', 'shapes']);
    expect((await completion()).map((s) => s.name)).toEqual(['fleet', 'fleet up', 'fleet rent', 'fleet release', 'fleet down', 'fleet status', 'fleet config', 'fleet groups', 'fleet hold', 'fleet stop', 'fleet resume', 'fleet shapes', 'fleet control', 'fleet quarantine']);
    const io = capture();
    await main(['__complete', '--', 'fleet', ''], { cwd: root });
    expect(io.out.join('').split('\n').map((l) => l.split('\t')[0])).toEqual(expect.arrayContaining(['up', 'rent', 'release', 'down', 'status', 'shapes']));
  });

  it('has no gpu command in a project without the modules', async () => {
    const root = await temp();
    await writeFile(join(root, 'launchwright.config.ts'), 'export default {};\n');
    expect((await pythonCommandSpecs(root, new Set())).specs).toEqual([]);
  });
});

describe('appEnv', () => {
  const ENV_TOML = [
    '[keys.REPORTS_TOKEN]', 'type = "string"', 'secret = true', 'summary = "The token of reports"', 'block = "App"', 'apps = ["reports"]', '',
    '[keys.ADMIN_TOKEN]', 'type = "string"', 'secret = true', 'summary = "The token of admin"', 'block = "App"', 'apps = ["admin"]', '',
  ].join('\n');
  const sections = {
    dev: { envFiles: { local: 'slice.env' } },
    apps: resolveApps({ apps: { api: { runtime: 'node' }, reports: { runtime: 'python' }, admin: { runtime: 'python' } } }),
  };

  async function project(): Promise<string> {
    const root = await temp();
    await writeFile(join(root, 'env.toml'), ENV_TOML);
    await writeFile(join(root, 'slice.env'), '# App\nREPORTS_TOKEN=reports-value\nADMIN_TOKEN=admin-value\n');
    return root;
  }

  it('gives a Python app its slice and drops the env file keys of another app', async () => {
    const root = await project();
    vi.stubEnv('ADMIN_TOKEN', 'exported-admin-value');
    const env = await appEnv({ root, env: 'local', sections }, 'reports');
    expect(env['REPORTS_TOKEN']).toBe('reports-value');
    expect(env['ADMIN_TOKEN']).toBeUndefined();
    expect(env['PATH']).toBe(process.env['PATH']);
  });

  it('gives a key that a module of the app declares and drops a key with no apps list, as lw dev does', async () => {
    const root = await project();
    const key = (name: string, apps: string) => [`[keys.${name}]`, 'type = "string"', 'secret = true', `summary = "${name}"`, 'block = "App"', apps, ''].join('\n');
    await writeFile(join(root, 'env.toml'), [ENV_TOML, key('QUEUE_URL', 'apps = ["admin"]'), key('SHARED_FLAG', '')].join('\n'));
    await writeFile(join(root, 'slice.env'), '# App\nREPORTS_TOKEN=reports-value\nQUEUE_URL=queue-value\nSHARED_FLAG=on\n');
    await mkdir(join(root, 'node_modules/@launchwrighthq/queue'), { recursive: true });
    await writeFile(join(root, 'node_modules/@launchwrighthq/queue/package.json'), '{"name":"@launchwrighthq/queue"}\n');
    await writeFile(join(root, 'node_modules/@launchwrighthq/queue/env.toml'), key('QUEUE_URL', 'apps = ["api"]'));
    const apps = resolveApps({ modules: { queue: {} }, apps: { reports: { runtime: 'python', modules: ['queue'] }, admin: { runtime: 'python', modules: [] } } });
    const env = await appEnv({ root, env: 'local', sections: { ...sections, apps } }, 'reports');
    expect(env['REPORTS_TOKEN']).toBe('reports-value');
    expect(env['QUEUE_URL']).toBe('queue-value');
    expect(env['SHARED_FLAG']).toBeUndefined();
  });

  it('gives a named process the keys of its own modules and a bare app the keys of every module', async () => {
    const root = await project();
    const key = (name: string, apps: string) => [`[keys.${name}]`, 'type = "string"', 'secret = true', `summary = "${name}"`, 'block = "App"', apps, ''].join('\n');
    await writeFile(join(root, 'env.toml'), [key('QUEUE_URL', ''), key('CACHE_URL', ''), key('BEAT_TOKEN', 'apps = ["reports.beat"]')].join('\n'));
    await writeFile(join(root, 'slice.env'), '# App\nQUEUE_URL=queue-value\nCACHE_URL=cache-value\nBEAT_TOKEN=beat-value\n');
    for (const [m, k] of [['queue', 'QUEUE_URL'], ['cache', 'CACHE_URL']] as const) {
      await mkdir(join(root, `node_modules/@launchwrighthq/${m}`), { recursive: true });
      await writeFile(join(root, `node_modules/@launchwrighthq/${m}/package.json`), `{"name":"@launchwrighthq/${m}"}\n`);
      await writeFile(join(root, `node_modules/@launchwrighthq/${m}/env.toml`), key(k, ''));
    }
    const apps = resolveApps({
      modules: { queue: {}, cache: {} },
      apps: { reports: { runtime: 'python', modules: ['queue', 'cache'], processes: { worker: { command: 'w', modules: ['queue'] }, beat: { command: 'b' } } } },
    });
    const at = (target: string) => appEnv({ root, env: 'local', sections: { ...sections, apps } }, target);
    const pick = (env: NodeJS.ProcessEnv) => [env['QUEUE_URL'], env['CACHE_URL'], env['BEAT_TOKEN']];
    expect(pick(await at('reports.worker'))).toEqual(['queue-value', undefined, undefined]);
    expect(pick(await at('reports.beat'))).toEqual(['queue-value', 'cache-value', 'beat-value']);
    expect(pick(await at('reports'))).toEqual(['queue-value', 'cache-value', undefined]);
    await expect(at('reports.nope')).rejects.toThrow('--app reports.nope: app reports has no process nope; processes: worker, beat');
  });

  it('fails when the env file of a named env is missing', async () => {
    const root = await project();
    const named = { ...sections, dev: { envFiles: { local: 'slice.env', named: 'slice-{name}.env' } } };
    await expect(appEnv({ root, env: 'production', sections: named }, 'reports')).rejects.toThrow(
      `cannot build the env slice of app reports: The env file ${join(root, 'slice-production.env')} does not exist.`,
    );
  });

  it('refuses an unknown app and an app that is not a Python app', async () => {
    const root = await project();
    await expect(appEnv({ root, env: 'local', sections }, 'nope')).rejects.toThrow('--app nope: the project has no app nope; apps: api, reports, admin');
    await expect(appEnv({ root, env: 'local', sections }, 'api')).rejects.toThrow('--app api: app api is a node app; name a python app of section apps');
  });
});
