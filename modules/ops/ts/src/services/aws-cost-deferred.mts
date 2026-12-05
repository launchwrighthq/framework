import { BaseDriver } from '@launchwrighthq/kernel';
import { awsCostSourceConfig } from './aws-config.mts';
import type { Period } from './period.mts';
import { COST_SPEC_VERSION, type CostLine, type CostSource } from '../drivers/cost/contract.mts';

/** The part of `@launchwrighthq/ops/aws` that this file loads. */
interface AwsModule {
  AwsCostSource: new (cfg: Record<string, unknown>) => CostSource;
}

/**
 * The `aws` cost source of the manager. It checks the config at once and loads
 * `@launchwrighthq/ops/aws`, with the AWS SDK, on its first read. The specifier is not a literal
 * for TypeScript, so a program that imports the `.` export loads no AWS SDK types.
 */
export class DeferredAwsCostSource extends BaseDriver implements CostSource {
  private loaded: Promise<CostSource> | undefined;

  constructor(private readonly raw: Record<string, unknown>) {
    super('aws', COST_SPEC_VERSION, []);
    awsCostSourceConfig.parse(raw);
  }

  async lines(period: Period): Promise<CostLine[]> {
    this.loaded ??= (import('./aws-drivers.mts' as string) as Promise<AwsModule>).then((m) => new m.AwsCostSource(this.raw));
    return (await this.loaded).lines(period);
  }
}
