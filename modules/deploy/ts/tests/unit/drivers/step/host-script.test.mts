import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type App, createApp } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { deployHostScriptService, HostScriptStep } from '../../../../src/drivers/step/host-script.mts';
import { ComposeSshTarget, DEPLOY, DEPLOY_TARGETS, deployProvider } from '../../../../src/index.mts';
import { FakeSshClient } from '../../../../src/testing/fake-ssh.mts';
import { stepContext } from '../../../../src/testing/step-contract.mts';
import { noSleep } from '../../../support/worlds.mts';

const TARGETS = [
  'project = "acme"',
  '[targets.control]\ndriver = "compose-ssh"\nhosts = ["h1"]\n[targets.control.services.web]\nport = 3000',
  '[targets.web]\ndriver = "compose-ssh"\nhosts = ["h2", "h3"]\n[targets.web.services.web]\nport = 3000',
  '[targets.edge]\ndriver = "fake"',
  '[servers.h1]\nhost = "h1"\n[servers.h2]\nhost = "h2"\n[servers.h3]\nhost = "h3"',
].join('\n');

const SETTINGS = {
  dir: '/srv/host',
  files: ['host/lib.sh'],
  scripts: [{ path: 'host/setup.sh', sudo: true }, { path: 'host/bootstrap.sh', args: ['--once', 'a b'] }],
};

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

async function world(settings: Record<string, unknown> = SETTINGS) {
  const root = await tmpDir();
  await mkdir(join(root, 'deploy'));
  await mkdir(join(root, 'host'));
  await writeFile(join(root, 'deploy', 'targets.toml'), TARGETS);
  for (const f of ['lib.sh', 'setup.sh', 'bootstrap.sh']) await writeFile(join(root, 'host', f), `# ${f}\n`);
  await mkdir(join(root, 'host', 'systemd', 'sub'), { recursive: true });
  await writeFile(join(root, 'host', 'systemd', 'a.service'), '# a\n');
  await writeFile(join(root, 'host', 'systemd', 'sub', 'b.timer'), '# b\n');
  await mkdir(join(root, 'host', 'other'));
  await writeFile(join(root, 'host', 'other', 'lib.sh'), '# other lib\n');
  const app = createApp({ providers: [deployProvider], config: { deploy: { root } } });
  await app.boot();
  apps.push(app);
  const ssh = new FakeSshClient(['h1', 'h2', 'h3']);
  app.get(DEPLOY_TARGETS).extend('compose-ssh', (cfg) => new ComposeSshTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh, sleep: noSleep }));
  const step = new HostScriptStep(settings, { targets: deployHostScriptService(app.get(DEPLOY)) });
  const ctx = stepContext({ root, targets: ['control', 'edge', 'web'] });
  return { ssh, step, ctx };
}

describe('HostScriptStep', () => {
  it('names the SSH keys', async () => {
    expect((await world()).step.requires()).toEqual(['DEPLOY_SSH_KEY', 'DEPLOY_HOST_KEYS']);
  });

  it('plans each script on each fixed node in order and contacts no node', async () => {
    const { ssh, step, ctx } = await world();
    const plan = await step.plan(ctx);
    expect(plan).toMatchObject({ state: 'planned', summary: 'run 2 scripts on control/h1, web/h2, web/h3' });
    expect(ctx.lines).toEqual([
      'control/h1: run sudo host/setup.sh',
      'control/h1: run host/bootstrap.sh --once a b',
      'edge: the driver runs no host script',
      'web/h2: run sudo host/setup.sh',
      'web/h2: run host/bootstrap.sh --once a b',
      'web/h3: run sudo host/setup.sh',
      'web/h3: run host/bootstrap.sh --once a b',
    ]);
    expect(ssh.connects).toEqual([]);
  });

  it('copies the files and runs the scripts in order on each node, with sudo where asked', async () => {
    const { ssh, step, ctx } = await world();
    const result = await step.apply(await step.plan(ctx), ctx);
    expect(result).toEqual({ state: 'changed', summary: 'ran 2 scripts on control/h1, web/h2, web/h3' });
    const h2 = ssh.host('h2');
    expect([...h2.files.keys()].sort()).toEqual(['/srv/host/bootstrap.sh', '/srv/host/lib.sh', '/srv/host/setup.sh']);
    expect(h2.scriptRuns).toEqual(["cd '/srv/host' && sudo -n bash './setup.sh'", "cd '/srv/host' && bash './bootstrap.sh' '--once' 'a b'"]);
    expect(ctx.lines).toContain('web/h2: ran ./setup.sh');
  });

  it('plans unchanged after the apply in the same run', async () => {
    const { step, ctx } = await world();
    await step.apply(await step.plan(ctx), ctx);
    expect((await step.plan(ctx)).state).toBe('unchanged');
  });

  it('stops a node at the first script that fails, with deploy.step.host-script', async () => {
    const { ssh, step, ctx } = await world();
    ssh.host('h1').failScript = 'setup.sh';
    await expect(step.apply(await step.plan(ctx), ctx)).rejects.toMatchObject({ code: 'deploy.step.host-script', context: { node: 'h1', script: 'setup.sh', code: 3 } });
    expect(ssh.host('h1').scriptRuns).toHaveLength(1);
    expect(ssh.host('h2').scriptRuns).toHaveLength(0);
  });

  it('fails with deploy.step.host-script.read for a file that the project lacks', async () => {
    const { step, ctx } = await world({ scripts: [{ path: 'host/missing.sh' }] });
    await expect(step.apply(await step.plan(ctx), ctx)).rejects.toMatchObject({ code: 'deploy.step.host-script.read' });
  });

  it('refuses a path that leaves the project', async () => {
    await expect(world({ scripts: [{ path: '../setup.sh' }] })).rejects.toThrow('must be a path inside the project');
  });
});

