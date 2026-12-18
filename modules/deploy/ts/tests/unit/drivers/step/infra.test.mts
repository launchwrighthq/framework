import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { FakeStorageDriver } from '@launchwrighthq/storage';
import { afterEach, describe, expect, it } from 'vitest';
import { InfraStep } from '../../../../src/drivers/step/infra.mts';
import type { TerraformRunner } from '../../../../src/services/terraform.mts';
import { OVERRIDE_FILE } from '../../../../src/services/tfstate-override.mts';
import { FakeTerraform } from '../../../../src/testing/fakes.mts';
import { stepContext } from '../../../../src/testing/step-contract.mts';
import { FakeHcpApi, makeState } from '../../../support/state-files.mts';

const ROOTS = ['infra/production/data', 'infra/production/app'];
const BACKEND = 'terraform {\n  backend "s3" {}\n}\n';

/** A project with a Terraform root per entry of `roots`, each with a backend block unless `noBackend` names it. */
function project(roots = ROOTS, opts: { noBackend?: string; localState?: string } = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'lw-infra-project-'));
  for (const r of roots) {
    mkdirSync(join(root, r), { recursive: true });
    writeFileSync(join(root, r, 'main.tf'), r === opts.noBackend ? 'resource "null_resource" "x" {}\n' : BACKEND);
    if (r === opts.localState) writeFileSync(join(root, r, 'terraform.tfstate'), '{}');
  }
  return root;
}

/** One FakeTerraform per root folder, behind one runner. */
function terraform(root: string) {
  const byDir = new Map(ROOTS.map((r) => [join(root, r), new FakeTerraform()]));
  const at = (dir: string): FakeTerraform => byDir.get(dir) as FakeTerraform;
  const runner: TerraformRunner = {
    init: (dir, backend, opts) => at(dir).init(dir, backend, opts),
    plan: (dir, vars, file) => at(dir).plan(dir, vars, file),
    apply: (dir, file) => at(dir).apply(dir, file),
    output: (dir) => at(dir).output(dir),
    statePull: (dir) => at(dir).statePull(dir),
    statePush: (dir, file, opts) => at(dir).statePush(dir, file, opts),
    version: () => (byDir.values().next().value as FakeTerraform).version(),
  };
  const envs: Array<Readonly<Record<string, string>>> = [];
  return { byDir, at, runner, envs, factory: (env: Readonly<Record<string, string>>) => (envs.push(env), runner) };
}

/** The steps of a test. afterEach deletes their plan files. */
const made: InfraStep[] = [];
afterEach(async () => {
  for (const s of made.splice(0)) await s.finish();
});

function infra(settings: Record<string, unknown>, opts: ConstructorParameters<typeof InfraStep>[1] = {}): InfraStep {
  const step = new InfraStep(settings, opts);
  made.push(step);
  return step;
}

