import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { CliTerraformRunner, refuseLocalState, TERRAFORM_TIMEOUT_MS, type TerraformRunner } from '../../services/terraform.mts';
import { type DeployStep, type RunContext, STEP_SPEC_VERSION, type StepOutputs, type StepPlan, type StepResult } from './contract.mts';

export const infraStepConfig = z.strictObject({
  /** The Terraform root folders, relative to the project root, in apply order. */
  roots: z.array(z.string().min(1)).min(1),
  /** The partial backend config of `terraform init`: each entry becomes `-backend-config=key=value`. */
  backend: z.record(z.string(), z.string()).default({}),
  /** The cloud keys that the roots read, such as `DIGITALOCEAN_TOKEN`. */
  requires: z.array(z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'must be an env key in upper snake case')).default([]),
  /**
   * `true` lets the roots keep their state in a local file (`terraform.tfstate`) on the machine that
   * runs the deploy. The step then skips the checks of a local state file and of a backend block.
   * The state file stays in the root folder, so only that machine sees it. Default: `false`.
   */
  localState: z.boolean().default(false),
  /** The budget of one Terraform call, in milliseconds. */
  terraformTimeoutMs: z.number().int().positive().default(TERRAFORM_TIMEOUT_MS),
});

export interface InfraStepOptions {
  /** The Terraform runner of a run. Default: the `terraform` CLI with the run env. */
  terraform?: (env: Readonly<Record<string, string>>) => TerraformRunner;
}

/** A block that keeps the state of a root outside it: a `backend` block or a `cloud` block. */
const REMOTE_STATE = /^\s*(backend\s+"[^"]+"|cloud)\s*\{/m;

interface RootPlan {
  name: string;
  dir: string;
  planFile: string;
  changes: boolean;
}

/**
 * The `infra` step. For each Terraform root it inits remote state, plans to a saved plan file, and
 * the apply runs that file. A root that keeps local state, or that declares no backend, fails the
 * plan, unless `localState` is true. The outputs of root `<name>` (its folder name) reach later steps as `infra.<name>.<output>`.
 */
export class InfraStep extends BaseDriver implements DeployStep {
  private readonly cfg: z.infer<typeof infraStepConfig>;
  private readonly runner: (env: Readonly<Record<string, string>>) => TerraformRunner;
  private readonly plans = new Map<string, RootPlan>();
  private tmp: string | undefined;

  constructor(settings: Record<string, unknown> = {}, opts: InfraStepOptions = {}) {
    super('infra', STEP_SPEC_VERSION, []);
    this.cfg = infraStepConfig.parse(settings);
    const names = this.cfg.roots.map((r) => basename(r));
    const twice = names.filter((n, i) => names.indexOf(n) !== i);
    if (twice.length > 0) {
      throw new LaunchwrightError('deploy.step.infra.roots', `two roots share the folder name ${twice.join(', ')}; an output key names a root by its folder name`, { context: { roots: this.cfg.roots } });
    }
    this.runner = opts.terraform ?? ((env) => new CliTerraformRunner({ env: { ...env }, timeoutMs: this.cfg.terraformTimeoutMs }));
  }

  requires(): string[] {
    return [...this.cfg.requires];
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    const tf = this.runner(ctx.env);
    this.tmp ??= await mkdtemp(join(tmpdir(), 'lw-infra-'));
    this.plans.clear();
    const outputs: StepOutputs = {};
    const summaries: Record<string, string> = {};
    for (const root of this.cfg.roots) {
      const name = basename(root);
      const dir = resolve(ctx.root, root);
      if (!this.cfg.localState) {
        refuseLocalState(dir);
        await requireRemoteState(dir, root);
      }
      await tf.init(dir, this.cfg.backend);
      const planFile = join(this.tmp, `${name}.tfplan`);
      const p = await tf.plan(dir, {}, planFile);
      ctx.log(`${name}: ${p.summary}`);
      summaries[name] = p.summary;
      this.plans.set(name, { name, dir, planFile, changes: p.changes });
      if (!p.changes) Object.assign(outputs, outputKeys(name, await tf.output(dir)));
    }
    const changed = [...this.plans.values()].filter((p) => p.changes).map((p) => p.name);
    return {
      state: changed.length > 0 ? 'planned' : 'unchanged',
      summary: changed.length > 0 ? `apply ${changed.join(', ')}` : 'no changes',
      outputs,
      record: { roots: summaries },
    };
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    if (this.plans.size === 0) throw new LaunchwrightError('deploy.step.infra.plan', 'the infra step applies only after its plan in the same run');
    const tf = this.runner(ctx.env);
    const outputs: StepOutputs = {};
    for (const p of this.plans.values()) {
      if (p.changes) {
        await tf.apply(p.dir, p.planFile);
        ctx.log(`${p.name}: applied`);
      }
      Object.assign(outputs, outputKeys(p.name, await tf.output(p.dir)));
    }
    return { state: 'changed', summary: `applied ${[...this.plans.values()].filter((p) => p.changes).map((p) => p.name).join(', ')}`, outputs };
  }

  /** Deletes the saved plan files. */
  async finish(): Promise<void> {
    if (this.tmp === undefined) return;
    await rm(this.tmp, { recursive: true, force: true });
    this.tmp = undefined;
  }
}

/** The outputs of root `name` as `infra.<name>.<output>`. */
function outputKeys(name: string, values: Record<string, unknown>): StepOutputs {
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [`infra.${name}.${k}`, v]));
}

/** Throws `deploy.step.infra.backend` when no `.tf` file of the root declares a backend or a cloud block. */
async function requireRemoteState(dir: string, root: string): Promise<void> {
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith('.tf'));
  } catch (cause) {
    throw new LaunchwrightError('deploy.step.infra.root', `cannot read Terraform root ${root}`, { cause, context: { root } });
  }
  for (const f of files) if (REMOTE_STATE.test(await readFile(join(dir, f), 'utf8'))) return;
  throw new LaunchwrightError('deploy.step.infra.backend', `Terraform root ${root} declares no backend: add a backend block, so the state lives outside the machine that runs the deploy`, { context: { root } });
}
