import { describe, expect, it } from 'vitest';
import { appDigests, composeSettings, type Release, type ReleaseRecord, renderCompose, statusVerdict } from '../../../src/index.mts';
import { composeConfig, composeWorld, OTHER_DIGEST } from '../../support/worlds.mts';

const digest = (c: string): string => `sha256:${c.repeat(64)}`;
/** The port of the admin service. Caddy proxies to it; no test listens on it. */
const ADMIN_PORT = 8000;
const SERVICES = {
  'admin-serve': { app: 'admin', command: 'acme-admin serve', port: ADMIN_PORT, health: '/health', domain: 'admin.example.com', environment: { LW_APP: 'admin', LW_PROCESS: 'serve' } },
  'processing-worker': { app: 'processing', command: 'acme-worker', environment: { LW_APP: 'processing', LW_PROCESS: 'worker' } },
};
const settings = { services: SERVICES, primaryApp: 'admin' };

/** A release with one image per app under one id. The admin image is the primary image. */
function appsRelease(id: string, admin: string, processing: string): Release {
  const apps = {
    admin: { image: `ghcr.io/acme/apps/admin:${id}`, digest: digest(admin), env: { ADMIN_KEY: 'admin-sekret' } },
    processing: { image: `ghcr.io/acme/apps/processing:${id}`, digest: digest(processing), env: { WORKER_KEY: 'worker-sekret' } },
  };
  return { id, image: apps.admin.image, digest: apps.admin.digest, env: apps.admin.env, apps };
}
const r1 = appsRelease('r1', '1', '2');
const r2 = appsRelease('r2', '1', '3');

describe('renderCompose with apps', () => {
  it('runs each service on the pinned image of its app with the env file of its app', () => {
    const doc = JSON.parse(renderCompose(composeSettings.parse(composeConfig(settings)), r1)) as { services: Record<string, Record<string, unknown>> };
    expect(doc.services['admin-serve']).toMatchObject({ image: `ghcr.io/acme/apps/admin@${digest('1')}`, env_file: ['.env.admin'], command: 'acme-admin serve', ports: [`127.0.0.1:${ADMIN_PORT}:${ADMIN_PORT}`] });
    expect(doc.services['processing-worker']).toMatchObject({ image: `ghcr.io/acme/apps/processing@${digest('2')}`, env_file: ['.env.processing'], environment: SERVICES['processing-worker'].environment });
    expect(doc.services['processing-worker']).not.toHaveProperty('ports');
    expect(doc.services['processing-worker']?.labels).toEqual({ 'dev.launchwright.release': 'r1', 'dev.launchwright.app': 'processing' });
  });

  it('refuses a service with a health path and no port', () => {
    expect(composeSettings.safeParse(composeConfig({ services: { w: { health: '/health' } } })).error?.issues[0]?.path).toEqual(['services', 'w', 'port']);
  });
});

describe('ComposeSshTarget with apps', () => {
  it('rolls out one image per app and writes the env of each app to its own file', async () => {
    const { target, ssh } = composeWorld(settings);
    expect((await target.apply(await target.plan(r1))).status).toBe('applied');
    const status = await target.status();
    expect(status.map((n) => [n.digest, n.digests])).toEqual(status.map(() => [digest('1'), { admin: digest('1'), processing: digest('2') }]));
    const files = ssh.host('h1').files;
    expect(files.get('/srv/app/releases/r1/.env.processing')).toBe('WORKER_KEY=worker-sekret\n');
    expect(files.get('/srv/app/releases/r1/.env.admin')).toBe('ADMIN_KEY=admin-sekret\n');
    expect(files.get('/srv/app/releases/r1/release.json')).not.toContain('sekret');
  });

  it('updates a node when only the image of one app changes', async () => {
    const { target } = composeWorld(settings);
    await target.apply(await target.plan(r1));
    expect((await target.plan(r1)).nodes.map((n) => n.action)).toEqual(['keep', 'keep', 'keep']);
    expect((await target.plan(r2)).nodes.map((n) => n.action)).toEqual(['update', 'update', 'update']);
    expect((await target.apply(await target.plan(r2))).status).toBe('applied');
    expect((await target.status()).map((n) => n.digests?.processing)).toEqual([digest('3'), digest('3'), digest('3')]);
  });

  it('stops before any node changes when the image of one app pulls another digest', async () => {
    const { target, ssh } = composeWorld(settings);
    await target.apply(await target.plan(r1));
    ssh.host('h2').pullAsRepo.set('ghcr.io/acme/apps/processing', OTHER_DIGEST);
    const result = await target.apply(await target.plan(r2));
    expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.digest' });
    expect(result.reason).toContain('app-2 pulled');
    expect(result.reason).toContain('for app processing');
    expect((await target.status()).map((n) => n.digests?.processing)).toEqual([digest('2'), digest('2'), digest('2')]);
  });

  it('refuses at plan a release with no image for an app of a service', async () => {
    const { target } = composeWorld(settings);
    const single: Release = { id: r1.id, image: r1.image, digest: r1.digest };
    await expect(target.plan(single)).rejects.toMatchObject({ code: 'deploy.release.apps', context: { release: 'r1', app: 'admin' } });
  });
});

