import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type App, createApp } from '@launchwrighthq/kernel';
import { fakeClock, tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { deployHostScriptService, HostScriptStep } from '../../../../src/drivers/step/host-script.mts';
import { SshNodesTarget } from '../../../../src/drivers/target/ssh-nodes.mts';
import { ComposeSshTarget, DEPLOY, DEPLOY_STEPS, DEPLOY_TARGETS, deployProvider, FakeStep, parseEnvironments, pickEnvironment, runEnvironment } from '../../../../src/index.mts';
import { FakeSshClient } from '../../../../src/testing/fake-ssh.mts';
import { memoryRunStore } from '../../../../src/testing/run-store.mts';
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

  it('reports the run of each script live, then the lw-progress lines and the end of each node', async () => {
    const { ssh, step, ctx } = await world({ ...SETTINGS, scripts: [{ path: 'host/setup.sh' }, { path: 'host/bootstrap.sh' }] });
    ssh.host('h1').prints.set('setup.sh', 'lw-progress Seeded 4 of 8 rows\n');
    await step.apply(await step.plan(ctx), ctx);
    const node = (n: string, ...lines: string[]) => [`${n}: run host/setup.sh`, `${n}: run host/bootstrap.sh`, ...lines, `${n}: scripts done`];
    const h1 = node('control/h1', 'control/h1: Seeded 4 of 8 rows');
    expect([step.title, ctx.milestones, ctx.lines.filter((l) => l.includes('lw-progress'))]).toEqual(['Running host scripts', [...h1, ...node('web/h2'), ...node('web/h3')], []]);
  });

  it('stops the milestones of a node at the script that fails', async () => {
    const { ssh, step, ctx } = await world();
    ssh.host('h1').failScript = 'setup.sh';
    await expect(step.apply(await step.plan(ctx), ctx)).rejects.toMatchObject({ code: 'deploy.step.host-script' });
    expect(ctx.milestones).toEqual(['control/h1: run sudo host/setup.sh']);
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

const HOST0_IPV4 = '203.0.113.10';
const GATEWAYS = [
  { name: 'gw1', ipv4s: ['198.51.100.1', '198.51.100.2'] },
  { name: 'gw2', ipv4s: ['198.51.100.3'] },
];
const toml = (value: unknown): string => JSON.stringify(value).replace(/"(\w+)":/g, '$1 = ');
/** The port of the one service of the main target; no test listens on it. */
const MAIN_PORT = 3000;

/**
 * A run over the compose target main (host-0 on h0) and the ssh-nodes target gateways from the
 * output of a fake infra step. The host-script step runs on gateways only, with step values in env.
 */
async function runWorld(gateways: unknown = GATEWAYS) {
  const root = await tmpDir();
  await mkdir(join(root, 'deploy'));
  await mkdir(join(root, 'host'));
  await writeFile(join(root, 'host', 'gateway.sh'), '# gateway\n');
  await writeFile(
    join(root, 'deploy', 'targets.toml'),
    [
      'project = "acme"',
      `[targets.main]\ndriver = "compose-ssh"\nhosts = ["host-0"]\n[targets.main.services.web]\nport = ${MAIN_PORT}`,
      '[targets.gateways]\ndriver = "ssh-nodes"\nnodesFrom = { output = "infra.production.mail_gateways", name = "name", host = "ipv4s.0" }',
      '[servers.host-0]\nhost = "h0"',
    ].join('\n'),
  );
  const infraOutputs = `{ "infra.production.host0_ipv4s" = ${toml([HOST0_IPV4])}, "infra.production.mail_gateways" = ${toml(gateways)} }`;
  const environments = parseEnvironments(
    [
      '[environments.production]\ntargets = ["main", "gateways"]',
      `[[environments.production.steps]]\nkind = "infra"\noutputs = ${infraOutputs}`,
      '[[environments.production.steps]]\nkind = "fake"\nname = "host0-keys"\noutputs = { public_key = { host-0 = "pk-host0" } }',
      '[[environments.production.steps]]\nkind = "host-script"\nname = "gateways-install"\ntargets = ["gateways"]\nscripts = [{ path = "host/gateway.sh" }]',
      'env = { HOST0_IPV4 = "{steps.infra.production.host0_ipv4s.0}", HOST0_PUBLIC_KEY = "{steps.host0-keys.public_key.host-0}" }',
    ].join('\n'),
  );
  const app = createApp({ providers: [deployProvider], config: { deploy: { root } } });
  await app.boot();
  apps.push(app);
  const ssh = new FakeSshClient(['h0', '198.51.100.1', '198.51.100.3']);
  app.get(DEPLOY_TARGETS).extend('compose-ssh', (cfg) => new ComposeSshTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh, sleep: noSleep }));
  app.get(DEPLOY_TARGETS).extend('ssh-nodes', (cfg) => new SshNodesTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh }));
  const environment = pickEnvironment(environments, 'production');
  const run = (apply: boolean) =>
    runEnvironment({
      environment,
      buildStep: (e) => (e.kind === 'host-script' ? app.get(DEPLOY_STEPS).forStep('production', e.name, e.kind, e.settings) : new FakeStep(e.settings)),
      keys: { values: { DEPLOY_SSH_KEY: 'ssh-key', DEPLOY_HOST_KEYS: 'h0 ssh-ed25519 AAAA' }, operatorKeys: ['DEPLOY_SSH_KEY'] },
      apply,
      commit: 'a'.repeat(40),
      host: 'laptop',
      ci: false,
      root,
      runId: 'r-20261214-1000-a1b2',
      clock: fakeClock('2026-12-14T10:00:00Z'),
      store: memoryRunStore(),
      out: () => undefined,
      err: () => undefined,
    });
  return { ssh, run };
}

describe('HostScriptStep targets, nodesFrom and step values', () => {
  it('runs on the gateway nodes only, with the step values of the run in env', async () => {
    const w = await runWorld();
    const { code } = await w.run(true);
    const runs = GATEWAYS.map((g) => w.ssh.host(g.ipv4s[0] as string).scriptRuns);
    const want = `cd '/var/tmp/lw-host-scripts' && env HOST0_IPV4='${HOST0_IPV4}' HOST0_PUBLIC_KEY='pk-host0' bash './gateway.sh'`;
    expect([code, runs, w.ssh.host('h0').scriptRuns, w.ssh.connects.map((c) => c.host)]).toEqual([0, [[want], [want]], [], ['198.51.100.1', '198.51.100.3']]);
  });

  it('plans while the infra step plans a change and contacts no node', async () => {
    const w = await runWorld();
    const { record } = await w.run(false);
    expect([record.steps.map((s) => s.state), w.ssh.connects]).toEqual([['planned', 'planned', 'planned'], []]);
  });

  it('fails the step with deploy.target.nodes_from for two gateways of one name', async () => {
    const w = await runWorld([GATEWAYS[0], { ...GATEWAYS[1], name: 'gw1' }]);
    const { code, record } = await w.run(true);
    expect([code, record.steps[2]?.state, record.steps[2]?.error]).toEqual([1, 'failed', expect.stringMatching(/^deploy\.target\.nodes_from: target gateways: nodesFrom gives two nodes named gw1/)]);
  });
});
