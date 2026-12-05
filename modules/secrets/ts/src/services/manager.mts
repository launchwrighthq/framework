import { CLOCK, type DriverFactory, Manager, systemClock } from '@launchwrighthq/kernel';
import { AwsSecretsManagerDriver } from '../drivers/store/aws-secrets-manager.mts';
import { AwsSsmDriver } from '../drivers/store/aws-ssm.mts';
import type { SecretsDriver } from '../drivers/store/contract.mts';
import { FakeSecretsDriver } from '../drivers/store/fake.mts';
import { FileSecretsDriver } from '../drivers/store/file.mts';
import { GithubSecretsDriver } from '../drivers/store/github.mts';
import { InfisicalSecretsDriver } from '../drivers/store/infisical.mts';
import { InstanceSecretsDriver } from '../drivers/store/instance.mts';

/** The secret store drivers, by name. A project adds its own with `extend()`. */
export class SecretsManager extends Manager<SecretsDriver> {
  protected readonly kind = 'secrets';
  protected readonly drivers: Record<string, DriverFactory<SecretsDriver>> = {
    file: (cfg) => new FileSecretsDriver(cfg),
    instance: (cfg) => new InstanceSecretsDriver(cfg),
    'aws-secrets-manager': (cfg) => new AwsSecretsManagerDriver(cfg),
    'aws-ssm': (cfg) => new AwsSsmDriver(cfg),
    infisical: (cfg) => new InfisicalSecretsDriver(cfg, this.container.has(CLOCK) ? this.container.get(CLOCK) : systemClock),
    github: (cfg) => new GithubSecretsDriver(cfg),
    fake: (cfg) => new FakeSecretsDriver(cfg),
  };
}
