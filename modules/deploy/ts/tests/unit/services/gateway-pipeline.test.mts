import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type App, createApp } from '@launchwrighthq/kernel';
import { fakeClock, tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { commitReleaseId, ReleaseStep } from '../../../src/drivers/step/release.mts';
import {
  ComposeSshTarget,
  ComputeStep,
  DEPLOY,
  DEPLOY_STEPS,
  DEPLOY_TARGETS,
  deployComputeTargets,
  deployProvider,
  FakeStep,
  parseEnvironments,
  pickEnvironment,
  runEnvironment,
  SshNodesTarget,
} from '../../../src/index.mts';
import type { ProcessCall } from '../../../src/services/process-runner.mts';
import { FakeProcesses } from '../../../src/testing/fake-process.mts';
import { memoryRunStore } from '../../../src/testing/run-store.mts';
import { stepContext } from '../../../src/testing/step-contract.mts';
import { nodeFilesClient, nodeHost } from '../../support/node-files-host.mts';
import { noSleep } from '../../support/worlds.mts';

const APPS_FIXTURE = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'apps', 'apps.json');
const COMMIT = 'a1b2c3d4e5f6'.repeat(3).slice(0, 40);
const HOST0_IPV4 = '203.0.113.10';
const GATEWAYS = [
  { name: 'gw1', ipv4s: ['198.51.100.1', '198.51.100.2'] },
  { name: 'gw2', ipv4s: ['198.51.100.3'] },
];
const HOSTS = ['h0', '198.51.100.1', '198.51.100.3'];
const KEYS: Record<string, string> = { 'host-0': 'key-host0', gw1: 'key-gw1', gw2: 'key-gw2' };
const ROUTES = '198.51.100.1=gw1,198.51.100.2=gw1,198.51.100.3=gw2';
const MAP_FILE = '/opt/acme/mail-gateways.json';
const ENV_FILE = '/opt/acme/.env';
const MAP_RUN = 'node tools/deploy/mail-gateways.mts';
const SCRIPT_DIR = '/var/tmp/lw-host-scripts';
const IMAGE = { ref: `ghcr.io/acme/acme-api:in-${'a'.repeat(12)}`, digest: `sha256:${'a'.repeat(64)}`, action: 'build' };

/** Inline TOML of a JSON value: quoted keys, `=` for `:`. */
const toml = (value: unknown): string => JSON.stringify(value).replace(/"([^"]+)":/g, '"$1" = ');

const TARGETS = [
  'project = "acme"',
  '[secrets]\nfile = "secrets/production.env"\ncomputed = ["MAIL_IP_ROUTES"]',
  '[targets.main]\ndriver = "compose-ssh"\nhosts = ["host-0"]\n[targets.main.services.web]\nport = 3000',
  '[targets.gateways]\ndriver = "ssh-nodes"\nnodesFrom = { output = "infra.production.mail_gateways", name = "name", host = "ipv4s.0" }',
  '[servers.host-0]\nhost = "h0"',
].join('\n');

const ENVIRONMENTS = [
  '[environments.production]\ntargets = ["main", "gateways"]',
  `[[environments.production.steps]]\nkind = "infra"\noutputs = ${toml({ 'infra.production.mail_gateways': GATEWAYS, 'infra.production.host0_ipv4s': [HOST0_IPV4] })}`,
  '[[environments.production.steps]]\nkind = "host-script"\nname = "host0-keys"\ntargets = ["main"]\noutputs = ["public_key"]\nscripts = [{ path = "deploy/host/wg-key.sh" }]',
  [
    '[[environments.production.steps]]\nkind = "host-script"\nname = "gateways-install"\ntargets = ["gateways"]\noutputs = ["public_key"]',
    'scripts = [{ path = "deploy/host/gateway.sh" }]',
    'env = { GATEWAY_INDEX = "{node.index}", GATEWAY_IPS = "{node.ipv4s:words}", HOST0_IPV4 = "{steps.infra.production.host0_ipv4s.0}", HOST0_PUBLIC_KEY = "{steps.host0-keys.public_key.host-0}" }',
  ].join('\n'),
  `[[environments.production.steps]]\nkind = "compute"\nname = "mail-routes"\ntargets = ["main"]\nrun = "${MAP_RUN}"\nreads = ["infra.production.mail_gateways", "gateways-install.public_key"]`,
  `[[environments.production.steps]]\nkind = "host-env"\ntargets = ["main"]\npath = "${ENV_FILE}"\nkeys = ["PRIMARY_DOMAIN", "MAIL_IP_ROUTES"]`,
  `[[environments.production.steps]]\nkind = "images"\noutputs = ${toml({ images: { api: IMAGE } })}`,
  '[[environments.production.steps]]\nkind = "release"',
].join('\n');

