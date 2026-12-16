import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appModuleKeys, appOperatorKeys, findModuleEnv, findModuleFile } from '../../../src/index.mts';

const KEY = (name: string) => `[keys.${name}]\ntype = "string"\nsecret = false\nblock = "Queue"\nsummary = "A key of the module"\n`;

function tempRoot(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), 'lw-env-module-env-')));
}

/** A package folder with a package.json, and an env.toml when `env` is given. */
function writePackage(dir: string, env?: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{}\n');
  if (env !== undefined) writeFileSync(join(dir, 'env.toml'), env);
}

/** Links `node_modules/@launchwrighthq/<module>` in `dir` to `target`. */
function link(dir: string, module: string, target: string): void {
  mkdirSync(join(dir, 'node_modules', '@launchwrighthq'), { recursive: true });
  symlinkSync(target, join(dir, 'node_modules', '@launchwrighthq', module));
}

describe('findModuleEnv', () => {
  it('finds the env.toml beside the ts folder of a framework checkout through the project node_modules', async () => {
    const root = tempRoot();
    const checkout = join(root, 'framework', 'modules', 'queue');
    writePackage(join(checkout, 'ts'));
    writeFileSync(join(checkout, 'env.toml'), KEY('QUEUE_URL'));
    mkdirSync(join(root, 'apps', 'reports'), { recursive: true });
    link(root, 'queue', join(checkout, 'ts'));
    expect(await findModuleEnv(root, 'queue', join(root, 'apps', 'reports'))).toBe(join(checkout, 'env.toml'));
  });

  it('finds the env.toml in a release package of the app folder and gives null without one', async () => {
    const root = tempRoot();
    const app = join(root, 'apps', 'api');
    writePackage(join(app, 'node_modules', '@launchwrighthq', 'mail'), KEY('MAIL_FROM'));
    writePackage(join(app, 'node_modules', '@launchwrighthq', 'rbac'));
    expect(await findModuleEnv(root, 'mail', app)).toBe(join(app, 'node_modules', '@launchwrighthq', 'mail', 'env.toml'));
    expect(await findModuleEnv(root, 'rbac', app)).toBeNull();
    expect(await findModuleEnv(root, 'gpu', app)).toBeNull();
  });
});

describe('findModuleFile', () => {
  it('finds another file of the package by its name', async () => {
    const root = tempRoot();
    const checkout = join(root, 'framework', 'modules', 'queue');
    writePackage(join(checkout, 'ts'));
    writeFileSync(join(checkout, 'module.toml'), 'name = "queue"\n');
    link(root, 'queue', join(checkout, 'ts'));
    expect(await findModuleFile(root, 'queue', root, 'module.toml')).toBe(join(checkout, 'module.toml'));
    expect(await findModuleFile(root, 'queue', root, 'env.toml')).toBeNull();
  });
});

describe('appModuleKeys', () => {
  it('gives the key and family names that the env.toml files of the app modules declare', async () => {
    const root = tempRoot();
    writeFileSync(join(root, 'queue.toml'), `${KEY('QUEUE_URL')}\n[families."LANE_<NAME>_SIZE"]\ntype = "int"\nsecret = false\nblock = "Queue"\nsummary = "A lane size"\n`);
    writeFileSync(join(root, 'auth.toml'), KEY('LOGIN_PEPPER'));
    const files: Record<string, string> = { queue: join(root, 'queue.toml'), auth: join(root, 'auth.toml') };
    const app = { path: 'apps/reports', modules: ['queue', 'rbac'] };
    const asked: string[] = [];
    const keys = await appModuleKeys(root, app, async (m, appDir) => {
      asked.push(`${m} ${appDir}`);
      return files[m] ?? null;
    });
    expect([...keys].sort()).toEqual(['LANE_<NAME>_SIZE', 'QUEUE_URL']);
    expect(asked).toEqual([`queue ${join(root, 'apps', 'reports')}`, `rbac ${join(root, 'apps', 'reports')}`]);
  });

  it('reads only the modules of a process that lists its own', async () => {
    const app = { path: 'apps/reports', modules: ['queue', 'auth'], processes: [{ name: 'worker', modules: ['queue'] }, { name: 'web' }] };
    const asked = async (process: string): Promise<string[]> => {
      const seen: string[] = [];
      await appModuleKeys(
        tempRoot(),
        app,
        async (m) => {
          seen.push(m);
          return null;
        },
        process,
      );
      return seen;
    };
    expect([await asked('worker'), await asked('web')]).toEqual([['queue'], ['queue', 'auth']]);
  });

  it('gives no name for an app without modules', async () => {
    const keys = await appModuleKeys(tempRoot(), { path: 'apps/site' }, async () => {
      throw new Error('no module to look up');
    });
    expect(keys.size).toBe(0);
  });
});

describe('appOperatorKeys', () => {
  it('gives the key and family names that the env.toml files of the app modules give scope operator', async () => {
    const root = tempRoot();
    const family = '[families."RUNNER_<NAME>_TOKEN"]\ntype = "string"\nsecret = true\nblock = "Queue"\nsummary = "A runner token"\nscope = "operator"\n';
    writeFileSync(join(root, 'deploy.toml'), `${KEY('GHCR_TOKEN')}scope = "operator"\n\n${KEY('AWS_REGION')}scope = "both"\n\n${KEY('QUEUE_URL')}\n${family}`);
    const keys = await appOperatorKeys(root, { path: 'apps/api', modules: ['deploy'] }, async (m) => (m === 'deploy' ? join(root, 'deploy.toml') : null));
    expect([...keys].sort()).toEqual(['GHCR_TOKEN', 'RUNNER_<NAME>_TOKEN']);
  });

  it('gives the key and family names of scope tool when the scope argument names tool', async () => {
    const root = tempRoot();
    const family = '[families."ASSETS_<STORE>_ACCESS_KEY_ID"]\ntype = "string"\nsecret = true\nblock = "Assets"\nsummary = "A store access key"\nscope = "tool"\n';
    writeFileSync(join(root, 'assets.toml'), `${KEY('GHCR_TOKEN')}scope = "operator"\n\n${KEY('ASSETS_TOKEN')}scope = "tool"\n\n${family}`);
    const find = async (m: string): Promise<string | null> => (m === 'assets' ? join(root, 'assets.toml') : null);
    const app = { path: 'apps/api', modules: ['assets'] };
    expect([...(await appOperatorKeys(root, app, find, 'tool'))].sort()).toEqual(['ASSETS_<STORE>_ACCESS_KEY_ID', 'ASSETS_TOKEN']);
    expect([...(await appOperatorKeys(root, app, find))]).toEqual(['GHCR_TOKEN']);
  });
});
