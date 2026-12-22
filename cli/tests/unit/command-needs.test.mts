// The needs of a command spec, and the archive that the CLI gives `lw deploy static`:
// the `storage` driver of the environment, run here as the `fake` driver under the
// fake `staticSite` driver.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type ArchiveStore, EdgeManager, edgeCommand, edgeConfig } from '@launchwrighthq/edge';
import { FakeStaticSiteDriver } from '@launchwrighthq/edge/testing';
import { CLOCK, createContainer } from '@launchwrighthq/kernel';
import { FakeStorageDriver, readAll, type StorageDriver } from '@launchwrighthq/storage';
import { fakeClock, tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { archiveTarget, commandNeeds, envFlag, fillNeeds, loadNeededProject, type NeedContext, runArgs, storageReader } from '../../src/command-needs.mts';
import type { AppLike } from '../../src/commands/modules.mts';
import type { InstalledModule } from '../../src/installed.mts';
import { loadProject } from '../../src/loader.mts';
import { modproject } from '../support/cli.mts';

const DAY = 86_400_000;
const STORAGE = Symbol('storage');

function appWith(driver: StorageDriver): AppLike {
  const bindings = new Map<unknown, unknown>([[STORAGE, { driver: () => driver }]]);
  return { get: (key) => bindings.get(key), boot: async () => undefined, shutdown: async () => undefined };
}

async function siteFolder(files: Record<string, string>): Promise<string> {
  const dir = await tmpDir();
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), text);
  }
  return dir;
}

describe('commandNeeds', () => {
  it('gives the app and the needs of the spec when no subcommand entry matches', () => {
    expect(commandNeeds(edgeCommand, ['purge', '--all'])).toEqual({ app: 'boot', needs: ['edge', 'archive'], withModules: [], optionalModules: [], dependents: false, projectProviders: 'ready' });
  });

  it('lets a subcommand entry replace each field it sets and keep the others', () => {
    expect(commandNeeds(edgeCommand, ['build', '--target', 'workers'])).toEqual({ app: 'none', needs: [], withModules: [], optionalModules: [], dependents: false, projectProviders: 'ready' });
    expect(commandNeeds(edgeCommand, ['deploy'])).toEqual({ app: 'boot', needs: ['edge', 'archive'], withModules: [], optionalModules: ['storage'], dependents: false, projectProviders: 'ready' });
  });

  it('gives no app to a spec that declares none and ignores a subcommand named like an object key', () => {
    const spec = { name: 'x', subcommands: { run: { app: 'boot' as const, withModules: ['llm'] } } };
    expect(commandNeeds(spec, ['constructor'])).toEqual({ app: 'none', needs: [], withModules: [], optionalModules: [], dependents: false, projectProviders: 'ready' });
    expect(commandNeeds(spec, ['run'])).toEqual({ app: 'boot', needs: [], withModules: ['llm'], optionalModules: [], dependents: false, projectProviders: 'ready' });
  });

  it('gives the project providers of the spec, and lets a subcommand entry replace them', () => {
    const spec = { name: 'x', app: 'boot' as const, projectProviders: 'all' as const, subcommands: { run: { projectProviders: 'ready' as const } } };
    expect([commandNeeds(spec, ['sync']).projectProviders, commandNeeds(spec, ['run']).projectProviders]).toEqual(['all', 'ready']);
  });

  it('gives dependents of the spec, and lets a subcommand entry turn it off', () => {
    const spec = { name: 'x', app: 'register' as const, dependents: true, subcommands: { run: { dependents: false } } };
    expect(commandNeeds(spec, ['status']).dependents).toBe(true);
    expect(commandNeeds(spec, ['run']).dependents).toBe(false);
  });
});

describe('envFlag', () => {
  it('reads the environment of --env in both forms', () => {
    expect(envFlag(['check', '--env', 'staging'])).toBe('staging');
    expect(envFlag(['check', '--env=production'])).toBe('production');
    expect(envFlag(['check'])).toBeUndefined();
  });
});

