import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ENV_REGISTRY, type EnvKey, type EnvKeyScope } from '@launchwrighthq/env';
import { type App, createApp } from '@launchwrighthq/kernel';
import { fakeClock, tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { EarlierStep } from '../../../../src/drivers/step/contract.mts';
import { deployHostEnvService, HostEnvStep } from '../../../../src/drivers/step/host-env.mts';
import { SshNodesTarget } from '../../../../src/drivers/target/ssh-nodes.mts';
import { ComposeSshTarget, DEPLOY, DEPLOY_TARGETS, deployProvider, FakeStep, parseEnvironments, pickEnvironment, runEnvironment } from '../../../../src/index.mts';
import { SECRET_MARK } from '../../../../src/testing/contract.mts';
import { memoryRunStore } from '../../../../src/testing/run-store.mts';
import { stepContext } from '../../../../src/testing/step-contract.mts';
import { nodeFilesClient, nodeHost } from '../../../support/node-files-host.mts';
import { noSleep } from '../../../support/worlds.mts';

const PATH = '/opt/rapidmail/.env';
const TOKEN = `tok-${SECRET_MARK}-admin`;
const ROUTES = `10.0.0.1:${SECRET_MARK}-routes`;
const SOURCE = ['PRIMARY_DOMAIN=mail.example.test', 'HOST_ROLE=main', `STALWART_ADMIN_TOKEN=${TOKEN}`, `UNLISTED_KEY=${SECRET_MARK}-unlisted`, ''].join('\n');
const GATEWAYS = [
  { name: 'gw1', ipv4s: ['198.51.100.1'] },
  { name: 'gw2', ipv4s: ['198.51.100.3'] },
];
const HOSTS = ['h0', '198.51.100.1', '198.51.100.3'];
const KEYS = ['PRIMARY_DOMAIN', 'MAIL_IP_ROUTES', 'STALWART_ADMIN_TOKEN'];
const toml = (value: unknown): string => JSON.stringify(value).replace(/"(\w+)":/g, '$1 = ');
const registryKey = (name: string, scope: EnvKeyScope): EnvKey => ({ name, type: 'string', secret: true, required: false, summary: 's', block: 'Mail', scope });

const TARGETS = [
  'project = "acme"',
  '[secrets]\nfile = "secrets/production.env"',
  '[targets.main]\ndriver = "compose-ssh"\nhosts = ["host-0"]\n[targets.main.services.web]\nport = 3000',
  '[targets.gateways]\ndriver = "ssh-nodes"\nnodesFrom = { output = "infra.production.mail_gateways", name = "name", host = "ipv4s.0" }',
  '[targets.edge]\ndriver = "fake"',
  '[servers.host-0]\nhost = "h0"',
].join('\n');

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

/** The earlier steps of a run: the infra outputs of the gateways and a compute step with one env key. */
function earlier(routes: string = ROUTES, pending?: string[]): EarlierStep[] {
  return [
    { name: 'infra', kind: 'infra', state: 'changed', outputs: { 'infra.production.mail_gateways': GATEWAYS } },
    { name: 'mail-routes', kind: 'compute', state: pending ? 'planned' : 'changed', outputs: pending ? {} : { 'env.MAIL_IP_ROUTES': routes }, ...(pending ? { pending } : {}) },
  ];
}

/** A booted app over main (compose-ssh on h0), gateways (ssh-nodes from the infra output) and edge (fake). */
async function world() {
  const root = await tmpDir();
  await mkdir(join(root, 'deploy'));
  await mkdir(join(root, 'secrets'));
  await writeFile(join(root, 'deploy', 'targets.toml'), TARGETS);
  await writeFile(join(root, 'secrets', 'production.env'), SOURCE);
  const app = createApp({ providers: [deployProvider], config: { deploy: { root } } });
  await app.boot();
  apps.push(app);
  const ssh = nodeFilesClient(HOSTS);
  app.get(DEPLOY_TARGETS).extend('compose-ssh', (cfg) => new ComposeSshTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh, sleep: noSleep }));
  app.get(DEPLOY_TARGETS).extend('ssh-nodes', (cfg) => new SshNodesTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh }));
  const step = (settings: Record<string, unknown>) => new HostEnvStep(settings, { targets: deployHostEnvService(app.get(DEPLOY), app) });
  const ctx = (targets: string[] = ['main', 'gateways', 'edge'], steps: EarlierStep[] = earlier()) => stepContext({ root, targets, earlier: steps });
  return { root, app, ssh, step, ctx };
}

