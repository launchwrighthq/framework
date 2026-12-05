import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { awsKeys, bothKeys, classifyAwsError } from '@launchwrighthq/secrets';
import type { Area } from './http.mts';

/**
 * AWS keys of a deploy driver. Without `accessKeyId`, the SDK uses its default credential chain.
 * `region` is required: a deploy never guesses a region. Add `bothKeys` after the last `extend`.
 */
export const awsCredentials = awsKeys.extend({ region: z.string().min(1) });
export type AwsCredentials = z.infer<typeof awsCredentials>;

export { bothKeys };

/** The SDK client options for a config. */
export function clientOptions(cfg: AwsCredentials): { region: string; credentials?: { accessKeyId: string; secretAccessKey: string; sessionToken?: string } } {
  return {
    region: cfg.region,
    ...(cfg.accessKeyId && cfg.secretAccessKey
      ? { credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, ...(cfg.sessionToken ? { sessionToken: cfg.sessionToken } : {}) } }
      : {}),
  };
}

/** An SDK client as the drivers use it: one send() per command. Tests pass a stub. */
export interface SdkClient<C, O> {
  send(command: C): Promise<O>;
}

const REFUSED = new Set(['InsufficientInstanceCapacity', 'InstanceLimitExceeded', 'Unsupported', 'InvalidParameterValue', 'InvalidParameterCombination']);

/**
 * Sends one SDK command. An SDK error becomes LaunchwrightError `deploy.<area>.auth`,
 * `.not-found`, `.unavailable`, `.refused` or `.http`, by its name and HTTP status. The message
 * holds the service, the error name and the status, never a key.
 */
export async function sendAws<C, O>(client: SdkClient<C, O>, area: Area, service: string, command: C): Promise<O> {
  try {
    return await client.send(command);
  } catch (cause) {
    const { name, status, kind } = classifyAwsError(cause);
    const context = { provider: 'aws', service, error: name, ...(status ? { status } : {}) };
    if (kind === 'auth') throw new LaunchwrightError(`deploy.${area}.auth`, `aws: ${service} rejected the credential (${name})`, { cause, context });
    if (kind === 'not-found') throw new LaunchwrightError(`deploy.${area}.not-found`, `aws: ${service} found nothing (${name})`, { cause, context });
    if (kind === 'unavailable') throw new LaunchwrightError(`deploy.${area}.unavailable`, `aws: ${service} did not answer (${name})`, { cause, context });
    if (REFUSED.has(name)) throw new LaunchwrightError(`deploy.${area}.refused`, `aws: ${service} refused the request (${name})`, { cause, context });
    throw new LaunchwrightError(`deploy.${area}.http`, `aws: ${service} refused the request (${name}, HTTP ${status})`, { cause, context });
  }
}
