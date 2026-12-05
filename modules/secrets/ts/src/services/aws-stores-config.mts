import { z } from '@launchwrighthq/kernel';
import { awsConfig } from './aws.mts';

/** The config of the `aws-ssm` driver. */
export const ssmConfig = awsConfig.extend({
  /** Prepended to each key to form the parameter name, for example `/myapp/prod/`. */
  path: z.string().default(''),
  /** The KMS key for new SecureString parameters. The account default key when absent. */
  kmsKeyId: z.string().min(1).optional(),
});

/** The config of the `aws-secrets-manager` driver. */
export const smConfig = awsConfig.extend({
  /** Prepended to each key to form the secret name, for example `myapp/prod/`. */
  prefix: z.string().default(''),
  /** The KMS key for new secrets. The account default key when absent. */
  kmsKeyId: z.string().min(1).optional(),
});

/** The AWS secret stores, by driver name. */
export type AwsStoreName = 'aws-ssm' | 'aws-secrets-manager';

/** Both AWS stores write and list. */
export const AWS_STORE_CAPABILITIES = ['write', 'list'] as const;
