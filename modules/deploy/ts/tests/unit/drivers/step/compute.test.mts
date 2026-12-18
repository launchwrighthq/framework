import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type App, createApp } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { ComputeStep, deployComputeTargets } from '../../../../src/drivers/step/compute.mts';
import type { EarlierStep } from '../../../../src/drivers/step/contract.mts';
import { ComposeSshTarget, DEPLOY, DEPLOY_TARGETS, deployProvider, SshNodesTarget } from '../../../../src/index.mts';
import { computedEnv } from '../../../../src/services/computed-env.mts';
import { fillStepValues } from '../../../../src/services/step-values.mts';
import type { ProcessCall } from '../../../../src/services/process-runner.mts';
import { FakeProcesses } from '../../../../src/testing/fake-process.mts';
import { stepContext } from '../../../../src/testing/step-contract.mts';
import { nodeFilesClient, nodeHost } from '../../../support/node-files-host.mts';
import { noSleep } from '../../../support/worlds.mts';

/** The port of the one service of the main target; no test listens on it. */
const WEB_PORT = 3000;
const TARGETS = [
  'project = "acme"',
  `[targets.main]\ndriver = "compose-ssh"\nhosts = ["host-0", "host-1"]\n[targets.main.services.web]\nport = ${WEB_PORT}`,
  '[servers.host-0]\nhost = "h0"',
  '[servers.host-1]\nhost = "h1"',
  '[targets.gateways]\ndriver = "ssh-nodes"\nnodesFrom = { output = "infra.production.mail_gateways", name = "name", host = "ipv4s.0" }',
].join('\n');

const RUN = 'node tools/deploy/mail-gateways.mts';
const READS = ['infra.production.mail_gateways', 'gateways-install.public_key'];
const GATEWAYS = [
  { name: 'gw1', ipv4s: ['198.51.100.1', '198.51.100.2'] },
  { name: 'gw2', ipv4s: ['198.51.100.3'] },
];
const KEYS = { gw1: 'key-gw1', gw2: 'key-gw2' };
const ROUTES = '198.51.100.1=gw1,198.51.100.2=gw1,198.51.100.3=gw2';
const FILE = '/opt/acme/mail-gateways.json';

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

function earlierSteps(over: { install?: Partial<EarlierStep> } = {}): EarlierStep[] {
  return [
    { name: 'infra', kind: 'infra', state: 'changed', outputs: { 'infra.production.mail_gateways': GATEWAYS } },
    { name: 'gateways-install', kind: 'host-script', state: 'changed', outputs: { public_key: KEYS }, ...over.install },
  ];
}

/** The consumer logic: one file for host 0 from the gateways and their keys, and the route key. */
function mailGateways(call: ProcessCall) {
  const input = JSON.parse(call.stdin ?? '{}') as Record<string, unknown>;
  const gateways = input['infra.production.mail_gateways'] as typeof GATEWAYS;
  const keys = input['gateways-install.public_key'] as Record<string, string>;
  const content = `${JSON.stringify(gateways.map((g) => ({ name: g.name, ips: g.ipv4s, key: keys[g.name] })))}\n`;
  const routes = gateways.flatMap((g) => g.ipv4s.map((ip) => `${ip}=${g.name}`)).join(',');
  return { stdout: JSON.stringify({ files: [{ target: 'main', node: 'host-0', path: FILE, content }], env: { MAIL_IP_ROUTES: routes }, outputs: { gateways: gateways.length } }) };
}

/** A project with the compose target main on host-0 and host-1, behind fake SSH nodes. */
async function world(reply: (call: ProcessCall) => { stdout?: string; stderr?: string; code?: number } = mailGateways) {
  const root = await tmpDir();
  await mkdir(join(root, 'deploy'));
  await writeFile(join(root, 'deploy', 'targets.toml'), TARGETS);
  const app = createApp({ providers: [deployProvider], config: { deploy: { root } } });
  await app.boot();
  apps.push(app);
  const ssh = nodeFilesClient(['h0', 'h1', ...GATEWAYS.map((g) => g.ipv4s[0] as string)]);
  app.get(DEPLOY_TARGETS).extend('compose-ssh', (cfg) => new ComposeSshTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh, sleep: noSleep }));
  app.get(DEPLOY_TARGETS).extend('ssh-nodes', (cfg) => new SshNodesTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh }));
  const processes = new FakeProcesses().on((call) => (call.args[1] === RUN ? reply(call) : undefined));
  const step = (settings: Record<string, unknown> = { run: RUN, reads: READS }) => new ComputeStep(settings, { targets: deployComputeTargets(app.get(DEPLOY)), run: processes.run });
  const ctx = (earlier = earlierSteps(), targets = ['main']) => stepContext({ root, targets, earlier });
  return { root, ssh, processes, step, ctx };
}

