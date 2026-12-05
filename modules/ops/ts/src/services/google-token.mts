import { createSign } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type FetchLike, requestJson } from './http.mts';

/** The token endpoint of the Google OAuth 2 JWT bearer flow. */
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GRANT = 'urn:ietf:params:oauth:grant-type:jwt-bearer';

const b64url = (value: string | Buffer): string => Buffer.from(value).toString('base64url');

/** A PEM that kept its `\n` escapes on the way through an env file gets real line breaks. */
export const normalisePem = (key: string): string => key.replace(/\\n/g, '\n').trim();

/** The signed RS256 assertion of a service account, valid one hour from `at`. */
export function serviceAccountAssertion(opts: { clientEmail: string; privateKey: string; scope: string; at: Date }): string {
  const iat = Math.floor(opts.at.getTime() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: opts.clientEmail, scope: opts.scope, aud: GOOGLE_TOKEN_URL, iat, exp: iat + 3600 }));
  let signature: Buffer;
  try {
    signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(normalisePem(opts.privateKey));
  } catch (cause) {
    throw new LaunchwrightError('ops.status.config', 'the service account privateKey is not a PEM private key', { cause, context: { key: 'privateKey' } });
  }
  return `${header}.${claims}.${b64url(signature)}`;
}

/**
 * Exchanges a service-account assertion for an access token. A refused assertion is
 * `ops.status.auth`. No message holds the key, the assertion or the token.
 */
export async function serviceAccountToken(
  fetchFn: FetchLike,
  supplier: string,
  opts: { clientEmail: string; privateKey: string; scope: string; at: Date },
): Promise<string> {
  const { status, body } = await requestJson(
    fetchFn,
    'status',
    supplier,
    {
      method: 'POST',
      url: GOOGLE_TOKEN_URL,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: GRANT, assertion: serviceAccountAssertion(opts) }).toString(),
    },
    { allow: [400] },
  );
  if (status === 400) {
    throw new LaunchwrightError('ops.status.auth', `${supplier}: Google refused the service account assertion (HTTP 400). Check that clientEmail and privateKey come from one key file.`, {
      context: { supplier, status },
    });
  }
  const token = (body as { access_token?: unknown } | null)?.access_token;
  if (typeof token !== 'string' || token === '') {
    throw new LaunchwrightError('ops.status.read', `${supplier}: Google gave no access token`, { context: { supplier, field: 'access_token' } });
  }
  return token;
}