describe('HostScriptStep base, folders and env', () => {
  const MIRROR = { dir: '/srv/host', base: 'host', files: ['host/lib.sh', 'host/systemd'], scripts: [{ path: 'host/setup.sh', sudo: true }] };
  const ENV_FILE = ['', 'srv', 'acme', 'releases', 'rel-7', '.env'].join('/');

  it('copies a folder with its sub folders under the base, and makes each folder', async () => {
    const { ssh, step, ctx } = await world(MIRROR);
    await step.apply(await step.plan(ctx), ctx);
    const h2 = ssh.host('h2');
    expect([...h2.files.keys()].sort()).toEqual(['/srv/host/lib.sh', '/srv/host/setup.sh', '/srv/host/systemd/a.service', '/srv/host/systemd/sub/b.timer']);
    expect(h2.commands).toContain("mkdir -p '/srv/host' '/srv/host/systemd' '/srv/host/systemd/sub'");
  });

  it('copies a folder flat without a base, and refuses two files with one name', async () => {
    const flat = await world({ dir: '/srv/host', files: ['host/systemd/a.service'], scripts: [{ path: 'host/setup.sh' }] });
    await flat.step.apply(await flat.step.plan(flat.ctx), flat.ctx);
    expect([...flat.ssh.host('h2').files.keys()].sort()).toEqual(['/srv/host/a.service', '/srv/host/setup.sh']);
    const clash = await world({ dir: '/srv/host', files: ['host/lib.sh', 'host/other/lib.sh'], scripts: [{ path: 'host/setup.sh' }] });
    await expect(clash.step.apply(await clash.step.plan(clash.ctx), clash.ctx)).rejects.toMatchObject({ code: 'deploy.step.host-script.name' });
  });

  it('refuses a file outside the base with deploy.step.host-script.base', async () => {
    const { step, ctx } = await world({ dir: '/srv/host', base: 'host/systemd', scripts: [{ path: 'host/setup.sh' }] });
    await expect(step.apply(await step.plan(ctx), ctx)).rejects.toMatchObject({ code: 'deploy.step.host-script.base' });
  });

  it('runs a script from its path under the base', async () => {
    const { ssh, step, ctx } = await world({ dir: '/srv/host', base: 'host', scripts: [{ path: 'host/systemd/sub/b.timer' }] });
    await step.apply(await step.plan(ctx), ctx);
    expect(ssh.host('h2').scriptRuns).toEqual(["cd '/srv/host' && bash './systemd/sub/b.timer'"]);
  });

  it('sets the variables of every script, with the placeholders of the node filled from current', async () => {
    const { ssh, step, ctx } = await world({
      dir: '/srv/host',
      scripts: [{ path: 'host/setup.sh', sudo: true }],
      env: { LW_COMPOSE_FILE: '{compose}', LW_ENV_FILE: '{env}', LW_DEPLOY_DIR: '{dir}', LW_RELEASE: '{release}', LW_HOST_ENV: '{hostEnv}', LW_PLAIN: 'a b' },
    });
    ssh.host('h2').files.set('/srv/acme/current', 'rel-7');
    await step.apply(await step.plan(ctx), ctx);
    expect(ssh.host('h2').scriptRuns).toEqual([
      `cd '/srv/host' && sudo -n env LW_COMPOSE_FILE='/srv/acme/releases/rel-7/compose.yaml' LW_ENV_FILE='${ENV_FILE}' LW_DEPLOY_DIR='/srv/acme' LW_RELEASE='rel-7' LW_HOST_ENV='' LW_PLAIN='a b' bash './setup.sh'`,
    ]);
  });

  it('fills the release placeholders empty on a node with no release yet', async () => {
    const { ssh, step, ctx } = await world({ dir: '/srv/host', scripts: [{ path: 'host/setup.sh' }], env: { LW_COMPOSE_FILE: '{compose}', LW_RELEASE: '{release}' } });
    await step.apply(await step.plan(ctx), ctx);
    expect(ssh.host('h2').scriptRuns).toEqual(["cd '/srv/host' && env LW_COMPOSE_FILE='' LW_RELEASE='' bash './setup.sh'"]);
  });

  it('refuses a placeholder that does not exist and a bad variable name', async () => {
    await expect(world({ scripts: [{ path: 'host/setup.sh' }], env: { A: '{nope}' } })).rejects.toThrow('a placeholder is one of');
    await expect(world({ scripts: [{ path: 'host/setup.sh' }], env: { 'bad name': 'x' } })).rejects.toThrow();
  });

  it('runs a script with no variable as before', async () => {
    const { ssh, step, ctx } = await world();
    await step.apply(await step.plan(ctx), ctx);
    expect(ssh.host('h2').scriptRuns[0]).toBe("cd '/srv/host' && sudo -n bash './setup.sh'");
  });
});
