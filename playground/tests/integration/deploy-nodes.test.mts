import { DEPLOY_STEPS, DEPLOY_TARGETS, deployProvider, loadEnvironments, pickEnvironment, runEnvironment, SshNodesTarget } from '@launchwrighthq/deploy';
import { FakeSshClient, memoryRunStore } from '@launchwrighthq/deploy/testing';
import { type App, createApp } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PLAYGROUND } from '../support/playground.mts';

/** The host of main-1 in deploy/targets.toml, and the first address of each gateway in the fake Terraform output. */
const MAIN_HOST = 'main-1.example.test';
const GATEWAYS = [
  { host: '192.0.2.11', index: 1, ips: '192.0.2.11 192.0.2.12' },
  { host: '192.0.2.21', index: 2, ips: '192.0.2.21' },
];
const MAIN_KEY = 'main-public-key';
const SCRIPT_DIR = '/var/tmp/lw-host-scripts';

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

describe('lw deploy run nodes', () => {
  it('runs the main key script on main-1 and the gateway script on each gateway of the fake Terraform output', async () => {
    const app = createApp({ providers: [deployProvider], config: { deploy: { root: PLAYGROUND } } });
    await app.boot();
    apps.push(app);
    const ssh = new FakeSshClient([MAIN_HOST, ...GATEWAYS.map((g) => g.host)]);
    ssh.host(MAIN_HOST).prints.set('main-key.sh', `lw-output public_key=${MAIN_KEY}\n`);
    app.get(DEPLOY_TARGETS).extend('ssh-nodes', (cfg) => new SshNodesTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh }));
    const environment = pickEnvironment(await loadEnvironments(join(PLAYGROUND, 'deploy', 'environments.toml')), 'nodes');
    const out: string[] = [];
    const r = await runEnvironment({
      environment,
      buildStep: (e) => app.get(DEPLOY_STEPS).forStep('nodes', e.name, e.kind, e.settings),
      keys: { values: { DEPLOY_SSH_KEY: 'ssh-key', DEPLOY_HOST_KEYS: `${MAIN_HOST} ssh-ed25519 AAAA` }, operatorKeys: ['DEPLOY_SSH_KEY'] },
      apply: true,
      commit: 'c'.repeat(40),
      host: 'laptop',
      ci: false,
      root: PLAYGROUND,
      runId: 'r-20261214-1000-c0de',
      clock: fakeClock('2026-12-14T10:00:00Z'),
      store: memoryRunStore(),
      out: (line) => out.push(line),
      err: (line) => out.push(line),
    });
    expect([r.code, r.record.steps.map((s) => `${s.name} ${s.state}`)]).toEqual([0, ['infra changed', 'main-key changed', 'gateways changed']]);
    expect(ssh.host(MAIN_HOST).scriptRuns).toEqual([`cd '${SCRIPT_DIR}' && bash './main-key.sh'`]);
    expect(GATEWAYS.map((g) => ssh.host(g.host).scriptRuns)).toEqual(
      GATEWAYS.map((g) => [`cd '${SCRIPT_DIR}' && env GATEWAY_INDEX='${g.index}' GATEWAY_IPS='${g.ips}' MAIN_PUBLIC_KEY='${MAIN_KEY}' bash './gateway.sh'`]),
    );
  });
});