describe('HostEnvStep', () => {
  it('writes exactly the listed keys in the listed order, mode 0600, on each node of its targets', async () => {
    const w = await world();
    const step = w.step({ path: PATH, keys: KEYS });
    const ctx = w.ctx();
    const result = await step.apply(await step.plan(ctx), ctx);
    const want = `PRIMARY_DOMAIN=mail.example.test\nMAIL_IP_ROUTES=${ROUTES}\nSTALWART_ADMIN_TOKEN=${TOKEN}\n`;
    const files = HOSTS.map((h) => [nodeHost(w.ssh, h).files.get(PATH), nodeHost(w.ssh, h).modes.get(PATH), nodeHost(w.ssh, h).owners.has(PATH)]);
    expect(files).toEqual(HOSTS.map(() => [want, '0600', false]));
    expect(result).toMatchObject({ state: 'changed', summary: `wrote ${PATH} on main/host-0, gateways/gw1, gateways/gw2`, record: { path: PATH, keys: KEYS } });
    expect(ctx.lines).toContain('edge: the driver writes no node file');
  });

  it('reports each node write as a milestone with the key count', async () => {
    const w = await world();
    const step = w.step({ path: PATH, keys: KEYS });
    const ctx = w.ctx();
    await step.apply(await step.plan(ctx), ctx);
    const wrote = ['main/host-0', 'gateways/gw1', 'gateways/gw2'].map((n) => `${n}: wrote ${PATH} with ${KEYS.length} keys`);
    expect([step.title, ctx.milestones]).toEqual(['Writing host env files', wrote]);
  });

  it('sends the content over stdin only, and names keys and never a value in the log, the plan and the result', async () => {
    const w = await world();
    const step = w.step({ path: PATH, keys: KEYS });
    const ctx = w.ctx();
    const plan = await step.plan(ctx);
    const result = await step.apply(plan, ctx);
    const commands = HOSTS.flatMap((h) => nodeHost(w.ssh, h).commands);
    expect(JSON.stringify({ lines: ctx.lines, plan, result, commands })).not.toContain(SECRET_MARK);
    expect(nodeHost(w.ssh, 'h0').stdins).toEqual([expect.stringContaining(TOKEN)]);
    expect(ctx.lines).toContain(`main/host-0: write ${PATH} with PRIMARY_DOMAIN, MAIL_IP_ROUTES, STALWART_ADMIN_TOKEN`);
  });

  it('plans unchanged when the node file holds the same content, and planned again for a new value', async () => {
    const w = await world();
    const step = w.step({ path: PATH, keys: KEYS });
    const first = w.ctx();
    await step.apply(await step.plan(first), first);
    const again = w.ctx();
    expect(await step.plan(again)).toEqual({ state: 'unchanged', summary: `${PATH} unchanged` });
    expect(again.lines).toContain(`main/host-0: ${PATH} unchanged`);
    const changed = w.ctx(['main'], earlier(`10.0.0.2:${SECRET_MARK}`));
    expect(await step.plan(changed)).toMatchObject({ state: 'planned', record: { nodes: ['main/host-0'] } });
  });

  it('writes and reads the file with sudo -n and gives it the owner', async () => {
    const w = await world();
    const step = w.step({ path: PATH, keys: ['HOST_ROLE'], owner: 'rapidmail' });
    const ctx = w.ctx(['main']);
    await step.apply(await step.plan(ctx), ctx);
    const h0 = nodeHost(w.ssh, 'h0');
    expect([h0.files.get(PATH), h0.modes.get(PATH), h0.owners.get(PATH)]).toEqual(['HOST_ROLE=main\n', '0600', 'rapidmail']);
    expect(h0.commands.filter((c) => c.includes('test -e') || c.includes(' tee '))).toEqual([expect.stringMatching(/^sudo -n test -e /), expect.stringMatching(/^sudo -n test -e /), expect.stringContaining("sudo -n chown 'rapidmail'")]);
  });

  it('writes every key of the source and the compute steps in name order with keys all', async () => {
    const w = await world();
    const step = w.step({ path: PATH, keys: 'all' });
    const ctx = w.ctx(['main']);
    await step.apply(await step.plan(ctx), ctx);
    const lines = (nodeHost(w.ssh, 'h0').files.get(PATH) ?? '').split('\n').map((l) => l.split('=')[0]);
    expect(lines).toEqual(['HOST_ROLE', 'MAIL_IP_ROUTES', 'PRIMARY_DOMAIN', 'STALWART_ADMIN_TOKEN', 'UNLISTED_KEY', '']);
  });

  it('fails with deploy.step.host-env.key for a listed key with no value, and names the key only', async () => {
    const w = await world();
    const error = await w
      .step({ path: PATH, keys: ['STALWART_ADMIN_TOKEN', 'NOT_SET'] })
      .plan(w.ctx(['main']))
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'deploy.step.host-env.key', context: { target: 'main', keys: ['NOT_SET'] } });
    expect(JSON.stringify({ message: (error as Error).message, context: (error as { context: unknown }).context })).not.toContain(SECRET_MARK);
  });

  it('fails with deploy.step.host-env.value for a value with a line break, and writes nothing', async () => {
    const w = await world();
    const ctx = w.ctx(['main'], earlier(`a\n${SECRET_MARK}`));
    const error = await w
      .step({ path: PATH, keys: ['MAIL_IP_ROUTES'] })
      .plan(ctx)
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'deploy.step.host-env.value', context: { keys: ['MAIL_IP_ROUTES'] } });
    expect((error as Error).message).not.toContain(SECRET_MARK);
    expect(nodeHost(w.ssh, 'h0').files.has(PATH)).toBe(false);
  });

  it('plans and contacts no node while a compute step of a plan run has its env pending', async () => {
    const w = await world();
    const ctx = w.ctx(['main'], earlier(ROUTES, ['env.MAIL_IP_ROUTES']));
    const plan = await w.step({ path: PATH, keys: KEYS }).plan(ctx);
    expect([plan.state, ctx.lines, w.ssh.connects]).toEqual(['planned', ['env waits for mail-routes.env.MAIL_IP_ROUTES'], []]);
  });

  it('leaves the keys of scope operator and tool out of keys all', async () => {
    const w = await world();
    w.app.instance(ENV_REGISTRY, { keys: [registryKey('UNLISTED_KEY', 'tool'), registryKey('HOST_ROLE', 'operator')], environments: {} });
    const step = w.step({ path: PATH, keys: 'all' });
    const ctx = w.ctx(['main']);
    await step.apply(await step.plan(ctx), ctx);
    const lines = (nodeHost(w.ssh, 'h0').files.get(PATH) ?? '').split('\n').map((l) => l.split('=')[0]);
    expect(lines).toEqual(['MAIL_IP_ROUTES', 'PRIMARY_DOMAIN', 'STALWART_ADMIN_TOKEN', '']);
  });

  it('fails with deploy.step.host-env.tool for a listed key of scope tool, names the key only and writes nothing', async () => {
    const w = await world();
    w.app.instance(ENV_REGISTRY, { keys: [registryKey('STALWART_ADMIN_TOKEN', 'tool')], environments: {} });
    const error = await w
      .step({ path: PATH, keys: KEYS })
      .plan(w.ctx(['main']))
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'deploy.step.host-env.tool', context: { target: 'main', keys: ['STALWART_ADMIN_TOKEN'] } });
    expect(JSON.stringify({ message: (error as Error).message, context: (error as { context: unknown }).context })).not.toContain(SECRET_MARK);
    expect(nodeHost(w.ssh, 'h0').files.has(PATH)).toBe(false);
  });

  it('refuses a relative path, a key named twice and a bad owner', async () => {
    const w = await world();
    expect(() => w.step({ path: 'opt/.env', keys: KEYS })).toThrow();
    expect(() => w.step({ path: PATH, keys: ['A', 'A'] })).toThrow('names a key twice');
    expect(() => w.step({ path: PATH, keys: KEYS, owner: 'root; rm' })).toThrow();
  });
});

