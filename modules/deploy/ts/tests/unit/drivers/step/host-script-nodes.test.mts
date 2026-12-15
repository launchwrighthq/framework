import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type App, createApp } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { EarlierStep, StepPlan } from '../../../../src/drivers/step/contract.mts';
import { deployHostScriptService, HostScriptStep } from '../../../../src/drivers/step/host-script.mts';
import { SshNodesTarget } from '../../../../src/drivers/target/ssh-nodes.mts';
import { ComposeSshTarget, DEPLOY, DEPLOY_TARGETS, deployProvider } from '../../../../src/index.mts';
import { MASK } from '../../../../src/services/mask.mts';
import { fillStepValues } from '../../../../src/services/step-values.mts';
import { FakeSshClient } from '../../../../src/testing/fake-ssh.mts';
import { stepContext } from '../../../../src/testing/step-contract.mts';
import { NodeFilesHost } from '../../../support/node-files-host.mts';
import { noSleep } from '../../../support/worlds.mts';

const HOST0_IPV4 = '203.0.113.10';
const GATEWAYS = [
  { name: 'gw1', ipv4s: ['198.51.100.1', '198.51.100.2'] },
  { name: 'gw2', ipv4s: ['198.51.100.3'] },
];
const INFRA: EarlierStep = { name: 'infra', kind: 'infra', state: 'changed', outputs: { 'infra.production.mail_gateways': GATEWAYS, 'infra.production.host0_ipv4s': [HOST0_IPV4] } };
const SCRIPT = { path: 'host/gateway.sh' };
const DIR = '/var/tmp/lw-host-scripts';

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

/** The compose target main (host-0 on h0) and the ssh-nodes target gateways from the fake infra output. */
async function world() {
  const root = await tmpDir();
  await mkdir(join(root, 'deploy'));
  await mkdir(join(root, 'host'));
  await writeFile(join(root, 'host', 'gateway.sh'), '# gateway\n');
  await writeFile(
    join(root, 'deploy', 'targets.toml'),
    [
      'project = "acme"',
      '[targets.main]\ndriver = "compose-ssh"\nhosts = ["host-0"]\n[targets.main.services.web]\nport = 3000',
      '[targets.gateways]\ndriver = "ssh-nodes"\nnodesFrom = { output = "infra.production.mail_gateways", name = "name", host = "ipv4s.0" }',
      '[servers.host-0]\nhost = "h0"',
    ].join('\n'),
  );
  const app = createApp({ providers: [deployProvider], config: { deploy: { root } } });
  await app.boot();
  apps.push(app);
  const ssh = new FakeSshClient();
  for (const h of ['h0', ...GATEWAYS.map((g) => g.ipv4s[0] as string)]) ssh.hosts.set(h, new NodeFilesHost());
  app.get(DEPLOY_TARGETS).extend('compose-ssh', (cfg) => new ComposeSshTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh, sleep: noSleep }));
  app.get(DEPLOY_TARGETS).extend('ssh-nodes', (cfg) => new SshNodesTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh }));
  const step = (settings: Record<string, unknown>) => new HostScriptStep(settings, { targets: deployHostScriptService(app.get(DEPLOY)) });
  const context = (targets: string[], earlier: EarlierStep[] = [INFRA]) => stepContext({ root, targets, earlier });
  const gateway = (i: number) => ssh.host(GATEWAYS[i]?.ipv4s[0] as string) as NodeFilesHost;
  return { ssh, step, context, gateway };
}