describe('InfraStep', () => {
  it('returns its requires setting as its keys', () => {
    expect(new InfraStep({ roots: ROOTS, requires: ['DIGITALOCEAN_TOKEN'] }).requires()).toEqual(['DIGITALOCEAN_TOKEN']);
  });

  it('plans each root with remote state and a saved plan file, in order', async () => {
    const root = project();
    const tf = terraform(root);
    const ctx = stepContext({ root, env: { DIGITALOCEAN_TOKEN: 'do-token-0001' } });
    const step = infra({ roots: ROOTS, backend: { bucket: 'acme-state' } }, { terraform: tf.factory });
    const plan = await step.plan(ctx);
    expect(plan).toMatchObject({ state: 'planned', summary: 'apply data, app' });
    expect(tf.at(join(root, ROOTS[0] as string)).calls.map((c) => c.verb)).toEqual(['init', 'plan']);
    expect(tf.at(join(root, ROOTS[0] as string)).calls[0]?.backend).toEqual({ bucket: 'acme-state' });
    expect(tf.envs).toEqual([ctx.env]);
  });

  it('applies the saved plans and gives each output as infra.<root>.<output>', async () => {
    const root = project();
    const tf = terraform(root);
    tf.at(join(root, ROOTS[0] as string)).outputs = { database_url: 'postgres://db.internal/app' };
    tf.at(join(root, ROOTS[1] as string)).outputs = { droplet_ip: '203.0.113.7' };
    const ctx = stepContext({ root });
    const step = infra({ roots: ROOTS }, { terraform: tf.factory });
    const result = await step.apply(await step.plan(ctx), ctx);
    expect(result.outputs).toEqual({ 'infra.data.database_url': 'postgres://db.internal/app', 'infra.app.droplet_ip': '203.0.113.7' });
    expect(tf.at(join(root, ROOTS[1] as string)).applied).toEqual({});
  });

  it('reports the plan and the apply of each root as milestones', async () => {
    const root = project();
    const tf = terraform(root);
    const ctx = stepContext({ root });
    const step = infra({ roots: ROOTS }, { terraform: tf.factory });
    await step.apply(await step.plan(ctx), ctx);
    const planned = 'Plan: 0 to add, 1 to change, 0 to destroy.';
    expect([step.title, ctx.milestones]).toEqual([
      'Infrastructure',
      ['data: planning', `data: ${planned}`, 'app: planning', `app: ${planned}`, 'data: applying', 'data: applied', 'app: applying', 'app: applied'],
    ]);
  });

  it('plans unchanged after the apply and gives the outputs in the plan', async () => {
    const root = project();
    const tf = terraform(root);
    tf.at(join(root, ROOTS[0] as string)).outputs = { database_url: 'postgres://db.internal/app' };
    const ctx = stepContext({ root });
    const step = infra({ roots: ROOTS }, { terraform: tf.factory });
    await step.apply(await step.plan(ctx), ctx);
    expect(await step.plan(ctx)).toEqual({
      state: 'unchanged',
      summary: 'no changes',
      outputs: { 'infra.data.database_url': 'postgres://db.internal/app' },
      record: { roots: { data: 'No changes.', app: 'No changes.' } },
    });
  });

  it('refuses a root that keeps local state', async () => {
    const root = project(ROOTS, { localState: ROOTS[1] as string });
    const step = infra({ roots: ROOTS }, { terraform: terraform(root).factory });
    await expect(step.plan(stepContext({ root }))).rejects.toMatchObject({ code: 'deploy.aws.local-state' });
  });

  it('refuses a root that declares no backend', async () => {
    const root = project(ROOTS, { noBackend: ROOTS[0] as string });
    const step = infra({ roots: ROOTS }, { terraform: terraform(root).factory });
    await expect(step.plan(stepContext({ root }))).rejects.toMatchObject({ code: 'deploy.step.infra.backend' });
  });

  it('plans and applies a root with a local state file and no backend block when localState is true', async () => {
    const root = project(ROOTS, { localState: ROOTS[1] as string, noBackend: ROOTS[1] as string });
    const tf = terraform(root);
    const ctx = stepContext({ root });
    const step = infra({ roots: ROOTS, localState: true }, { terraform: tf.factory });
    const plan = await step.plan(ctx);
    expect(plan.state).toBe('planned');
    expect((await step.apply(plan, ctx)).state).toBe('changed');
    expect(tf.at(join(root, ROOTS[1] as string)).calls.map((c) => c.verb)).toEqual(['init', 'plan', 'apply', 'output']);
  });

  it('refuses two roots with one folder name', () => {
    expect(() => new InfraStep({ roots: ['infra/production/app', 'infra/staging/app'] })).toThrow(/two roots share the folder name app/);
  });

  it('deletes a stale override file of a step without a state table and inits as before', async () => {
    const root = project();
    const dir = join(root, ROOTS[0] as string);
    writeFileSync(join(dir, OVERRIDE_FILE), '{}');
    const tf = terraform(root);
    await infra({ roots: ROOTS, backend: { bucket: 'acme-state' } }, { terraform: tf.factory }).plan(stepContext({ root }));
    expect(existsSync(join(dir, OVERRIDE_FILE))).toBe(false);
    expect(tf.at(dir).calls[0]).toEqual({ verb: 'init', dir, backend: { bucket: 'acme-state' } });
  });
});

const SEAL = Buffer.alloc(32, 9).toString('base64');
const STATE_ENV = { TFSTATE_SEAL_KEY: SEAL, TF_TOKEN_app_terraform_io: 'hcp-token-0001' };

