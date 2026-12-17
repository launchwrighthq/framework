import type { Driver } from '@launchwrighthq/kernel';

/** The version of the deploy step interface. A breaking change bumps it. */
export const STEP_SPEC_VERSION = '1';

/**
 * The state of a step in a run line and in the run record. `queued` and `running` appear only in
 * a live record: a finished record holds the other states.
 */
export type StepState = 'queued' | 'running' | 'unchanged' | 'planned' | 'changed' | 'failed' | 'skipped';

/** What a step gives later steps: free JSON values, such as image digests or Terraform outputs. */
export type StepOutputs = Record<string, unknown>;

/** A step that ran before this one in the same run. */
export interface EarlierStep {
  name: string;
  kind: string;
  state: StepState;
  /** The outputs of its apply, else of its plan. */
  outputs: StepOutputs;
  /** The output names that only its apply gives, when the run did not apply it. A later plan that reads one waits. */
  pending?: readonly string[];
  /** The output keys whose values are secret. A host script refuses to read one into its env or args. */
  secretOutputs?: readonly string[];
}

/**
 * What a step gives the deploy service to reach a target in a run: the earlier steps, whose
 * outputs give the nodes of a target with `nodesFrom`. A target without `nodesFrom` needs none.
 */
export interface TargetScope {
  earlier?: readonly EarlierStep[];
  /** The run env. A target that keeps Terraform state reads its store keys and seal key here. */
  env?: Readonly<Record<string, string>>;
  /** `--allow-empty-state`: a target plan passes the empty-primary guard of its state. */
  allowEmptyState?: boolean;
}

/** The release that a rollback run returns to: a run id of the log, and its release id per target. */
export interface RollbackTo {
  run: string;
  releases: Record<string, string>;
  /** The release step record of that run: per target, the commit and the image and digest of each app. */
  inputs?: Record<string, RecordedRelease>;
}

/** What a release step records per target, so a checkout without the release log can return to it. */
export interface RecordedRelease {
  id: string;
  commit: string;
  apps: Record<string, { image: string; digest: string }>;
}

/** What a step reads during a run. One context per step. */
export interface RunContext {
  /** The environment name of `deploy/environments.toml`. */
  environment: string;
  /** The full sha of the deploy commit. */
  commit: string;
  /** True with `--apply` and `--rollback`. */
  apply: boolean;
  /** True in a CI job (`CI=true`). */
  ci: boolean;
  /** The project root. */
  root: string;
  /** The run key set: every value a step and its child processes get. */
  env: Readonly<Record<string, string>>;
  /**
   * The targets of this step, in release order: the `targets` of its entry, else every target of
   * the environment. A rollback run gives them last first.
   */
  targets: readonly string[];
  /** The steps that ran before this one, in order. */
  earlier: readonly EarlierStep[];
  /** Set in a rollback run only. */
  rollback?: RollbackTo;
  /** The run id, such as a mirror copy of a Terraform state records. */
  run?: string;
  /** `--allow-empty-state`: a plan passes the empty-primary guard of a Terraform state. */
  allowEmptyState?: boolean;
  /**
   * Prints one line of step output. The run masks every operator value in it. A line
   * `lw-progress <text>` becomes a milestone, as with `progress`, and does not print as it is.
   */
  log(line: string): void;
  /**
   * Reports where the step is: one short line that the run prints as `  > <text>`, keeps in the
   * step log and stores as the latest milestone of the step. Each line of `text` is one milestone.
   */
  progress(text: string): void;
  /**
   * Adds secret values, such as a secret script output, that the run masks from now on in every
   * log line, step summary, error text and the run record. A step calls it as soon as it reads one.
   */
  addSecrets?(values: readonly string[]): void;
}

export interface StepPlan {
  /** `unchanged`: the run skips apply. `planned`: apply runs with `--apply`. */
  state: 'unchanged' | 'planned';
  /** One short line for the step line, for example `build web, reuse api`. */
  summary?: string;
  /** Outputs that later plans can read before any apply, for example a reused image digest. */
  outputs?: StepOutputs;
  /** Fields that the run record adds to the entry of the step. */
  record?: Record<string, unknown>;
  /** Output names that only the apply gives, such as script outputs. A later plan that reads one waits for it. */
  pending?: string[];
  /** The output keys of `outputs` and `pending` whose values are secret. */
  secretOutputs?: string[];
}

export interface StepResult {
  state: 'unchanged' | 'changed';
  summary?: string;
  /** Outputs for later steps. They replace the outputs of the plan. */
  outputs?: StepOutputs;
  /** Fields that the run record adds to the entry of the step. */
  record?: Record<string, unknown>;
  /** The release id per target that this step applied, for the run record and a later rollback. */
  releases?: Record<string, string>;
  /** The output keys of `outputs` whose values are secret. Absent: those of the plan. */
  secretOutputs?: string[];
}

/**
 * One step kind of a deploy pipeline. The factory gets the settings of the step entry, without
 * `kind` and `name`. A step must be idempotent: a plan after an apply says `unchanged`.
 */
export interface DeployStep extends Driver {
  /** The plain name of the step in its start and end lines. Absent: the step name. */
  readonly title?: string;
  /** The env keys the step needs. The run refuses to start when one is missing. */
  requires(): string[];
  plan(ctx: RunContext): Promise<StepPlan>;
  apply(plan: StepPlan, ctx: RunContext): Promise<StepResult>;
  /**
   * Runs once after the last step of the run, also after a failure, for each step whose plan ran.
   * A step lets go here of what it holds for the run, such as a tailnet join or a temp folder.
   */
  finish?(ctx: RunContext): Promise<void>;
}

/** The outputs of the last earlier step of `kind`, or undefined. */
export function outputsOf(ctx: Pick<RunContext, 'earlier'>, kind: string): StepOutputs | undefined {
  return ctx.earlier.findLast((s) => s.kind === kind)?.outputs;
}
