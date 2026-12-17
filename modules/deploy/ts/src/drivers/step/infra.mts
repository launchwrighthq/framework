import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { stateSealOf } from '../../services/state-mirrors.mts';
import { type MirrorBuilders, StateRun, stateMirrors } from '../../services/state-run.mts';
import { CliTerraformRunner, refuseLocalState, TERRAFORM_TIMEOUT_MS, type TerraformRunner } from '../../services/terraform.mts';
import { type StateConfig, stateConfig, stateDriverFor } from '../../services/tfstate-config.mts';
import { removeOverride } from '../../services/tfstate-override.mts';
import type { StateDriverOptions } from '../../services/tfstate-settings.mts';
import type { StateRef } from '../tfstate/contract.mts';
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
  /** The state driver and the mirrors of every root. It takes the place of `backend` and `localState`. */
  state: stateConfig.optional(),
});

export interface InfraStepOptions {
  /** The Terraform runner of a run. Default: the `terraform` CLI with the run env. */
  terraform?: (env: Readonly<Record<string, string>>) => TerraformRunner;
  /** The mirror builders and the HCP API fetch of the state driver. Tests pass fakes. */
  state?: MirrorBuilders & Pick<StateDriverOptions, 'request'>;
}

/** A block that keeps the state of a root outside it: a `backend` block or a `cloud` block. */
const REMOTE_STATE = /^\s*(backend\s+"[^"]+"|cloud)\s*\{/m;

interface RootPlan {
  name: string;
  dir: string;
  planFile: string;
  changes: boolean;
  /** Set when the step has a `state` table. */
  ref?: StateRef;
}

/**
 * The `infra` step. For each Terraform root it inits remote state, plans to a saved plan file, and
 * the apply runs that file. A root that keeps local state, or that declares no backend, fails the
 * plan, unless `localState` is true. The outputs of root `<name>` (its folder name) reach later steps as `infra.<name>.<output>`.
 *
 * With a `state` table, each root inits against the block of the state driver in
 * `lw_state_override.tf.json`, and the plan and the apply copy each state version to the mirrors.
 */
export class InfraStep extends BaseDriver implements DeployStep {
  readonly title = 'Infrastructure';
  private readonly cfg: z.infer<typeof infraStepConfig>;
  private readonly runner: (env: Readonly<Record<string, string>>) => TerraformRunner;
  private readonly stateOpts: InfraStepOptions['state'];
  private readonly plans = new Map<string, RootPlan>();
  private tmp: string | undefined;
  private state: StateRun | undefined;

  constructor(settings: Record<string, unknown> = {}, opts: InfraStepOptions = {}) {
    super('infra', STEP_SPEC_VERSION, []);
    this.cfg = infraStepConfig.parse(settings);
    const names = this.cfg.roots.map((r) => basename(r));
    const twice = names.filter((n, i) => names.indexOf(n) !== i);
    if (twice.length > 0) {
      throw new LaunchwrightError('deploy.step.infra.roots', `two roots share the folder name ${twice.join(', ')}; an output key names a root by its folder name`, { context: { roots: this.cfg.roots } });
    }
    if (this.cfg.state !== undefined) checkState(this.cfg.state, settings, this.cfg.roots.length);
    this.runner = opts.terraform ?? ((env) => new CliTerraformRunner({ env: { ...env }, timeoutMs: this.cfg.terraformTimeoutMs }));
    this.stateOpts = opts.state;
  }

  requires(): string[] {
    return [...this.cfg.requires];
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    this.tmp ??= await mkdtemp(join(tmpdir(), 'lw-infra-'));
    this.plans.clear();
    await this.state?.finish();
    const opened = this.cfg.state === undefined ? undefined : await this.openState(ctx, this.cfg.state);
    this.state = opened?.run;
    const tf = this.runner(ctx.env);
    const outputs: StepOutputs = {};
    const summaries: Record<string, string> = {};
    for (const root of this.cfg.roots) {
      const name = basename(root);
      const dir = resolve(ctx.root, root);
      const ref = opened === undefined ? undefined : { project: opened.project, environment: ctx.environment, root: name };
      ctx.progress(`${name}: planning`);
      await this.initRoot(tf, dir, root, ref);
      const planFile = join(this.tmp, `${name}.tfplan`);
      const p = await tf.plan(dir, {}, planFile);
      ctx.progress(`${name}: ${p.summary}`);
      summaries[name] = p.summary;
      this.plans.set(name, { name, dir, planFile, changes: p.changes, ...(ref ? { ref } : {}) });
      if (!p.changes) Object.assign(outputs, outputKeys(name, await tf.output(dir)));
    }
    const changed = [...this.plans.values()].filter((p) => p.changes).map((p) => p.name);
    return {
      state: changed.length > 0 ? 'planned' : 'unchanged',
      summary: this.withBehind(changed.length > 0 ? `apply ${changed.join(', ')}` : 'no changes'),
      outputs,
      record: this.withRecord({ roots: summaries }),
    };
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    if (this.plans.size === 0) throw new LaunchwrightError('deploy.step.infra.plan', 'the infra step applies only after its plan in the same run');
    const tf = this.runner(ctx.env);
    const outputs: StepOutputs = {};
    for (const p of this.plans.values()) {
      if (this.state !== undefined && p.ref !== undefined) await this.state.ensureInit(tf, p.dir, p.ref);
      if (p.changes) {
        ctx.progress(`${p.name}: applying`);
        await tf.apply(p.dir, p.planFile);
        ctx.progress(`${p.name}: applied`);
        if (this.state !== undefined && p.ref !== undefined) {
          await this.state.ensureInit(tf, p.dir, p.ref);
          await this.state.afterApply(tf, p.dir, p.ref);
        }
      }
      Object.assign(outputs, outputKeys(p.name, await tf.output(p.dir)));
    }
    const applied = `applied ${[...this.plans.values()].filter((p) => p.changes).map((p) => p.name).join(', ')}`;
    return { state: 'changed', summary: this.withBehind(applied), outputs, ...(this.state?.behind.length ? { record: this.withRecord({}) } : {}) };
  }

