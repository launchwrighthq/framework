import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { InfraStep } from '../../../../src/drivers/step/infra.mts';
import type { TerraformRunner } from '../../../../src/services/terraform.mts';
import { FakeTerraform } from '../../../../src/testing/fakes.mts';
import { stepContext } from '../../../../src/testing/step-contract.mts';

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
    init: (dir, backend) => at(dir).init(dir, backend),
    plan: (dir, vars, file) => at(dir).plan(dir, vars, file),
    apply: (dir, file) => at(dir).apply(dir, file),
    output: (dir) => at(dir).output(dir),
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
});
