import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isPlanRef, planArgs, planConfig, pythonAppFolder, ROTATE_PLAN, runPlan } from '../../../src/services/reseal-plan.mts';

const APPS = {
  apps: {
    api: { runtime: 'node', path: 'apps/api', modules: [], processes: {} },
    worker: { runtime: 'python', path: 'apps/worker', modules: ['secrets'], processes: {} },
  },
};
let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'lw-reseal-plan-'));
  await mkdir(join(root, 'contracts'));
  await writeFile(join(root, 'contracts', 'apps.json'), JSON.stringify(APPS));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const APP_ERROR = expect.objectContaining({ code: 'secrets.reseal.app' });

describe('pythonAppFolder', () => {
  it('gives the folder of a Python app from contracts/apps.json', async () => {
    expect(await pythonAppFolder(root, 'worker')).toBe(join(root, 'apps', 'worker'));
  });

  it('refuses a node app, an unknown app and a project without apps.json', async () => {
    await expect(pythonAppFolder(root, 'api')).rejects.toThrow(APP_ERROR);
    await expect(pythonAppFolder(root, 'admin')).rejects.toThrow(APP_ERROR);
    await expect(pythonAppFolder(join(root, 'contracts'), 'worker')).rejects.toThrow(APP_ERROR);
  });
});

describe('isPlanRef', () => {
  it('accepts module:attribute and refuses other text', () => {
    expect([ROTATE_PLAN, 'app.sealed:RESEAL_PLAN'].map(isPlanRef)).toEqual([true, true]);
    expect(['app.sealed', 'app sealed:PLAN', 'app.sealed:PLAN:x', ':PLAN', 'app.:PLAN'].map(isPlanRef)).toEqual([false, false, false, false, false]);
  });
});

describe('planConfig', () => {
  it('keeps secrets.sealed and db and drops the store drivers and the legacy keys', () => {
    const sealed = { key: 'k', indexKey: 'i', keys: { k2026: 'SEAL_KEY_2026' } };
    const config = { db: { url: 'postgresql://h/d' }, secrets: { default: 'file', drivers: { file: {} }, sealed, legacy: { old: { key: 'x' } } }, http: {} };
    expect(planConfig(config)).toEqual({ db: config.db, secrets: { sealed } });
    expect(planConfig({ http: {} })).toEqual({});
  });
});

describe('runPlan', () => {
  it('runs the console script with the env slice in the folder of the app, then removes the config file', async () => {
    const calls: Array<{ cmd: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; json: unknown }> = [];
    const config = { db: { url: 'postgresql://h/d' } };
    const code = await runPlan(
      { root, app: 'worker', plan: ROTATE_PLAN, columns: 'app.sealed:RESEAL_PLAN', dryRun: true },
      {
        config,
        env: { PATH: '/bin' },
        spawn: async (cmd, args, opts) => {
          calls.push({ cmd, args, ...opts, json: JSON.parse(await readFile(args[args.indexOf('--config') + 1]!, 'utf8')) });
          return 3;
        },
      },
    );
    expect(code).toBe(3);
    const file = calls[0]!.args[calls[0]!.args.indexOf('--config') + 1]!;
    expect(calls).toEqual([
      {
        cmd: 'uv',
        args: ['run', '--no-sync', 'lw-secrets-reseal', '--config', file, '--plan', ROTATE_PLAN, '--columns', 'app.sealed:RESEAL_PLAN', '--dry-run'],
        cwd: join(root, 'apps', 'worker'),
        env: { PATH: '/bin' },
        json: config,
      },
    ]);
    await expect(stat(file)).rejects.toThrow(expect.objectContaining({ code: 'ENOENT' }));
  });

  it('leaves out --columns and --dry-run for a project plan that writes', () => {
    expect(planArgs({ root, app: 'worker', plan: 'app.sealed:RESEAL_PLAN', dryRun: false }, '/x/config.json')).toEqual([
      'run', '--no-sync', 'lw-secrets-reseal', '--config', '/x/config.json', '--plan', 'app.sealed:RESEAL_PLAN',
    ]);
  });

  it('passes the batch size of the run to the console script', () => {
    expect(planArgs({ root, app: 'worker', plan: 'app.sealed:RESEAL_PLAN', dryRun: false, batchSize: 50 }, '/x/config.json')).toEqual([
      'run', '--no-sync', 'lw-secrets-reseal', '--config', '/x/config.json', '--plan', 'app.sealed:RESEAL_PLAN', '--batch-size', '50',
    ]);
  });

  it('drops --no-sync when the run asks to sync the venv', () => {
    expect(planArgs({ root, app: 'worker', plan: 'app.sealed:RESEAL_PLAN', dryRun: false, sync: true }, '/x/config.json')).toEqual([
      'run', 'lw-secrets-reseal', '--config', '/x/config.json', '--plan', 'app.sealed:RESEAL_PLAN',
    ]);
  });
});
