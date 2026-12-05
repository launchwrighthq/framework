import { createHmac } from 'node:crypto';
import { sha256 } from '@launchwrighthq/kernel/fs';

/** The SHA-256 of the empty string: the payload hash of a GET with no body. */
export const EMPTY_PAYLOAD_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const hmac = (key: Buffer | string, value: string): Buffer => createHmac('sha256', key).update(value, 'utf8').digest();

/** `20150830T123600Z` and `20150830`: the two time forms of SigV4. */
export function stamps(at: Date): { amzDate: string; dateStamp: string } {
  const amzDate = `${at.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

/** The SigV4 signing key: the four HMAC steps over date, region, service and `aws4_request`. */
export function signingKey(secret: string, dateStamp: string, region: string, service: string): Buffer {
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, dateStamp), region), service), 'aws4_request');
}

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
  const service = opts.service ?? 's3';
  const { amzDate, dateStamp } = stamps(opts.at);
  const host = new URL(opts.endpoint).host;
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${EMPTY_PAYLOAD_SHA256}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = ['GET', opts.path, '', canonicalHeaders, signedHeaders, EMPTY_PAYLOAD_SHA256].join('\n');
  const scope = `${dateStamp}/${opts.region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');
  const signature = createHmac('sha256', signingKey(opts.secretAccessKey, dateStamp, opts.region, service)).update(stringToSign, 'utf8').digest('hex');
  return {
    url: `${opts.endpoint.replace(/\/+$/, '')}${opts.path}`,
    headers: {
      'x-amz-content-sha256': EMPTY_PAYLOAD_SHA256,
      'x-amz-date': amzDate,
      authorization: `AWS4-HMAC-SHA256 Credential=${opts.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}