/** A step with a `state` table on the fake driver, its mirrors on one fake store and one fake HCP API. */
function stateStep(root: string, state: Record<string, unknown>, tf = terraform(root)) {
  const storage = new FakeStorageDriver();
  const hcp = new FakeHcpApi();
  const step = infra({ roots: ROOTS, state: { driver: 'fake', dir: 'state', ...state } }, { terraform: tf.factory, state: { storageFor: () => storage, hcp: () => hcp } });
  return { step, tf, storage, hcp, ctx: stepContext({ root, env: STATE_ENV }) };
}

const MIRROR = { name: 'copy', driver: 'fake' };

describe('InfraStep with a state table', () => {
  it('refuses a state table beside backend or localState with deploy.state.conflict', () => {
    const state = { driver: 'fake', dir: 'state' };
    expect(() => new InfraStep({ roots: ROOTS, state, backend: { bucket: 'acme-state' } })).toThrow(expect.objectContaining({ code: 'deploy.state.conflict' }));
    expect(() => new InfraStep({ roots: ROOTS, state, localState: false })).toThrow(expect.objectContaining({ code: 'deploy.state.conflict' }));
  });

  it('inits each root against the driver block in the override file, with no backend block of its own', async () => {
    const root = project(ROOTS, { noBackend: ROOTS[0] as string });
    const { step, tf, ctx } = stateStep(root, {});
    await step.plan(ctx);
    const dir = join(root, ROOTS[0] as string);
    expect(JSON.parse(readFileSync(join(dir, OVERRIDE_FILE), 'utf8'))).toEqual({ terraform: { backend: { local: { path: join(root, 'state', 'production', 'data.tfstate') } } } });
    expect(tf.at(dir).calls.map((c) => c.verb)).toEqual(['init', 'plan']);
    expect(tf.at(dir).calls[0]).toEqual({ verb: 'init', dir, backend: {}, cloud: false });
  });

  it('gives each of two roots its own key under one state.key', async () => {
    const root = project();
    const tf = terraform(root);
    const step = infra({ roots: ROOTS, state: { driver: 'aws', bucket: 'acme-tfstate', region: 'eu-central-1', key: 'acme/state.tfstate' } }, { terraform: tf.factory });
    await step.plan(stepContext({ root }));
    const keys = ROOTS.map((r) => (JSON.parse(readFileSync(join(root, r, OVERRIDE_FILE), 'utf8')) as { terraform: { backend: { s3: { key: string } } } }).terraform.backend.s3.key);
    expect(keys).toEqual(['acme/state/data.tfstate', 'acme/state/app.tfstate']);
  });

  it('names the project in the state key after package.json without its scope', async () => {
    const root = project();
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@acme/shop' }));
    const step = infra({ roots: ROOTS, state: { driver: 'aws', bucket: 'acme-tfstate', region: 'eu-central-1' } }, { terraform: terraform(root).factory });
    await step.plan(stepContext({ root, environment: 'staging' }));
    const block = JSON.parse(readFileSync(join(root, ROOTS[1] as string, OVERRIDE_FILE), 'utf8')) as { terraform: { backend: { s3: { key: string } } } };
    expect(block.terraform.backend.s3.key).toBe('shop/staging/app.tfstate');
  });

  it('inits a root again before its outputs when another run in the checkout deleted the backend cache', async () => {
    const root = project();
    const tf = terraform(root);
    for (const f of tf.byDir.values()) f.cacheBackend = true;
    const dir = join(root, ROOTS[0] as string);
    tf.at(dir).outputs = { url: { value: 'https://acme.example', sensitive: false } };
    const step = infra({ roots: ROOTS, state: { driver: 'fake', dir: 'state', secretKeys: ['STORE_KEY'] } }, { terraform: tf.factory });
    const ctx = stepContext({ root, env: { STORE_KEY: 'store-key-0001' } });
    const plan = await step.plan(ctx);
    // A second run in the same checkout ends between this plan and the apply, and its finish deletes the cache.
    for (const r of ROOTS) rmSync(join(root, r, '.terraform', 'terraform.tfstate'));
    const result = await step.apply(plan, ctx);
    expect([result.state, Object.keys(result.outputs ?? {}).length > 0, tf.at(dir).calls.map((c) => c.verb)]).toEqual(['changed', true, ['init', 'plan', 'init', 'apply', 'output']]);
  });

  it('stops before Terraform runs when the seal key of a mirror is missing', async () => {
    const root = project();
    const { step, tf } = stateStep(root, { mirrors: [MIRROR] });
    await expect(step.plan(stepContext({ root, env: {} }))).rejects.toMatchObject({ code: 'deploy.state.seal-key' });
    expect([...tf.byDir.values()].flatMap((f) => f.calls)).toEqual([]);
  });

  it('copies the state of each root to a mirror at plan and the new state at apply', async () => {
    const root = project();
    const { step, tf, storage, ctx } = stateStep(root, { mirrors: [MIRROR] });
    const dir = join(root, ROOTS[0] as string);
    tf.at(dir).state = makeState({ serial: 3 });
    tf.at(dir).nextState = makeState({ serial: 4 });
    await step.apply(await step.plan(ctx), ctx);
    const prefix = `${basename(root)}/production/data`;
    expect([...storage.objects.keys()].map((k) => k.replace(/-[0-9a-f]{16}\.tfstate\.sealed$/, ''))).toEqual([`${prefix}/0000000003`, `${prefix}/0000000004`]);
  });

  it('keeps the step changed with a warning and a record entry when an optional mirror fails', async () => {
    const root = project();
    const { step, tf, hcp, ctx } = stateStep(root, { mirrors: [{ name: 'hcp-copy', driver: 'hcp', organization: 'acme' }] });
    const dir = join(root, ROOTS[0] as string);
    for (const r of ['data', 'app']) hcp.addWorkspace(`${basename(root)}-production-${r}-mirror`);
    hcp.failCreate = true;
    tf.at(dir).state = makeState({ serial: 3 });
    tf.at(dir).nextState = makeState({ serial: 4 });
    const plan = await step.plan(ctx);
    expect(plan.summary).toBe('apply data, app; mirror hcp-copy behind at serial 3');
    const result = await step.apply(plan, ctx);
    expect(result).toMatchObject({ state: 'changed', summary: 'applied data, app; mirror hcp-copy behind at serial 4' });
    expect(result.record).toEqual({ mirrorsBehind: [{ mirror: 'hcp-copy', root: 'data', serial: 4, code: 'deploy.state.request' }] });
  });

  it('fails the apply with deploy.state.mirror when a required mirror fails', async () => {
    const root = project();
    const { step, tf, hcp, ctx } = stateStep(root, { mirrors: [{ name: 'hcp-copy', driver: 'hcp', organization: 'acme', required: true }] });
    const dir = join(root, ROOTS[0] as string);
    for (const r of ['data', 'app']) hcp.addWorkspace(`${basename(root)}-production-${r}-mirror`);
    tf.at(dir).state = makeState({ serial: 3 });
    tf.at(dir).nextState = makeState({ serial: 4 });
    const plan = await step.plan(ctx);
    hcp.failCreate = true;
    await expect(step.apply(plan, ctx)).rejects.toMatchObject({ code: 'deploy.state.mirror' });
  });

  it('stops a plan on an empty primary while a mirror holds resources, unless the run allows it', async () => {
    const root = project();
    const { step, tf, storage, ctx } = stateStep(root, { mirrors: [MIRROR] });
    const dir = join(root, ROOTS[0] as string);
    tf.at(dir).state = makeState({ serial: 5, resources: 2 });
    await step.plan(ctx);
    tf.at(dir).state = null;
    await expect(step.plan(ctx)).rejects.toMatchObject({ code: 'deploy.state.empty-primary', context: { mirror: 'copy', serial: 5 } });
    await expect(step.plan({ ...ctx, allowEmptyState: true })).resolves.toMatchObject({ state: 'planned' });
    expect(storage.objects.size).toBe(1);
  });

  it('prints the warnings of the state driver on each plan', async () => {
    const root = project();
    const { step, ctx } = stateStep(root, { warnings: ['state <root>: no lock, two runs can write at once'] });
    await step.plan(ctx);
    expect(ctx.lines.filter((l) => l.startsWith('state '))).toEqual(['state data: no lock, two runs can write at once', 'state app: no lock, two runs can write at once']);
  });
});
