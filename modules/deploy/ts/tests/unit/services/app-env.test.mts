import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENV_REGISTRY, type EnvKey, type EnvRegistry } from '@launchwrighthq/env';
import { type App, CONFIG, createApp, resolveApps } from '@launchwrighthq/kernel';
import { secretsProvider } from '@launchwrighthq/secrets';
import { describe, expect, it } from 'vitest';
import { appSlice, ComposeSshTarget, type DeployConfig, DeployService, deployCommand, deployProvider, DEPLOY, DEPLOY_SERVERS, DEPLOY_TARGETS, FakeTarget, type ModuleEnvFinder, noAppReads, noAppScope, operatorOnly, reachesApp } from '../../../src/index.mts';
import { FakeSshClient } from '../../../src/testing/index.mts';
import { noSleep } from '../../support/worlds.mts';

/** The port that the targets file gives the admin service. */
const ADMIN_PORT = 8000;
const COMMIT = `a1b2c3d${'4'.repeat(33)}`;
const BUILD = { version: '1.4.0', commit: COMMIT };

/** An apps section, as `resolveApps` of the kernel gives it. */
const APPS = resolveApps({
  modules: { audit: {}, config: {}, queue: {} },
  apps: {
    admin: { runtime: 'python', modules: ['audit', 'config'], processes: { serve: { command: 'acme-admin serve', port: true } } },
    processing: { runtime: 'python', modules: ['queue', 'config'], processes: { worker: { command: 'acme-worker', lanes: ['task'] }, control: { command: 'acme-control' } } },
  },
});

function targets(driver: string, requiredKeys: string[], extra: string): string {
  return `project = "acme"
[secrets]
backend = "fake"
[targets.production]
driver = "${driver}"
app = "admin"
apps = ["admin", "processing"]
hosts = ["h1"]
requiredKeys = ${JSON.stringify(requiredKeys)}
${extra}
[targets.production.services.admin-serve]
port = ${ADMIN_PORT}
health = "/health"
[servers.h1]
host = "h1"
`;
}

const key = (name: string, required: boolean, apps?: string[]): EnvKey => ({ name, type: 'string', secret: true, required, summary: 's', block: 'App', ...(apps ? { apps } : {}) });
/**
 * QUEUE_URL has no apps list: module queue declares it. SHARED has none and no module declares it.
 * LLM_KEY has none, and module llm declares it, which no app lists.
 */
const REGISTRY = { keys: [key('ADMIN_KEY', true, ['admin']), key('QUEUE_URL', false), key('WORKER_LANES', false, ['processing.worker']), key('SHARED', false), key('LLM_KEY', false)], environments: {} };
const VALUES = { ADMIN_KEY: 'admin-sekret', QUEUE_URL: 'amqp://q', WORKER_LANES: 'task', SHARED: 's', LLM_KEY: 'l' };
const appImage = (app: string, c: string) => ({ image: `ghcr.io/acme/apps/${app}:r1`, digest: `sha256:${c.repeat(64)}` });
const R1 = { admin: appImage('admin', '1'), processing: appImage('processing', '2') };

/**
 * A project with no `contracts/apps.json`: the apps come from config section `apps`. The env.toml
 * of module queue declares QUEUE_URL.
 */
async function project(driver = 'compose-ssh', requiredKeys: string[] = [], extra = '', registry: EnvRegistry = REGISTRY): Promise<{ app: App; root: string; ssh: FakeSshClient }> {
  const root = mkdtempSync(join(tmpdir(), 'lw-deploy-slices-'));
  mkdirSync(join(root, 'deploy'));
  writeFileSync(join(root, 'deploy', 'targets.toml'), targets(driver, requiredKeys, extra));
  const app = createApp({
    providers: [secretsProvider, deployProvider],
    config: { apps: APPS, deploy: { root }, secrets: { default: 'fake', drivers: { fake: { values: VALUES } } } },
  });
  app.instance(ENV_REGISTRY, registry);
  await app.boot();
  const ssh = new FakeSshClient(['h1']);
  app.get(DEPLOY_TARGETS).extend('compose-ssh', (cfg) => new ComposeSshTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh, sleep: noSleep }));
  return { app, root, ssh };
}

/** The env.toml text of one module key. */
const moduleKey = (name: string, block: string) => `[keys.${name}]\ntype = "string"\nsecret = true\nsummary = "s"\nblock = "${block}"\n`;

/**
 * The deploy service of `app` with the env.toml of modules queue and llm under `root`. `asked`
 * gets each module and app folder that the service looks up.
 */
