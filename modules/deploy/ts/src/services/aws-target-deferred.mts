import { BaseDriver } from '@launchwrighthq/kernel';
import { awsTargetConfig } from './aws-target-config.mts';
import { type ApplyHooks, type ApplyResult, type DeployTarget, type NodeStatus, type Plan, type Release, TARGET_SPEC_VERSION } from '../drivers/target/contract.mts';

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

  constructor(private readonly raw: Record<string, unknown>) {
    const parsed = awsTargetConfig.parse(raw);
    super('aws', TARGET_SPEC_VERSION, parsed.mode === 'ec2' ? ['rolling', 'digest', 'rollback'] : ['rollback']);
  }

  /** The target with its SDK client, built on the first call. */
  load(): Promise<DeployTarget> {
    this.loaded ??= (import('./aws-drivers.mts' as string) as Promise<AwsModule>).then((m) => new m.AwsTarget(this.raw));
    return this.loaded;
  }

  async plan(release: Release): Promise<Plan> {
    return (await this.load()).plan(release);
  }

  async apply(plan: Plan, hooks?: ApplyHooks): Promise<ApplyResult> {
    return (await this.load()).apply(plan, hooks);
  }

  async status(): Promise<NodeStatus[]> {
    return (await this.load()).status();
  }

  async rollback(to: Release, hooks?: ApplyHooks): Promise<ApplyResult> {
    return (await this.load()).rollback(to, hooks);
  }
}
