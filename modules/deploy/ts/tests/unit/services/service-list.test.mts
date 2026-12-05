import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, resolveApps } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { ComposeSshTarget, DEPLOY, DEPLOY_TARGETS, deployCommand, deployProvider } from '../../../src/index.mts';
import { FakeSshClient } from '../../../src/testing/index.mts';
import { noSleep } from '../../support/worlds.mts';

/** The port that the targets file gives the admin service. No test listens on it. */
const ADMIN_PORT = 8000;
const LAN = '192.0.2.10';
/** The SSH port that a server entry gets by default. */
const SSH_PORT = 22;
const APPS = resolveApps({
  apps: {
    admin: { runtime: 'python', processes: { serve: { command: 'acme-admin serve', port: true } } },
    processing: { runtime: 'python', processes: { worker: { command: 'acme-worker' }, control: { command: 'acme-control' } } },
  },
});
const TARGETS = `project = "acme"
[secrets]
backend = "fake"
[targets.production]
driver = "compose-ssh"
app = "admin"
apps = ["admin", "processing"]
hosts = ["h1"]
pools = ["burst"]
processes = { processing = ["control"] }
[targets.production.services.admin-serve]
port = ${ADMIN_PORT}
health = "/health"
publish = ["${LAN}"]
volumes = [{ source = "/srv/acme/data", target = "/app/data" }]
[targets.production.extras.rabbitmq]
image = "rabbitmq:4.1-management-alpine"
[targets.production.extraEnv.rabbitmq]
RABBITMQ_DEFAULT_USER = "RABBITMQ_USER"
RABBITMQ_DEFAULT_PASS = "RABBITMQ_PASSWORD"
[targets.cloud]
driver = "aws"
[servers.h1]
host = "h1"
user = "deploy"
[pools.burst]
provider = "fake"
max = 2
types = { cx22 = { vcpu = 2, perHour = 0.01 } }
`;

/**
 * A project with no secrets module, a server provider that refuses every call, and a compose-ssh
 * factory that records each driver it builds. A call to any of them fails or shows in `built`.
 */
async function project(targets = TARGETS) {
  const root = mkdtempSync(join(tmpdir(), 'lw-deploy-services-'));
  mkdirSync(join(root, 'deploy'));
  writeFileSync(join(root, 'deploy', 'targets.toml'), targets);
  const app = createApp({ providers: [deployProvider], config: { apps: APPS, deploy: { root, server: { default: 'fake', drivers: { fake: { refuse: true } } } } } });
  await app.boot();
  const ssh = new FakeSshClient(['h1']);
  const built: Array<Record<string, unknown>> = [];
  app.get(DEPLOY_TARGETS).extend('compose-ssh', (cfg) => {
    built.push(cfg);
    return new ComposeSshTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh, sleep: noSleep });
  });
  const run = async (args: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await deployCommand.run(['services', ...args], { app, out: (l) => out.push(l), err: (l) => err.push(l) });
    return { code, out, err };
  };
  return { app, ssh, built, run };
}

describe('lw deploy services', () => {
  it('prints each service, extra, node and pool of the target with no SSH, store or provider call', async () => {
    const { ssh, built, run } = await project();
    const r = await run(['production']);
    expect([r.code, r.err]).toEqual([0, []]);
    expect(r.out).toEqual([
      `admin-serve admin.serve port=${ADMIN_PORT} publish=${LAN} volumes=1 health=/health`,
      'processing-control processing.control',
      'rabbitmq extra image=rabbitmq:4.1-management-alpine env=2',
      `node h1 host=h1 port=${SSH_PORT} user=deploy`,
      'pool burst: members not listed',
    ]);
    expect([ssh.connects, built]).toEqual([[], []]);
  });

  it('gives the parsed services and the variable names of each extra as JSON, and no store value', async () => {
    const { run } = await project();
    const r = await run(['production', '--json']);
    expect(r.code).toBe(0);
    const json = JSON.parse(r.out[0] ?? '') as Record<string, unknown> & { services: Record<string, Record<string, unknown>> };
    expect(json).toMatchObject({
      target: 'production',
      driver: 'compose-ssh',
      nodes: [{ name: 'h1', host: 'h1', port: SSH_PORT, user: 'deploy' }],
      pools: ['burst'],
      extras: { rabbitmq: { image: 'rabbitmq:4.1-management-alpine', env: ['RABBITMQ_DEFAULT_USER', 'RABBITMQ_DEFAULT_PASS'] } },
    });
    expect(Object.keys(json.services).sort()).toEqual(['admin-serve', 'processing-control']);
    expect(json.services['admin-serve']).toMatchObject({ app: 'admin', process: 'serve', port: ADMIN_PORT, publish: [LAN], volumes: [{ source: '/srv/acme/data', target: '/app/data', readOnly: true }] });
    expect(r.out[0]).not.toContain('RABBITMQ_USER');
  });

  it('refuses a target whose driver has no compose services with exit code 2', async () => {
    const { run } = await project();
    const r = await run(['cloud']);
    expect(r.code).toBe(2);
    expect(r.err).toEqual(['deploy.target.config: target cloud (aws) has no compose services']);
  });

  it('reports a settings error with deploy.target.config and the key', async () => {
    const { app } = await project(TARGETS.replace(`publish = ["${LAN}"]`, 'publish = ["0.0.0.0"]'));
    await expect(app.get(DEPLOY).services('production')).rejects.toMatchObject({ code: 'deploy.target.config', context: { target: 'production', key: 'services.admin-serve.publish' } });
  });
});
