import { dirname, join } from 'node:path';
import { z } from '@launchwrighthq/kernel';
import { awsCredentials, bothKeys } from './aws.mts';
import { composeService } from './compose.mts';
import { TERRAFORM_TIMEOUT_MS } from './terraform.mts';

/** The Terraform roots that ship with the module: `fargate`, `ec2`, `cluster` and their `modules`. */
export const TERRAFORM_SOURCE = join(dirname(new URL(import.meta.url).pathname), '..', 'drivers', 'target', 'aws', 'terraform');

export const awsTargetConfig = awsCredentials
  .extend({
    terraformBinary: z.string().min(1).default('terraform'),
    /** The budget of one Terraform call, in milliseconds. */
    terraformTimeoutMs: z.number().int().positive().default(TERRAFORM_TIMEOUT_MS),
    target: z.string().min(1).default('aws'),
    project: z.string().regex(/^[a-z0-9][a-z0-9-]*$/).default('app'),
    /** `fargate`: ECS Fargate behind the shared ALB. `ec2`: one box, the app runs there through compose over SSH. */
    mode: z.enum(['fargate', 'ec2']).default('fargate'),
    /** The project root. The deploy service sets it. */
    root: z.string().min(1).default('.'),
    /** The folder that holds this target's copy of the Terraform roots, relative to `root`. Default `.lw/deploy/<target>`. */
    workDir: z.string().min(1).optional(),
    /** A project Terraform folder that replaces the module's roots. It holds `fargate/`, `ec2/` and `modules/`. */
    terraformSource: z.string().min(1).optional(),
    /** The S3 backend with a DynamoDB lock. `bucket` is required before the first plan. */
    state: z
      .object({
        bucket: z.string().min(3).optional(),
        key: z.string().min(1).optional(),
        lockTable: z.string().min(1).optional(),
        region: z.string().min(1).optional(),
      })
      .prefault({}),
    /** More Terraform variables, for example `desired_count` or `domain`. */
    vars: z.record(z.string(), z.unknown()).default({}),
    /** The ECS wait after apply: `attempts` reads of the service, `intervalMs` apart. */
    wait: z.object({ attempts: z.number().int().positive().default(60), intervalMs: z.number().int().nonnegative().default(10_000) }).prefault({}),
    /** ec2 mode: the SSH host of the box. Default: the `eip` output. A tailnet name works. */
    sshHost: z.string().min(1).optional(),
    services: z.record(z.string(), composeService).default({}),
  })
  .loose()
  .superRefine(bothKeys);
export type AwsTargetConfig = z.infer<typeof awsTargetConfig>;
