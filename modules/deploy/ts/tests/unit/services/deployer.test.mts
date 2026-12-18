import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENV_REGISTRY, type EnvKey } from '@launchwrighthq/env';
import { createApp, devStamp, type ResolvedApp, resolveApps, type Stamp } from '@launchwrighthq/kernel';
import { secretsProvider } from '@launchwrighthq/secrets';
import { describe, expect, it } from 'vitest';
import { buildOf, ComposeSshTarget, DEPLOY, DEPLOY_TARGETS, deployCommand, deployProvider, FakeTarget, releaseIdOf } from '../../../src/index.mts';
import { FakeSshClient } from '../../../src/testing/index.mts';
import { noSleep } from '../../support/worlds.mts';

const COMMIT = `a1b2c3d${'4'.repeat(33)}`;
const CI: Stamp = { version: '1.4.0', release: '1842-a1b2c3d', commit: COMMIT, builtAt: '2026-11-20T10:31:07Z' };
const DIGEST = `sha256:${'1'.repeat(64)}`;

describe('releaseIdOf', () => {
  it('takes the release id from the tag of the image', () => {
    expect(releaseIdOf({ image: 'ghcr.io/acme/app/api:1842-a1b2c3d', digest: DIGEST })).toBe('1842-a1b2c3d');
  });
});

const APPS_FIXTURE = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'apps', 'apps.json');
/** The port that the targets file gives the admin service. */
const ADMIN_PORT = 8000;
const TARGETS = `project = "acme"
[secrets]
backend = "fake"
[targets.production]
driver = "compose-ssh"
app = "admin"
apps = ["admin", "processing"]
hosts = ["h1"]
[targets.production.services.admin-serve]
port = ${ADMIN_PORT}
health = "/health"
[servers.h1]
host = "h1"
`;
const key = (name: string, apps: string[], extra: Partial<EnvKey> = {}): EnvKey => ({ name, type: 'string', secret: true, required: true, summary: 's', block: 'App', apps, ...extra });
const REGISTRY = { keys: [key('ADMIN_KEY', ['admin']), key('WORKER_KEY', ['processing'])], environments: {} };
const appImage = (app: string, tag: string, c: string) => ({ image: `ghcr.io/acme/apps/${app}:${tag}`, digest: `sha256:${c.repeat(64)}` });
const BUILD = { version: '1.4.0', commit: COMMIT };

/**
 * A project with a compose target that deploys the apps admin and processing on host h1. `apps`
 * is config section apps, which wins over `contracts/apps.json`, and `queueKey` gives module queue
 * an env.toml that declares QUEUE_KEY. `queueOperator` gives QUEUE_KEY scope operator in that
 * env.toml and makes it required in the project registry. `keys` adds project keys, and `values`
 * replaces the values of the store.
 */
async function appsProject(
  opts: { apps?: ResolvedApp[]; queueKey?: boolean; queueOperator?: boolean; driver?: string; scaleToml?: string; keys?: EnvKey[]; values?: Record<string, string> } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'lw-deploy-apps-'));
  mkdirSync(join(root, 'deploy'));
  mkdirSync(join(root, 'contracts'));
  const targets = TARGETS.replace('driver = "compose-ssh"', `driver = "${opts.driver ?? 'compose-ssh'}"`) + (opts.scaleToml ?? '');
  writeFileSync(join(root, 'deploy', 'targets.toml'), targets);
  copyFileSync(APPS_FIXTURE, join(root, 'contracts', 'apps.json'));
  if (opts.queueKey) {
    const queue = join(root, 'node_modules', '@launchwrighthq', 'queue');
    mkdirSync(queue, { recursive: true });
    writeFileSync(join(queue, 'package.json'), '{"name":"@launchwrighthq/queue"}\n');
    const scope = opts.queueOperator ? 'scope = "operator"\n' : '';
    writeFileSync(join(queue, 'env.toml'), `[keys.QUEUE_KEY]\ntype = "string"\nsecret = true\nblock = "Queue"\nsummary = "A key of module queue"\n${scope}`);
  }
  const values = opts.values ?? { ADMIN_KEY: 'admin-sekret', WORKER_KEY: 'worker-sekret', QUEUE_KEY: 'queue-sekret' };
  const app = createApp({
    providers: [secretsProvider, deployProvider],
    config: { deploy: { root }, secrets: { default: 'fake', drivers: { fake: { values } } }, ...(opts.apps ? { apps: opts.apps } : {}) },
  });
  const queueKey: EnvKey = { name: 'QUEUE_KEY', type: 'string', secret: true, required: opts.queueOperator === true, summary: 's', block: 'Queue' };
  const keys = [...REGISTRY.keys, ...(opts.queueKey ? [queueKey] : []), ...(opts.keys ?? [])];
  app.instance(ENV_REGISTRY, { ...REGISTRY, keys });
  await app.boot();
  const ssh = new FakeSshClient(['h1']);
  app.get(DEPLOY_TARGETS).extend('compose-ssh', (cfg) => new ComposeSshTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh, sleep: noSleep }));
  return { root, app, svc: app.get(DEPLOY), host: ssh.host('h1') };
}