/** The consumer logic of the compute step: the gateway map for host 0 and the route key. */
function mailGateways(call: ProcessCall) {
  const input = JSON.parse(call.stdin ?? '{}') as Record<string, unknown>;
  const gateways = input['infra.production.mail_gateways'] as typeof GATEWAYS;
  const keys = input['gateways-install.public_key'] as Record<string, string>;
  const content = `${JSON.stringify(gateways.map((g) => ({ name: g.name, ips: g.ipv4s, key: keys[g.name] })))}\n`;
  const routes = gateways.flatMap((g) => g.ipv4s.map((ip) => `${ip}=${g.name}`)).join(',');
  return { stdout: JSON.stringify({ files: [{ target: 'main', node: 'host-0', path: MAP_FILE, content }], env: { MAIL_IP_ROUTES: routes } }) };
}

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

/**
 * A project with the compose target main on host-0 and the ssh-nodes target gateways from the
 * infra output, on fake SSH nodes. Each script prints the public key of its node.
 */
async function world() {
  const root = await tmpDir();
  for (const dir of ['deploy/host', 'secrets', 'contracts']) await mkdir(join(root, dir), { recursive: true });
  await writeFile(join(root, 'deploy', 'targets.toml'), TARGETS);
  await writeFile(join(root, 'deploy', 'host', 'wg-key.sh'), '# prints the WireGuard public key\n');
  await writeFile(join(root, 'deploy', 'host', 'gateway.sh'), '# sets up one gateway\n');
  await writeFile(join(root, 'secrets', 'production.env'), 'PRIMARY_DOMAIN=mail.example.test\nDATABASE_URL=postgres://db/app\n');
  await copyFile(APPS_FIXTURE, join(root, 'contracts', 'apps.json'));
  const app = createApp({ providers: [deployProvider], config: { deploy: { root } } });
  await app.boot();
  apps.push(app);
  const ssh = nodeFilesClient(HOSTS);
  nodeHost(ssh, 'h0').prints.set('wg-key.sh', `lw-output public_key=${KEYS['host-0']}\n`);
  GATEWAYS.forEach((g) => nodeHost(ssh, g.ipv4s[0] as string).prints.set('gateway.sh', `lw-output public_key=${KEYS[g.name]}\n`));
  app.get(DEPLOY_TARGETS).extend('compose-ssh', (cfg) => new ComposeSshTarget({ ...cfg, privateKey: 'ssh-key', health: { attempts: 1, intervalMs: 0 } }, { ssh, sleep: noSleep }));
  app.get(DEPLOY_TARGETS).extend('ssh-nodes', (cfg) => new SshNodesTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh }));
  const processes = new FakeProcesses().on((call) => (call.args[1] === MAP_RUN ? mailGateways(call) : undefined));
  return { root, app, ssh, processes };
}

/** One apply run of the production environment. Infra and images are fake steps; every other kind is the registered one. */
async function run(w: Awaited<ReturnType<typeof world>>) {
  const environment = pickEnvironment(parseEnvironments(ENVIRONMENTS), 'production');
  const out: string[] = [];
  const outcome = await runEnvironment({
    environment,
    buildStep: (e) => {
      if (e.kind === 'infra' || e.kind === 'images') return new FakeStep(e.settings);
      if (e.kind === 'compute') return new ComputeStep(e.settings, { targets: deployComputeTargets(w.app.get(DEPLOY)), run: w.processes.run });
      return w.app.get(DEPLOY_STEPS).forStep('production', e.name, e.kind, e.settings);
    },
    keys: { values: { DEPLOY_SSH_KEY: 'ssh-key', DEPLOY_HOST_KEYS: 'h0 ssh-ed25519 AAAA' }, operatorKeys: ['DEPLOY_SSH_KEY'] },
    apply: true,
    commit: COMMIT,
    host: 'laptop',
    ci: false,
    root: w.root,
    runId: 'r-20261214-1000-a1b2',
    clock: fakeClock('2026-12-14T10:00:00Z'),
    store: memoryRunStore(),
    out: (line) => out.push(line),
    err: (line) => out.push(line),
  });
  return { ...outcome, out, state: (name: string) => outcome.record.steps.find((s) => s.name === name)?.state };
}