function withModuleEnv(app: App, root: string, asked: string[] = []): DeployService {
  writeFileSync(join(root, 'queue.env.toml'), moduleKey('QUEUE_URL', 'Queue'));
  writeFileSync(join(root, 'llm.env.toml'), moduleKey('LLM_KEY', 'Llm'));
  const find: ModuleEnvFinder = async (m, appDir) => {
    asked.push(`${m} ${appDir}`);
    return m === 'queue' || m === 'llm' ? join(root, `${m}.env.toml`) : null;
  };
  const cfg = app.get(CONFIG).section<DeployConfig>('deploy');
  return new DeployService(app, cfg, app.get(DEPLOY_TARGETS), app.get(DEPLOY_SERVERS), { apps: async () => APPS, moduleEnv: find });
}

describe('appSlice', () => {
  const processing = APPS.find((a) => a.name === 'processing')!;
  const admin = APPS.find((a) => a.name === 'admin')!;

  it('holds the processes of the app and the keys of its modules', () => {
    expect(appSlice(processing, new Set(['QUEUE_URL']))).toEqual({ processes: ['worker', 'control'], moduleKeys: new Set(['QUEUE_URL']) });
  });

  it('lets a key reach the app through a module of the app or an apps list that names it or one of its processes', () => {
    const slice = appSlice(processing, new Set(['QUEUE_URL']));
    expect(reachesApp({ name: 'QUEUE_URL' }, 'processing', slice)).toBe(true);
    expect(reachesApp({ name: 'WORKER_LANES', apps: ['processing.worker'] }, 'processing', slice)).toBe(true);
    expect(reachesApp({ name: 'ADMIN_KEY', apps: ['admin'] }, 'processing', slice)).toBe(false);
    expect(reachesApp({ name: 'QUEUE_URL' }, 'admin', appSlice(admin, new Set()))).toBe(false);
  });

  it('keeps out a key with no apps list that no module of the app declares', () => {
    expect(reachesApp({ name: 'SHARED' }, 'processing', appSlice(processing, new Set(['QUEUE_URL'])))).toBe(false);
  });
});

describe('DeployService with the apps of config section apps', () => {
  it('deploys the apps of the config without contracts/apps.json', async () => {
    const { app, ssh } = await project();
    const { result } = await app.get(DEPLOY).apply('production', { apps: R1, build: BUILD });
    expect(result.status).toBe('applied');
    const compose = JSON.parse(ssh.host('h1').files.get('/srv/acme/releases/r1/compose.yaml') as string) as { services: Record<string, { command?: string }> };
    expect(Object.fromEntries(Object.entries(compose.services).map(([n, s]) => [n, s.command]))).toEqual({
      'admin-serve': 'acme-admin serve',
      'processing-worker': 'acme-worker',
      'processing-control': 'acme-control',
    });
  });

  it('refuses apps on a target whose driver lacks the apps capability', async () => {
    const { app } = await project('fake');
    app.get(DEPLOY_TARGETS).extend('fake', () => new FakeTarget({ target: 'production', nodes: ['h1'] }));
    await expect(app.get(DEPLOY).plan('production', { apps: R1, build: BUILD })).rejects.toMatchObject({ code: 'deploy.target.config', context: { target: 'production', key: 'apps' } });
  });

  it('prints each app of the target with its folder for lw deploy apps', async () => {
    const { app } = await project();
    const out: string[] = [];
    expect(await deployCommand.run(['apps', 'production'], { app, out: (l) => out.push(l), err: () => undefined })).toBe(0);
    expect(out).toEqual(['admin apps/admin', 'processing apps/processing']);
  });
});

