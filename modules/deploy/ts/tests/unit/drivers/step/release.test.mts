import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type App, createApp } from '@launchwrighthq/kernel';
import { fakeClock, tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { commitReleaseId, type ReleaseService, ReleaseStep, type StepImage } from '../../../../src/drivers/step/release.mts';
import { DEPLOY, DEPLOY_STEPS, type DeployService, deployProvider, FakeTarget } from '../../../../src/index.mts';
import type { TargetScope } from '../../../../src/drivers/step/contract.mts';
import { ComposeSshTarget } from '../../../../src/drivers/target/compose-ssh.mts';
import type { NodeAction, OnceResult, Release, TargetCapability } from '../../../../src/drivers/target/contract.mts';
import { AwsTarget } from '../../../../src/services/aws-drivers.mts';
import type { ReleaseInput } from '../../../../src/services/deployer.mts';
import { masker } from '../../../../src/services/mask.mts';
import { rollout } from '../../../../src/services/rollout.mts';
import { FakeTerraform } from '../../../../src/testing/index.mts';
import { stepContext } from '../../../../src/testing/step-contract.mts';
import { type OnceCall, fakeNodeOps, planOf } from '../../../support/node-ops.mts';
import { phaseClient, phaseHost } from '../../../support/phase-host.mts';
import { composeConfig, ecsWorld, noSleep } from '../../../support/worlds.mts';

const APPS_FIXTURE = join(import.meta.dirname, '..', '..', '..', '..', '..', 'fixtures', 'apps', 'apps.json');
const TARGETS = 'project = "acme"\n\n[targets.control]\ndriver = "fake"\nnodes = ["c1"]\n\n[targets.web]\ndriver = "fake"\nnodes = ["w1", "w2"]\n';
const COMMIT_1 = `1a2b3c4d5e6f${'7'.repeat(28)}`;
const COMMIT_2 = `9f8e7d6c5b4a${'3'.repeat(28)}`;

/** The images step output of a build whose api image has digest `sha256:<c x 64>`. */
function images(c: string, action: StepImage['action'] = 'build'): Record<string, unknown> {
  return { images: { api: { ref: `ghcr.io/acme/acme-api:in-${c.repeat(12)}`, digest: `sha256:${c.repeat(64)}`, action } } };
}

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

/** A project with targets control and web on the fake driver, and the deploy service over it. Each call of the service lands in `calls`. */
async function world() {
  const root = await tmpDir();
  await mkdir(join(root, 'deploy'));
  await mkdir(join(root, 'contracts'));
  await writeFile(join(root, 'deploy', 'targets.toml'), TARGETS);
  await copyFile(APPS_FIXTURE, join(root, 'contracts', 'apps.json'));
  const app = createApp({ providers: [deployProvider], config: { deploy: { root } } });
  await app.boot();
  apps.push(app);
  const svc: DeployService = app.get(DEPLOY);
  const calls: string[] = [];
  const deploy: ReleaseService = {
    targetApps: (name) => svc.targetApps(name),
    plan: (name, input) => (calls.push(`plan ${name}`), svc.plan(name, input)),
    apply: (name, input, scope) => (calls.push(`apply ${name}`), svc.apply(name, input, scope?.onEvent ? { onEvent: scope.onEvent } : {})),
    status: (name) => svc.status(name),
    rollback: (name, to, scope) => (calls.push(`rollback ${name} ${to}`), svc.rollback(name, to, scope?.onEvent ? { onEvent: scope.onEvent } : {})),
  };
  const fake = async (name: string): Promise<FakeTarget> => (await svc.target(name)).driver as FakeTarget;
  const ctx = (over: Parameters<typeof stepContext>[0] = {}) =>
    stepContext({ root, commit: COMMIT_1, targets: ['control', 'web'], earlier: [{ name: 'images', kind: 'images', state: 'changed', outputs: images('a') }], ...over });
  return { root, app, svc, deploy, calls, fake, ctx };
}

/** Plans and applies one release step, as a run does. */
async function release(deploy: ReleaseService, ctx: ReturnType<typeof stepContext>, settings: Record<string, unknown> = {}) {
  const step = new ReleaseStep(settings, { deploy });
  const plan = await step.plan(ctx);
  return { plan, result: plan.state === 'planned' ? await step.apply(plan, ctx) : null };
}

describe('ReleaseStep', () => {
  it('plans, applies and reads the status of each target in the environment order', async () => {
    const w = await world();
    const { plan, result } = await release(w.deploy, w.ctx());
    expect(plan).toMatchObject({ state: 'planned', summary: 'release control, web' });
    expect(w.calls).toEqual(['plan control', 'plan web', 'apply control', 'apply web']);
    const id = commitReleaseId(COMMIT_1);
    expect(result?.releases).toEqual({ control: id, web: id });
  });

  it('reports each rollout event of a target as a milestone', async () => {
    const w = await world();
    const ctx = w.ctx({ targets: ['control'] });
    await release(w.deploy, ctx);
    expect(ctx.milestones).toEqual(['control/c1: pull ok', 'control/c1: digest ok', 'control/c1: switch ok', 'control/c1: health ok', 'control/c1: verify ok']);
  });

  it('reports the failed rollout event of a stopped target as a milestone', async () => {
    const w = await world();
    (await w.fake('control')).unhealthy.add('c1');
    const step = new ReleaseStep({}, { deploy: w.deploy });
    const ctx = w.ctx({ targets: ['control'] });
    await expect(step.apply(await step.plan(ctx), ctx)).rejects.toMatchObject({ code: 'deploy.step.release.stopped' });
    expect(ctx.milestones).toContain('control/c1: health failed');
  });

  it('reports the rollout events of a rollback as milestones', async () => {
    const w = await world();
    await release(w.deploy, w.ctx({ targets: ['control'] }));
    await release(w.deploy, w.ctx({ targets: ['control'], commit: COMMIT_2, earlier: [{ name: 'images', kind: 'images', state: 'changed', outputs: images('b') }] }));
    const ctx = w.ctx({ earlier: [], targets: ['control'], rollback: { run: 'r-20261127-1012-a1b2', releases: { control: commitReleaseId(COMMIT_1) } } });
    await release(w.deploy, ctx);
    expect(ctx.milestones).toEqual(['control/c1: pull ok', 'control/c1: digest ok', 'control/c1: switch ok', 'control/c1: health ok', 'control/c1: verify ok']);
  });

  it('has the title Releasing', async () => {
    expect(new ReleaseStep({}, { deploy: (await world()).deploy }).title).toBe('Releasing');
  });

  it('pins each app of a target to the ref and digest of the images step', async () => {
    const w = await world();
    await release(w.deploy, w.ctx());
    const web = await w.fake('web');
    expect([...web.nodes.values()].map((n) => n.digest)).toEqual([`sha256:${'a'.repeat(64)}`, `sha256:${'a'.repeat(64)}`]);
    expect((await w.svc.status('web')).last).toMatchObject({ id: commitReleaseId(COMMIT_1), image: `ghcr.io/acme/acme-api:in-${'a'.repeat(12)}`, digest: `sha256:${'a'.repeat(64)}`, commit: COMMIT_1 });
  });

  it('plans each target whose image the images step still builds without a target plan', async () => {
    const w = await world();
    const building = { images: { api: { ref: `ghcr.io/acme/acme-api:in-${'b'.repeat(12)}`, digest: '', action: 'build' } } };
    const ctx = w.ctx({ apply: false, earlier: [{ name: 'images', kind: 'images', state: 'planned', outputs: building }] });
    const plan = await new ReleaseStep({}, { deploy: w.deploy }).plan(ctx);
    expect([plan.state, plan.summary, w.calls, ctx.lines]).toEqual([
      'planned',
      'release control, web',
      [],
      [`control: the release of ${commitReleaseId(COMMIT_1)} waits for the build of api`, `web: the release of ${commitReleaseId(COMMIT_1)} waits for the build of api`],
    ]);
  });

  it('plans unchanged when every node runs the images of the run', async () => {
    const w = await world();
    await release(w.deploy, w.ctx());
    const again = await release(w.deploy, w.ctx({ commit: COMMIT_2 }));
    expect(again).toEqual({ plan: { state: 'unchanged', summary: 'every target runs the release', record: { targets: { control: 'keep', web: 'keep' } } }, result: null });
  });

  it('fails with deploy.step.release.stopped when a target stops its rollout, and leaves later targets', async () => {
    const w = await world();
    (await w.fake('control')).unhealthy.add('c1');
    const step = new ReleaseStep({}, { deploy: w.deploy });
    const ctx = w.ctx();
    await expect(step.apply(await step.plan(ctx), ctx)).rejects.toMatchObject({ code: 'deploy.step.release.stopped' });
    expect(w.calls).toEqual(['plan control', 'plan web', 'apply control']);
  });

  it('refuses a run with no images step before it', async () => {
    const w = await world();
    await expect(new ReleaseStep({}, { deploy: w.deploy }).plan(w.ctx({ earlier: [] }))).rejects.toMatchObject({ code: 'deploy.step.release.images' });
  });

  it('refuses a target app that the images step gave no image for', async () => {
    const w = await world();
    const ctx = w.ctx({ earlier: [{ name: 'images', kind: 'images', state: 'changed', outputs: { images: {} } }] });
    await expect(new ReleaseStep({}, { deploy: w.deploy }).plan(ctx)).rejects.toMatchObject({ code: 'deploy.step.release.image', message: 'target control runs app api, and the images step gave no image for it (images: none)' });
  });

  it('returns each target to the release of the rollback run, in the order that the run gives', async () => {
    const w = await world();
    await release(w.deploy, w.ctx());
    await release(w.deploy, w.ctx({ commit: COMMIT_2, earlier: [{ name: 'images', kind: 'images', state: 'changed', outputs: images('b') }] }));
    w.calls.length = 0;
    const first = commitReleaseId(COMMIT_1);
    const { plan, result } = await release(w.deploy, w.ctx({ earlier: [], targets: ['web', 'control'], rollback: { run: 'r-20261127-1012-a1b2', releases: { control: first, web: first } } }));
    expect(plan.summary).toBe('roll back web, control');
    expect(w.calls).toEqual([`rollback web ${first}`, `rollback control ${first}`]);
    expect(result?.releases).toEqual({ web: first, control: first });
    expect([...(await w.fake('web')).nodes.values()].map((n) => n.digest)).toEqual([`sha256:${'a'.repeat(64)}`, `sha256:${'a'.repeat(64)}`]);
  });

  it('returns a target to the recorded images of the run when the checkout has no release log', async () => {
    const w = await world();
    const first = await release(w.deploy, w.ctx());
    await release(w.deploy, w.ctx({ commit: COMMIT_2, earlier: [{ name: 'images', kind: 'images', state: 'changed', outputs: images('b') }] }));
    // A fresh CI checkout holds no deploy/releases/ folder.
    await rm(join(w.root, 'deploy', 'releases'), { recursive: true, force: true });
    w.calls.length = 0;
    const id = commitReleaseId(COMMIT_1);
    const inputs = first.result?.record?.inputs as Record<string, { id: string; commit: string; apps: Record<string, { image: string; digest: string }> }>;
    expect(inputs.web).toEqual({ id, commit: COMMIT_1, apps: { api: { image: `ghcr.io/acme/acme-api:in-${'a'.repeat(12)}`, digest: `sha256:${'a'.repeat(64)}` } } });
    const { result } = await release(w.deploy, w.ctx({ earlier: [], targets: ['web', 'control'], rollback: { run: 'r-20261127-1012-a1b2', releases: { control: id, web: id }, inputs } }));
    expect(w.calls).toEqual(['apply web', 'apply control']);
    expect(result?.releases).toEqual({ web: id, control: id });
    expect([...(await w.fake('web')).nodes.values()].map((n) => n.digest)).toEqual([`sha256:${'a'.repeat(64)}`, `sha256:${'a'.repeat(64)}`]);
  });

  it('plans unchanged in a rollback when each target runs the release already', async () => {
    const w = await world();
    await release(w.deploy, w.ctx());
    const first = commitReleaseId(COMMIT_1);
    const { plan } = await release(w.deploy, w.ctx({ earlier: [], targets: ['web', 'control'], rollback: { run: 'r-20261127-1012-a1b2', releases: { control: first, web: first } } }));
    expect(plan.state).toBe('unchanged');
  });
});

describe('ReleaseStep with a target that keeps Terraform state', () => {
  it('records each state mirror that an apply left behind and names it in the summary', async () => {
    const w = await world();
    const behind = { mirror: 'copy', root: 'fargate', serial: 8, code: 'deploy.state.request' };
    const deploy: ReleaseService = {
      ...w.deploy,
      apply: async (name, input, scope) => {
        const done = await w.deploy.apply(name, input, scope);
        return name === 'web' ? { ...done, result: { ...done.result, mirrorsBehind: [behind] } } : done;
      },
    };
    const { result } = await release(deploy, w.ctx());
    const id = commitReleaseId(COMMIT_1);
    expect(result).toMatchObject({ state: 'changed', summary: `released control ${id}, web ${id}; mirror copy behind at serial 8` });
    expect(result?.record?.mirrorsBehind).toEqual([{ target: 'web', ...behind }]);
  });

  it('records no mirror when every apply leaves each mirror current', async () => {
    const w = await world();
    const { result } = await release(w.deploy, w.ctx());
    expect(result?.record).not.toHaveProperty('mirrorsBehind');
  });

  it('gives the run env to the rollback of each target', async () => {
    const w = await world();
    await release(w.deploy, w.ctx());
    await release(w.deploy, w.ctx({ commit: COMMIT_2, earlier: [{ name: 'images', kind: 'images', state: 'changed', outputs: images('b') }] }));
    const envs: unknown[] = [];
    const deploy: ReleaseService = { ...w.deploy, rollback: (name, to, scope) => (envs.push(scope?.env), w.deploy.rollback(name, to, scope)) };
    const first = commitReleaseId(COMMIT_1);
    const ctx = w.ctx({ earlier: [], targets: ['web', 'control'], rollback: { run: 'r-20261127-1012-a1b2', releases: { control: first, web: first } } });
    await release(deploy, ctx);
    expect(envs).toEqual([ctx.env, ctx.env]);
  });

  it('reads the status of an aws target after the apply with the run env', async () => {
    // A digitalocean store has secret backend settings, so the apply deletes the backend cache and the status read inits again.
    const tf = new FakeTerraform();
    tf.cacheBackend = true;
    tf.outputs = { ecs_cluster: 'app', ecs_service: 'app' };
    const ecs = ecsWorld();
    tf.onApply = (vars) => void (ecs.state.digest = String(vars.image).split('@')[1] ?? null);
    const state = { driver: 'digitalocean', bucket: 'acme-tfstate', region: 'fra1' };
    const target = new AwsTarget({ region: 'eu-west-1', target: 'cloud', project: 'app', root: await tmpDir(), state, wait: { attempts: 3, intervalMs: 0 } }, { terraform: tf, ecs: ecs.ecs, sleep: noSleep });
    const releaseOf = (input: ReleaseInput): Release => ({ id: input.id ?? '', image: input.apps?.api?.image ?? '', digest: input.apps?.api?.digest ?? '' });
    const envOf = (scope?: TargetScope) => (scope?.env ? { env: scope.env } : {});
    const deploy: ReleaseService = {
      targetApps: async () => [{ name: 'api' }],
      plan: async (_name, input, scope) => ({ plan: await target.plan(releaseOf(input), envOf(scope)) }),
      apply: async (_name, input, scope) => ({ result: await target.apply(await target.plan(releaseOf(input), envOf(scope))) }),
      status: async (_name, scope) => ({ nodes: await target.status(envOf(scope)) }),
      rollback: async () => {
        throw new Error('no rollback in this world');
      },
    };
    const env = { SPACES_ACCESS_KEY_ID: 'spaces-access-0001', SPACES_SECRET_ACCESS_KEY: 'spaces-secret-0001' };
    const ctx = stepContext({ commit: COMMIT_1, targets: ['cloud'], env, earlier: [{ name: 'images', kind: 'images', state: 'changed', outputs: images('a') }] });
    const { result } = await release(deploy, ctx);
    expect(result?.releases).toEqual({ cloud: commitReleaseId(COMMIT_1) });
    expect(ctx.lines).toContain('cloud: task/aaa111 runs app:7');
  });
});

describe('ReleaseStep services', () => {
  const HOSTS = ['h1', 'h2', 'h3'];

  /** Target mail on compose-ssh with the app service web and the extra service stalwart, and the deploy calls over it. */
  function composeRelease() {
    const ssh = phaseClient(HOSTS);
    const target = new ComposeSshTarget(composeConfig({ extras: { stalwart: { image: 'stalwartlabs/stalwart:v0.11.8' } } }), { ssh, sleep: noSleep });
    const release = (input: ReleaseInput): Release => ({
      id: input.id ?? '',
      image: input.apps?.api?.image ?? '',
      digest: input.apps?.api?.digest ?? '',
      ...(input.services ? { services: input.services } : {}),
    });
    const deploy: ReleaseService = {
      targetApps: async () => [{ name: 'api' }],
      plan: async (_name, input) => ({ plan: await target.plan(release(input)) }),
      apply: async (_name, input) => ({ result: await target.apply(await target.plan(release(input))) }),
      status: async () => ({ nodes: await target.status() }),
      rollback: async () => {
        throw new Error('no rollback in this world');
      },
      services: async () => ({ services: target.settings.services, extras: target.settings.extras }),
    };
    const ctx = () => stepContext({ commit: COMMIT_1, targets: ['mail'], earlier: [{ name: 'images', kind: 'images', state: 'changed', outputs: images('a') }] });
    return { ssh, deploy, ctx };
  }

  async function run(step: ReleaseStep, ctx: ReturnType<typeof stepContext>) {
    const plan = await step.plan(ctx);
    return { plan, result: await step.apply(plan, ctx) };
  }

  it('starts only the named services, and the next release step starts the rest', async () => {
    const w = composeRelease();
    const id = commitReleaseId(COMMIT_1);
    const first = await run(new ReleaseStep({ services: ['stalwart'] }, { deploy: w.deploy }), w.ctx());
    expect(first.plan).toMatchObject({ summary: 'release mail (services stalwart)', record: { targets: { mail: id }, services: ['stalwart'] } });
    for (const host of HOSTS) expect([phaseHost(w.ssh, host).started, phaseHost(w.ssh, host).running]).toEqual([[['stalwart']], null]);
    const second = await run(new ReleaseStep({}, { deploy: w.deploy }), w.ctx());
    expect(second.result.releases).toEqual({ mail: id });
    for (const host of HOSTS) expect(phaseHost(w.ssh, host).running).toMatchObject({ release: id, services: ['web'] });
  });

  it('refuses a name that is no service of the target before any node is reached', async () => {
    const w = composeRelease();
    const ctx = w.ctx();
    await expect(new ReleaseStep({ services: ['stalwart', 'mail'] }, { deploy: w.deploy }).plan(ctx)).rejects.toMatchObject({
      code: 'deploy.step.release.services',
      message: 'target mail has no service mail (services: web, stalwart)',
    });
    expect(w.ssh.connects).toEqual([]);
  });

  it('refuses services when the deploy service cannot list the services of a target', async () => {
    const w = composeRelease();
    const deploy: ReleaseService = { ...w.deploy };
    delete deploy.services;
    await expect(new ReleaseStep({ services: ['stalwart'] }, { deploy }).plan(w.ctx())).rejects.toMatchObject({ code: 'deploy.step.release.services' });
  });
});

describe('ReleaseStep migrate', () => {
  const MIGRATE = { service: 'api', command: ['node', 'migrate.mjs'] };
  /** The default time limit of a migration: 30 minutes. */
  const DEFAULT_TIMEOUT_MS = 1_800_000;
  /** The time that each one-off run takes on the fake clock. */
  const RUN_MS = 2500;
  const SECRET = 'pg-sekret-password-0001';

  /**
   * Target web over node ops in memory. `actions` gives the plan of each node, `capabilities` the
   * driver capabilities, `services` the app services and `answer` the result of each one-off run.
   */
  function migrateWorld(opts: { actions?: Record<string, NodeAction>; capabilities?: TargetCapability[]; services?: string[]; answer?: (call: OnceCall) => Promise<OnceResult> } = {}) {
    const clock = fakeClock();
    const ops = fakeNodeOps(opts.answer ?? (async () => (await clock.advance(RUN_MS), { exit: 0, tail: [] })));
    const inputs: ReleaseInput[] = [];
    const releaseOf = (input: ReleaseInput): Release => ({ id: input.id ?? '', image: input.apps?.api?.image ?? '', digest: input.apps?.api?.digest ?? '', ...(input.migrate ? { migrate: input.migrate } : {}) });
    const plan = (input: ReleaseInput) => planOf(releaseOf(input), opts.actions ?? { a: 'update', b: 'update' });
    const capabilities = opts.capabilities ?? ['rolling', 'once'];
    const deploy: ReleaseService = {
      targetApps: async () => [{ name: 'api' }],
      supports: async (_name, capability) => capabilities.includes(capability),
      services: async () => ({ services: Object.fromEntries((opts.services ?? ['api']).map((s) => [s, {}])), extras: { redis: {} } }),
      plan: async (_name, input) => (inputs.push(input), { plan: plan(input) }),
      apply: async (_name, input, scope) => ({ result: await rollout(plan(input), ops, { attempts: 1, intervalMs: 0, sleep: async () => undefined, now: () => clock.now() }, scope) }),
      status: async () => ({ nodes: [] }),
      rollback: async () => {
        throw new Error('no rollback in this world');
      },
    };
    const lines: string[] = [];
    const mask = masker([SECRET]);
    const ctx = (over: Parameters<typeof stepContext>[0] = {}) =>
      stepContext({ commit: COMMIT_1, targets: ['web'], earlier: [{ name: 'images', kind: 'images', state: 'changed', outputs: images('a') }], log: (line) => lines.push(mask(line)), ...over });
    return { ops, inputs, deploy, lines, ctx };
  }

  it.each([
    ['an empty command', { ...MIGRATE, command: [] }],
    ['an empty service', { ...MIGRATE, service: '' }],
    ['a time limit of 0', { ...MIGRATE, timeoutMs: 0 }],
    ['a time limit that is no whole number', { ...MIGRATE, timeoutMs: 1.5 }],
    ['an unknown key', { ...MIGRATE, on: 'web' }],
    ['no command', { service: 'api' }],
  ])('refuses a migrate table with %s with deploy.step.config', async (_case, migrate) => {
    const w = await world();
    expect(() => w.app.get(DEPLOY_STEPS).forStep('production', 'release', 'release', { migrate })).toThrow(expect.objectContaining({ code: 'deploy.step.config' }));
  });

  it('gives the release a time limit of 30 minutes when the migrate table names none', async () => {
    const w = migrateWorld();
    await new ReleaseStep({ migrate: MIGRATE }, { deploy: w.deploy }).plan(w.ctx());
    expect(w.inputs[0]?.migrate).toEqual({ ...MIGRATE, timeoutMs: DEFAULT_TIMEOUT_MS });
  });

  it('refuses a target without one-off runs with deploy.step.config before its plan', async () => {
    const w = migrateWorld({ capabilities: ['rolling'] });
    await expect(new ReleaseStep({ migrate: MIGRATE }, { deploy: w.deploy }).plan(w.ctx())).rejects.toMatchObject({
      code: 'deploy.step.config',
      message: 'target web cannot run a one-off container (capability once), so it cannot run the migration of the release step',
    });
    expect(w.inputs).toEqual([]);
  });

  it('refuses the table for a target with no compose stack, which the plan would skip', async () => {
    const w = migrateWorld({ capabilities: ['rolling'] });
    const deploy: ReleaseService = { ...w.deploy, hasStack: async () => false };
    await expect(new ReleaseStep({ migrate: MIGRATE }, { deploy }).plan(w.ctx())).rejects.toMatchObject({ code: 'deploy.step.config', context: { target: 'web' } });
  });

  it('refuses a service that is no app service of the target with deploy.step.config', async () => {
    const w = migrateWorld({ services: ['web'] });
    await expect(new ReleaseStep({ migrate: MIGRATE }, { deploy: w.deploy }).plan(w.ctx())).rejects.toMatchObject({
      code: 'deploy.step.config',
      message: 'target web has no app service api for the migration (app services: web)',
    });
  });

  it('prints the migration on the first node to update in the plan', async () => {
    const w = migrateWorld();
    await new ReleaseStep({ migrate: MIGRATE }, { deploy: w.deploy }).plan(w.ctx());
    expect(w.lines).toContain('migrate on a: api node migrate.mjs');
  });

  it('prints the migration on the node that the migrate table names', async () => {
    const w = migrateWorld();
    await new ReleaseStep({ migrate: { ...MIGRATE, node: 'b' } }, { deploy: w.deploy }).plan(w.ctx());
    expect(w.lines).toContain('migrate on b: api node migrate.mjs');
  });

  it('refuses a migrate node that the plan of the target lacks with deploy.step.config', async () => {
    const w = migrateWorld();
    await expect(new ReleaseStep({ migrate: { ...MIGRATE, node: 'z' } }, { deploy: w.deploy }).plan(w.ctx())).rejects.toMatchObject({
      code: 'deploy.step.config',
      message: 'the migrate table names node z, which target web lacks (nodes: a, b)',
    });
  });

  it('prints no migration for a target with no node to update', async () => {
    const w = migrateWorld({ actions: { a: 'keep', b: 'keep' } });
    const plan = await new ReleaseStep({ migrate: MIGRATE }, { deploy: w.deploy }).plan(w.ctx());
    expect([plan.state, w.lines.filter((l) => l.startsWith('migrate'))]).toEqual(['unchanged', ['migrate on web: nothing to update, no migration']]);
  });

  it('prints the migration on the first node to update while the images still build', async () => {
    const w = migrateWorld();
    const building = { images: { api: { ref: `ghcr.io/acme/acme-api:in-${'b'.repeat(12)}`, digest: '', action: 'build' } } };
    await new ReleaseStep({ migrate: MIGRATE }, { deploy: w.deploy }).plan(w.ctx({ apply: false, earlier: [{ name: 'images', kind: 'images', state: 'planned', outputs: building }] }));
    expect(w.lines).toContain('migrate on the first node to update: api node migrate.mjs');
  });

  it('records the target, node, service, exit code and run time of the migration', async () => {
    const w = migrateWorld();
    const { result } = await release(w.deploy, w.ctx(), { migrate: MIGRATE });
    expect([w.ops.once.length, result?.record?.migrate]).toEqual([1, [{ target: 'web', node: 'a', service: 'api', exit: 0, ms: RUN_MS }]]);
  });

  it('logs each output line of the migration through the masker of the run', async () => {
    const w = migrateWorld({ answer: async ({ request }) => (request.log(`connect postgres://app:${SECRET}@db/app`), { exit: 0, tail: [] }) });
    await release(w.deploy, w.ctx(), { migrate: MIGRATE });
    expect([w.lines.filter((l) => l.includes('postgres://')), w.lines.some((l) => l.includes(SECRET))]).toEqual([['web: migrate on a: connect postgres://app:***@db/app'], false]);
  });

  it('fails with deploy.step.release.stopped and the migrate code when the migration exits nonzero', async () => {
    const w = migrateWorld({ answer: async () => ({ exit: 1, tail: ['boom'] }) });
    await expect(release(w.deploy, w.ctx(), { migrate: MIGRATE })).rejects.toMatchObject({ code: 'deploy.step.release.stopped', context: { code: 'deploy.release.migrate' } });
    expect(w.ops.calls.filter((c) => c.startsWith('switch'))).toEqual([]);
  });
});