describe('HostScriptStep node values', () => {
  it('fills the index and the addresses of each gateway in env and args', async () => {
    const w = await world();
    const s = w.step({ scripts: [{ ...SCRIPT, args: ['{node.name}'] }], env: { GATEWAY_INDEX: '{node.index}', GATEWAY_IPS: '{node.ipv4s:words}' } });
    const ctx = w.context(['gateways']);
    await s.apply(await s.plan(ctx), ctx);
    const want = GATEWAYS.map((g, i) => [`cd '${DIR}' && env GATEWAY_INDEX='${i + 1}' GATEWAY_IPS='${g.ipv4s.join(' ')}' bash './gateway.sh' '${g.name}'`]);
    expect([w.gateway(0).scriptRuns, w.gateway(1).scriptRuns]).toEqual(want);
  });

  it('fills a step value in the args of a script', async () => {
    const w = await world();
    const s = w.step({ scripts: [{ ...SCRIPT, args: ['--peer', '{steps.infra.production.host0_ipv4s.0}'] }] });
    const ctx = w.context(['gateways']);
    await s.apply(await s.plan(ctx), ctx);
    expect(w.gateway(0).scriptRuns).toEqual([`cd '${DIR}' && bash './gateway.sh' '--peer' '${HOST0_IPV4}'`]);
  });

  it('fills the name and index of a fixed node', async () => {
    const w = await world();
    const s = w.step({ scripts: [SCRIPT], env: { NODE: '{node.name}/{node.index}' } });
    const ctx = w.context(['main']);
    await s.apply(await s.plan(ctx), ctx);
    expect(w.ssh.host('h0').scriptRuns).toEqual([`cd '${DIR}' && env NODE='host-0/1' bash './gateway.sh'`]);
  });

  it('fails the plan for an entry path on a fixed node and contacts no node', async () => {
    const w = await world();
    const s = w.step({ scripts: [SCRIPT], env: { IPS: '{node.ipv4s:words}' } });
    await expect(s.plan(w.context(['main']))).rejects.toMatchObject({ code: 'deploy.step.values', context: { node: 'host-0' } });
    expect(w.ssh.connects).toEqual([]);
  });
});

describe('HostScriptStep script outputs', () => {
  const KEYS = ['abc', 'def'];

  async function printed(settings: Record<string, unknown>, lines: string[]) {
    const w = await world();
    lines.forEach((l, i) => w.gateway(i).prints.set('gateway.sh', l));
    const s = w.step({ scripts: [SCRIPT], ...settings });
    const ctx = w.context(['gateways']);
    return { ctx, run: async () => s.apply(await s.plan(ctx), ctx) };
  }

  it('gives each printed value per node and per name, and both read as step values', async () => {
    const p = await printed({ outputs: ['public_key'] }, KEYS.map((k) => `lw-output public_key=${k}\n`));
    const result = await p.run();
    const outputs = { 'gw1.public_key': KEYS[0], 'gw2.public_key': KEYS[1], public_key: { gw1: KEYS[0], gw2: KEYS[1] } };
    const earlier: EarlierStep[] = [{ name: 'install', kind: 'host-script', state: 'changed', outputs: result.outputs ?? {} }];
    const filled = fillStepValues('{steps.install.gw1.public_key} {steps.install.public_key.gw1}', { earlier });
    expect([result.outputs, result.record, filled.value, p.ctx.lines]).toEqual([outputs, { outputs }, `${KEYS[0]} ${KEYS[0]}`, expect.arrayContaining([`gateways/gw1: lw-output public_key=${KEYS[0]}`])]);
  });

  it('fails the apply for a listed name that a node never prints', async () => {
    const p = await printed({ outputs: ['public_key'] }, [`lw-output public_key=${KEYS[0]}\n`, 'other line\n']);
    await expect(p.run()).rejects.toMatchObject({ code: 'deploy.step.host-script.output', context: { node: 'gateways/gw2', outputs: ['public_key'] } });
  });

  it('masks a secret output in the log and the record, and gives its value to later steps', async () => {
    const secrets = ['secret-gw1-value', 'secret-gw2-value'];
    const p = await printed({ outputs: ['private_key'], secretOutputs: ['private_key'] }, secrets.map((v) => `lw-output private_key=${v}\nkey ${v} made\n`));
    const result = await p.run();
    const masked = { 'gw1.private_key': MASK, 'gw2.private_key': MASK, private_key: { gw1: MASK, gw2: MASK } };
    expect([result.outputs?.['gw1.private_key'], result.record, p.ctx.lines.filter((l) => l.startsWith('gateways/gw1'))]).toEqual([
      secrets[0],
      { outputs: masked },
      ['gateways/gw1: run host/gateway.sh', 'gateways/gw1: ran ./gateway.sh',`gateways/gw1: lw-output private_key=${MASK}`, `gateways/gw1: key ${MASK} made`],
    ]);
  });

  it('refuses a secret output name that outputs does not list', async () => {
    const w = await world();
    expect(() => w.step({ scripts: [SCRIPT], secretOutputs: ['private_key'] })).toThrow('each name of secretOutputs must be in outputs');
  });
});

