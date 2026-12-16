import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DescribeServicesCommand,
  type DescribeServicesCommandOutput,
  DescribeTasksCommand,
  type DescribeTasksCommandOutput,
  ECSClient,
  ListTasksCommand,
  type ListTasksCommandOutput,
} from '@aws-sdk/client-ecs';
import { BaseDriver, LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';
import { clientOptions, type SdkClient, sendAws } from '../../services/aws.mts';
import { checkPlanTarget } from '../../services/rollout.mts';
import type { SshClient } from '../../services/ssh.mts';
import { CliTerraformRunner, type TerraformRunner } from '../../services/terraform.mts';
import { type AwsTargetConfig, awsTargetConfig, checkEc2Ssh, ec2WebIngress, namesStateDriver } from '../../services/aws-target-config.mts';
import { awsStateDriver, awsStateRef, awsTerraformEnv, awsWorkDir, copyAwsRoots } from '../../services/aws-target-state.mts';
import { stateSealOf } from '../../services/state-mirrors.mts';
import { type MirrorBuilders, StateRun, type StateRunOptions, stateMirrors } from '../../services/state-run.mts';
import type { StateDriverOptions } from '../../services/tfstate-settings.mts';
import type { StateRef } from '../tfstate/contract.mts';
import { ComposeSshTarget } from './compose-ssh.mts';
import {
  type ApplyHooks,
  type ApplyResult,
  checkRelease,
  type ContainerStatus,
  type DeployTarget,
  type NodeStatus,
  pinnedImage,
  type Plan,
  type Release,
  TARGET_SPEC_VERSION,
  type TargetPlanOptions,
  type TargetRollbackOptions,
  type TargetStatusOptions,
} from './contract.mts';
import { sameDigest } from '../../services/digest.mts';

export type EcsCommand = DescribeServicesCommand | ListTasksCommand | DescribeTasksCommand;
export type EcsOutput = DescribeServicesCommandOutput | ListTasksCommandOutput | DescribeTasksCommandOutput;
/** The part of the ECS client the target uses. Tests pass a stub. */
export type EcsLike = SdkClient<EcsCommand, EcsOutput>;

/**
 * The state flow of one plan, which the apply continues. `secret` is true when the store has
 * secret backend settings: the plan deletes them from the work folder, so the apply inits again.
 */
type PlanState = { run: StateRun; ref: StateRef; secret: boolean };

/** The `detail` of an aws plan: the Terraform folder, the plan bytes and whether it changes anything. */
type PlanDetail = {
  dir: string;
  plan: Uint8Array;
  changes: boolean;
  state?: PlanState;
};

/** Runs `use` with a plan file path in a new private temp folder, and removes the folder after it. */
async function inPlanFolder<T>(use: (planFile: string) => Promise<T>): Promise<T> {
  const tmp = await mkdtemp(join(tmpdir(), 'lw-tfplan-'));
  try {
    return await use(join(tmp, 'lw.tfplan'));
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

export interface AwsTargetOptions {
  terraform?: TerraformRunner;
  ecs?: EcsLike;
  ssh?: SshClient;
  sleep?: (ms: number) => Promise<void>;
  /** The mirror builders and the HCP API fetch of the state driver. Tests pass fakes. */
  state?: MirrorBuilders & Pick<StateDriverOptions, 'request'>;
}

/**
 * AWS from the bundled Terraform: ECS Fargate with the shared ALB, or one EC2 box.
 * Terraform runs through `TerraformRunner`. With no `state.driver`, state lives in S3 with a
 * DynamoDB lock: plan() refuses to run without `state.bucket`. With `state.driver`, the state
 * driver gives the backend, and the plan and the apply copy each state version to the mirrors.
 * plan() refuses a root that holds a local `terraform.tfstate`.
 *
 * Fargate pins the task image to `repo@digest`, so ECS cannot start another build. After apply the
 * target waits for the ECS deployment, then checks that every running task reports the built
 * digest. ec2 mode applies the infrastructure, then rolls the app on the box with compose over SSH.
 * It throws `deploy.aws.ssh` before Terraform runs when the rollout would have no SSH access.
 */
export class AwsTarget extends BaseDriver implements DeployTarget {
  readonly cfg: AwsTargetConfig;
  /** The runner of the last plan: its env holds the keys of the state driver, such as an HCP token. */
  private tf: TerraformRunner;
  private readonly tfEnv: Record<string, string>;
  private readonly ecsClient: EcsLike;
  private readonly opts: AwsTargetOptions;

  constructor(cfg: Record<string, unknown>, opts: AwsTargetOptions = {}) {
    const parsed = awsTargetConfig.parse(cfg);
    super('aws', TARGET_SPEC_VERSION, parsed.mode === 'ec2' ? ['rolling', 'digest', 'rollback'] : ['rollback']);
    this.cfg = parsed;
    this.opts = opts;
    const env = awsTerraformEnv(parsed);
    this.tfEnv = env;
    this.tf = opts.terraform ?? new CliTerraformRunner({ binary: parsed.terraformBinary, env, timeoutMs: parsed.terraformTimeoutMs });
    this.ecsClient = opts.ecs ?? (new ECSClient(clientOptions(parsed)) as unknown as EcsLike);
  }

  /** The folder Terraform runs in for this target's mode. */
  get dir(): string {
    return awsWorkDir(this.cfg);
  }

  /**
   * The state flow of one plan. The environment of the state key is the target name, and the root
   * is the mode. A missing store key or seal key throws here, before Terraform runs.
   */
  private openState(opts: TargetPlanOptions, release: Release, log: (line: string) => void): PlanState {
    const state = this.cfg.state;
    const env = opts.env ?? {};
    const ref = awsStateRef(this.cfg);
    const mirrors = stateMirrors(state.mirrors, {
      env,
      project: ref.project,
      environment: this.cfg.target,
      keep: state.keep,
      ...stateSealOf(state),
      ...(this.opts.state ? { builders: this.opts.state } : {}),
    });
    const { run, secret } = this.stateRun({ mirrors, env, run: release.id, log, ...(opts.allowEmptyState === true ? { allowEmptyState: true } : {}) });
    return { run, ref, secret };
  }

  /** A state run on the primary store of the target. The Terraform child gets the keys of the driver, such as an HCP token. */
  private stateRun(opts: Omit<StateRunOptions, 'driver' | 'legacy'>): { run: StateRun; secret: boolean } {
    const driver = awsStateDriver(this.cfg, this.opts.state?.request);
    const secret = Object.keys(driver.secretSettings(opts.env)).length > 0;
    const run = new StateRun({ ...opts, driver, legacy: !namesStateDriver(this.cfg.state) });
    if (!this.opts.terraform) {
      this.tf = new CliTerraformRunner({ binary: this.cfg.terraformBinary, env: { ...run.childEnv(), ...this.tfEnv }, timeoutMs: this.cfg.terraformTimeoutMs });
    }
    return { run, secret };
  }

  /**
   * Runs `read`, which calls `terraform output`, outside a plan and an apply. With `state.driver`,
   * the read inits the work folder first: a plan deletes the backend cache of a store with secret
   * settings, and Terraform refuses `output` without it. A table without `driver` reads as it is.
   */
  private async withState<T>(env: Readonly<Record<string, string>>, read: () => Promise<T>): Promise<T> {
    if (!namesStateDriver(this.cfg.state)) return read();
    const { run } = this.stateRun({ mirrors: [], env, run: 'status', log: () => undefined });
    try {
      await run.init(this.tf, this.dir, awsStateRef(this.cfg));
      return await read();
    } finally {
      await run.finish();
    }
  }

  /** Copies the Terraform roots into the work folder, after the local state check of both folders, then inits the state. */
  private async prepareDir(state: PlanState): Promise<string> {
    const dir = await copyAwsRoots(this.cfg);
    await state.run.init(this.tf, dir, state.ref);
    await state.run.afterInit(this.tf, dir, state.ref);
    return dir;
  }

  private vars(release: Release): Record<string, unknown> {
    const base = { app_name: this.cfg.project, aws_region: this.cfg.region, ...this.cfg.vars };
    if (this.cfg.mode === 'ec2') return { ...base, ...ec2WebIngress(this.cfg) };
    return { ...base, image: pinnedImage(release), app_secrets: release.env ?? {} };
  }

  /**
   * The Terraform plan file holds the input values, such as `app_secrets` and the database
   * password. It stays on disk only while Terraform writes it: the plan keeps its bytes in memory.
   */
  async plan(release: Release, opts: TargetPlanOptions = {}): Promise<Plan> {
    checkRelease(release);
    checkEc2Ssh(this.cfg);
    const stateNotes: string[] = [];
    const state = this.openState(opts, release, (line) => stateNotes.push(line));
    // Terraform copies the secret backend settings into the work folder. They go after each plan,
    // also a failed one and one that no apply follows, and the apply inits again.
    try {
      return await this.planState(release, state, stateNotes);
    } finally {
      await state.run.finish();
    }
  }

  private async planState(release: Release, state: PlanState, stateNotes: string[]): Promise<Plan> {
    const vars = this.vars(release);
    const dir = await this.prepareDir(state);
    const { result, bytes } = await inPlanFolder(async (planFile) => {
      const planned = await this.tf.plan(dir, vars, planFile);
      return { result: planned, bytes: await readFile(planFile) };
    });
    const notes = [`terraform ${this.cfg.mode}: ${result.summary}`, ...stateNotes];
    const detail: PlanDetail = { dir, plan: bytes, changes: result.changes, state };
    if (this.cfg.mode === 'ec2') {
      const box = await this.box().catch((err: unknown) => {
        if (err instanceof LaunchwrightError && err.code === 'deploy.aws.host') return null;
        throw err;
      });
      const inner = box ? await box.plan(release) : null;
      if (!inner) notes.push('the box has no address yet: the app rolls out after terraform apply');
      const nodes: Plan['nodes'] = [{ node: 'terraform', action: result.changes ? 'update' : 'keep', from: null, to: release.digest }, ...(inner?.nodes ?? [])];
      return { target: this.cfg.target, driver: this.name, release, nodes, notes: [...notes, ...(inner?.notes ?? [])], detail };
    }
    const current = await this.readStatus().catch((err: unknown) => {
      if (err instanceof LaunchwrightError) return [] as NodeStatus[];
      throw err;
    });
    const digests = new Set(current.map((n) => n.digest));
    const from = digests.size === 1 ? ([...digests][0] ?? null) : null;
    const action = result.changes || !sameDigest(from, release.digest) ? 'update' : 'keep';
    return { target: this.cfg.target, driver: this.name, release, nodes: [{ node: `ecs:${this.cfg.project}`, action, from, to: release.digest }], notes, detail };
  }

  async apply(plan: Plan, hooks: ApplyHooks = {}): Promise<ApplyResult> {
    checkPlanTarget(plan, this.cfg.target, this.name);
    checkRelease(plan.release);
    checkEc2Ssh(this.cfg);
    const d = plan.detail as PlanDetail | undefined;
    if (!(d?.plan instanceof Uint8Array)) throw new LaunchwrightError('deploy.plan.stale', `${this.cfg.target}: the plan has no Terraform plan. Run plan again.`, { context: { target: this.cfg.target } });
    try {
      const result = await this.applyDetail(plan, d, hooks);
      const behind = d.state?.run.record() ?? [];
      return behind.length > 0 ? { ...result, mirrorsBehind: behind } : result;
    } finally {
      await d.state?.run.finish();
    }
  }

  /** Writes the new state to the mirrors. A failed optional mirror warns. A failed required mirror stops the rollout. */
  private async mirrorState(d: PlanDetail, hooks: ApplyHooks): Promise<{ code: string; reason: string } | null> {
    if (d.state === undefined) return null;
    try {
      await d.state.run.afterApply(this.tf, d.dir, d.state.ref);
    } catch (err) {
      if (!(err instanceof LaunchwrightError) || err.code !== 'deploy.state.mirror') throw err;
      hooks.onEvent?.({ node: null, step: 'terraform', ok: false, detail: err.message });
      return { code: err.code, reason: err.message };
    }
    for (const line of d.state.run.warnings()) hooks.onEvent?.({ node: null, step: 'terraform', ok: false, detail: line });
    return null;
  }

  private async applyDetail(plan: Plan, d: PlanDetail, hooks: ApplyHooks): Promise<ApplyResult> {
    const stopped = (code: string, reason: string, outcome: 'failed' | 'skipped' = 'failed'): ApplyResult => ({
      target: this.cfg.target,
      release: plan.release.id,
      status: 'stopped',
      code,
      reason,
      nodes: plan.nodes.map((n) => ({ node: n.node, outcome })),
    });
    if (plan.nodes.every((n) => n.action === 'keep')) {
      return { target: this.cfg.target, release: plan.release.id, status: 'applied', nodes: plan.nodes.map((n) => ({ node: n.node, outcome: 'unchanged' })) };
    }
    if (d.state?.secret === true) await d.state.run.init(this.tf, d.dir, d.state.ref);
    if (d.changes) {
      try {
        await inPlanFolder(async (planFile) => {
          await writeFile(planFile, d.plan, { mode: 0o600 });
          await this.tf.apply(d.dir, planFile);
        });
        hooks.onEvent?.({ node: null, step: 'terraform', ok: true });
      } catch (err) {
        const msg = messageOf(err);
        hooks.onEvent?.({ node: null, step: 'terraform', ok: false, detail: msg });
        return stopped('deploy.rollout.terraform', msg);
      }
      const mirror = await this.mirrorState(d, hooks);
      if (mirror !== null) return stopped(mirror.code, mirror.reason);
    }
    if (this.cfg.mode === 'ec2') {
      const box = await this.box();
      const inner = await box.apply(await box.plan(plan.release), hooks);
      return { ...inner, target: this.cfg.target, nodes: [{ node: 'terraform', outcome: d.changes ? 'updated' : 'unchanged' }, ...inner.nodes] };
    }
    return this.waitForEcs(plan, hooks);
  }

  private async ecsNames(): Promise<{ cluster: string; service: string }> {
    const out = await this.tf.output(this.dir);
    const cluster = out.ecs_cluster;
    const service = out.ecs_service;
    if (typeof cluster !== 'string' || typeof service !== 'string') {
      throw new LaunchwrightError('deploy.aws.output', `${this.cfg.target}: terraform output has no ecs_cluster or ecs_service. Apply the fargate root first.`, { context: { target: this.cfg.target } });
    }
    return { cluster, service };
  }

  private async waitForEcs(plan: Plan, hooks: ApplyHooks): Promise<ApplyResult> {
    const { cluster, service } = await this.ecsNames();
    const sleep = this.opts.sleep ?? ((ms: number) => systemClock.sleep(ms));
    const node = plan.nodes[0]?.node ?? `ecs:${this.cfg.project}`;
    const result = (status: ApplyResult['status'], outcome: 'updated' | 'failed', stop?: { code: string; reason: string }): ApplyResult => ({
      target: this.cfg.target,
      release: plan.release.id,
      status,
      nodes: [{ node, outcome }],
      ...(stop ?? {}),
    });
    for (let i = 0; i < this.cfg.wait.attempts; i += 1) {
      if (i > 0) await sleep(this.cfg.wait.intervalMs);
      const out = (await sendAws(this.ecsClient, 'target', 'ECS', new DescribeServicesCommand({ cluster, services: [service] }))) as DescribeServicesCommandOutput;
      const svc = out.services?.[0];
      const primary = svc?.deployments?.find((x) => x.status === 'PRIMARY');
      if (primary?.rolloutState === 'FAILED') {
        hooks.onEvent?.({ node, step: 'health', ok: false, detail: primary.rolloutStateReason ?? 'FAILED' });
        return result('stopped', 'failed', { code: 'deploy.rollout.unhealthy', reason: `ECS rollout failed: ${primary.rolloutStateReason ?? 'no reason given'}` });
      }
      const steady = svc && svc.deployments?.length === 1 && primary?.rolloutState === 'COMPLETED' && svc.runningCount === svc.desiredCount;
      if (!steady) continue;
      hooks.onEvent?.({ node, step: 'health', ok: true });
      const tasks = await this.tasks(cluster, service);
      const wrong = tasks.filter((t) => !sameDigest(t.digest, plan.release.digest));
      if (wrong.length > 0 || tasks.length === 0) {
        const reason = tasks.length === 0 ? 'no task runs' : `${wrong.length} of ${tasks.length} tasks run another digest than ${plan.release.digest}`;
        hooks.onEvent?.({ node, step: 'verify', ok: false, detail: reason });
        return result('stopped', 'failed', { code: 'deploy.rollout.digest', reason });
      }
      hooks.onEvent?.({ node, step: 'verify', ok: true, detail: plan.release.digest });
      return result('applied', 'updated');
    }
    return result('stopped', 'failed', { code: 'deploy.rollout.unhealthy', reason: `the ECS service did not settle after ${this.cfg.wait.attempts} reads` });
  }

  private async tasks(cluster: string, service: string): Promise<NodeStatus[]> {
    const list = (await sendAws(this.ecsClient, 'target', 'ECS', new ListTasksCommand({ cluster, serviceName: service, desiredStatus: 'RUNNING' }))) as ListTasksCommandOutput;
    const arns = list.taskArns ?? [];
    if (arns.length === 0) return [];
    const out = (await sendAws(this.ecsClient, 'target', 'ECS', new DescribeTasksCommand({ cluster, tasks: arns }))) as DescribeTasksCommandOutput;
    return (out.tasks ?? []).map((t) => {
      const containers: ContainerStatus[] = (t.containers ?? []).map((c) => ({
        service: c.name ?? 'app',
        state: (c.lastStatus ?? 'UNKNOWN').toLowerCase(),
        health: c.healthStatus ? c.healthStatus.toLowerCase() : null,
        digest: c.imageDigest ?? null,
      }));
      const digests = new Set(containers.map((c) => c.digest));
      return {
        node: `task/${(t.taskArn ?? '').split('/').at(-1)}`,
        release: t.taskDefinitionArn?.split('/').at(-1) ?? null,
        digest: digests.size === 1 ? ([...digests][0] ?? null) : null,
        healthy: t.lastStatus === 'RUNNING' && containers.every((c) => c.health === null || c.health === 'healthy' || c.health === 'unknown'),
        containers,
      };
    });
  }

  /** ec2 mode: the compose target on the box. Throws `deploy.aws.host` when the box has no address yet. */
  private async box(): Promise<ComposeSshTarget> {
    let host = this.cfg.sshHost;
    if (!host) {
      const out = await this.tf.output(this.dir).catch((err: unknown) => {
        if (err instanceof LaunchwrightError) return {} as Record<string, unknown>;
        throw err;
      });
      host = typeof out.eip === 'string' && out.eip ? out.eip : undefined;
    }
    if (!host) throw new LaunchwrightError('deploy.aws.host', `${this.cfg.target}: the ec2 box has no address. Set sshHost or apply the ec2 root.`, { context: { target: this.cfg.target } });
    return new ComposeSshTarget(
      { ...this.cfg, target: this.cfg.target, project: this.cfg.project, nodes: [{ name: 'ec2', host }] },
      { ...(this.opts.ssh ? { ssh: this.opts.ssh } : {}), ...(this.opts.sleep ? { sleep: this.opts.sleep } : {}) },
    );
  }

  /** What the nodes run. With `state.driver`, `opts.env` gives the store keys of the init before `terraform output`. */
  async status(opts: TargetStatusOptions = {}): Promise<NodeStatus[]> {
    return this.withState(opts.env ?? {}, () => this.readStatus());
  }

  private async readStatus(): Promise<NodeStatus[]> {
    if (this.cfg.mode === 'ec2') return (await this.box()).status();
    const { cluster, service } = await this.ecsNames();
    return this.tasks(cluster, service);
  }

  async rollback(to: Release, hooks: ApplyHooks = {}, opts: TargetRollbackOptions = {}): Promise<ApplyResult> {
    return this.apply(await this.plan(to, opts), hooks);
  }
}
