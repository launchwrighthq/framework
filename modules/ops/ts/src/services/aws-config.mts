import { z } from '@launchwrighthq/kernel';
import { awsKeys, bothKeys } from '@launchwrighthq/secrets';

/**
 * The AWS keys that the probe and the cost source share. Without `accessKeyId`, the SDK uses its
 * default credential chain (environment, profile, instance role). Cost Explorer lives in us-east-1.
 */
export const awsCostConfig = awsKeys.extend({ region: z.string().min(1).default('us-east-1') }).superRefine(bothKeys);
export type AwsCostConfig = z.infer<typeof awsCostConfig>;

/** `monthlyBudget`: the month budget in USD. With it, the reading carries a quota and is not ok at the budget. */
export const awsStatusConfig = awsKeys
  .extend({ region: z.string().min(1).default('us-east-1'), monthlyBudget: z.number().positive().optional() })
  .superRefine(bothKeys);

export const awsCostSourceConfig = awsCostConfig;