describe('DeployService with apps', () => {
  const r1 = { admin: appImage('admin', 'r1', '1'), processing: appImage('processing', 'r1', '2') };
  const r2 = { admin: appImage('admin', 'r2', '3'), processing: appImage('processing', 'r2', '4') };

  it('deploys one image per app under one release id with the env slice of each app', async () => {
    const { svc, host } = await appsProject();
    const { plan, result } = await svc.apply('production', { apps: r1, build: BUILD });
    expect(result.status).toBe('applied');
    expect(plan.release).toMatchObject({ id: 'r1', ...r1.admin, env: { ADMIN_KEY: 'admin-sekret' } });
    expect(plan.release.apps?.processing).toMatchObject({ ...r1.processing, env: { WORKER_KEY: 'worker-sekret' }, requiredKeys: ['WORKER_KEY'] });
    const compose = JSON.parse(host.files.get('/srv/acme/releases/r1/compose.yaml') as string) as { services: Record<string, { image: string }> };
    expect(Object.fromEntries(Object.entries(compose.services).map(([n, s]) => [n, s.image]))).toEqual({
      'admin-serve': `ghcr.io/acme/apps/admin@${r1.admin.digest}`,
      'processing-worker': `ghcr.io/acme/apps/processing@${r1.processing.digest}`,
      'processing-control': `ghcr.io/acme/apps/processing@${r1.processing.digest}`,
    });
    expect(host.files.get('/srv/acme/releases/r1/.env.processing.worker')).toBe('WORKER_KEY=worker-sekret\n');
  });

  it('records the image of each app and rolls every app back to it', async () => {
    const { root, svc } = await appsProject();
    await svc.apply('production', { apps: r1, build: BUILD });
    await svc.apply('production', { apps: r2, build: BUILD });
    const log = readFileSync(join(root, 'deploy', 'releases', 'production.jsonl'), 'utf8');
    expect(log).not.toContain('sekret');
    expect(JSON.parse(log.trim().split('\n')[0] as string)).toMatchObject({ id: 'r1', ...r1.admin, apps: r1 });
    const { result } = await svc.rollback('production', undefined);
    expect(result.status).toBe('applied');
    const { nodes } = await svc.status();
    expect(nodes.map((n) => n.digests)).toEqual([{ admin: r1.admin.digest, processing: r1.processing.digest }]);
  });

  it('records an env digest on apply and rollback from the current store env, and no value', async () => {
    const { root, svc } = await appsProject();
    await svc.apply('production', { apps: r1, build: BUILD });
    await svc.apply('production', { apps: r2, build: BUILD });
    await svc.rollback('production', undefined);
    const log = readFileSync(join(root, 'deploy', 'releases', 'production.jsonl'), 'utf8').trim().split('\n');
    const first = JSON.parse(log[0] as string) as { envDigest?: string };
    const rolled = JSON.parse(log.at(-1) as string) as { id: string; rollback: boolean; envDigest?: string };
    expect(first.envDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(rolled).toMatchObject({ id: 'r1', rollback: true });
    // The store did not change, so the rollback digest equals the digest the first apply recorded for r1.
    expect(rolled.envDigest).toBe(first.envDigest);
    expect(log.join('\n')).not.toContain('sekret');
  });

  it('takes the app images of lw deploy apply --app-image', async () => {
    const { app } = await appsProject();
    const out: string[] = [];
    const err: string[] = [];
    const flags = Object.entries(r1).flatMap(([name, i]) => ['--app-image', `${name}=${i.image}@${i.digest}`]);
    const code = await deployCommand.run(['plan', ...flags], { app, out: (l) => out.push(l), err: (l) => err.push(l) });
    expect([code, err]).toEqual([0, []]);
    expect(out.slice(0, 3)).toEqual([
      `target production (compose-ssh): release r1 ${r1.admin.image} 111111111111`,
      `  app    admin                    ${r1.admin.image} 111111111111`,
      `  app    processing               ${r1.processing.image} 222222222222`,
    ]);
  });

  it('refuses a release without an image for each app with exit code 2', async () => {
    const { app } = await appsProject();
    const err: string[] = [];
    const code = await deployCommand.run(['plan', '--image', r1.admin.image, '--digest', r1.admin.digest], { app, out: () => undefined, err: (l) => err.push(l) });
    expect(code).toBe(2);
    expect(err[0]).toMatch(/^deploy\.release\.apps: target production: it deploys apps admin, processing/);
  });

  it('gives each process the keys of its own modules list', async () => {
    const apps = resolveApps({
      modules: { queue: {}, config: {} },
      apps: {
        admin: { runtime: 'python', path: 'apps/admin', modules: ['config'], processes: { serve: { command: 'acme-admin serve', port: true } } },
        processing: {
          runtime: 'python',
          path: 'apps/processing',
          modules: ['queue', 'config'],
          processes: { worker: { command: 'acme-worker', lanes: ['task'] }, control: { command: 'acme-control', modules: ['config'] } },
        },
      },
    });
    const { svc } = await appsProject({ apps, queueKey: true });
    const { plan } = await svc.apply('production', { apps: r1, build: BUILD });
    expect(plan.release.apps?.processing?.processEnv).toEqual({
      worker: { WORKER_KEY: 'worker-sekret', QUEUE_KEY: 'queue-sekret' },
      control: { WORKER_KEY: 'worker-sekret' },
    });
  });
});

/** A fixture target driver with no built-in name. It declares `apps` and keeps the settings it was built with. */
class AppsFixtureTarget extends FakeTarget {
  override readonly capabilities: ReadonlySet<string> = new Set(['rolling', 'digest', 'rollback', 'apps']);

  constructor(readonly settings: Record<string, unknown>) {
    super({ target: 'production', nodes: ['h1'] });
  }
}

describe('DeployService migrations', () => {
  const r1 = { admin: appImage('admin', 'r1', '1'), processing: appImage('processing', 'r1', '2') };

  it('gives the migrate table of the input to the release of the target', async () => {
    const { svc } = await appsProject();
    const migrate = { service: 'admin-serve', command: ['node', 'migrate.mjs'], node: 'h1', timeoutMs: 600_000 };
    const { plan } = await svc.plan('production', { apps: r1, build: BUILD, migrate });
    expect(plan.release.migrate).toEqual(migrate);
  });

  it('says whether the driver of a target has a capability', async () => {
    const { svc } = await appsProject();
    expect(await svc.supports('production', 'apps')).toBe(true);
  });
});

describe('DeployService with operator keys', () => {
  const r1 = { admin: appImage('admin', 'r1', '1'), processing: appImage('processing', 'r1', '2') };

  it('leaves a required operator key out of the release key list and rolls out without it', async () => {
    // The node holds no host env file, so OPS_KEY is on neither side of the key check.
    const keys = [key('OPS_KEY', ['admin'], { scope: 'operator' }), key('REGION_KEY', ['admin'], { scope: 'both' })];
    const { svc } = await appsProject({ keys, values: { ADMIN_KEY: 'admin-sekret', WORKER_KEY: 'worker-sekret', REGION_KEY: 'eu-central-1' } });
    const { plan, result } = await svc.apply('production', { apps: r1, build: BUILD });
    expect(result.status).toBe('applied');
    expect(plan.release.requiredKeys).toEqual(['ADMIN_KEY', 'REGION_KEY']);
    expect(plan.release.apps?.admin?.requiredKeys).toEqual(['ADMIN_KEY', 'REGION_KEY']);
  });

  it('leaves out a required key that a module of the app scopes as operator', async () => {
    const { svc } = await appsProject({ queueKey: true, queueOperator: true, values: { ADMIN_KEY: 'admin-sekret', WORKER_KEY: 'worker-sekret' } });
    const { plan, result } = await svc.apply('production', { apps: r1, build: BUILD });
    expect(result.status).toBe('applied');
    expect(plan.release.apps?.processing).toMatchObject({ env: { WORKER_KEY: 'worker-sekret' }, requiredKeys: ['WORKER_KEY'] });
  });

  it('stops the release when a required key of scope both has no value', async () => {
    const keys = [key('REGION_KEY', ['admin'], { scope: 'both' })];
    const { svc } = await appsProject({ keys, values: { ADMIN_KEY: 'admin-sekret', WORKER_KEY: 'worker-sekret' } });
    await expect(svc.apply('production', { apps: r1, build: BUILD })).rejects.toMatchObject({ code: 'deploy.env.missing', context: { app: 'admin', keys: ['REGION_KEY'] } });
  });
});

/** A second target on host h1 for environment staging. */
const STAGING_TARGET = `
[targets.staging]
driver = "compose-ssh"
env = "staging"
app = "admin"
apps = ["admin", "processing"]
hosts = ["h1"]
[targets.staging.services.admin-serve]
port = ${ADMIN_PORT}
health = "/health"
`;

describe('DeployService with keys limited to environments', () => {
  const r1 = { admin: appImage('admin', 'r1', '1'), processing: appImage('processing', 'r1', '2') };
  const keys = [key('LIVE_KEY', ['admin'], { environments: ['production'] })];
  const values = { ADMIN_KEY: 'admin-sekret', WORKER_KEY: 'worker-sekret', LIVE_KEY: 'live-sekret' };

  it('requires and carries a key limited to production in a production release', async () => {
    const { svc } = await appsProject({ keys, values, scaleToml: STAGING_TARGET });
    const { plan } = await svc.plan('production', { apps: r1, build: BUILD });
    expect(plan.release.apps?.admin).toMatchObject({ env: { ADMIN_KEY: 'admin-sekret', LIVE_KEY: 'live-sekret' }, requiredKeys: ['ADMIN_KEY', 'LIVE_KEY'] });
  });

  it('leaves a key limited to production out of the staging key list and env, and keeps a key with no list', async () => {
    // The store holds LIVE_KEY, so only the environment list keeps it out of the staging env.
    const { svc } = await appsProject({ keys, values, scaleToml: STAGING_TARGET });
    const { plan } = await svc.plan('staging', { apps: r1, build: BUILD });
    expect(plan.release.apps?.admin?.env).toEqual({ ADMIN_KEY: 'admin-sekret' });
    expect(plan.release.apps?.admin?.requiredKeys).toEqual(['ADMIN_KEY']);
  });
});

describe('DeployService with apps on a driver of the project', () => {
  it('gives the app services to a driver that declares the apps capability', async () => {
    const { app, svc } = await appsProject({ driver: 'fixture-apps' });
    app.get(DEPLOY_TARGETS).extend('fixture-apps', (cfg) => new AppsFixtureTarget(cfg));
    const target = await svc.target('production');
    const settings = (target.driver as AppsFixtureTarget).settings;
    expect(settings.primaryApp).toBe('admin');
    expect(Object.keys(settings.services as Record<string, unknown>)).toContain('admin-serve');
  });
});

describe('DeployService with process copies', () => {
  const r1 = { admin: appImage('admin', 'r1', '1'), processing: appImage('processing', 'r1', '2') };
  /** admin serves on a port; processing runs a worker process of count 4. */
  const counted = resolveApps({
    modules: { queue: {} },
    apps: {
      admin: { runtime: 'python', path: 'apps/admin', modules: [], processes: { serve: { command: 'acme-admin serve', port: true } } },
      processing: { runtime: 'python', path: 'apps/processing', modules: ['queue'], processes: { export: { command: 'acme-worker --lane export', count: 4 } } },
    },
  });
  const webCopies = (list: { services: Record<string, unknown> }): string[] => Object.keys(list.services).filter((n) => n.startsWith('processing-export')).sort();

  it('renders count copies with LW_REPLICA in the compose file and lists them', async () => {
    const { svc, host } = await appsProject({ apps: counted, queueKey: true });
    expect(webCopies(await svc.services('production'))).toEqual(['processing-export-1', 'processing-export-2', 'processing-export-3', 'processing-export-4']);
    const { result } = await svc.apply('production', { apps: r1, build: BUILD });
    expect(result.status).toBe('applied');
    const compose = JSON.parse(host.files.get('/srv/acme/releases/r1/compose.yaml') as string) as { services: Record<string, { environment?: Record<string, string>; env_file: string[] }> };
    expect(compose.services['processing-export-1']?.environment).toMatchObject({ LW_REPLICA: '1' });
    expect(compose.services['processing-export-4']?.environment).toMatchObject({ LW_REPLICA: '4' });
    expect(compose.services['processing-export-1']?.env_file).toEqual(['.env.processing.export']);
    expect(host.commands.some((c) => c.includes(' up -d --remove-orphans'))).toBe(true);
  });

  it('overrides the count with the target scale table', async () => {
    const { svc } = await appsProject({ apps: counted, queueKey: true, scaleToml: '[targets.production.scale]\n"processing.export" = 2\n' });
    expect(webCopies(await svc.services('production'))).toEqual(['processing-export-1', 'processing-export-2']);
  });

  it('refuses a scale over 16 in the targets file', async () => {
    const { svc } = await appsProject({ apps: counted, queueKey: true, scaleToml: '[targets.production.scale]\n"processing.export" = 20\n' });
    await expect(svc.services('production')).rejects.toMatchObject({ code: 'deploy.targets.invalid' });
  });

  it('renders the same copies on a digitalocean target', async () => {
    const { svc } = await appsProject({ apps: counted, queueKey: true, driver: 'digitalocean' });
    const list = await svc.services('production');
    expect(list.driver).toBe('digitalocean');
    expect(webCopies(list)).toEqual(['processing-export-1', 'processing-export-2', 'processing-export-3', 'processing-export-4']);
  });
});

describe('lw deploy node prepare', () => {
  it('installs docker and makes the folder, then reports unchanged on a second run', async () => {
    const { app, host } = await appsProject();
    const out: string[] = [];
    const first = await deployCommand.run(['node', 'prepare', 'production', '--node', 'h1'], { app, out: (l) => out.push(l), err: () => undefined });
    expect(first).toBe(0);
    expect(out[0]).toMatch(/^prepared h1: Docker version 27\.3\.1.* compose 2\.29\.7$/);
    expect(host.docker).toEqual({ engine: '27.3.1', compose: '2.29.7' });
    expect(host.dirs.has('/srv/acme')).toBe(true);
    out.length = 0;
    const second = await deployCommand.run(['node', 'prepare', 'production'], { app, out: (l) => out.push(l), err: () => undefined });
    expect([second, out[0]]).toEqual([0, expect.stringMatching(/^unchanged h1:/)]);
  });

  it('refuses node prepare on a driver without the prepare capability', async () => {
    const { app } = await appsProject({ driver: 'fixture-apps' });
    app.get(DEPLOY_TARGETS).extend('fixture-apps', (cfg) => new AppsFixtureTarget(cfg));
    const err: string[] = [];
    const code = await deployCommand.run(['node', 'prepare', 'production'], { app, out: () => undefined, err: (l) => err.push(l) });
    expect([code, err[0]]).toEqual([2, expect.stringMatching(/cannot prepare a node/)]);
  });
});

const EXTRA_TARGETS = `project = "acme"
[secrets]
backend = "fake"
[targets.production]
driver = "compose-ssh"
hosts = ["h1"]
[targets.production.services.admin]
port = ${ADMIN_PORT}
[targets.production.extras.rabbitmq]
image = "rabbitmq:4.1-management-alpine"
[targets.production.extraEnv.rabbitmq]
RABBITMQ_DEFAULT_USER = "RABBITMQ_USER"
RABBITMQ_DEFAULT_PASS = "RABBITMQ_PASSWORD"
[servers.h1]
host = "h1"
`;

/** A project whose compose target runs RabbitMQ as an extra service with two keys from the store. */
async function extraProject(opts: { targets?: string; values?: Record<string, string> } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'lw-deploy-extra-'));
  mkdirSync(join(root, 'deploy'));
  writeFileSync(join(root, 'deploy', 'targets.toml'), opts.targets ?? EXTRA_TARGETS);
  const values = opts.values ?? { RABBITMQ_USER: 'acme', RABBITMQ_PASSWORD: 'rabbit-sekret' };
  const app = createApp({ providers: [secretsProvider, deployProvider], config: { deploy: { root }, secrets: { default: 'fake', drivers: { fake: { values } } } } });
  await app.boot();
  const ssh = new FakeSshClient(['h1']);
  app.get(DEPLOY_TARGETS).extend('compose-ssh', (cfg) => new ComposeSshTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh, sleep: noSleep }));
  return { root, app, host: ssh.host('h1') };
}

