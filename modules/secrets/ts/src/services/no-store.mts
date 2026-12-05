import { BaseDriver, LaunchwrightError } from '@launchwrighthq/kernel';
import { STORE_SPEC_VERSION, type SecretsDriver } from '../drivers/store/contract.mts';

/**
 * The store of `secrets.default: 'none'`: a project that keeps no secret store. It opens no file
 * and no client. It is not a store driver and runs no contract suite, because a read does not
 * answer: it throws `secrets.store.none` with the key name, so a wrong config fails at the first read.
 */
export class NoSecretStore extends BaseDriver implements SecretsDriver {
  constructor() {
    super('none', STORE_SPEC_VERSION, []);
  }

  async get(key: string): Promise<string | undefined> {
    throw new LaunchwrightError(
      'secrets.store.none',
      `Cannot read ${key}: secrets.default is "none", so this app has no secret store. Set secrets.default to a store driver.`,
      { context: { key } },
    );
  }
}
