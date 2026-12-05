import {
  CreateSecretCommand,
  GetSecretValueCommand,
  ListSecretsCommand,
  PutSecretValueCommand,
  SecretsManagerClient,
  type SecretsManagerClientConfig,
} from '@aws-sdk/client-secrets-manager';
import { BaseDriver, z } from '@launchwrighthq/kernel';
import { awsConfig, awsError, awsErrorName, type AwsOverrides, checkAws, clientOptions } from '../../services/aws.mts';
import { STORE_SPEC_VERSION, type SecretsDriver } from './contract.mts';

const smConfig = awsConfig.extend({
  /** Prepended to each key to form the secret name, for example `myapp/prod/`. */
  prefix: z.string().default(''),
  /** The KMS key for new secrets. The account default key when absent. */
  kmsKeyId: z.string().min(1).optional(),
});

const NOT_FOUND = 'ResourceNotFoundException';

/**
 * AWS Secrets Manager. One secret per key, named `prefix + key`, with a string value.
 * It supports `write` and `list`.
 */
export class AwsSecretsManagerDriver extends BaseDriver implements SecretsDriver {
  private readonly client: SecretsManagerClient;
  private readonly prefix: string;
  private readonly kmsKeyId: string | undefined;

  constructor(cfg: Record<string, unknown>, overrides: AwsOverrides = {}) {
    super('aws-secrets-manager', STORE_SPEC_VERSION, ['write', 'list']);
    const c = smConfig.parse(cfg);
    checkAws(this.name, c, overrides);
    this.prefix = c.prefix;
    this.kmsKeyId = c.kmsKeyId;
    this.client = new SecretsManagerClient(clientOptions(c, overrides) as SecretsManagerClientConfig);
  }

  async get(key: string): Promise<string | undefined> {
    try {
      const out = await this.client.send(new GetSecretValueCommand({ SecretId: this.prefix + key }));
      if (out.SecretString !== undefined) return out.SecretString;
      return out.SecretBinary ? Buffer.from(out.SecretBinary).toString('utf8') : undefined;
    } catch (err) {
      if (awsErrorName(err) === NOT_FOUND) return undefined;
      throw awsError(this.name, 'get', key, err);
    }
  }

  async set(key: string, value: string): Promise<void> {
    const name = this.prefix + key;
    try {
      await this.client.send(new PutSecretValueCommand({ SecretId: name, SecretString: value }));
      return;
    } catch (err) {
      if (awsErrorName(err) !== NOT_FOUND) throw awsError(this.name, 'set', key, err);
    }
    try {
      await this.client.send(
        new CreateSecretCommand({ Name: name, SecretString: value, ...(this.kmsKeyId ? { KmsKeyId: this.kmsKeyId } : {}) }),
      );
    } catch (err) {
      throw awsError(this.name, 'set', key, err);
    }
  }

  async list(prefix: string): Promise<string[]> {
    const full = this.prefix + prefix;
    const keys: string[] = [];
    let next: string | undefined;
    try {
      do {
        const out = await this.client.send(
          new ListSecretsCommand({
            ...(full ? { Filters: [{ Key: 'name', Values: [full] }] } : {}),
            ...(next ? { NextToken: next } : {}),
          }),
        );
        for (const s of out.SecretList ?? []) {
          if (s.Name?.startsWith(full)) keys.push(s.Name.slice(this.prefix.length));
        }
        next = out.NextToken;
      } while (next);
    } catch (err) {
      throw awsError(this.name, 'list', prefix, err);
    }
    return keys.sort();
  }
}