describe('HostScriptStep step values that wait', () => {
  /** The plan of the install step in a plan run: it declares its outputs pending, as the run engine passes them on. */
  async function planned() {
    const w = await world();
    const install = w.step({ scripts: [SCRIPT], outputs: ['public_key'] });
    const plan: StepPlan = await install.plan(w.context(['gateways']));
    const earlier: EarlierStep[] = [INFRA, { name: 'install', kind: 'host-script', state: 'planned', outputs: {}, pending: plan.pending ?? [] }];
    const keys = w.step({ scripts: [SCRIPT], env: { GW1_KEY: '{steps.install.gw1.public_key}', ALL_KEYS: '{steps.install.public_key:json}' } });
    return { w, plan, keys, ctx: w.context(['main'], earlier) };
  }

  it('plans with the script outputs pending and prints what a later plan waits for', async () => {
    const p = await planned();
    const later = await p.keys.plan(p.ctx);
    expect([p.plan.pending, later.state, p.ctx.lines.filter((l) => l.startsWith('waits for'))]).toEqual([
      ['public_key', 'gw1.public_key', 'gw2.public_key'],
      'planned',
      ['waits for install.gw1.public_key', 'waits for install.public_key'],
    ]);
  });

  it('refuses to apply a value that still waits, with deploy.step.values', async () => {
    const p = await planned();
    await expect(p.keys.apply(await p.keys.plan(p.ctx), p.ctx)).rejects.toMatchObject({ code: 'deploy.step.values', context: { waits: ['install.gw1.public_key', 'install.public_key'] } });
    expect(p.w.ssh.host('h0').scriptRuns).toEqual([]);
  });
});

describe('HostScriptStep creates', () => {
  const MADE = '/opt/acme/.made';

  it('runs a script with creates once over two applies, and the second plan prints the skip', async () => {
    const w = await world();
    for (const i of [0, 1]) w.gateway(i).makes.set('gateway.sh', MADE);
    const settings = { scripts: [{ ...SCRIPT, sudo: true, creates: MADE }] };
    const first = w.step(settings);
    const ctx1 = w.context(['gateways']);
    await first.apply(await first.plan(ctx1), ctx1);
    const second = w.step(settings);
    const ctx2 = w.context(['gateways']);
    const plan = await second.plan(ctx2);
    await second.apply(plan, ctx2);
    expect([plan.state, w.gateway(0).scriptRuns.length, w.gateway(1).scriptRuns.length, ctx2.lines]).toEqual([
      'unchanged',
      1,
      1,
      [
        `gateways/gw1: skip sudo host/gateway.sh, ${MADE} exists`,
        `gateways/gw2: skip sudo host/gateway.sh, ${MADE} exists`,
        `gateways/gw1: skip ./gateway.sh, ${MADE} exists`,
        `gateways/gw2: skip ./gateway.sh, ${MADE} exists`,
      ],
    ]);
  });
});