describe('HostEnvStep in a run', () => {
  /** A run of infra, compute and host-env over main and the gateways. Every step but host-env is a FakeStep. */
  async function runOf(w: Awaited<ReturnType<typeof world>>) {
    const infra = `{ "infra.production.mail_gateways" = ${toml(GATEWAYS)} }`;
    const environment = pickEnvironment(
      parseEnvironments(
        [
          '[environments.production]\ntargets = ["main", "gateways", "edge"]',
          `[[environments.production.steps]]\nkind = "infra"\noutputs = ${infra}`,
          `[[environments.production.steps]]\nkind = "compute"\nname = "mail-routes"\noutputs = { "env.MAIL_IP_ROUTES" = "${ROUTES}" }`,
          `[[environments.production.steps]]\nkind = "host-env"\ntargets = ["main", "gateways"]\npath = "${PATH}"\nkeys = ${JSON.stringify(KEYS)}`,
        ].join('\n'),
      ),
      'production',
    );
    const out: string[] = [];
    const result = await runEnvironment({
      environment,
      buildStep: (e) => (e.kind === 'host-env' ? new HostEnvStep(e.settings, { targets: deployHostEnvService(w.app.get(DEPLOY), w.app) }) : new FakeStep(e.settings)),
      keys: { values: { DEPLOY_SSH_KEY: 'ssh-key', DEPLOY_HOST_KEYS: 'h0 ssh-ed25519 AAAA' }, operatorKeys: ['DEPLOY_SSH_KEY'] },
      apply: true,
      commit: 'a'.repeat(40),
      host: 'laptop',
      ci: false,
      root: w.root,
      runId: 'r-20261214-1000-a1b2',
      clock: fakeClock('2026-12-14T10:00:00Z'),
      store: memoryRunStore(),
      out: (line) => out.push(line),
      err: (line) => out.push(line),
    });
    return { ...result, out };
  }

  it('writes the file on main and each gateway, keeps every value out of the log and the run record, and is unchanged on a second run', async () => {
    const w = await world();
    const first = await runOf(w);
    const second = await runOf(w);
    const hostEnv = (r: typeof first) => r.record.steps.find((s) => s.kind === 'host-env');
    expect([first.code, hostEnv(first)?.state, second.code, hostEnv(second)?.state]).toEqual([0, 'changed', 0, 'unchanged']);
    expect(hostEnv(first)).toMatchObject({ path: PATH, keys: KEYS, nodes: ['main/host-0', 'gateways/gw1', 'gateways/gw2'] });
    expect(JSON.stringify({ first, second })).not.toContain(SECRET_MARK);
    expect(HOSTS.map((h) => nodeHost(w.ssh, h).files.get(PATH)?.split('\n')[1])).toEqual(HOSTS.map(() => `MAIL_IP_ROUTES=${ROUTES}`));
  });
});
