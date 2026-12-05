import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import {
  DescribeServicesCommand,
  type DescribeServicesCommandOutput,
  DescribeTasksCommand,
  type DescribeTasksCommandOutput,
  ECSClient,
  ListTasksCommand,
  type ListTasksCommandOutput,
} from '@aws-sdk/client-ecs';
import { BaseDriver, LaunchwrightError, messageOf, systemClock, z } from '@launchwrighthq/kernel';
import { awsCredentials, bothKeys, clientOptions, type SdkClient, sendAws } from '../../services/aws.mts';
import { composeService } from '../../services/compose.mts';
import { checkPlanTarget } from '../../services/rollout.mts';
import type { SshClient } from '../../services/ssh.mts';
import { CliTerraformRunner, refuseLocalState, type TerraformRunner } from '../../services/terraform.mts';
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
} from './contract.mts';
import { sameDigest } from '../../services/digest.mts';

/** The Terraform roots that ship with the module: `fargate`, `ec2`, `cluster` and their `modules`. */
export const TERRAFORM_SOURCE = join(dirname(new URL(import.meta.url).pathname), 'aws', 'terraform');

export const awsTargetConfig = awsCredentials
  .extend({
    terraformBinary: z.string().min(1).default('terraform'),
    target: z.string().min(1).default('aws'),
    project: z.string().regex(/^[a-z0-9][a-z0-9-]*$/).default('app'),
    /** `fargate`: ECS Fargate behind the shared ALB. `ec2`: one box, the app runs there through compose over SSH. */
    mode: z.enum(['fargate', 'ec2']).default('fargate'),
    /** The project root. The deploy service sets it. */
    root: z.string().min(1).default('.'),
    /** The folder that holds this target's copy of the Terraform roots, relative to `root`. Default `.lw/deploy/<target>`. */
    workDir: z.string().min(1).optional(),
    /** A project Terraform folder that replaces the module's roots. It holds `fargate/`, `ec2/` and `modules/`. */
    terraformSource: z.string().min(1).optional(),
    /** The S3 backend with a DynamoDB lock. `bucket` is required before the first plan. */
    state: z
      .object({
        bucket: z.string().min(3).optional(),
        key: z.string().min(1).optional(),
        lockTable: z.string().min(1).optional(),
        region: z.string().min(1).optional(),
      })
      .prefault({}),
    /** More Terraform variables, for example `desired_count` or `domain`. */
    vars: z.record(z.string(), z.unknown()).default({}),
    /** The ECS wait after apply: `attempts` reads of the service, `intervalMs` apart. */
    wait: z.object({ attempts: z.number().int().positive().default(60), intervalMs: z.number().int().nonnegative().default(10_000) }).prefault({}),
    /** ec2 mode: the SSH host of the box. Default: the `eip` output. A tailnet name works. */
    sshHost: z.string().min(1).optional(),
    services: z.record(z.string(), composeService).default({}),
  })
  .loose()
  .superRefine(bothKeys);
export type AwsTargetConfig = z.infer<typeof awsTargetConfig>;

export type EcsCommand = DescribeServicesCommand | ListTasksCommand | DescribeTasksCommand;
export type EcsOutput = DescribeServicesCommandOutput | ListTasksCommandOutput | DescribeTasksCommandOutput;
/** The part of the ECS client the target uses. Tests pass a stub. */
export type EcsLike = SdkClient<EcsCommand, EcsOutput>;

export interface AwsTargetOptions {
  terraform?: TerraformRunner;
  ecs?: EcsLike;
  ssh?: SshClient;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * AWS from the bundled Terraform: ECS Fargate with the shared ALB, or one EC2 box.
 * Terraform runs through `TerraformRunner`. State lives in S3 with a DynamoDB lock: plan() refuses
 * to run without `state.bucket`, and refuses a root that holds a local `terraform.tfstate`.
 *
 * Fargate pins the task image to `repo@digest`, so ECS cannot start another build. After apply the
 * target waits for the ECS deployment, then checks that every running task reports the built
 * digest. ec2 mode applies the infrastructure, then rolls the app on the box with compose over SSH.
 */
export class AwsTarget extends BaseDriver implements DeployTarget {
  readonly cfg: AwsTargetConfig;
  private readonly tf: TerraformRunner;
  private readonly ecsClient: EcsLike;
  private readonly opts: AwsTargetOptions;

  constructor(cfg: Record<string, unknown>, opts: AwsTargetOptions = {}) {
    const parsed = awsTargetConfig.parse(cfg);
    super('aws', TARGET_SPEC_VERSION, parsed.mode === 'ec2' ? ['rolling', 'digest', 'rollback'] : ['rollback']);
    this.cfg = parsed;
    this.opts = opts;
    const env: Record<string, string> = { AWS_REGION: parsed.region };
    if (parsed.accessKeyId && parsed.secretAccessKey) {
      env.AWS_ACCESS_KEY_ID = parsed.accessKeyId;
      env.AWS_SECRET_ACCESS_KEY = parsed.secretAccessKey;
      if (parsed.sessionToken) env.AWS_SESSION_TOKEN = parsed.sessionToken;
    }
    this.tf = opts.terraform ?? new CliTerraformRunner({ binary: parsed.terraformBinary, env });
    this.ecsClient = opts.ecs ?? (new ECSClient(clientOptions(parsed)) as unknown as EcsLike);
  }

