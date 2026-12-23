// The OpenID Connect part shared by the `google` and `telegram-oidc` methods: the code flow with
// PKCE (S256), state and nonce, and the ID token check with jose against a JWKS from a config URL.
import { createHash } from 'node:crypto';
import { BaseDriver, LaunchwrightError, type Logger, safeEqual, z } from '@launchwrighthq/kernel';
import { HttpError } from '@launchwrighthq/http';
import { type ProviderCall, type ProviderFetch, providerRequest } from '@launchwrighthq/kernel/fetch';
import { createLocalJWKSet, errors as joseErrors, type JSONWebKeySet, type JWTPayload, jwtVerify } from 'jose';
import type { AuthMethod, MethodCapability, MethodContext, StartResult, VerifiedIdentity } from '../drivers/method/contract.mts';
import { METHOD_SPEC_VERSION } from '../drivers/method/contract.mts';
import { normalEmail, randomToken, sha256Hex } from './crypto.mts';
import { authError, invalidCredentials, parseInput, unsupported } from './errors.mts';

/** The config keys of every OIDC method. */
export const oidcBaseConfig = z.strictObject({
  clientId: z.string().min(1),
  /** More client ids whose posted ID token passes, such as the one of a native app. The code flow takes `clientId` only. */
  audiences: z.array(z.string().min(1)).optional(),
  /** False: no redirect flow, only a posted ID token. Default true. */
  redirect: z.boolean().optional(),
  clientSecret: z.string().min(1).optional(),
  /** The `iss` values that pass. */
  issuers: z.array(z.string().url()).min(1),
  /** The authorization endpoint. Without it and `tokenUrl`, only the `{ idToken }` input works. */
  authorizeUrl: z.string().url().optional(),
  tokenUrl: z.string().url().optional(),
  /** How the token request sends `clientSecret`: `basic` is HTTP Basic auth, `post` a form field. */
  tokenAuth: z.enum(['basic', 'post']).default('post'),
  jwksUrl: z.string().url(),
  scopes: z.array(z.string()).default(['openid']),
  algorithms: z.array(z.string()).default(['RS256']),
  /** The `redirect_uri`. Default: the `oidc.callback` route of the request origin. */
  redirectUri: z.string().url().optional(),
  /** The oldest ID token (`iat`) that passes. */
  maxTokenAgeSeconds: z.number().int().positive().default(300),
  jwksCacheMs: z.number().int().positive().default(3_600_000),
  /** The shortest time between two JWKS fetches for an unknown `kid`. */
  jwksCooldownMs: z.number().int().nonnegative().default(30_000),
  timeoutMs: z.number().int().positive().default(10_000),
});
export type OidcConfig = z.infer<typeof oidcBaseConfig>;

export interface OidcDeps {
  fetch?: typeof fetch;
  /** When set, a denied credential logs a warning with the method name and the cause chain. */
  logger?: Logger;
}

const callbackInput = z.object({
  code: z.string().min(1).max(4096),
  state: z.string().min(1).max(256),
  carry: z.object({ state: z.string(), nonce: z.string(), verifier: z.string(), redirectUri: z.string() }),
});
const idTokenInput = z.object({ idToken: z.string().min(1).max(16_384), nonce: z.string().min(1).max(256).optional() });

/** The S256 PKCE challenge of a verifier. */
export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

/**
 * An OIDC sign-in method. A subclass maps the claims of a checked ID token to an identity.
 * Provider calls follow no redirect, so a token endpoint cannot send the code elsewhere.
 * A failure gives 401 `auth.credentials.invalid`; the reason goes only into the error cause.
 */
export abstract class OidcMethod extends BaseDriver implements AuthMethod {
  private keys: { set: ReturnType<typeof createLocalJWKSet>; at: number } | undefined;
  private lastFetch = 0;
  private readonly fetchFn: ProviderFetch;
  private readonly log: Logger | undefined;

  protected constructor(
    name: string,
    readonly config: OidcConfig,
    deps: OidcDeps,
  ) {
    const caps: MethodCapability[] = ['id-token'];
    if (config.redirect !== false && config.authorizeUrl !== undefined && config.tokenUrl !== undefined) caps.push('start', 'redirect', 'single-use');
    super(name, METHOD_SPEC_VERSION, caps);
    this.fetchFn = deps.fetch ?? globalThis.fetch;
    this.log = deps.logger;
  }

