import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { commandLine, type CommandApp } from '../../../src/commands/config-commands.mts';
import { pythonCommandSpecs } from '../../../src/commands/python.mts';
import { main } from '../../../src/main.mts';
import { writeCompletionData } from '../../../src/project-data.mts';
import { capture, temp } from '../../support/cli.mts';

const CLI = { commands: { 'acme svc': { app: 'reports', command: 'acme-svc --quiet' }, 'acme web': { app: 'site', command: 'acme-web' }, 'db x': { app: 'reports', command: 'x' } } };
const APPS: CommandApp[] = [
  { name: 'reports', runtime: 'python', path: 'apps/reports' },
  { name: 'api', runtime: 'node', path: 'apps/api' },
  { name: 'site', runtime: 'web', path: 'apps/site' },
];

afterEach(() => {
  vi.restoreAllMocks();
});

async function acmeProject(): Promise<string> {
  const root = await temp();
  await writeFile(join(root, 'launchwright.config.ts'), `export default { cli: ${JSON.stringify(CLI)} };\n`);
  await mkdir(join(root, 'apps', 'reports'), { recursive: true });
  await writeCompletionData(root, { cli: CLI });
  return root;
}

describe('configCommandSpecs', () => {
  it('runs a python app command as uv run in the app folder with the project env', async () => {
    const root = await acmeProject();
    const calls: Array<{ cmd: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number | 'none' }> = [];
    const { specs } = await pythonCommandSpecs(root, new Set(), {
      spawner: async (cmd, args, opts) => {
        calls.push({ cmd, args, ...opts });
        return 4;
      },
      env: async () => ({ LW_TEST_MARK: 'acme' }),
      apps: async () => APPS,
    });
    const svc = specs.find((s) => s.name === 'acme svc');
    expect(await svc?.run(['restart', '--all'], {})).toBe(4);
    expect(calls).toEqual([{ cmd: 'uv', args: ['run', 'acme-svc', '--quiet', 'restart', '--all'], cwd: join(root, 'apps', 'reports'), env: { LW_TEST_MARK: 'acme' }, timeoutMs: 'none' }]);
  });

  it('runs the command in the folder that section apps gives the app', async () => {
    const root = await temp();
    const cli = { commands: { 'acme svc': { app: 'reports', command: 'acme-svc' } } };
    const apps = { api: { runtime: 'node' }, reports: { runtime: 'python', path: 'services/reports' } };
    await writeFile(join(root, 'launchwright.config.ts'), `export default { modules: {}, apps: ${JSON.stringify(apps)}, cli: ${JSON.stringify(cli)} };\n`);
    await mkdir(join(root, 'services', 'reports'), { recursive: true });
    await writeCompletionData(root, { cli });
    const cwds: string[] = [];
    const { specs } = await pythonCommandSpecs(root, new Set(), {
      spawner: async (_cmd, _args, opts) => {
        cwds.push(opts.cwd);
        return 0;
      },
      env: async () => ({}),
    });
    expect(await specs.find((s) => s.name === 'acme svc')?.run(['status'], {})).toBe(0);
    expect(cwds).toEqual([join(root, 'services', 'reports')]);
  });

  it('leaves out a command whose first word another command takes', async () => {
    const root = await acmeProject();
    const { specs } = await pythonCommandSpecs(root, new Set(['db']), { apps: async () => APPS });
    expect(specs.map((s) => s.name)).toEqual(['acme svc', 'acme web']);
  });

  it('refuses a command of an app that the apps section does not hold', async () => {
    const root = await acmeProject();
    const { specs } = await pythonCommandSpecs(root, new Set(), { apps: async () => APPS.slice(1), env: async () => ({}) });
    await expect(specs.find((s) => s.name === 'acme svc')?.run([], {})).rejects.toThrow('cli.commands names app "reports"; the apps are api, site');
  });

  it('completes the project command words from the cached list', async () => {
    const root = await acmeProject();
    const io = capture();
    await main(['__complete', '--', 'acme', ''], { cwd: root });
    expect(io.out.join('').split('\n').map((l) => l.split('\t')[0])).toEqual(expect.arrayContaining(['svc', 'web']));
  });
});

describe('commandLine', () => {
  it('runs a node app command through npm exec', () => {
    expect(commandLine({ name: 'acme api', app: 'api', command: 'acme-api' }, APPS[1] as CommandApp, ['--port', '1'])).toEqual(['npm', ['exec', '--no', '--', 'acme-api', '--port', '1']]);
  });

  it('refuses a command of a web app', () => {
    expect(() => commandLine({ name: 'acme web', app: 'site', command: 'acme-web' }, APPS[2] as CommandApp, [])).toThrow('app "site" is a web app');
  });
});
