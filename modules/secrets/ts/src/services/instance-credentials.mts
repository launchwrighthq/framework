// Credentials of the role that an EC2 instance or an ECS task runs as.
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { providerRequest } from '@launchwrighthq/kernel/fetch';
import type { AwsCredentialProvider } from './aws.mts';

export interface InstanceCredentialOptions {
  /** `imds` for EC2 (IMDSv2), `ecs` for an ECS task role. */
  source: 'imds' | 'ecs';
  /** The EC2 instance metadata service. Default `http://169.254.169.254`. */
  imdsEndpoint: string;
  /** The full ECS credential URI, or the base URL plus `ecsRelativeUri`. */
  ecsFullUri?: string;
  ecsEndpoint: string;
  ecsRelativeUri?: string;
  /** The value of the Authorization header for the ECS endpoint, when the task has one. */
  ecsAuthToken?: string;
  timeoutMs: number;
  /** The time before expiry at which the provider fetches new credentials. Default `REFRESH_MS`. */
  refreshMs?: number;
}

interface RawCredentials {
  AccessKeyId?: string;
  SecretAccessKey?: string;
  Token?: string;
  Expiration?: string;
}

/** The time before expiry at which the provider fetches new credentials: the default of key `refreshMs`. */
export const REFRESH_MS = 5 * 60_000;
const IMDS_TTL_SECONDS = '21600';

function fail(op: string, url: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('secrets.instance.credentials', `instance: ${op} at ${url} failed`, {
    ...(cause !== undefined ? { cause } : {}),
    context: { op, url },
  });
}

/**
 * One call to the metadata service through the kernel `providerRequest`, which follows no
 * redirect, so the ECS token reaches no other host. Every failure is `secrets.instance.credentials`.
 */
async function call(op: string, url: string, req: { method?: string; headers: Record<string, string> }, timeoutMs: number): Promise<string> {
  try {
    const res = await providerRequest(globalThis.fetch, { area: 'secrets.instance', supplier: 'instance', what: op, req: { ...req, url }, expect: 'text', accept: '*/*', timeoutMs });
    return res.body as string;
  } catch (cause) {
    const status = cause instanceof LaunchwrightError ? cause.context.status : undefined;
    throw fail(typeof status === 'number' ? `${op} (HTTP ${status})` : op, url, cause);
  }
}

/** Gets an IMDSv2 session token. */
async function imdsToken(o: InstanceCredentialOptions): Promise<string> {
  return call(
    'IMDSv2 token',
    `${o.imdsEndpoint}/latest/api/token`,
    { method: 'PUT', headers: { 'X-aws-ec2-metadata-token-ttl-seconds': IMDS_TTL_SECONDS } },
    o.timeoutMs,
  );
}

async function imdsGet(o: InstanceCredentialOptions, token: string, path: string, op: string): Promise<string> {
  return call(op, `${o.imdsEndpoint}${path}`, { headers: { 'X-aws-ec2-metadata-token': token } }, o.timeoutMs);
}

function parse(text: string, op: string, url: string): RawCredentials {
  let raw: RawCredentials;
  try {
    raw = JSON.parse(text) as RawCredentials;
  } catch (cause) {
    throw fail(`${op}: the body is not JSON`, url, cause);
  }
  if (!raw.AccessKeyId || !raw.SecretAccessKey) throw fail(`${op}: the body has no AccessKeyId or SecretAccessKey`, url);
  return raw;
}

async function fetchRaw(o: InstanceCredentialOptions): Promise<RawCredentials> {
  if (o.source === 'ecs') {
    const url = o.ecsFullUri ?? `${o.ecsEndpoint}${o.ecsRelativeUri ?? ''}`;
    const headers: Record<string, string> = o.ecsAuthToken ? { Authorization: o.ecsAuthToken } : {};
    return parse(await call('ECS credentials', url, { headers }, o.timeoutMs), 'ECS credentials', url);
  }
  const token = await imdsToken(o);
  const base = '/latest/meta-data/iam/security-credentials/';
  const role = (await imdsGet(o, token, base, 'IMDS role name')).split('\n')[0]!.trim();
  if (!role) throw fail('IMDS role name: the instance has no IAM role', `${o.imdsEndpoint}${base}`);
  const text = await imdsGet(o, token, `${base}${encodeURIComponent(role)}`, 'IMDS credentials');
  return parse(text, 'IMDS credentials', `${o.imdsEndpoint}${base}${role}`);
}

/**
 * A credential provider for the AWS SDK. It caches the credentials and fetches new ones
 * `refreshMs` (default five minutes) before they expire. It never logs a credential. `clock` times the expiry.
 */
export function instanceCredentials(o: InstanceCredentialOptions, clock: Clock = systemClock): AwsCredentialProvider {
  let cached: Awaited<ReturnType<AwsCredentialProvider>> | undefined;
  let pending: Promise<Awaited<ReturnType<AwsCredentialProvider>>> | undefined;
  return async () => {
    if (cached && (!cached.expiration || cached.expiration.getTime() - clock.now() > (o.refreshMs ?? REFRESH_MS))) return cached;
    pending ??= fetchRaw(o)
      .then((raw) => {
        cached = {
          accessKeyId: raw.AccessKeyId!,
          secretAccessKey: raw.SecretAccessKey!,
          ...(raw.Token ? { sessionToken: raw.Token } : {}),
          ...(raw.Expiration ? { expiration: new Date(raw.Expiration) } : {}),
        };
        return cached;
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };
}

/** The region of the EC2 instance, from IMDSv2. */
export function instanceRegion(o: InstanceCredentialOptions): () => Promise<string> {
  let region: Promise<string> | undefined;
  return () => {
    region ??= imdsToken(o)
      .then((token) => imdsGet(o, token, '/latest/meta-data/placement/region', 'IMDS region'))
      .then((r) => r.trim())
      .catch((err: unknown) => {
        region = undefined;
        throw err;
      });
    return region;
  };
}
