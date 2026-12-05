import { BaseDriver } from '@launchwrighthq/kernel';
import { type AwsOverrides, checkAws } from './aws.mts';
import { AWS_STORE_CAPABILITIES, type AwsStoreName, smConfig, ssmConfig } from './aws-stores-config.mts';
import { STORE_SPEC_VERSION, type SecretsDriver } from '../drivers/store/contract.mts';

/** An AWS store: it always has `set` and `list`. */
type AwsStore = Required<SecretsDriver>;

/** The part of `@launchwrighthq/secrets/aws` that this file loads. */
interface AwsStores {
  AwsSsmDriver: new (cfg: Record<string, unknown>, overrides: AwsOverrides) => AwsStore;
  AwsSecretsManagerDriver: new (cfg: Record<string, unknown>, overrides: AwsOverrides) => AwsStore;
}

/**
 * An `aws-ssm` or `aws-secrets-manager` store of the manager. It checks the config at once and
 * loads `@launchwrighthq/secrets/aws`, with the AWS SDK, on its first call. The specifier is not a
 * literal for TypeScript, so a program that imports the `.` export loads no AWS SDK types.
 */
export class DeferredAwsStoreDriver extends BaseDriver implements SecretsDriver {
  private loaded: Promise<AwsStore> | undefined;

  constructor(
    name: AwsStoreName,
    private readonly raw: Record<string, unknown>,
    private readonly overrides: AwsOverrides = {},
  ) {
    super(name, STORE_SPEC_VERSION, [...AWS_STORE_CAPABILITIES]);
    checkAws(name, (name === 'aws-ssm' ? ssmConfig : smConfig).parse(raw), overrides);
  }

  /** The store with its SDK client, built on the first call. */
  load(): Promise<AwsStore> {
    this.loaded ??= (import('./aws-stores.mts' as string) as Promise<AwsStores>).then((m) =>
      this.name === 'aws-ssm' ? new m.AwsSsmDriver(this.raw, this.overrides) : new m.AwsSecretsManagerDriver(this.raw, this.overrides),
    );
    return this.loaded;
  }

  async get(key: string): Promise<string | undefined> {
    return (await this.load()).get(key);
  }

  async set(key: string, value: string): Promise<void> {
    return (await this.load()).set(key, value);
  }

  async list(prefix: string): Promise<string[]> {
    return (await this.load()).list(prefix);
  }
}