describe('DeployService with keys of an extra service', () => {
  const image = appImage('admin', 'r1', '1');

  it('writes the mapped keys of the extra on the node and keeps them out of --json and the release log', async () => {
    const { root, app, host } = await extraProject();
    const out: string[] = [];
    const code = await deployCommand.run(['apply', '--image', image.image, '--digest', image.digest, '--json'], { app, out: (l) => out.push(l), err: () => undefined });
    expect(code).toBe(0);
    expect(host.files.get(`/srv/acme/releases/r1/${['.env', 'extra', 'rabbitmq'].join('.')}`)).toBe('RABBITMQ_DEFAULT_USER=acme\nRABBITMQ_DEFAULT_PASS=rabbit-sekret\n');
    expect(out.join('\n')).not.toContain('sekret');
    expect(readFileSync(join(root, 'deploy', 'releases', 'production.jsonl'), 'utf8')).not.toContain('sekret');
  });

  it('throws deploy.env.missing with the extra and the key when the store lacks a value', async () => {
    const { app } = await extraProject({ values: { RABBITMQ_USER: 'acme' } });
    await expect(app.get(DEPLOY).plan('production', { ...image, build: BUILD })).rejects.toMatchObject({ code: 'deploy.env.missing', context: { extra: 'rabbitmq', keys: ['RABBITMQ_PASSWORD'] } });
  });

  it('throws deploy.env.store when the targets file names no secret backend', async () => {
    const { app } = await extraProject({ targets: EXTRA_TARGETS.replace('[secrets]\nbackend = "fake"\n', '') });
    await expect(app.get(DEPLOY).plan('production', { ...image, build: BUILD })).rejects.toMatchObject({ code: 'deploy.env.store', context: { target: 'production' } });
  });
});

