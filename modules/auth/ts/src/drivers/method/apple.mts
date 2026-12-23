import { safeEqual, z } from '@launchwrighthq/kernel';
import type { JWTPayload } from 'jose';
import { sha256Hex } from '../../services/crypto.mts';
import { invalidCredentials } from '../../services/errors.mts';
import { emailClaims, OidcMethod, type OidcDeps, oidcBaseConfig, stringClaim } from '../../services/oidc.mts';
import type { MethodFacts, VerifiedIdentity } from './contract.mts';

/**
 * Config of the `apple` method. `clientId` is the bundle id of the app, or the Services ID of the
 * web. `audiences` lists the others. It takes no key of the redirect flow.
 */
export const appleConfig = oidcBaseConfig
  .omit({ clientSecret: true, authorizeUrl: true, tokenUrl: true, tokenAuth: true, scopes: true, redirectUri: true, redirect: true })
  .extend({
    issuers: z.array(z.string()).min(1).default(['https://appleid.apple.com']),
    jwksUrl: z.string().url().default('https://appleid.apple.com/auth/keys'),
  });

/**
 * Sign in with Apple by the identity token that the app or the web page got from Apple. The
 * identity is `apple` / `sub`. The email can be a relay address, and Apple puts no name in the token.
 */
export class AppleMethod extends OidcMethod {
  readonly provider = 'apple';

  constructor(cfg: Record<string, unknown> = {}, deps: OidcDeps = {}) {
    super('apple', oidcBaseConfig.parse(appleConfig.parse(cfg)), deps);
  }

  /**
   * The app sends Apple the SHA-256 hex of a raw nonce, and posts the raw nonce here. The token
   * holds the hash only, so a stolen token does not pass alone.
   */
  protected override checkPosted(claims: JWTPayload, nonce: string | undefined): void {
    const held = stringClaim(claims, 'nonce');
    if (held !== undefined) {
      if (nonce === undefined || !safeEqual(held.toLowerCase(), sha256Hex(nonce))) throw invalidCredentials(new Error('nonce does not match'));
      return;
    }
    // Apple: with `nonce_supported` true, a sent nonce that is missing in the token must fail.
    if (nonce !== undefined && flag(claims.nonce_supported) === true) throw invalidCredentials(new Error('ID token lost its nonce'));
  }

  protected identityOf(claims: JWTPayload): VerifiedIdentity {
    const sub = stringClaim(claims, 'sub');
    if (sub === undefined) throw invalidCredentials(new Error('ID token has no sub'));
    const facts = factsOf(claims);
    return { provider: this.provider, subject: sub, ...emailClaims(claims), ...(Object.keys(facts).length > 0 ? { facts } : {}) };
  }
}

function factsOf(claims: JWTPayload): MethodFacts {
  const isPrivateEmail = flag(claims.is_private_email);
  const status = claims.real_user_status;
  return {
    ...(isPrivateEmail !== undefined ? { isPrivateEmail } : {}),
    ...(typeof status === 'number' ? { realUserStatus: status } : {}),
  };
}

/** A claim that Apple sends as a boolean or as the string `true` or `false`. */
function flag(value: unknown): boolean | undefined {
  if (value === true || value === 'true') return true;
  return value === false || value === 'false' ? false : undefined;
}