describe('runArgs', () => {
  it('reads the environment after the verb and the env file in both forms', () => {
    expect(runArgs(['run', 'staging', '--apply', '--env-file', 'ops/ci.env'])).toEqual({ environment: 'staging', envFile: 'ops/ci.env' });
    expect(runArgs(['run', 'production', '--env-file=ops/ci.env'])).toEqual({ environment: 'production', envFile: 'ops/ci.env' });
  });

  it('reads the environment after the subcommand of state', () => {
    expect(runArgs(['state', 'status', 'production', '--json'])).toEqual({ environment: 'production' });
    expect(runArgs(['state', 'restore', 'staging', '--root', 'app', '--env-file', 'ops/ci.env'])).toEqual({ environment: 'staging', envFile: 'ops/ci.env' });
  });

  it('gives no environment when a flag follows the verb', () => {
    expect(runArgs(['run', '--apply'])).toEqual({ environment: '' });
  });

  it.each(['plan', 'apply', 'rollback', 'status'])('gives no environment for the target of %s and reads its env file', (verb) => {
    expect(runArgs([verb, 'production', '--env-file', 'ops/ci.env'])).toEqual({ environment: '', envFile: 'ops/ci.env' });
    expect(runArgs([verb, '--image', 'ghcr.io/acme/app:1'])).toEqual({ environment: '' });
  });
});

describe('archiveTarget', () => {
  it('gives the driver that the environment picks as the archive store', () => {
    const driver = new FakeStorageDriver();
    const target = archiveTarget(appWith(driver), new Map([['storage', { STORAGE }]]), { env: 'production', sections: { storage: { default: 'fake' } } });
    expect(target).toEqual({ env: 'production', installed: true, store: driver });
  });

  it('gives no store when the environment picks no storage driver', () => {
    const target = archiveTarget(appWith(new FakeStorageDriver()), new Map([['storage', { STORAGE }]]), { env: 'production', sections: { storage: {} } });
    expect(target).toEqual({ env: 'production', installed: true });
  });

  it('carries the chunk of the first static deploy into the second through the fake storage driver', async () => {
    const driver = new FakeStorageDriver();
    // A type error here means that a StorageDriver no longer fits the archive of retention.
    const store: ArchiveStore = driver;
    const target = archiveTarget(appWith(driver), new Map([['storage', { STORAGE }]]), { env: 'production', sections: { storage: { default: 'fake' } } });
    expect(target.store).toBe(store);
    const archive = { env: target.env, installed: target.installed, store };
    const site = new FakeStaticSiteDriver();
    const clock = fakeClock(new Date(10 * DAY).toISOString());
    const container = createContainer();
    container.instance(CLOCK, clock);
    const edge = new EdgeManager(edgeConfig.parse({ capabilities: { staticSite: 'fake' } }), container).extend('staticSite', 'fake', () => site);
    await edge.deployStatic(await siteFolder({ 'index.html': '<p>1', 'assets/app-a1.js': 'one' }), { project: 'lw-site', archive });
    await clock.advance(DAY);
    const second = await edge.deployStatic(await siteFolder({ 'index.html': '<p>2', 'assets/app-b2.js': 'two' }), { project: 'lw-site', archive });
    expect(second.retention).toEqual({ status: 'retained', merged: 1, archived: 1, pruned: 0 });
    expect([...(site.sites.get('lw-site')?.keys() ?? [])].sort()).toEqual(['/assets/app-a1.js', '/assets/app-b2.js', '/index.html']);
  });
});

describe('storageReader', () => {
  it('reads a stored object in full through the storage driver', async () => {
    const driver = new FakeStorageDriver();
    await driver.put('lab/feed.jsonl', 'one\ntwo\n');
    const read = storageReader({ app: appWith(driver), namespaces: new Map([['storage', { STORAGE, readAll }]]) });
    expect(Buffer.from((await read?.('lab/feed.jsonl')) ?? []).toString('utf8')).toBe('one\ntwo\n');
  });

  it('refuses a key that the storage driver does not hold', async () => {
    const read = storageReader({ app: appWith(new FakeStorageDriver()), namespaces: new Map([['storage', { STORAGE, readAll }]]) });
    await expect(read?.('lab/none.jsonl')).rejects.toThrow('storage has no object lab/none.jsonl');
  });

  it('gives no reader when the storage module is not installed', () => {
    expect(storageReader({ app: appWith(new FakeStorageDriver()), namespaces: new Map() })).toBeUndefined();
  });
});

/** A modproject whose first gate command is DEPLOY_FILE, so the loaded sections show what the config saw. */
async function keyProject(): Promise<string> {
  const root = await modproject();
  const file = join(root, 'launchwright.config.ts');
  const config = await readFile(file, 'utf8');
  await writeFile(file, config.replace("cmd: 'echo gate-ran-$((20 + 22))'", "cmd: process.env.DEPLOY_FILE ?? 'none'"));
  return root;
}