describe('the env slice of each process', () => {
  it('writes .env.<app>.<process> from the apps lists and the keys that a module of the app declares', async () => {
    const { app, root, ssh } = await project();
    const { result } = await withModuleEnv(app, root).apply('production', { apps: R1, build: BUILD });
    expect(result.status).toBe('applied');
    const files = ssh.host('h1').files;
    expect(files.get('/srv/acme/releases/r1/.env.processing.worker')).toBe('QUEUE_URL=amqp://q\nWORKER_LANES=task\n');
    expect(files.get('/srv/acme/releases/r1/.env.processing.control')).toBe('QUEUE_URL=amqp://q\n');
    expect(files.get('/srv/acme/releases/r1/.env.admin.serve')).toBe('ADMIN_KEY=admin-sekret\n');
  });

  it('keeps a key with no apps list out of each process when no module of the app declares it', async () => {
    const { app, root, ssh } = await project();
    await withModuleEnv(app, root).apply('production', { apps: R1, build: BUILD });
    const files = ssh.host('h1').files;
    for (const p of ['admin.serve', 'processing.worker', 'processing.control']) {
      expect(files.get(`/srv/acme/releases/r1/.env.${p}`)).not.toMatch(/^(SHARED|LLM_KEY)=/m);
    }
  });

  it('looks up the env.toml of each module of an app from the app folder', async () => {
    const { app, root } = await project();
    const asked: string[] = [];
    await withModuleEnv(app, root, asked).plan('production', { apps: R1, build: BUILD });
    const dir = (a: string) => join(root, 'apps', a);
    expect(asked.sort()).toEqual([`audit ${dir('admin')}`, `config ${dir('admin')}`, `config ${dir('processing')}`, `queue ${dir('processing')}`]);
  });

  it('checks a target-level required key against the app whose slice holds it, and an unknown key against the primary app', async () => {
    const { app, root } = await project('compose-ssh', ['ADMIN_KEY', 'WORKER_LANES', 'GHOST']);
    const { plan } = await withModuleEnv(app, root).plan('production', { apps: R1, build: BUILD });
    expect(plan.release.apps?.admin?.requiredKeys).toEqual(['ADMIN_KEY', 'GHOST']);
    expect(plan.release.apps?.processing?.requiredKeys).toEqual(['WORKER_LANES']);
    expect(plan.release.requiredKeys).toEqual(['ADMIN_KEY', 'GHOST']);
  });

  it('applies when each app holds the target-level keys of its own slice only', async () => {
    const { app, root } = await project('compose-ssh', ['ADMIN_KEY', 'WORKER_LANES']);
    const { result } = await withModuleEnv(app, root).apply('production', { apps: R1, build: BUILD });
    expect(result).toMatchObject({ status: 'applied' });
  });
});

describe('the operator keys of a release', () => {
  it('refuses the release of an app whose module gives a stored key scope operator, and names the key', async () => {
    const { app, root } = await project();
    const service = withModuleEnv(app, root);
    writeFileSync(join(root, 'queue.env.toml'), `${moduleKey('QUEUE_URL', 'Queue')}scope = "operator"\n`);
    const err = await service.plan('production', { apps: R1, build: BUILD }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'deploy.env.operator', context: { app: 'processing', env: 'production', keys: ['QUEUE_URL'] } });
    expect(JSON.stringify(err)).not.toContain(VALUES.QUEUE_URL);
    expect((err as Error).message).not.toContain(VALUES.QUEUE_URL);
  });

  it('refuses the release of an app whose module gives a stored key scope tool, and names the key', async () => {
    const { app, root } = await project();
    const service = withModuleEnv(app, root);
    writeFileSync(join(root, 'queue.env.toml'), `${moduleKey('QUEUE_URL', 'Queue')}scope = "tool"\n`);
    const err = await service.plan('production', { apps: R1, build: BUILD }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'deploy.env.tool', context: { app: 'processing', env: 'production', keys: ['QUEUE_URL'] } });
    expect(JSON.stringify(err)).not.toContain(VALUES.QUEUE_URL);
    expect((err as Error).message).not.toContain(VALUES.QUEUE_URL);
  });

  it('refuses the release of a stored key that the project registry gives scope tool and an apps list', async () => {
    const registry = { keys: [{ ...key('ADMIN_KEY', false, ['admin']), scope: 'tool' as const }], environments: {} };
    const { app } = await project('compose-ssh', [], '', registry);
    const err = await app.get(DEPLOY).plan('production', { apps: R1, build: BUILD }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'deploy.env.tool', context: { app: 'admin', keys: ['ADMIN_KEY'] } });
    expect(JSON.stringify(err)).not.toContain(VALUES.ADMIN_KEY);
  });
});

describe('noAppScope', () => {
  const processing = APPS.find((a) => a.name === 'processing')!;

  it('gives the key scope first, then the module scope, and undefined for a key that an app reads', () => {
    const slice = appSlice(processing, new Set(['QUEUE_URL', 'LLM_KEY']), undefined, { operatorKeys: new Set(['QUEUE_URL']), toolKeys: new Set(['LLM_KEY']) });
    expect(noAppScope({ name: 'QUEUE_URL' }, slice)).toBe('operator');
    expect(noAppScope({ name: 'LLM_KEY' }, slice)).toBe('tool');
    expect(noAppScope({ name: 'LLM_KEY', scope: 'both' }, slice)).toBeUndefined();
    expect(noAppScope({ name: 'SHARED', scope: 'tool' })).toBe('tool');
    expect(noAppScope({ name: 'SHARED' })).toBeUndefined();
    expect(noAppReads({ name: 'LLM_KEY' }, slice)).toBe(true);
  });

  it('keeps the earlier forms: appSlice with a set of operator keys, and operatorOnly', () => {
    const slice = appSlice(processing, new Set(['QUEUE_URL', 'LLM_KEY']), undefined, new Set(['QUEUE_URL']));
    expect(slice).toEqual({ processes: ['worker', 'control'], moduleKeys: new Set(['QUEUE_URL', 'LLM_KEY']), operatorKeys: new Set(['QUEUE_URL']) });
    expect([operatorOnly({ name: 'QUEUE_URL' }, slice), operatorOnly({ name: 'LLM_KEY' }, slice)]).toEqual([true, false]);
    expect([operatorOnly({ name: 'X', scope: 'operator' }), operatorOnly({ name: 'X', scope: 'tool' }), operatorOnly({ name: 'QUEUE_URL', scope: 'both' }, slice)]).toEqual([true, false, false]);
    expect(appSlice(processing, new Set(), undefined, undefined)).toEqual({ processes: ['worker', 'control'], moduleKeys: new Set() });
  });
});

