import {
  CostExplorerClient,
  type GetCostAndUsageCommand,
  type GetCostAndUsageCommandOutput,
} from '@aws-sdk/client-cost-explorer';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { awsKeys, bothKeys, classifyAwsError } from '@launchwrighthq/secrets';
import type { Area } from './http.mts';

/**
 * The AWS keys that the probe and the cost source share. Without `accessKeyId`, the SDK uses its
 * default credential chain (environment, profile, instance role). Cost Explorer lives in us-east-1.
 */
export const awsCostConfig = awsKeys.extend({ region: z.string().min(1).default('us-east-1') }).superRefine(bothKeys);
export type AwsCostConfig = z.infer<typeof awsCostConfig>;

/** The part of the Cost Explorer client that ops uses. Tests pass a stub. */
export interface CostExplorerLike {
  send(command: GetCostAndUsageCommand): Promise<GetCostAndUsageCommandOutput>;
}

/** Options of the AWS drivers besides the config. */
export interface AwsOptions {
  client?: CostExplorerLike;
  now?: () => Date;
}

/** A Cost Explorer client from the config. */
export function costExplorer(cfg: AwsCostConfig): CostExplorerLike {
  return new CostExplorerClient({
    region: cfg.region,
    ...(cfg.accessKeyId && cfg.secretAccessKey
      ? { credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, ...(cfg.sessionToken ? { sessionToken: cfg.sessionToken } : {}) } }
      : {}),
  });
}

/**
 * Sends one Cost Explorer command. An SDK error becomes LaunchwrightError `ops.<area>.auth`,
 * `ops.<area>.unavailable` or `ops.<area>.http`, by its name and HTTP status. The message holds
 * the error name and status only, never a key.
 */
export async function sendCost(client: CostExplorerLike, area: Area, command: GetCostAndUsageCommand): Promise<GetCostAndUsageCommandOutput> {
  try {
    return await client.send(command);
  } catch (cause) {
    const { name, status, kind } = classifyAwsError(cause);
    const context = { supplier: 'aws', error: name, ...(status ? { status } : {}) };
    if (kind === 'auth') throw new LaunchwrightError(`ops.${area}.auth`, `aws: Cost Explorer rejected the credential (${name})`, { cause, context });
    if (kind === 'unavailable') throw new LaunchwrightError(`ops.${area}.unavailable`, `aws: Cost Explorer did not answer (${name})`, { cause, context });
    throw new LaunchwrightError(`ops.${area}.http`, `aws: Cost Explorer refused the request (${name}, HTTP ${status})`, { cause, context });
  }
}