  /** Deletes the saved plan files, and the backend settings that Terraform copied into each root. */
  async finish(): Promise<void> {
    try {
      await this.state?.finish();
    } finally {
      this.state = undefined;
      if (this.tmp !== undefined) await rm(this.tmp, { recursive: true, force: true });
      this.tmp = undefined;
    }
  }

  /** The checks of a root before `init`, then `init`: against the state driver, else the root's own block. */
  private async initRoot(tf: TerraformRunner, dir: string, root: string, ref: StateRef | undefined): Promise<void> {
    if (this.state !== undefined && ref !== undefined) {
      refuseLocalState(dir);
      await this.state.init(tf, dir, ref);
      await this.state.afterInit(tf, dir, ref);
      return;
    }
    // A root whose step dropped its `state` table must not init against the last store.
    await removeOverride(dir);
    if (!this.cfg.localState) {
      refuseLocalState(dir);
      await requireRemoteState(dir, root);
    }
    await tf.init(dir, this.cfg.backend);
  }

  /** The state driver and the mirrors of a run. A missing seal key or store key throws here, before Terraform runs. */
  private async openState(ctx: RunContext, state: StateConfig): Promise<{ run: StateRun; project: string }> {
    const project = await projectName(ctx.root, state);
    const request = this.stateOpts?.request;
    const driver = stateDriverFor(state, { rootCount: this.cfg.roots.length, projectRoot: ctx.root, ...(request ? { request } : {}) });
    const mirrors = stateMirrors(state.mirrors, {
      env: ctx.env,
      project,
      environment: ctx.environment,
      keep: state.keep,
      ...stateSealOf(state),
      ...(this.stateOpts ? { builders: this.stateOpts } : {}),
    });
    const run = new StateRun({ driver, mirrors, env: ctx.env, run: ctx.run ?? ctx.commit, log: (line) => ctx.log(line), ...(ctx.allowEmptyState === true ? { allowEmptyState: true } : {}) });
    return { run, project };
  }

  /** A summary with `mirror <name> behind at serial <n>` for each mirror that is behind. */
  private withBehind(summary: string): string {
    return [summary, ...(this.state?.warnings() ?? [])].join('; ');
  }

  private withRecord(record: Record<string, unknown>): Record<string, unknown> {
    const behind = this.state?.record() ?? [];
    return behind.length > 0 ? { ...record, mirrorsBehind: behind } : record;
  }
}

/**
 * Throws `deploy.state.conflict` when a `state` table sits beside `backend` or `localState`, and
 * checks the settings of the state driver, so a bad one fails before the run starts.
 */
function checkState(state: StateConfig, settings: Record<string, unknown>, rootCount: number): void {
  const clash = ['backend', 'localState'].filter((k) => settings[k] !== undefined);
  if (clash.length > 0) {
    throw new LaunchwrightError(
      'deploy.state.conflict',
      `the infra step sets state and ${clash.join(' and ')}: the state table names the store of every root. Remove ${clash.join(' and ')}.`,
      { context: { keys: clash } },
    );
  }
  stateDriverFor(state, { rootCount, projectRoot: '/' });
}

/** The project name of the state keys: `state.project`, else the name of `package.json` without its scope, else the folder name. */
export async function projectName(root: string, state: StateConfig): Promise<string> {
  if (state.project !== undefined) return state.project;
  const file = join(root, 'package.json');
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return basename(root);
    throw new LaunchwrightError('deploy.state.project', `cannot read ${file}`, { cause, context: { file } });
  }
  let name: unknown;
  try {
    name = (JSON.parse(text) as { name?: unknown }).name;
  } catch (cause) {
    throw new LaunchwrightError('deploy.state.project', `${file} is not JSON: fix it or set state.project`, { cause, context: { file } });
  }
  return typeof name === 'string' && name !== '' ? name.replace(/^@[^/]+\//, '') : basename(root);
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