/** The services of one process each: the worker and the control process of processing. */
const PROCESS_SERVICES = {
  'processing-worker': { app: 'processing', process: 'worker', command: 'acme-worker' },
  'processing-control': { app: 'processing', process: 'control', command: 'acme-control' },
};

/** A release whose processing image gives each process its own env slice. */
function processRelease(): Release {
  const processing = {
    image: 'ghcr.io/acme/apps/processing:r1',
    digest: digest('2'),
    env: { QUEUE_URL: 'amqp://q', WORKER_LANES: 'task' },
    processEnv: { worker: { QUEUE_URL: 'amqp://q', WORKER_LANES: 'task' }, control: { QUEUE_URL: 'amqp://q' } },
  };
  return { id: 'r1', image: processing.image, digest: processing.digest, apps: { processing } };
}

describe('ComposeSshTarget with a service per process', () => {
  it('writes the env slice of each process to its own file and gives each service that file only', async () => {
    const { target, ssh } = composeWorld({ services: PROCESS_SERVICES, primaryApp: 'processing' });
    expect((await target.apply(await target.plan(processRelease()))).status).toBe('applied');
    const files = ssh.host('h1').files;
    expect(files.get('/srv/app/releases/r1/.env.processing.worker')).toBe('QUEUE_URL=amqp://q\nWORKER_LANES=task\n');
    expect(files.get('/srv/app/releases/r1/.env.processing.control')).toBe('QUEUE_URL=amqp://q\n');
    const doc = JSON.parse(files.get('/srv/app/releases/r1/compose.yaml') as string) as { services: Record<string, { env_file: string[] }> };
    expect([doc.services['processing-worker']?.env_file, doc.services['processing-control']?.env_file]).toEqual([['.env.processing.worker'], ['.env.processing.control']]);
  });
});

describe('the running digest of each app', () => {
  /** The release log line of r1: the image of each app. */
  const record = (r: Release): ReleaseRecord => ({
    id: r.id,
    image: r.image,
    digest: r.digest,
    version: null,
    commit: null,
    at: '2026-11-16T10:00:00.000Z',
    status: 'applied',
    rollback: false,
    apps: Object.fromEntries(Object.entries(r.apps ?? {}).map(([app, p]) => [app, { image: p.image, digest: p.digest }])),
  });

  it('makes status report drift when one app on one node runs another digest than the release log', async () => {
    const { target, ssh } = composeWorld(settings);
    await target.apply(await target.plan(r1));
    expect(statusVerdict(await target.status(), record(r1))).toEqual({ ok: true, problems: [] });
    const running = ssh.host('h2').running;
    if (running === null) throw new Error('h2 runs no release');
    running.byService['processing-worker'] = { repo: 'ghcr.io/acme/apps/processing', digest: OTHER_DIGEST };
    const verdict = statusVerdict(await target.status(), record(r1));
    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toEqual([`app-2 runs ffffffffffff for app processing, the release log says r1 (${'2'.repeat(12)})`]);
  });

  it('stops the rollout and reverts the node when one app runs another digest after the switch', async () => {
    const { target, ssh } = composeWorld(settings);
    await target.apply(await target.plan(r1));
    ssh.host('h2').runAs.set(`ghcr.io/acme/apps/processing@${digest('3')}`, OTHER_DIGEST);
    const events: string[] = [];
    const result = await target.apply(await target.plan(r2), { onEvent: (e) => events.push(`${e.node} ${e.step} ${e.ok}`) });
    expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.digest' });
    expect(result.reason).toContain(`app-2 runs ${OTHER_DIGEST} for app processing, the build is ${digest('3')}`);
    expect(result.nodes.map((n) => [n.node, n.outcome])).toEqual([
      ['app-1', 'updated'],
      ['app-2', 'reverted'],
      ['app-3', 'skipped'],
    ]);
    expect(events).toContain('app-2 verify false');
    expect((await target.status()).map((n) => n.digests?.processing)).toEqual([digest('3'), digest('2'), digest('2')]);
  });
});

describe('appDigests', () => {
  it('gives null for an app whose containers run two digests', () => {
    const s = composeSettings.parse(composeConfig(settings));
    const containers = [
      { service: 'processing-worker', state: 'running', health: null, digest: digest('2') },
      { service: 'processing-worker', state: 'running', health: null, digest: digest('3') },
      { service: 'admin-serve', state: 'running', health: null, digest: digest('1') },
    ];
    expect(appDigests(s, containers)).toEqual({ admin: digest('1'), processing: null });
  });
});