describe('the gateway flow of a run', () => {
  it('runs the gateway script on gw1 and gw2 only, with its index, its addresses, the host 0 address and the host 0 key', async () => {
    const w = await world();
    const r = await run(w);
    expect(r.code).toBe(0);
    expect(nodeHost(w.ssh, 'h0').scriptRuns).toEqual([`cd '${SCRIPT_DIR}' && bash './wg-key.sh'`]);
    const gateway = (i: number) => {
      const g = GATEWAYS[i] as (typeof GATEWAYS)[number];
      return [`cd '${SCRIPT_DIR}' && env GATEWAY_INDEX='${i + 1}' GATEWAY_IPS='${g.ipv4s.join(' ')}' HOST0_IPV4='${HOST0_IPV4}' HOST0_PUBLIC_KEY='${KEYS['host-0']}' bash './gateway.sh'`];
    };
    expect(GATEWAYS.map((g) => nodeHost(w.ssh, g.ipv4s[0] as string).scriptRuns)).toEqual([gateway(0), gateway(1)]);
  });

  it('writes the gateway map with the gateway keys to host 0, the host env file, and MAIL_IP_ROUTES into the release env', async () => {
    const w = await world();
    const r = await run(w);
    const host0 = nodeHost(w.ssh, 'h0');
    const releaseEnv = [...host0.files.entries()].find(([path]) => path.endsWith(`/releases/${commitReleaseId(COMMIT)}/.env`))?.[1];
    expect(r.code).toBe(0);
    expect(JSON.parse(host0.files.get(MAP_FILE) ?? '')).toEqual(GATEWAYS.map((g) => ({ name: g.name, ips: g.ipv4s, key: KEYS[g.name] })));
    expect([host0.modes.get(MAP_FILE), host0.owners.get(MAP_FILE), host0.modes.get(ENV_FILE)]).toEqual(['0644', 'root:root', '0600']);
    expect(host0.files.get(ENV_FILE)).toBe(`PRIMARY_DOMAIN=mail.example.test\nMAIL_IP_ROUTES=${ROUTES}\n`);
    expect(releaseEnv?.split('\n')).toContain(`MAIL_IP_ROUTES=${ROUTES}`);
    expect(r.out).toContain('  gateways: no compose stack');
  });

  it('leaves the compute, host-env and release steps unchanged on a second identical run', async () => {
    const w = await world();
    const first = await run(w);
    const second = await run(w);
    const states = (r: typeof first) => ['mail-routes', 'host-env', 'release'].map((s) => r.state(s));
    expect([first.code, second.code]).toEqual([0, 0]);
    expect([states(first), states(second)]).toEqual([
      ['changed', 'changed', 'changed'],
      ['unchanged', 'unchanged', 'unchanged'],
    ]);
  });
});

describe('the release step with computed keys', () => {
  const images = { name: 'images', kind: 'images', state: 'changed', outputs: { images: { api: IMAGE } } } as const;

  it('fails the plan with deploy.env.computed when no compute step of the run gives MAIL_IP_ROUTES', async () => {
    const w = await world();
    const step = new ReleaseStep({}, { deploy: w.app.get(DEPLOY) });
    await expect(step.plan(stepContext({ root: w.root, commit: COMMIT, targets: ['main'], earlier: [images] }))).rejects.toMatchObject({ code: 'deploy.env.computed', context: { keys: ['MAIL_IP_ROUTES'] } });
  });

  it('waits for the compute step of a plan run and contacts no node', async () => {
    const w = await world();
    const step = new ReleaseStep({}, { deploy: w.app.get(DEPLOY) });
    const compute = { name: 'mail-routes', kind: 'compute', state: 'planned', outputs: {}, pending: ['env'] } as const;
    const ctx = stepContext({ root: w.root, commit: COMMIT, targets: ['main'], earlier: [compute, images] });
    const plan = await step.plan(ctx);
    expect([plan.state, ctx.lines, nodeHost(w.ssh, 'h0').commands]).toEqual(['planned', [`main: the release of ${commitReleaseId(COMMIT)} waits for mail-routes.env`], []]);
  });
});
