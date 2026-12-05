import {
  DescribeParametersCommand,
  GetParameterCommand,
  PutParameterCommand,
  SSMClient,
  type SSMClientConfig,
} from '@aws-sdk/client-ssm';
import { BaseDriver, z } from '@launchwrighthq/kernel';
import { awsConfig, awsError, awsErrorName, type AwsOverrides, checkAws, clientOptions } from '../../services/aws.mts';
import { STORE_SPEC_VERSION, type SecretsDriver } from './contract.mts';

const ssmConfig = awsConfig.extend({
  /** Prepended to each key to form the parameter name, for example `/myapp/prod/`. */
  path: z.string().default(''),
  /** The KMS key for new SecureString parameters. The account default key when absent. */
  kmsKeyId: z.string().min(1).optional(),
});

const NOT_FOUND = 'ParameterNotFound';

/**
 * AWS Systems Manager Parameter Store. One parameter per key, named `path + key`. It reads with
 * decryption and writes SecureString parameters. It supports `write` and `list`.
 */
export class AwsSsmDriver extends BaseDriver implements SecretsDriver {
  private readonly client: SSMClient;
  private readonly path: string;
  private readonly kmsKeyId: string | undefined;

  constructor(cfg: Record<string, unknown>, overrides: AwsOverrides = {}) {
    super('aws-ssm', STORE_SPEC_VERSION, ['write', 'list']);
    const c = ssmConfig.parse(cfg);
    checkAws(this.name, c, overrides);
    this.path = c.path;
    this.kmsKeyId = c.kmsKeyId;
    this.client = new SSMClient(clientOptions(c, overrides) as SSMClientConfig);
  }

  async get(key: string): Promise<string | undefined> {
    try {
      const out = await this.client.send(new GetParameterCommand({ Name: this.path + key, WithDecryption: true }));
      return out.Parameter?.Value;
    } catch (err) {
      if (awsErrorName(err) === NOT_FOUND) return undefined;
      throw awsError(this.name, 'get', key, err);
    }
  }

  async set(key: string, value: string): Promise<void> {
    try {
      await this.client.send(
        new PutParameterCommand({
          Name: this.path + key,
          Value: value,
          Type: 'SecureString',
          Overwrite: true,
          ...(this.kmsKeyId ? { KeyId: this.kmsKeyId } : {}),
        }),
      );
    } catch (err) {
      throw awsError(this.name, 'set', key, err);
    }
  }

  async list(prefix: string): Promise<string[]> {
    const full = this.path + prefix;
    const keys: string[] = [];
    let next: string | undefined;
    try {
      do {
        const out = await this.client.send(
          new DescribeParametersCommand({
            ...(full ? { ParameterFilters: [{ Key: 'Name', Option: 'BeginsWith', Values: [full] }] } : {}),
            ...(next ? { NextToken: next } : {}),
          }),
        );
        for (const p of out.Parameters ?? []) {
          if (p.Name?.startsWith(full)) keys.push(p.Name.slice(this.path.length));
        }
        next = out.NextToken;
      } while (next);
    } catch (err) {
      throw awsError(this.name, 'list', prefix, err);
    }
    return keys.sort();
  }
}
