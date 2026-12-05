import { BaseDriver, z } from '@launchwrighthq/kernel';
import { STORE_SPEC_VERSION, type SecretsDriver } from './contract.mts';

export const fakeConfig = z.strictObject({ values: z.record(z.string(), z.string()).default({}) });

/** An in-memory secret store for tests. It supports `write` and `list`. */
export class FakeSecretsDriver extends BaseDriver implements SecretsDriver {
  private readonly values: Map<string, string>;

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', STORE_SPEC_VERSION, ['write', 'list']);
    this.values = new Map(Object.entries(fakeConfig.parse(cfg).values));
  }

  async get(key: string): Promise<string | undefined> {
    return this.values.get(key);
  }

  async set(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }

  async list(prefix: string): Promise<string[]> {
    return [...this.values.keys()].filter((k) => k.startsWith(prefix)).sort();
  }
}
