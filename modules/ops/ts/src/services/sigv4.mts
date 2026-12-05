import { amzDate, EMPTY_SHA256, sigv4 } from '@launchwrighthq/kernel/crypto';

export interface SignedGet {
  url: string;
  headers: Record<string, string>;
}

/**
 * Signs a GET with an empty body with AWS SigV4, for an S3-compatible endpoint. It signs `host`,
 * `x-amz-content-sha256` and `x-amz-date`. `host` is signed but not returned, because `fetch`
 * sets it from the URL.
 */
export function signGet(opts: { endpoint: string; path: string; region: string; accessKeyId: string; secretAccessKey: string; at: Date; service?: string }): SignedGet {
  const headers = { 'x-amz-content-sha256': EMPTY_SHA256, 'x-amz-date': amzDate(opts.at) };
  const creds = { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey, region: opts.region, service: opts.service ?? 's3' };
  const authorization = sigv4(creds, { method: 'GET', path: opts.path, headers: { host: new URL(opts.endpoint).host, ...headers }, payloadHash: EMPTY_SHA256 });
  return { url: `${opts.endpoint.replace(/\/+$/, '')}${opts.path}`, headers: { ...headers, authorization } };
}