  /** The folder Terraform runs in for this target's mode. */
  get dir(): string {
    const work = this.cfg.workDir ?? join('.lw', 'deploy', this.cfg.target);
    return join(isAbsolute(work) ? work : resolve(this.cfg.root, work), this.cfg.mode);
  }

  private source(): string {
    if (!this.cfg.terraformSource) return TERRAFORM_SOURCE;
    return isAbsolute(this.cfg.terraformSource) ? this.cfg.terraformSource : resolve(this.cfg.root, this.cfg.terraformSource);
  }

  /** The `-backend-config` values: S3 with a DynamoDB lock and encryption. */
  backend(): Record<string, string> {
    const bucket = this.cfg.state.bucket;
    if (!bucket) {
      throw new LaunchwrightError('deploy.aws.state', `${this.cfg.target}: state.bucket is not set. The aws target keeps Terraform state in S3 with a DynamoDB lock, never in a local file.`, {
        context: { target: this.cfg.target, key: 'state.bucket' },
      });
    }
    return {
      bucket,
      key: this.cfg.state.key ?? `${this.cfg.target}/${this.cfg.mode}/terraform.tfstate`,
      region: this.cfg.state.region ?? this.cfg.region,
      dynamodb_table: this.cfg.state.lockTable ?? `${this.cfg.project}-tflock`,
      encrypt: 'true',
    };
  }

  /** Copies the Terraform roots into the work folder, after the local state check of both folders. */
  private async prepareDir(): Promise<string> {
    const backend = this.backend();
    const src = this.source();
    const root = dirname(this.dir);
    refuseLocalState(join(src, this.cfg.mode));
    refuseLocalState(this.dir);
    await cp(src, root, { recursive: true, force: true, filter: (p) => !/(^|\/)(\.terraform|terraform\.tfstate[^/]*)$/.test(p) });
    await this.tf.init(this.dir, backend);
    return this.dir;
  }

  private vars(release: Release): Record<string, unknown> {
    const base = { app_name: this.cfg.project, aws_region: this.cfg.region, ...this.cfg.vars };
    if (this.cfg.mode === 'ec2') return base;
    return { ...base, image: pinnedImage(release), app_secrets: release.env ?? {} };
  }

  async plan(release: Release): Promise<Plan> {
    checkRelease(release);
    const dir = await this.prepareDir();
    const tmp = await mkdtemp(join(tmpdir(), 'lw-tfplan-'));
    const planFile = join(tmp, 'lw.tfplan');
    let result;
    try {
      result = await this.tf.plan(dir, this.vars(release), planFile);
    } catch (err) {
      await rm(tmp, { recursive: true, force: true });
      throw err;
    }
    const notes = [`terraform ${this.cfg.mode}: ${result.summary}`];
    const detail = { dir, planFile, planDir: tmp, changes: result.changes };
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
    const current = await this.status().catch((err: unknown) => {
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
    const d = plan.detail as { dir: string; planFile: string; planDir: string; changes: boolean } | undefined;
    if (!d?.planFile) throw new LaunchwrightError('deploy.plan.stale', `${this.cfg.target}: the plan has no Terraform plan file. Run plan again.`, { context: { target: this.cfg.target } });
    const stopped = (code: string, reason: string, outcome: 'failed' | 'skipped' = 'failed'): ApplyResult => ({
      target: this.cfg.target,
      release: plan.release.id,
      status: 'stopped',
      code,
      reason,
      nodes: plan.nodes.map((n) => ({ node: n.node, outcome })),
    });
    if (plan.nodes.every((n) => n.action === 'keep')) {
      await rm(d.planDir, { recursive: true, force: true });
      return { target: this.cfg.target, release: plan.release.id, status: 'applied', nodes: plan.nodes.map((n) => ({ node: n.node, outcome: 'unchanged' })) };
    }
    try {
      if (d.changes) {
        try {
          await this.tf.apply(d.dir, d.planFile);
          hooks.onEvent?.({ node: null, step: 'terraform', ok: true });
        } catch (err) {
          const msg = messageOf(err);
          hooks.onEvent?.({ node: null, step: 'terraform', ok: false, detail: msg });
          return stopped('deploy.rollout.terraform', msg);
        }
      }
    } finally {
      await rm(d.planDir, { recursive: true, force: true });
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

  async status(): Promise<NodeStatus[]> {
    if (this.cfg.mode === 'ec2') return (await this.box()).status();
    const { cluster, service } = await this.ecsNames();
    return this.tasks(cluster, service);
  }

  async rollback(to: Release, hooks: ApplyHooks = {}): Promise<ApplyResult> {
    return this.apply(await this.plan(to), hooks);
  }
}