function needContext(root: string, args: string[]): Omit<NeedContext, 'project'> {
  return { root, args, installed: [], module: { name: 'deploy', packageName: '@launchwrighthq/deploy' } as InstalledModule, owner: '@launchwrighthq/deploy', buildApp: async () => ({ app: appWith(new FakeStorageDriver()), namespaces: new Map() }) };
}

/** The value of DEPLOY_FILE that the config of `lw deploy <args>` saw. */
async function seen(root: string, args: string[]): Promise<unknown> {
  const project = await loadNeededProject(['runKeyConfig'], needContext(root, args), () => loadProject(root));
  return (project.sections.ci as { gate: Array<{ cmd: string }> }).gate[0]?.cmd;
}

describe('the runKeyConfig need', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('evaluates the config with a key of the operator env file', async () => {
    const root = await keyProject();
    await writeFile(join(root, '.env.ci'), '# Deploy\nDEPLOY_FILE=from-file\n');
    expect(await seen(root, ['run', 'production'])).toBe('from-file');
  });

  it('lets LW_CI_SECRETS replace the operator env file', async () => {
    const root = await keyProject();
    await writeFile(join(root, '.env.ci'), '# Deploy\nDEPLOY_FILE=from-file\n');
    vi.stubEnv('LW_CI_SECRETS', JSON.stringify({ DEPLOY_FILE: 'from-ci' }));
    expect(await seen(root, ['run', 'production'])).toBe('from-ci');
  });

  it('lets the shell replace both', async () => {
    const root = await keyProject();
    await writeFile(join(root, '.env.ci'), '# Deploy\nDEPLOY_FILE=from-file\n');
    vi.stubEnv('LW_CI_SECRETS', JSON.stringify({ DEPLOY_FILE: 'from-ci' }));
    vi.stubEnv('DEPLOY_FILE', 'from-shell');
    expect(await seen(root, ['run', 'production'])).toBe('from-shell');
  });

  it('reads the file of --env-file instead of the default file', async () => {
    const root = await keyProject();
    await writeFile(join(root, 'ops.env'), '# Deploy\nDEPLOY_FILE=from-named\n');
    expect(await seen(root, ['run', 'production', '--env-file', 'ops.env'])).toBe('from-named');
  });

  it('gives the staging key to the staging environment only', async () => {
    const root = await keyProject();
    await writeFile(join(root, '.env.ci'), '# Deploy\nDEPLOY_FILE=from-file\nDEPLOY_FILE_STAGING=from-staging\n');
    expect([await seen(root, ['run', 'staging']), await seen(root, ['run', 'production'])]).toEqual(['from-staging', 'from-file']);
  });
});

describe('the envFileConfig need', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /** The value of DEPLOY_FILE that the config saw under the needs of `lw secrets reseal`. */
  async function seenWithEnvFile(root: string): Promise<unknown> {
    const project = await loadNeededProject(['envFileConfig', 'envFileDb'], needContext(root, ['reseal']), () => loadProject(root));
    return (project.sections.ci as { gate: Array<{ cmd: string }> }).gate[0]?.cmd;
  }

  it('evaluates the config with a key of the env file of --env, and the shell wins', async () => {
    const root = await keyProject();
    await writeFile(join(root, '.env.local'), '# Deploy\nDEPLOY_FILE=from-env-file\n');
    expect(await seenWithEnvFile(root)).toBe('from-env-file');
    vi.stubEnv('DEPLOY_FILE', 'from-shell');
    expect(await seenWithEnvFile(root)).toBe('from-shell');
  });
});

describe('the envProject need', () => {
  it('evaluates the config with the env file that --env names after the subcommand', async () => {
    const root = await keyProject();
    await writeFile(join(root, '.env.local-staging'), '# Deploy\nDEPLOY_FILE=from-staging-file\n');
    const project = await loadNeededProject(['envProject'], needContext(root, ['push', '--env', 'staging']), () => loadProject(root));
    expect((project.sections.ci as { gate: Array<{ cmd: string }> }).gate[0]?.cmd).toBe('from-staging-file');
  });
});

describe('the runKeySet need', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('names the keys that the shell replaced', async () => {
    const root = await keyProject();
    await writeFile(join(root, '.env.ci'), '# Deploy\nDEPLOY_FILE=from-file\n');
    vi.stubEnv('DEPLOY_FILE', 'from-shell');
    const ctx = { ...needContext(root, ['run', 'production']), project: await loadProject(root) };
    const { runKeys } = await fillNeeds('data', [{ need: 'runKeySet', as: 'runKeys' }], ctx);
    expect((runKeys as { shellReplaced: string[] }).shellReplaced).toEqual(['DEPLOY_FILE']);
  });
});
