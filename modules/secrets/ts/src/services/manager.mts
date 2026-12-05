import { CLOCK, type DriverFactory, Manager, systemClock } from '@launchwrighthq/kernel';
import { DeferredAwsStoreDriver } from './aws-deferred.mts';
import type { SecretsDriver } from '../drivers/store/contract.mts';
import { FakeSecretsDriver } from '../drivers/store/fake.mts';
import { FileSecretsDriver } from '../drivers/store/file.mts';
import { GithubSecretsDriver } from '../drivers/store/github.mts';
import { InfisicalSecretsDriver } from '../drivers/store/infisical.mts';
import { InstanceSecretsDriver } from '../drivers/store/instance.mts';
import { NoSecretStore } from './no-store.mts';

/** The secret store drivers, by name. A project adds its own with `extend()`. */
export class SecretsManager extends Manager<SecretsDriver> {
  protected readonly kind = 'secrets';
  protected readonly drivers: Record<string, DriverFactory<SecretsDriver>> = {
    file: (cfg) => new FileSecretsDriver(cfg),
    instance: (cfg) => new InstanceSecretsDriver(cfg),
    'aws-secrets-manager': (cfg) => new DeferredAwsStoreDriver('aws-secrets-manager', cfg),
    'aws-ssm': (cfg) => new DeferredAwsStoreDriver('aws-ssm', cfg),
    infisical: (cfg) => new InfisicalSecretsDriver(cfg, this.container.has(CLOCK) ? this.container.get(CLOCK) : systemClock),
    github: (cfg) => new GithubSecretsDriver(cfg),
    fake: (cfg) => new FakeSecretsDriver(cfg),
    none: () => new NoSecretStore(),
  };
}
