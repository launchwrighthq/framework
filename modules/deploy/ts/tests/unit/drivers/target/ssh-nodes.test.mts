import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type App, createApp } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { EarlierStep } from '../../../../src/drivers/step/contract.mts';
import { SshNodesTarget } from '../../../../src/drivers/target/ssh-nodes.mts';
import { ComposeSshTarget, DEPLOY, DEPLOY_STEPS, DEPLOY_TARGETS, deployProvider } from '../../../../src/index.mts';
import { stepContext } from '../../../../src/testing/step-contract.mts';
import { nodeFilesClient, nodeHost } from '../../../support/node-files-host.mts';
import { noSleep } from '../../../support/worlds.mts';

const GATEWAYS = [
  { name: 'gw1', ipv4s: ['198.51.100.1', '198.51.100.2'] },
  { name: 'gw2', ipv4s: ['198.51.100.3'] },
];
const NODES = GATEWAYS.map((g) => ({ name: g.name, host: g.ipv4s[0] as string }));
/** The port of the one service of the main target; no test listens on it. */
const WEB_PORT = 3000;
/** The SSH port that a nodesFrom node gets without a port path; the fake client opens no socket. */
const SSH_PORT = 22;
const TARGETS = [
  'project = "acme"',
  `[targets.main]\ndriver = "compose-ssh"\nhosts = ["host-0"]\n[targets.main.services.web]\nport = ${WEB_PORT}`,
  '[targets.gateways]\ndriver = "ssh-nodes"\nuser = "admin"\nnodesFrom = { output = "infra.production.mail_gateways", name = "name", host = "ipv4s.0" }',
  '[servers.host-0]\nhost = "h0"',
].join('\n');

function target(over: Record<string, unknown> = {}) {
  const ssh = nodeFilesClient(NODES.map((n) => n.host));
  return { ssh, target: new SshNodesTarget({ target: 'gateways', nodes: NODES, ...over }, { ssh }) };
}

describe('SshNodesTarget', () => {
  it('runs host scripts on one node over SSH with the default user, with the script folder as dir', async () => {
    const { ssh, target: t } = target();
    const env = { DIR: [{ placeholder: 'dir' as const }], REL: ['r=', { placeholder: 'release' as const }] };
    await t.runHostScripts('gw2', { dir: '/var/tmp/gw', files: [{ name: 'gateway.sh', content: '# gw\n' }], runs: [{ name: 'gateway.sh', args: [], sudo: true }], env });
    expect([nodeHost(ssh, '198.51.100.3').scriptRuns, ssh.connects.map((c) => `${c.user}@${c.host}`)]).toEqual([["cd '/var/tmp/gw' && sudo -n env DIR='/var/tmp/gw' REL='r=' bash './gateway.sh'"], ['deploy@198.51.100.3']]);
  });

  it('writes a node file by an atomic rename and reads its digest back', async () => {
    const { ssh, target: t } = target();
    await t.writeNodeFile('gw1', { path: '/opt/acme/wg.conf', content: 'peer\n', mode: '0600', owner: 'root:root' });
    const host = nodeHost(ssh, '198.51.100.1');
    expect([host.files.get('/opt/acme/wg.conf'), host.modes.get('/opt/acme/wg.conf'), await t.pathExists('gw1', '/opt/acme/wg.conf'), await t.fileDigest('gw1', '/opt/acme/none')]).toEqual(['peer\n', '0600', true, null]);
  });

  it('checks sudo on a node and fails with deploy.node.check when sudo asks for a password', async () => {
    const { ssh, target: t } = target();
    await t.checkNode('gw1');
    nodeHost(ssh, '198.51.100.3').noSudo = true;
    await expect(t.checkNode('gw2')).rejects.toMatchObject({ code: 'deploy.node.check', context: { node: 'gw2' } });
  });

  it('refuses a release, a status and a rollback with deploy.target.no_stack', async () => {
    const { target: t } = target();
    for (const call of [() => t.plan(), () => t.status(), () => t.apply(), () => t.rollback()]) await expect(call()).rejects.toMatchObject({ code: 'deploy.target.no_stack' });
  });

  it('refuses the keys of a compose stack', () => {
    expect(() => target({ services: { web: { port: WEB_PORT } } })).toThrow(/services/);
  });
});

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

