// AWS Signature Version 4 for S3-compatible APIs (AWS, MinIO, Hetzner and Fastly object storage).
import { createHash, createHmac } from 'node:crypto';
import { LaunchwrightError } from './errors.mts';

/** The SHA-256 of the empty string in hex: the payload hash of a request with no body. */
export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

/** The keys and the scope of one SigV4 signature. */
export interface SigV4Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service: string;
}

/** One request to sign. `headers` must hold `host` and `x-amz-date`; every header in it is signed. */
export interface SigV4Request {
  method: string;
  path: string;
  query?: string;
  headers: Record<string, string>;
  payloadHash: string;
}

const hmac = (key: string | Buffer, data: string): Buffer => createHmac('sha256', key).update(data, 'utf8').digest();
const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/** The `x-amz-date` form of a time: `20150830T123600Z`. Its first 8 characters are the date of the scope. */
export function amzDate(date: Date): string {
  return `${date.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;
}

/** The SigV4 signing key: the four HMAC steps over date, region, service and `aws4_request`. */
export function signingKey(secret: string, dateStamp: string, region: string, service: string): Buffer {
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, dateStamp), region), service), 'aws4_request');
}

/** The `authorization` header value of one request. Throws `kernel.sigv4.date` without `x-amz-date`. */
export function sigv4(creds: SigV4Credentials, req: SigV4Request): string {
  const lower = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), v.trim().replace(/\s+/g, ' ')]));
  const date = lower['x-amz-date'];
  if (date === undefined) throw new LaunchwrightError('kernel.sigv4.date', 'SigV4 needs the x-amz-date header');
  const names = Object.keys(lower).sort();
  const canonicalRequest = [req.method, req.path, req.query ?? '', names.map((n) => `${n}:${lower[n]}\n`).join(''), names.join(';'), req.payloadHash].join('\n');
  const day = date.slice(0, 8);
  const scope = `${day}/${creds.region}/${creds.service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', date, scope, sha256(canonicalRequest)].join('\n');
  const signature = createHmac('sha256', signingKey(creds.secretAccessKey, day, creds.region, creds.service)).update(toSign, 'utf8').digest('hex');
  return `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
}