describe('ComputeStep', () => {
  it('reads the outputs, writes the file to host 0 as root:root 0644, gives MAIL_IP_ROUTES, and a second identical run is unchanged', async () => {
    const w = await world();
    const ctx = w.ctx();
    const first = w.step();
    const plan = await first.plan(ctx);
    const result = await first.apply(plan, ctx);
    const host0 = nodeHost(w.ssh, 'h0');
    expect(JSON.parse(w.processes.calls[0]?.stdin ?? '')).toEqual({ 'infra.production.mail_gateways': GATEWAYS, 'gateways-install.public_key': KEYS });
    expect([plan.state, result.state, host0.modes.get(FILE), host0.owners.get(FILE), nodeHost(w.ssh, 'h1').files.has(FILE)]).toEqual(['planned', 'changed', '0644', 'root:root', false]);
    expect(JSON.parse(host0.files.get(FILE) ?? '')).toEqual([
      { name: 'gw1', ips: GATEWAYS[0]?.ipv4s, key: 'key-gw1' },
      { name: 'gw2', ips: GATEWAYS[1]?.ipv4s, key: 'key-gw2' },
    ]);
    expect(computedEnv([...ctx.earlier, { name: 'mail-routes', kind: 'compute', state: result.state, outputs: result.outputs ?? {} }])).toEqual({ MAIL_IP_ROUTES: ROUTES });
    const again = w.ctx();
    const second = await w.step().plan(again);
    expect([second.state, again.lines]).toEqual(['unchanged', [`main/host-0: unchanged ${FILE} (mode 0644, owner root:root)`, 'env MAIL_IP_ROUTES=***']]);
    expect(second.outputs).toEqual(result.outputs);
    expect(second.record).toEqual({ files: [`main/host-0:${FILE}`], keys: ['MAIL_IP_ROUTES'], outputs: { gateways: 2 } });
  });

  it('shows the files and keys with no value in the log or the record', async () => {
    const w = await world();
    const ctx = w.ctx();
    const plan = await w.step().plan(ctx);
    expect(ctx.lines).toEqual([`main/host-0: write ${FILE} (mode 0644, owner root:root)`, 'env MAIL_IP_ROUTES=***']);
    expect(plan.record).toEqual({ files: [`main/host-0:${FILE}`], keys: ['MAIL_IP_ROUTES'], outputs: { gateways: 2 } });
    expect(JSON.stringify([ctx.lines, plan.record, plan.summary])).not.toContain('198.51.100.1=gw1');
  });

  it('reports each written file as a milestone and nothing in the plan', async () => {
    const w = await world();
    const ctx = w.ctx();
    const step = w.step();
    const plan = await step.plan(ctx);
    const planned = [...ctx.milestones];
    await step.apply(plan, ctx);
    expect([step.title, planned, ctx.milestones]).toEqual(['Writing computed files', [], [`main/host-0: wrote ${FILE}`]]);
  });

  it('keeps the outputs and the env key names in the record of the apply, never a value', async () => {
    const w = await world();
    const ctx = w.ctx();
    const step = w.step();
    const result = await step.apply(await step.plan(ctx), ctx);
    expect(result.record).toEqual({ files: [`main/host-0:${FILE}`], keys: ['MAIL_IP_ROUTES'], outputs: { gateways: 2 } });
    expect(JSON.stringify(result.record)).not.toContain('198.51.100.1=gw1');
  });

  it('is unchanged when every file matches its node, though it gives env keys and outputs', async () => {
    const w = await world();
    const ctx = w.ctx();
    const first = w.step();
    await first.apply(await first.plan(ctx), ctx);
    const plan = await w.step().plan(w.ctx());
    expect([plan.state, plan.summary, plan.outputs]).toEqual(['unchanged', 'every file matches its node', { gateways: 2, env: { MAIL_IP_ROUTES: ROUTES } }]);
  });

  it('fills {node.*} in the path and content of a file for every node of a nodesFrom target', async () => {
    const content = 'name={node.name} index={node.index} ips={node.ipv4s:words}\n';
    const w = await world(() => ({ stdout: JSON.stringify({ files: [{ target: 'gateways', path: '/etc/wg/{node.name}.conf', content }] }) }));
    const ctx = w.ctx(earlierSteps(), ['gateways']);
    const step = w.step({ run: RUN });
    const plan = await step.plan(ctx);
    await step.apply(plan, ctx);
    const host = (i: number) => nodeHost(w.ssh, GATEWAYS[i]?.ipv4s[0] as string);
    expect([host(0).files.get('/etc/wg/gw1.conf'), host(1).files.get('/etc/wg/gw2.conf')]).toEqual(['name=gw1 index=1 ips=198.51.100.1 198.51.100.2\n', 'name=gw2 index=2 ips=198.51.100.3\n']);
    expect([host(0).files.has('/etc/wg/gw2.conf'), host(1).files.has('/etc/wg/gw1.conf')]).toEqual([false, false]);
    expect(plan.record).toMatchObject({ files: ['gateways/gw1:/etc/wg/gw1.conf', 'gateways/gw2:/etc/wg/gw2.conf'] });
  });

  it('fails with deploy.step.values for a {node.<path>} on a fixed node', async () => {
    const w = await world(() => ({ stdout: JSON.stringify({ files: [{ target: 'main', path: '/etc/acme/{node.ipv4s}.conf', content: 'x' }] }) }));
    await expect(w.step({ run: RUN }).plan(w.ctx())).rejects.toMatchObject({ code: 'deploy.step.values' });
  });

  it('writes a file without node to every node of its target', async () => {
    const w = await world(() => ({ stdout: JSON.stringify({ files: [{ target: 'main', path: '/etc/acme/a.conf', content: 'a\n', mode: '0600', owner: 'acme' }] }) }));
    const ctx = w.ctx();
    const step = w.step({ run: RUN });
    await step.apply(await step.plan(ctx), ctx);
    expect(['h0', 'h1'].map((h) => [nodeHost(w.ssh, h).files.get('/etc/acme/a.conf'), nodeHost(w.ssh, h).modes.get('/etc/acme/a.conf'), nodeHost(w.ssh, h).owners.get('/etc/acme/a.conf')])).toEqual([
      ['a\n', '0600', 'acme'],
      ['a\n', '0600', 'acme'],
    ]);
  });

  it('waits for a read output that only an apply gives, and runs no command', async () => {
    const w = await world();
    const ctx = w.ctx(earlierSteps({ install: { state: 'planned', outputs: {}, pending: ['public_key'] } }));
    const plan = await w.step().plan(ctx);
    expect([plan.state, plan.pending, ctx.lines, w.processes.calls.length]).toEqual(['planned', ['*', 'env'], ['waits for gateways-install.public_key'], 0]);
  });

  it('makes a later read of a declared output wait when the plan waits, instead of failing', async () => {
    const w = await world();
    const ctx = w.ctx(earlierSteps({ install: { state: 'planned', outputs: {}, pending: ['public_key'] } }));
    const plan = await w.step({ run: RUN, reads: READS, outputs: ['gateways'] }).plan(ctx);
    const routes: EarlierStep = { name: 'mail-routes', kind: 'compute', state: plan.state, outputs: plan.outputs ?? {}, pending: plan.pending ?? [] };
    expect(plan.pending).toEqual(['*', 'env', 'gateways']);
    expect(fillStepValues('{steps.mail-routes.gateways} {steps.mail-routes.env.MAIL_IP_ROUTES}', { earlier: [routes] }).waits).toEqual(['mail-routes.gateways', 'mail-routes.env']);
  });

  it('fails with deploy.step.compute on a non-zero exit, bad JSON, and a file for a target outside the step', async () => {
    const replies = [
      () => ({ code: 2, stdout: `{"env":{"MAIL_IP_ROUTES":"${ROUTES}"}}`, stderr: 'no gateways' }),
      () => ({ stdout: `MAIL_IP_ROUTES=${ROUTES}` }),
      () => ({ stdout: JSON.stringify({ files: [{ target: 'gateways', path: FILE, content: 'x' }] }) }),
    ];
    const errors: unknown[] = [];
    for (const reply of replies) {
      const w = await world(reply);
      errors.push(await w.step().plan(w.ctx()).catch((e: unknown) => e));
    }
    expect(errors).toMatchObject([
      { code: 'deploy.step.compute', context: { code: 2 } },
      { code: 'deploy.step.compute' },
      { code: 'deploy.step.compute', context: { target: 'gateways' } },
    ]);
    expect((errors[0] as Error).message).toContain('no gateways');
    for (const e of errors) expect((e as Error).message).not.toContain('198.51.100.1=gw1');
  });

  it('fails with deploy.step.values when a read output is missing', async () => {
    const w = await world();
    await expect(w.step({ run: RUN, reads: ['infra.production.none'] }).plan(w.ctx())).rejects.toMatchObject({ code: 'deploy.step.values' });
  });
});