describe('buildOf', () => {
  it('takes the version and the commit from a CI stamp of the same release', () => {
    expect(buildOf(CI, '1842-a1b2c3d')).toEqual({ version: '1.4.0', commit: COMMIT });
  });

  it('refuses a release that differs from the release of a CI stamp', () => {
    expect(() => buildOf(CI, '1841-0000000')).toThrow(expect.objectContaining({ code: 'deploy.release.stamp', context: { release: '1841-0000000', stamp: '1842-a1b2c3d' } }));
  });

  it('takes a dev stamp only when its commit is the commit of the release id', () => {
    const local: Stamp = { ...devStamp(), version: '1.4.0', commit: COMMIT };
    expect(buildOf(local, '1842-a1b2c3d')).toEqual({ version: '1.4.0', commit: COMMIT });
    expect(buildOf(local, '1843-b2c3d4e')).toEqual({ version: null, commit: null });
    expect(buildOf(local, 'v42')).toEqual({ version: null, commit: null });
    expect(buildOf(devStamp(), '1842-a1b2c3d')).toEqual({ version: null, commit: null });
  });
});

const FILE_TARGETS = `project = "acme"
[secrets]
file = "ops/prod.env"
exclude = ["DEPLOY_SSH_KEY"]
[targets.production]
driver = "compose-ssh"
app = "admin"
apps = ["admin"]
images = ["console"]
hosts = ["h1"]
[targets.production.services.admin-serve]
port = ${ADMIN_PORT}
[targets.production.services.console]
app = "console"
port = 8080
domain = "manage.example.com"
[servers.h1]
host = "h1"
`;

