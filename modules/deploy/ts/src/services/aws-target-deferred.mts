import { BaseDriver } from '@launchwrighthq/kernel';
import { type AwsTargetConfig, awsTargetConfig } from './aws-target-config.mts';
import { type ApplyHooks, type ApplyResult, type DeployTarget, type NodeStatus, type Plan, type Release, TARGET_SPEC_VERSION, type TargetPlanOptions, type TargetRollbackOptions, type TargetStatusOptions } from '../drivers/target/contract.mts';

/** The part of `@launchwrighthq/deploy/aws` that this file loads. */
interface AwsModule {
  AwsTarget: new (cfg: Record<string, unknown>) => DeployTarget;
}

/**
 * The `aws` target of the manager. It checks the config at once and loads
 * `@launchwrighthq/deploy/aws`, with the AWS SDK, on its first call. The specifier is not a
 * literal for TypeScript, so a program that imports the `.` export loads no AWS SDK types.
 */
export class DeferredAwsTarget extends BaseDriver implements DeployTarget {
  private loaded: Promise<DeployTarget> | undefined;
  /** The parsed settings. `lw deploy state` reads the state table and the Terraform folder here. */
  readonly config: AwsTargetConfig;

  constructor(private readonly raw: Record<string, unknown>) {
    const parsed = awsTargetConfig.parse(raw);
    super('aws', TARGET_SPEC_VERSION, parsed.mode === 'ec2' ? ['rolling', 'digest', 'rollback'] : ['rollback']);
    this.config = parsed;
  }

  /** The target with its SDK client, built on the first call. */
  load(): Promise<DeployTarget> {
    this.loaded ??= (import('./aws-drivers.mts' as string) as Promise<AwsModule>).then((m) => new m.AwsTarget(this.raw));
    return this.loaded;
  }

  async plan(release: Release, opts?: TargetPlanOptions): Promise<Plan> {
    return (await this.load()).plan(release, opts);
  }

  async apply(plan: Plan, hooks?: ApplyHooks): Promise<ApplyResult> {
    return (await this.load()).apply(plan, hooks);
  }

  async status(opts?: TargetStatusOptions): Promise<NodeStatus[]> {
    return (await this.load()).status(opts);
  }

  async rollback(to: Release, hooks?: ApplyHooks, opts?: TargetRollbackOptions): Promise<ApplyResult> {
    return (await this.load()).rollback(to, hooks, opts);
  }
}
