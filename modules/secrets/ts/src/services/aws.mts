// Shared config and client options of the AWS secret store drivers.
import { LaunchwrightError, z } from '@launchwrighthq/kernel';

/** A credential provider in the shape that AWS SDK v3 clients accept. */
export type AwsCredentialProvider = () => Promise<{
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  expiration?: Date;
}>;

/**
 * The AWS key fields of every AWS driver config (`secrets`, `deploy`, `ops`). Without
 * `accessKeyId`, the SDK uses its default credential chain (environment, profile, instance or
 * Lambda role). Add `bothKeys` with `superRefine` after the last `extend`.
 */
export const awsKeys = z.strictObject({
  accessKeyId: z.string().min(1).optional(),
  secretAccessKey: z.string().min(1).optional(),
  sessionToken: z.string().min(1).optional(),
});

/** The key that is missing when only one of the two access keys is set, else undefined. */
export function unpairedKey(v: { accessKeyId?: string | undefined; secretAccessKey?: string | undefined }): 'accessKeyId' | 'secretAccessKey' | undefined {
  if (Boolean(v.accessKeyId) === Boolean(v.secretAccessKey)) return undefined;
  return v.accessKeyId ? 'secretAccessKey' : 'accessKeyId';
}

/** The "both keys or neither" rule as a zod refinement. The issue path names the missing key. */
export function bothKeys<T extends { accessKeyId?: string | undefined; secretAccessKey?: string | undefined }>(v: T, ctx: z.RefinementCtx): void {
  const key = unpairedKey(v);
  if (key !== undefined) ctx.addIssue({ code: 'custom', path: [key], message: 'set both access keys or neither' });
}

/** AWS keys with a required region and the "both keys or neither" rule. */
export const awsCredentials = awsKeys.extend({ region: z.string().min(1) }).superRefine(bothKeys);
export type AwsCredentials = z.infer<typeof awsCredentials>;

/**
 * The config keys that both AWS drivers share. The `instance` driver passes its own credential
 * provider. `checkAws` checks the key pair, so a boot failure names `secrets.aws.credentials`.
 */
export const awsConfig = awsKeys.extend({
  /** Required, unless the `instance` driver gives the region. */
  region: z.string().min(1).optional(),
  /** A custom endpoint, for example LocalStack or a VPC endpoint. */
  endpoint: z.url().optional(),
  maxAttempts: z.number().int().min(1).default(3),
  /** Python only: the seconds of one call of the Python driver. Default 10. */
  timeoutSeconds: z.number().positive().optional(),
});
export type AwsConfig = z.infer<typeof awsConfig>;

/** What a driver gets besides its config: a credential provider and a region provider. */
export interface AwsOverrides {
  credentials?: AwsCredentialProvider;
  region?: string | (() => Promise<string>);
}

/**
 * Checks the rules that zod cannot express per field. The error names the key, so a boot
 * failure names `secrets.drivers.<name>.<key>`.
 */
export function checkAws(driver: string, cfg: AwsConfig, overrides: AwsOverrides): void {
  if (!cfg.region && !overrides.region) {
    throw new LaunchwrightError('secrets.aws.region', `${driver}: the key region is missing`, { context: { key: 'region' } });
  }
  const key = unpairedKey(cfg);
  if (key !== undefined) {
    throw new LaunchwrightError('secrets.aws.credentials', `${driver}: accessKeyId and secretAccessKey must be set together`, {
      context: { key },
    });
  }
}

/** The client options for an AWS SDK v3 client. */
export function clientOptions(cfg: AwsConfig, overrides: AwsOverrides = {}): Record<string, unknown> {
  const opts: Record<string, unknown> = {
    region: overrides.region ?? cfg.region,
    maxAttempts: cfg.maxAttempts ?? 3,
  };
  if (cfg.endpoint) opts.endpoint = cfg.endpoint;
  if (overrides.credentials) {
    opts.credentials = overrides.credentials;
  } else if (cfg.accessKeyId && cfg.secretAccessKey) {
    opts.credentials = {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
      ...(cfg.sessionToken ? { sessionToken: cfg.sessionToken } : {}),
    };
  }
  return opts;
}

/** The error name of an AWS SDK error, for example `ResourceNotFoundException`. */
export function awsErrorName(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'name' in err ? String((err as { name: unknown }).name) : undefined;
}

/** The SDK error names of a refused or expired credential, across EC2, ECS, STS and the JSON services. */
export const AWS_AUTH_ERRORS: ReadonlySet<string> = new Set([
  'AccessDeniedException',
  'AuthFailure',
  'UnauthorizedOperation',
  'UnrecognizedClientException',
  'InvalidClientTokenId',
  'InvalidSignatureException',
  'ExpiredTokenException',
  'CredentialsProviderError',
]);

/** The SDK error names of a throttle or a service fault: a later retry can pass. */
export const AWS_TRANSIENT_ERRORS: ReadonlySet<string> = new Set([
  'RequestLimitExceeded',
  'LimitExceededException',
  'ThrottlingException',
  'ServiceUnavailableException',
  'TimeoutError',
  'InternalError',
]);

/** `auth`, `not-found`, `unavailable` (no HTTP answer, 5xx or a transient name) or `other`. */
export type AwsErrorKind = 'auth' | 'not-found' | 'unavailable' | 'other';

export interface AwsErrorFacts {
  name: string;
  status?: number;
  kind: AwsErrorKind;
}

/** The kind of an AWS SDK error, by its name and its HTTP status, in that order of checks. */
export function classifyAwsError(err: unknown): AwsErrorFacts {
  const name = awsErrorName(err) ?? 'Error';
  const status = (err as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode;
  const at = status !== undefined ? { name, status } : { name };
  if (AWS_AUTH_ERRORS.has(name) || status === 401 || status === 403) return { ...at, kind: 'auth' };
  if (/NotFound(Exception)?$/.test(name)) return { ...at, kind: 'not-found' };
  if (AWS_TRANSIENT_ERRORS.has(name) || status === undefined || status >= 500) return { ...at, kind: 'unavailable' };
  return { ...at, kind: 'other' };
}

/** Wraps an AWS SDK error. The message names the driver, the operation and the key, never a value. */
export function awsError(driver: string, op: string, key: string, cause: unknown): LaunchwrightError {
  const name = awsErrorName(cause) ?? 'Error';
  return new LaunchwrightError(`secrets.${driver}.${op}`, `${driver}: ${op} of "${key}" failed (${name})`, {
    cause,
    context: { driver, op, secret: key },
  });
}
