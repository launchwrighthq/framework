import { z } from '@launchwrighthq/kernel';
import type { JWTPayload } from 'jose';
import { invalidCredentials } from '../../services/errors.mts';
import { emailClaims, OidcMethod, type OidcDeps, oidcBaseConfig, stringClaim } from '../../services/oidc.mts';
import type { VerifiedIdentity } from './contract.mts';

/** Config of the `google` method. `clientId` is required, and `clientSecret` too unless `redirect` is false. */
export const googleConfig = oidcBaseConfig.extend({
  issuers: z.array(z.string()).min(1).default(['https://accounts.google.com', 'accounts.google.com']),
  authorizeUrl: z.string().url().default('https://accounts.google.com/o/oauth2/v2/auth'),
  tokenUrl: z.string().url().default('https://oauth2.googleapis.com/token'),
  jwksUrl: z.string().url().default('https://www.googleapis.com/oauth2/v3/certs'),
  scopes: z.array(z.string()).default(['openid', 'email', 'profile']),
  algorithms: z.array(z.string()).default(['RS256']),
}).superRefine((cfg, issues) => {
  if (cfg.redirect !== false && cfg.clientSecret === undefined) {
    issues.addIssue({ code: 'custom', path: ['clientSecret'], message: 'is required for the redirect flow. Set redirect: false for posted ID tokens only' });
  }
});

/**
 * Sign-in with Google: the OIDC code flow with PKCE. The identity is `google` / `sub`. The email
 * counts as verified only when Google says `email_verified`.
 */
export class GoogleMethod extends OidcMethod {
  readonly provider = 'google';

  constructor(cfg: Record<string, unknown> = {}, deps: OidcDeps = {}) {
    super('google', googleConfig.parse(cfg), deps);
  }

  protected identityOf(claims: JWTPayload): VerifiedIdentity {
    const sub = stringClaim(claims, 'sub');
    if (sub === undefined) throw invalidCredentials(new Error('ID token has no sub'));
    const name = stringClaim(claims, 'name');
    const locale = stringClaim(claims, 'locale');
    return {
      provider: 'google',
      subject: sub,
      ...emailClaims(claims),
      ...(name !== undefined ? { displayName: name } : {}),
      ...(locale !== undefined ? { locale } : {}),
    };
  }
}
