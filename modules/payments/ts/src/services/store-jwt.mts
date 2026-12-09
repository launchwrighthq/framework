// Signed tokens of the mobile stores, with node:crypto alone. Apple signs its payloads as a compact
// JWS (ES256) with an `x5c` chain to Apple Root CA - G3. The App Store Server API takes an ES256
// bearer token. Google signs the Pub/Sub push token as an RS256 JWT with a key of its JWKS, and
// takes an RS256 assertion for a service account token.
import { createPrivateKey, createPublicKey, type JsonWebKeyInput, type KeyObject, sign, verify, type webcrypto, X509Certificate } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** SHA-256 of Apple Root CA - G3 (apple.com/certificateauthority), the one root an App Store chain may end on. */
export const APPLE_ROOT_G3_SHA256 = '63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79';

/** DER of the marker extensions that Apple's verifier needs: 1.2.840.113635.100.6.11.1 on the leaf, 1.2.840.113635.100.6.2.1 on the intermediate. */
const APPLE_LEAF_OID = Buffer.from('060a2a864886f76364060b01', 'hex');
const APPLE_INTERMEDIATE_OID = Buffer.from('060a2a864886f76364060201', 'hex');

/** The error of a token that fails its check. The reason never holds a key or a token. */
export function jwtError(reason: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('payments.jwt.invalid', `A store token failed its check: ${reason}.`, { cause, context: { reason } });
}

const b64url = (value: Buffer | string): string => Buffer.from(value).toString('base64url');

/** The header and the payload of a compact JWS, not verified. Throws `payments.jwt.invalid`. */
export function decodeJws(jws: string): { header: Record<string, unknown>; payload: Record<string, unknown> } {
  const [h, p, s, extra] = jws.split('.');
  if (!h || !p || s === undefined || extra !== undefined) throw jwtError('the value is not a compact JWS');
  try {
    const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as unknown;
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as unknown;
    if (typeof header !== 'object' || header === null || typeof payload !== 'object' || payload === null) throw jwtError('a JWS part is not a JSON object');
    return { header: header as Record<string, unknown>, payload: payload as Record<string, unknown> };
  } catch (cause) {
    if (cause instanceof LaunchwrightError) throw cause;
    throw jwtError('a JWS part is not base64url JSON', cause);
  }
}

function liveAt(cert: X509Certificate, at: Date): boolean {
  return new Date(cert.validFrom) <= at && at <= new Date(cert.validTo);
}

/**
 * The payload of a JWS that Apple signed. The `x5c` chain must end on a pinned root, each
 * certificate must sign the next, the leaf and the intermediate must carry Apple's markers, all
 * three must be valid at `at`, and the leaf must sign the JWS. A test pins its own root in `roots`.
 */
export function verifyAppleJws(jws: string, roots: readonly string[], at: Date): Record<string, unknown> {
  const { header, payload } = decodeJws(jws);
  const x5c = header.x5c;
  if (header.alg !== 'ES256' || !Array.isArray(x5c) || x5c.length !== 3) throw jwtError('the JWS has no ES256 x5c chain of three');
  let chain: X509Certificate[];
  try {
    chain = x5c.map((c) => new X509Certificate(Buffer.from(String(c), 'base64')));
  } catch (cause) {
    throw jwtError('an x5c entry is not a certificate', cause);
  }
  const [leaf, intermediate, root] = chain as [X509Certificate, X509Certificate, X509Certificate];
  if (!roots.includes(root.fingerprint256)) throw jwtError('the chain does not end on a pinned root');
  if (!root.verify(root.publicKey) || !intermediate.verify(root.publicKey) || !leaf.verify(intermediate.publicKey)) throw jwtError('a certificate is not signed by the next');
  if (!leaf.raw.includes(APPLE_LEAF_OID) || !intermediate.raw.includes(APPLE_INTERMEDIATE_OID)) throw jwtError('the chain lacks the Apple marker extensions');
  if (![leaf, intermediate, root].every((c) => liveAt(c, at))) throw jwtError('a certificate is outside its validity');
  const [h, p, s] = jws.split('.') as [string, string, string];
  if (!verify('sha256', Buffer.from(`${h}.${p}`), { key: leaf.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))) throw jwtError('the signature does not verify');
  return payload;
}

/** A private key from PEM. A key in env often holds `\n` escapes on one line. */
export function pemKey(pem: string): KeyObject {
  try {
    return createPrivateKey(pem.replace(/\\n/g, '\n'));
  } catch (cause) {
    throw jwtError('the private key is not a PEM key', cause);
  }
}

/** A compact JWS over `claims`, signed with `key`: ES256 for Apple, RS256 for Google. */
export function signJwt(alg: 'ES256' | 'RS256', header: Record<string, unknown>, claims: Record<string, unknown>, key: KeyObject): string {
  const input = `${b64url(JSON.stringify({ ...header, alg }))}.${b64url(JSON.stringify(claims))}`;
  const signature = alg === 'ES256' ? sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }) : sign('sha256', Buffer.from(input), key);
  return `${input}.${b64url(signature)}`;
}

/**
 * The claims of an RS256 JWT signed by a key of `keys` (a JWKS), when `aud` and `iss` match and
 * `exp` is after `at`. Throws `payments.jwt.invalid`.
 */
export function verifyRs256(token: string, keys: readonly (webcrypto.JsonWebKey & { kid?: string })[], expect: { aud: string; iss: readonly string[]; at: Date }): Record<string, unknown> {
  const { header, payload } = decodeJws(token);
  if (header.alg !== 'RS256') throw jwtError('the token is not RS256');
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw jwtError('no key of the JWKS has the kid of the token');
  const [h, p, s] = token.split('.') as [string, string, string];
  let ok: boolean;
  try {
    ok = verify('sha256', Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk, format: 'jwk' } as JsonWebKeyInput), Buffer.from(s, 'base64url'));
  } catch (cause) {
    throw jwtError('the JWKS key is not an RSA key', cause);
  }
  if (!ok) throw jwtError('the signature does not verify');
  if (payload.aud !== expect.aud) throw jwtError('the audience does not match');
  if (typeof payload.iss !== 'string' || !expect.iss.includes(payload.iss)) throw jwtError('the issuer is not Google');
  if (typeof payload.exp !== 'number' || payload.exp * 1000 <= expect.at.getTime()) throw jwtError('the token has expired');
  return payload;
}
