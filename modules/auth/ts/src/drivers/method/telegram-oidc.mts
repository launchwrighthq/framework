import { z } from '@launchwrighthq/kernel';
import type { JWTPayload } from 'jose';
import { invalidCredentials } from '../../services/errors.mts';
import { OidcMethod, type OidcDeps, oidcBaseConfig, stringClaim } from '../../services/oidc.mts';
import type { VerifiedIdentity } from './contract.mts';

/**
 * Config of the `telegram-oidc` method. `clientId` is the client id of the bot. The endpoints,
 * `jwksUrl` and the issuer have Telegram's values by default, so a project sets only `clientId`
 * and, for the code flow, `clientSecret`. The token request uses HTTP Basic auth, as Telegram's
 * token endpoint requires.
 */
export const telegramOidcConfig = oidcBaseConfig.extend({
  issuers: z.array(z.string()).min(1).default(['https://oauth.telegram.org']),
  authorizeUrl: z.string().url().default('https://oauth.telegram.org/auth'),
  tokenUrl: z.string().url().default('https://oauth.telegram.org/token'),
  tokenAuth: z.enum(['basic', 'post']).default('basic'),
  jwksUrl: z.string().url().default('https://oauth.telegram.org/.well-known/jwks.json'),
  scopes: z.array(z.string()).default(['openid', 'profile']),
  // Telegram limits EdDSA and ES256K to the bare `openid` scope, which drops the `id` claim.
  algorithms: z.array(z.enum(['RS256', 'ES256'])).default(['RS256', 'ES256']),
});

/**
 * Sign-in with Telegram Login (OIDC). The identity is `telegram` / the `id` claim, the Telegram
 * user id. That is the subject of `telegram-initdata` too, so the web and the Mini App find one
 * user. The opaque `sub` is never used: a missing `id` claim fails.
 */
export class TelegramOidcMethod extends OidcMethod {
  readonly provider = 'telegram';

  constructor(cfg: Record<string, unknown> = {}, deps: OidcDeps = {}) {
    super('telegram-oidc', telegramOidcConfig.parse(cfg), deps);
  }

  protected identityOf(claims: JWTPayload): VerifiedIdentity {
    const id = telegramId(claims.id);
    if (id === undefined) throw invalidCredentials(new Error('ID token has no positive integer id claim'));
    const name = [stringClaim(claims, 'given_name'), stringClaim(claims, 'family_name')].filter((s) => s !== undefined).join(' ');
    const username = stringClaim(claims, 'preferred_username');
    const display = name !== '' ? name : username;
    return { provider: 'telegram', subject: String(id), ...(display !== undefined ? { displayName: display } : {}) };
  }
}

/**
 * The Telegram user id of an `id` claim, or undefined. Telegram sends it as a string of digits,
 * and the popup sends it as a number. Both give one positive safe integer.
 */
function telegramId(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : Number.NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}