describe('HostScriptStep target placeholders', () => {
  it('keeps the braces of a filled step value and gives dir on an ssh-nodes node', async () => {
    const w = await world();
    const tf: EarlierStep = { name: 'tf', kind: 'command', state: 'changed', outputs: { peers: {}, path: 'state={dir}' } };
    const s = w.step({ scripts: [SCRIPT], env: { PEERS: '{steps.tf.peers:json}', TF: '{steps.tf.path}', DIR: '{dir}/x' } });
    const ctx = w.context(['gateways'], [INFRA, tf]);
    await s.apply(await s.plan(ctx), ctx);
    expect(w.gateway(0).scriptRuns).toEqual([`cd '${DIR}' && env PEERS='{}' TF='state={dir}' DIR='${DIR}/x' bash './gateway.sh'`]);
  });
});

describe('HostScriptStep secret outputs', () => {
  const SECRETS = ['secret-gw1-value', 'secret-gw2-value'];

  // The install step plans with a secret output, and the run engine passes its plan on as an earlier step.
  async function planned(read: Record<string, unknown>) {
    const w = await world();
    const install = w.step({ scripts: [SCRIPT], outputs: ['private_key'], secretOutputs: ['private_key'] });
    const plan = await install.plan(w.context(['gateways']));
    const earlier: EarlierStep[] = [INFRA, { name: 'install', kind: 'host-script', state: 'planned', outputs: {}, pending: plan.pending ?? [], secretOutputs: plan.secretOutputs ?? [] }];
    return { w, plan, later: w.step({ scripts: [SCRIPT], ...read }), ctx: w.context(['main'], earlier) };
  }

  it('declares the secret output keys in its plan', async () => {
    const p = await planned({});
    expect(p.plan.secretOutputs).toEqual(['private_key', 'gw1.private_key', 'gw2.private_key']);
  });

  it('fails the plan of a later step that reads a secret output in env or args', async () => {
    const env = await planned({ env: { KEY: '{steps.install.gw1.private_key}' } });
    const args = await planned({ scripts: [{ ...SCRIPT, args: ['{steps.install.private_key:json}'] }] });
    await expect(env.later.plan(env.ctx)).rejects.toMatchObject({ code: 'deploy.step.secret_output', context: { step: 'install', output: 'gw1.private_key' } });
    await expect(args.later.plan(args.ctx)).rejects.toMatchObject({ code: 'deploy.step.secret_output', context: { step: 'install', output: 'private_key' } });
  });

  it('masks the secret of one node on the lines of a later node and gives it to the run', async () => {
    const w = await world();
    w.gateway(0).prints.set('gateway.sh', `lw-output private_key=${SECRETS[0]}\n`);
    w.gateway(1).prints.set('gateway.sh', `lw-output private_key=${SECRETS[1]}\npeer ${SECRETS[0]} added\n`);
    const added: string[] = [];
    const ctx = { ...w.context(['gateways']), addSecrets: (v: readonly string[]) => added.push(...v) };
    const s = w.step({ scripts: [SCRIPT], outputs: ['private_key'], secretOutputs: ['private_key'] });
    const result = await s.apply(await s.plan(ctx), ctx);
    expect([ctx.lines.filter((l) => l.startsWith('gateways/gw2: peer')), added, result.secretOutputs]).toEqual([
      [`gateways/gw2: peer ${MASK} added`],
      SECRETS,
      ['private_key', 'gw1.private_key', 'gw2.private_key'],
    ]);
  });
});

describe('HostScriptStep with no node', () => {
  it('gives each listed output as an empty object, which a later step reads', async () => {
    const w = await world();
    const none: EarlierStep = { ...INFRA, outputs: { ...INFRA.outputs, 'infra.production.mail_gateways': [] } };
    const plan = await w.step({ scripts: [SCRIPT], outputs: ['public_key'] }).plan(w.context(['gateways'], [none]));
    const earlier: EarlierStep[] = [none, { name: 'install', kind: 'host-script', state: plan.state, outputs: plan.outputs ?? {} }];
    expect([plan.state, plan.outputs, plan.pending, fillStepValues('{steps.install.public_key:json}', { earlier }).value]).toEqual(['unchanged', { public_key: {} }, undefined, '{}']);
  });
});