/** A project whose env comes from `ops/prod.env` on this machine, and that runs an extra image, `console`, beside `admin`. */
async function fileProject(targets = FILE_TARGETS) {
  const root = mkdtempSync(join(tmpdir(), 'lw-deploy-file-'));
  mkdirSync(join(root, 'deploy'));
  mkdirSync(join(root, 'contracts'));
  mkdirSync(join(root, 'ops'));
  writeFileSync(join(root, 'deploy', 'targets.toml'), targets);
  writeFileSync(join(root, 'ops', 'prod.env'), 'ADMIN_KEY=admin-sekret\nOTHER=plain\nDEPLOY_SSH_KEY=ssh-sekret\n');
  copyFileSync(APPS_FIXTURE, join(root, 'contracts', 'apps.json'));
  const app = createApp({ providers: [deployProvider], config: { deploy: { root } } });
  await app.boot();
  const ssh = new FakeSshClient(['h1']);
  app.get(DEPLOY_TARGETS).extend('compose-ssh', (cfg) => new ComposeSshTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh, sleep: noSleep }));
  return { root, app, svc: app.get(DEPLOY), host: ssh.host('h1') };
}

describe('DeployService with an env file source and an extra image', () => {
  const images = { admin: appImage('admin', 'r1', '1'), console: appImage('console', 'in-aaaaaaaaaaaa', '5') };

  it('writes every key of the env file but the excluded ones to the node, and prints no value', async () => {
    const { svc, host } = await fileProject();
    const { plan, result } = await svc.apply('production', { id: 'r1', apps: images, build: BUILD });
    expect(result.status).toBe('applied');
    expect(host.files.get('/srv/acme/releases/r1/.env')).toBe('ADMIN_KEY=admin-sekret\nOTHER=plain\n');
    expect(JSON.stringify(plan.nodes)).not.toContain('sekret');
  });

  it('runs the extra image in a service that names it with app, and gives it no env', async () => {
    const { svc, host } = await fileProject();
    const { plan } = await svc.apply('production', { id: 'r1', apps: images, build: BUILD });
    expect(plan.release.apps?.console).toEqual({ ...images.console });
    const compose = JSON.parse(host.files.get('/srv/acme/releases/r1/compose.yaml') as string) as { services: Record<string, { image: string }> };
    expect(compose.services.console?.image).toBe(`ghcr.io/acme/apps/console@${images.console.digest}`);
    expect(host.files.get('/srv/acme/releases/r1/.env.console')).toBe('');
  });

  it('lists the extra images of a target and refuses a target with images and no apps', async () => {
    const { svc } = await fileProject();
    expect(await svc.targetImages('production')).toEqual(['console']);
    const bad = await fileProject(FILE_TARGETS.replace('apps = ["admin"]\n', ''));
    await expect(bad.svc.target('production')).rejects.toMatchObject({ code: 'deploy.targets.invalid' });
  });

  it('refuses a secrets table that names both backend and file, or neither', async () => {
    const both = await fileProject(FILE_TARGETS.replace('file = "ops/prod.env"', 'file = "ops/prod.env"\nbackend = "fake"'));
    await expect(both.svc.file()).rejects.toMatchObject({ code: 'deploy.targets.invalid' });
    const neither = await fileProject(FILE_TARGETS.replace('file = "ops/prod.env"\n', ''));
    await expect(neither.svc.file()).rejects.toMatchObject({ code: 'deploy.targets.invalid' });
  });

  it('throws secrets.file.missing when the env file is absent', async () => {
    const { root, svc } = await fileProject();
    rmSync(join(root, 'ops', 'prod.env'));
    await expect(svc.plan('production', { id: 'r1', apps: images, build: BUILD })).rejects.toMatchObject({ code: 'secrets.file.missing' });
  });
});