/** A fixture target driver with no built-in name. It declares `apps` and keeps the settings it was built with. */
class SettingsFixtureTarget extends FakeTarget {
  override readonly capabilities: ReadonlySet<string> = new Set(['rolling', 'digest', 'rollback', 'apps']);

  constructor(readonly settings: Record<string, unknown>) {
    super({ target: 'production', nodes: ['h1'] });
  }
}

describe('a process subset of a target', () => {
  const CONTROL_ONLY = 'processes = { processing = ["control"] }';
  /** The release folder of release r1 on the node. */
  const dir = '/srv/acme/releases/r1';
  /** WORKER_TOKEN is required and reaches processing.worker only. The store holds no value for it. */
  const WITH_WORKER_TOKEN = { ...REGISTRY, keys: [...REGISTRY.keys, key('WORKER_TOKEN', true, ['processing.worker'])] };

  it('renders only the listed processes of the app and writes no env file for the others', async () => {
    const { app, root, ssh } = await project('compose-ssh', [], CONTROL_ONLY);
    const { plan, result } = await withModuleEnv(app, root).apply('production', { apps: R1, build: BUILD });
    expect(result.status).toBe('applied');
    const files = ssh.host('h1').files;
    const compose = JSON.parse(files.get(`${dir}/compose.yaml`) as string) as { services: Record<string, unknown> };
    expect(Object.keys(compose.services).sort()).toEqual(['admin-serve', 'processing-control']);
    const envFiles = [...files.keys()].filter((f) => f.startsWith(`${dir}/.env`)).sort();
    expect(envFiles).toEqual([`${dir}/.env`, `${dir}/.env.admin.serve`, `${dir}/.env.processing.control`]);
    expect(Object.keys(plan.release.apps?.processing?.processEnv ?? {})).toEqual(['control']);
  });

  it('requires no key that reaches only a process the target leaves out', async () => {
    const full = await project('compose-ssh', [], '', WITH_WORKER_TOKEN);
    await expect(full.app.get(DEPLOY).plan('production', { apps: R1, build: BUILD })).rejects.toMatchObject({ code: 'deploy.env.missing', context: { keys: ['WORKER_TOKEN'] } });
    const subset = await project('compose-ssh', [], CONTROL_ONLY, WITH_WORKER_TOKEN);
    const { plan } = await subset.app.get(DEPLOY).plan('production', { apps: R1, build: BUILD });
    expect(plan.release.apps?.processing?.requiredKeys ?? []).not.toContain('WORKER_TOKEN');
  });

  it.each([
    ['processes = { api = ["api"] }', 'api'],
    ['processes = { processing = ["broker"] }', 'processing'],
  ])('refuses the subset %s at its app key', async (line, name) => {
    const { app } = await project('compose-ssh', [], line);
    await expect(app.get(DEPLOY).target('production')).rejects.toMatchObject({ code: 'deploy.target.config', context: { target: 'production', key: `processes.${name}` } });
  });

  it('keeps the subset out of the driver settings', async () => {
    const { app } = await project('fixture-apps', [], CONTROL_ONLY);
    app.get(DEPLOY_TARGETS).extend('fixture-apps', (cfg) => new SettingsFixtureTarget(cfg));
    const { settings } = (await app.get(DEPLOY).target('production')).driver as SettingsFixtureTarget;
    expect(settings).not.toHaveProperty('processes');
    expect(Object.keys(settings.services as Record<string, unknown>).sort()).toEqual(['admin-serve', 'processing-control']);
  });

  it('prints the app list on standard output and the subset on standard error for lw deploy apps', async () => {
    const { app } = await project('compose-ssh', [], CONTROL_ONLY);
    const out: string[] = [];
    const err: string[] = [];
    expect(await deployCommand.run(['apps', 'production'], { app, out: (l) => out.push(l), err: (l) => err.push(l) })).toBe(0);
    expect(out).toEqual(['admin apps/admin', 'processing apps/processing']);
    expect(err).toEqual(['processing: processes control (of worker, control)']);
  });
});
