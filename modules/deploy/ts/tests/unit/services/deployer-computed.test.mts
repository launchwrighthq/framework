import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type App, createApp } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { EarlierStep } from '../../../src/drivers/step/contract.mts';
import { ReleaseStep } from '../../../src/drivers/step/release.mts';
import { ComposeSshTarget, DEPLOY, DEPLOY_TARGETS, deployProvider } from '../../../src/index.mts';
import { stepContext } from '../../../src/testing/step-contract.mts';
import { nodeFilesClient, nodeHost } from '../../support/node-files-host.mts';
import { noSleep } from '../../support/worlds.mts';

const APPS_FIXTURE = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'apps', 'apps.json');
const COMMIT = 'a1b2c3d4e5f6'.repeat(3).slice(0, 40);
const ROUTES = '198.51.100.1=gw1,198.51.100.3=gw2';
const image = (c: string) => ({ image: `ghcr.io/acme/acme-api:in-${c.repeat(12)}`, digest: `sha256:${c.repeat(64)}` });
const IMAGE = image('a');
const RELEASES = '/srv/acme/releases';

const TARGETS = [
  'project = "acme"',
  '[secrets]\nfile = "secrets/production.env"\ncomputed = ["MAIL_IP_ROUTES"]',
  '[targets.main]\ndriver = "compose-ssh"\nhosts = ["host-0"]\n[targets.main.services.web]\nport = 3000',
  '[servers.host-0]\nhost = "h0"',
].join('\n');

const compute: EarlierStep = { name: 'mail-routes', kind: 'compute', state: 'changed', outputs: { env: { MAIL_IP_ROUTES: ROUTES } } };
const input = (id: string, api = IMAGE) => ({ id, apps: { api }, build: { version: null, commit: COMMIT } });

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

/** A project with `[secrets] computed` and the compose target main on one fake SSH node. */
async function world() {
  const root = await tmpDir();
  for (const dir of ['deploy', 'secrets', 'contracts']) await mkdir(join(root, dir), { recursive: true });
  await writeFile(join(root, 'deploy', 'targets.toml'), TARGETS);
  await writeFile(join(root, 'secrets', 'production.env'), 'DATABASE_URL=postgres://db/app\n');
  await copyFile(APPS_FIXTURE, join(root, 'contracts', 'apps.json'));
  const app = createApp({ providers: [deployProvider], config: { deploy: { root } } });
  await app.boot();
  apps.push(app);
  const ssh = nodeFilesClient(['h0']);
  app.get(DEPLOY_TARGETS).extend('compose-ssh', (cfg) => new ComposeSshTarget({ ...cfg, privateKey: 'ssh-key', health: { attempts: 1, intervalMs: 0 } }, { ssh, sleep: noSleep }));
  return { root, deploy: app.get(DEPLOY), host: nodeHost(ssh, 'h0') };
}

describe('DeployService computed keys outside a compute run', () => {
  it('returns a rollback run to an earlier release with the computed value of the release on the node', async () => {
    const w = await world();
    await w.deploy.apply('main', input('r1'), { earlier: [compute] });
    await w.deploy.apply('main', input('r2', image('b')), { earlier: [compute] });
    // The rollback must write the env of r1 again, so the value can only come from the env of r2 on the node.
    w.host.files.delete(`${RELEASES}/r1/.env`);
    const step = new ReleaseStep({}, { deploy: w.deploy });
    const ctx = stepContext({ root: w.root, commit: COMMIT, targets: ['main'], rollback: { run: 'r-20261214-1000-a1b2', releases: { main: 'r1' }, inputs: { main: { id: 'r1', commit: COMMIT, apps: { api: IMAGE } } } } });
    const result = await step.apply(await step.plan(ctx), ctx);
    expect([result.releases, w.host.files.get('/srv/acme/current')]).toEqual([{ main: 'r1' }, 'r1']);
    expect(w.host.files.get(`${RELEASES}/r1/.env`)?.split('\n')).toContain(`MAIL_IP_ROUTES=${ROUTES}`);
    expect(JSON.stringify(ctx.lines)).not.toContain(ROUTES);
  });

  it('plans the running release as kept when no compute step runs, from the value on the node', async () => {
    const w = await world();
    await w.deploy.apply('main', input('r1'), { earlier: [compute] });
    const { plan } = await w.deploy.plan('main', input('r1'));
    expect(plan.nodes.map((n) => n.action)).toEqual(['keep']);
  });

  it('fails a plan with no compute step and no release on the node with deploy.env.computed', async () => {
    const w = await world();
    const err = await w.deploy.plan('main', input('r1')).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'deploy.env.computed', context: { keys: ['MAIL_IP_ROUTES'] } });
    expect((err as Error).message).toContain('no node runs a release');
  });
});