  /** The identity of checked claims. Throws 401 when a needed claim is missing. */
  protected abstract identityOf(claims: JWTPayload): VerifiedIdentity;

  /** The check of the nonce that came with a posted ID token. A token with a nonce passes without one in the input. */
  protected checkPosted(claims: JWTPayload, nonce: string | undefined): void {
    if (nonce !== undefined) matchNonce(claims, nonce);
  }

  async start(_input: unknown, ctx: MethodContext): Promise<StartResult> {
    const { authorizeUrl } = this.config;
    if (!this.supports('start') || authorizeUrl === undefined) throw unsupported(this.name, 'start');
    const state = randomToken(16);
    const nonce = randomToken(16);
    const verifier = randomToken(32);
    const redirectUri = this.config.redirectUri ?? ctx.callbackUrl;
    const url = new URL(authorizeUrl);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      redirect_uri: redirectUri,
      scope: this.config.scopes.join(' '),
      state,
      nonce,
      code_challenge: pkceChallenge(verifier),
      code_challenge_method: 'S256',
    }).toString();
    return { redirect: url.toString(), carry: { state, nonce, verifier, redirectUri } };
  }

  async verify(input: unknown, ctx: MethodContext): Promise<VerifiedIdentity> {
    try {
      return await this.resolve(input, ctx);
    } catch (err) {
      // One 401 covers every wrong credential, so the reason reaches only the log, never the caller.
      if (err instanceof HttpError && err.status === 401) this.log?.warn('auth.oidc.credentials_denied', { method: this.name, reason: causeChain(err) });
      throw err;
    }
  }

  private async resolve(input: unknown, ctx: MethodContext): Promise<VerifiedIdentity> {
    if (typeof input === 'object' && input !== null && 'idToken' in input) {
      const { idToken, nonce } = parseInput(idTokenInput, input);
      const claims = await this.check(idToken, ctx, [this.config.clientId, ...(this.config.audiences ?? [])]);
      this.checkPosted(claims, nonce);
      // A posted token has no nonce that the server made, so it may be used once only. The key leaves
      // out the signature: jose accepts many texts of one signature, and one text of the signed part.
      const signed = idToken.slice(0, idToken.lastIndexOf('.'));
      if (!(await ctx.once(`oidc:${this.name}:${sha256Hex(signed)}`, this.config.maxTokenAgeSeconds * 1000))) {
        throw invalidCredentials(new Error('ID token was used already'));
      }
      return this.identityOf(claims);
    }
    if (!this.supports('start')) throw unsupported(this.name, 'code');
    const { code, state, carry } = parseInput(callbackInput, input);
    if (!safeEqual(state, carry.state)) throw invalidCredentials(new Error('state does not match'));
    const idToken = await this.exchange(code, carry.verifier, carry.redirectUri);
    const claims = await this.check(idToken, ctx, [this.config.clientId]);
    matchNonce(claims, carry.nonce);
    return this.identityOf(claims);
  }

  private async exchange(code: string, verifier: string, redirectUri: string): Promise<string> {
    const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: this.config.clientId, code_verifier: verifier });
    const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
    const secret = this.config.clientSecret;
    if (secret !== undefined) {
      if (this.config.tokenAuth === 'basic') headers.authorization = `Basic ${Buffer.from(`${this.config.clientId}:${secret}`).toString('base64')}`;
      else body.set('client_secret', secret);
    }
    let json: { id_token?: unknown } | null;
    try {
      json = (await this.call({ method: 'POST', url: this.config.tokenUrl as string, headers, body: body.toString() }, 'token')) as { id_token?: unknown } | null;
    } catch (err) {
      // A token endpoint that refuses the code, or answers with no JSON, refuses the credential.
      const status = answeredStatus(err);
      if (status !== undefined) throw invalidCredentials(new Error(`token endpoint answered ${status}`, { cause: err }));
      throw err;
    }
    if (typeof json?.id_token !== 'string') throw invalidCredentials(new Error('token endpoint gave no id_token'));
    return json.id_token;
  }

  private async check(idToken: string, ctx: MethodContext, audience: string[]): Promise<JWTPayload> {
    const now = ctx.now();
    const verifyWith = async (refresh: boolean): Promise<JWTPayload> => {
      const keys = await this.jwks(now.getTime(), refresh);
      const { payload } = await jwtVerify(idToken, keys, {
        issuer: this.config.issuers,
        audience,
        algorithms: this.config.algorithms,
        maxTokenAge: this.config.maxTokenAgeSeconds,
        currentDate: now,
      });
      return payload;
    };
    try {
      return await verifyWith(false).catch(async (err: unknown) => {
        // A new key at the provider: fetch the JWKS again, at most once per cooldown.
        if (err instanceof joseErrors.JWKSNoMatchingKey && now.getTime() - this.lastFetch >= this.config.jwksCooldownMs) return verifyWith(true);
        throw err;
      });
    } catch (err) {
      if (err instanceof LaunchwrightError) throw err;
      throw invalidCredentials(err);
    }
  }

  private async jwks(now: number, refresh: boolean): Promise<ReturnType<typeof createLocalJWKSet>> {
    if (!refresh && this.keys !== undefined && now - this.keys.at < this.config.jwksCacheMs) return this.keys.set;
    this.lastFetch = now;
    let body: unknown;
    try {
      body = await this.call({ url: this.config.jwksUrl }, 'jwks');
    } catch (err) {
      const status = answeredStatus(err);
      if (status !== undefined) throw authError(502, 'auth.oidc.jwks', `The JWKS endpoint of "${this.name}" answered ${status}`, { cause: err });
      throw err;
    }
    const set = createLocalJWKSet(body as JSONWebKeySet);
    this.keys = { set, at: now };
    return set;
  }

  /**
   * One call to the provider. No answer and a redirect give 502 `auth.oidc.unreachable`. Any other
   * failure is the `LaunchwrightError` of `providerRequest`, with the status in its context.
   */
  private async call(req: ProviderCall<string | undefined>, what: string): Promise<unknown> {
    try {
      const res = await providerRequest(this.fetchFn, { area: 'auth.oidc', supplier: this.name, what, req, timeoutMs: this.config.timeoutMs });
      return res.body;
    } catch (cause) {
      if (cause instanceof LaunchwrightError && (cause.code === 'auth.oidc.redirect' || typeof cause.context.status !== 'number')) {
        throw authError(502, 'auth.oidc.unreachable', `The OIDC provider of "${this.name}" did not answer`, { cause });
      }
      throw cause;
    }
  }
}

