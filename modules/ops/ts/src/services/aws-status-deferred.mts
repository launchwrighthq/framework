import { BaseDriver } from '@launchwrighthq/kernel';
import { awsStatusConfig } from './aws-config.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from '../drivers/status/contract.mts';

/** The part of `@launchwrighthq/ops/aws` that this file loads. */
interface AwsModule {
  AwsStatusProbe: new (cfg: Record<string, unknown>) => StatusProbe;
}

/**
 * The `aws` probe of the manager. It checks the config at once and loads `@launchwrighthq/ops/aws`,
 * with the AWS SDK, on its first probe. The specifier is not a literal for TypeScript, so a
 * program that imports the `.` export loads no AWS SDK types.
 */
export class DeferredAwsStatusProbe extends BaseDriver implements StatusProbe {
  private loaded: Promise<StatusProbe> | undefined;

  constructor(private readonly raw: Record<string, unknown>) {
    const parsed = awsStatusConfig.parse(raw);
    super('aws', STATUS_SPEC_VERSION, parsed.monthlyBudget === undefined ? ['auth'] : ['auth', 'quota']);
  }

  async probe(): Promise<StatusReading> {
    this.loaded ??= (import('./aws-drivers.mts' as string) as Promise<AwsModule>).then((m) => new m.AwsStatusProbe(this.raw));
    return (await this.loaded).probe();
  }
}