/** A project with the compose target main on host-0 and the ssh-nodes target gateways from a fake infra output. */
async function world(gateways: unknown = GATEWAYS) {
  const root = await tmpDir();
  await mkdir(join(root, 'deploy'));
  await writeFile(join(root, 'deploy', 'targets.toml'), TARGETS);
  const app = createApp({ providers: [deployProvider], config: { deploy: { root } } });
  await app.boot();
  apps.push(app);
  const ssh = nodeFilesClient(['h0', ...NODES.map((n) => n.host)]);
  app.get(DEPLOY_TARGETS).extend('compose-ssh', (cfg) => new ComposeSshTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh, sleep: noSleep }));
  app.get(DEPLOY_TARGETS).extend('ssh-nodes', (cfg) => new SshNodesTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh }));
  const earlier: EarlierStep[] = [{ name: 'infra', kind: 'infra', state: 'changed', outputs: { 'infra.production.mail_gateways': gateways } }];
  const step = (kind: string, settings: Record<string, unknown> = {}) => app.get(DEPLOY_STEPS).forStep('production', kind, kind, settings);
  return { root, ssh, step, deploy: app.get(DEPLOY), ctx: () => stepContext({ root, targets: ['gateways'], earlier }) };
}

describe('ssh-nodes in a run', () => {
  it('lets release, verify and migrate print no compose stack and send no SSH command', async () => {
    const w = await world();
    const lines: string[] = [];
    for (const kind of ['release', 'verify', 'migrate']) {
      const ctx = w.ctx();
      expect((await w.step(kind).plan(ctx)).state).toBe('unchanged');
      lines.push(...ctx.lines);
    }
    expect(lines).toEqual(['gateways: no compose stack', 'gateways: no compose stack', 'gateways: no compose stack']);
    expect(w.ssh.connects).toEqual([]);
  });

  it('gives the user of the target and the nodes of the output to the driver', async () => {
    const w = await world();
    expect(await w.deploy.runNodes('gateways', { earlier: w.ctx().earlier })).toEqual(NODES.map((n, i) => ({ ...n, port: SSH_PORT, index: i + 1, entry: GATEWAYS[i] })));
    const ctx = w.ctx();
    await w.step('prepare', { login: false }).plan(ctx);
    expect(w.ssh.connects.map((c) => `${c.name} ${c.user}@${c.host}`)).toEqual(NODES.map((n) => `${n.name} admin@${n.host}`));
  });

  it('checks SSH and sudo in prepare and installs no Docker', async () => {
    const w = await world();
    const ctx = w.ctx();
    const plan = await w.step('prepare', { login: false }).plan(ctx);
    expect([plan.state, ctx.milestones]).toEqual(['unchanged', NODES.map((n) => `gateways/${n.name}: SSH and sudo ready, no compose stack`)]);
    expect(NODES.flatMap((n) => nodeHost(w.ssh, n.host).commands)).toEqual(['sudo -n true', 'sudo -n true']);
  });

  it('prints no node for an empty output list and changes nothing', async () => {
    const w = await world([]);
    const prepare = w.ctx();
    const script = w.ctx();
    const plans = [await w.step('prepare', { login: false }).plan(prepare), await w.step('host-script', { scripts: [{ path: 'gw.sh' }] }).plan(script)];
    expect([plans.map((p) => p.state), prepare.lines, script.lines, w.ssh.connects]).toEqual([['unchanged', 'unchanged'], ['gateways: no node'], ['gateways: no node'], []]);
  });
});