/** Throws 401 when the token does not hold `nonce`. */
function matchNonce(claims: JWTPayload, nonce: string): void {
  if (typeof claims.nonce !== 'string' || !safeEqual(claims.nonce, nonce)) throw invalidCredentials(new Error('nonce does not match'));
}

/** The status of a provider answer that `call` refused, or undefined for any other error. */
function answeredStatus(err: unknown): number | undefined {
  if (!(err instanceof LaunchwrightError) || err instanceof HttpError) return undefined;
  const status = err.context.status;
  return typeof status === 'number' ? status : undefined;
}

/** The messages of an error's cause chain, for a log line. It carries no token and no secret. */
function causeChain(err: Error): string {
  const parts: string[] = [];
  for (let e: unknown = err.cause, depth = 0; e instanceof Error && depth < 8; e = e.cause, depth++) parts.push(e.message);
  return parts.length > 0 ? parts.join(': ') : err.message;
}

/** A string claim, or undefined. */
export function stringClaim(claims: JWTPayload, name: string): string | undefined {
  const v = claims[name];
  return typeof v === 'string' && v !== '' ? v : undefined;
}

/** `email` and `email_verified` of the claims. Google sends `email_verified` as a boolean or as "true". */
export function emailClaims(claims: JWTPayload): { email?: string; emailVerified?: boolean } {
  const email = stringClaim(claims, 'email');
  if (email === undefined) return {};
  const v = claims.email_verified;
  return { email: normalEmail(email), emailVerified: v === true || v === 'true' };
}
