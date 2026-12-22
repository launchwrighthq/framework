// OAuth 2.1 for MCP clients: dynamic client registration (RFC 7591), the authorization code with
// PKCE S256 only, refresh token rotation, and the access token's actor.
import { randomUUID } from 'node:crypto';
import type { AccountStatusReader, Actor, Logger } from '@launchwrighthq/kernel';
import { type Db, scopedQuery, tenantScope, withTx, type WriteOptions } from '@launchwrighthq/db';
import type { SafeFetch } from '@launchwrighthq/http';
import { type EventBus, LaunchwrightError, safeEqual, systemClock } from '@launchwrighthq/kernel';
import { and, desc, eq, inArray, isNull, lt, or } from 'drizzle-orm';
import type { ApiConfig } from '../config.mts';
import { clientRegistered, grantCreated, grantRevoked } from '../events.mts';
import { apiOauthClients, apiOauthCodes, apiOauthGrants, apiOauthRequests, apiOauthTokens } from '../schema.mts';
import type { ApiActor } from './actor.mts';
import { suspended, wrongTenant } from './key-service.mts';
import { type ScopeAliases, scopeLeaf, validScope } from './scopes.mts';
import { randomText, s256, sha256Hex } from './secrets.mts';

/** An OAuth error. `redirect` is set when the client's redirect may carry it (RFC 6749 section 4.1.2.1). */
export class OAuthError extends LaunchwrightError {
  constructor(
    readonly error: string,
    readonly description: string,
    readonly redirect?: { uri: string; state?: string | undefined },
  ) {
    super(`api.oauth.${error}`, description);
  }
}

export interface OAuthClient {
  clientId: string;
  name: string;
  redirectUris: string[];
  createdAt: Date;
}

/** The query of `GET /oauth/authorize`. */
export interface AuthorizeRequest {
  client_id?: string;
  redirect_uri?: string;
  response_type?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  scope?: string;
  state?: string;
  resource?: string;
}

/** A checked authorization request. */
export interface CheckedRequest {
  client: OAuthClient;
  redirectUri: string;
  codeChallenge: string;
  /** The asked leaves. Undefined: no scope asked, the token acts with the user's own permissions. */
  scopes?: string[];
  state?: string;
  resource?: string;
}

export interface TokenSet {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope?: string;
}

/** The body of `POST /oauth/token`. */
export interface TokenRequest {
  grant_type?: string;
  code?: string;
  redirect_uri?: string;
  client_id?: string;
  code_verifier?: string;
  refresh_token?: string;
  resource?: string;
}

/** A grant as the user's list of connected apps shows it. */
export interface OAuthGrant {
  id: string;
  clientId: string;
  clientName: string;
  scopes: string[] | null;
  lastUsedAt: Date | null;
  createdAt: Date;
}

/** A stored request as the consent page reads it. */
export interface StoredRequest {
  id: string;
  /** `registered_at`: when the client registered or its metadata document was first read (ISO). */
  client: { client_id: string; name: string; registered_at: string };
  redirect_uri: string;
  scopes: string[] | null;
  state: string | null;
  /** The end of the request (ISO): it takes no decision after this time. */
  expires_at: string;
}

const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
/** Schemes that run code, read local bytes or name nothing: never a redirect. */
const REFUSED_SCHEMES = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'blob:', 'about:', 'ws:', 'wss:', 'ftp:']);
/** The longest URI when the caller gives no `uriMax`. */
const URI_MAX = 2048;

/**
 * True for an https redirect, or an http redirect to a loopback host (RFC 8252 section 7.3). With
 * `native`, also a private-use scheme of a native app such as `cursor://` (RFC 8252 section 7.1),
 * never `javascript:`, `data:`, `file:` and the like. No fragment.
 */
export function validRedirect(uri: string, opts: { native?: boolean; uriMax?: number } = {}): boolean {
  if (uri.length > (opts.uriMax ?? URI_MAX) || !URL.canParse(uri)) return false;
  const url = new URL(uri);
  if (url.hash !== '') return false;
  if (url.protocol === 'https:') return true;
  if (url.protocol === 'http:') return LOOPBACK.has(url.hostname);
  return opts.native === true && /^[a-z][a-z0-9+.-]*:$/.test(url.protocol) && !REFUSED_SCHEMES.has(url.protocol);
}

/** True for a client ID metadata document id: an `https` URL with a path and no fragment. */
export function isMetadataClientId(clientId: string, uriMax = URI_MAX): boolean {
  if (clientId.length > uriMax || !URL.canParse(clientId)) return false;
  const url = new URL(clientId);
  return url.protocol === 'https:' && url.pathname !== '/' && url.hash === '';
}

type OAuthCfg = ApiConfig['oauth'];
type TokenOwner = Pick<typeof apiOauthTokens.$inferSelect, 'tenantId' | 'userId' | 'family'>;

/** The options of `approve` and `decide`. */
export interface ApproveOptions extends WriteOptions {
  /** The granted scopes, in order, in place of the asked ones. */
  scopes?: readonly string[];
}

/** Who may grant a leaf: `RbacService`, or the rule of another issuer. `opts.tx` is the transaction of the decision. */
export interface GrantRule {
  can(actor: Actor, leaf: string, tenantId?: string, opts?: WriteOptions): Promise<boolean>;
}

/** The options of `OAuthService` beyond the lifetimes. */
export interface OAuthOptions {
  aliases?: ScopeAliases;
  /** Config `api.authorize`. In both modes the user grants only a leaf it holds. */
  authorize?: 'rbac' | 'scopes';
  /** The state of user accounts (`ACCOUNTS` of the kernel). Absent: no account check. */
  accounts?: () => AccountStatusReader | undefined;
  /**
   * True while a person may keep the grants of this issuer. False at the use of a token ends its
   * grant, and false at the exchange of a code refuses it. Absent: always true.
   */
  keeps?: (tenantId: string, userId: string) => Promise<boolean>;
  /** The fetch of metadata documents: the `safeFetch` of `http`. */
  fetch?: SafeFetch;
  log?: Logger;
  /** The bus that gets the OAuth events of `events.mts` after each change commits. */
  events?: Pick<EventBus, 'emit'>;
}

const DEFAULT_CFG: OAuthCfg = {
  codeTtlSeconds: 600,
  accessTtlSeconds: 3600,
  refreshTtlDays: 30,
  tokenPrefixes: { access: 'lwo_at_', refresh: 'lwo_rt_', code: 'lwo_c_', client: 'lwc_' },
  clientIdBody: 'random',
  rateLimit: {},
  nativeRedirects: false,
  metadataDocuments: false,
  metadataMaxBytes: 64 * 1024,
  metadataTimeoutMs: 3000,
  metadataFreshMs: 3_600_000,
  uriMax: URI_MAX,
  grants: { enabled: false, touchMs: 60_000 },
  storedRequests: false,
};

/** The OAuth service on the `api_oauth_*` tables. */
export class OAuthService {
  constructor(
    protected readonly db: Db,
    protected readonly rbac: GrantRule,
    protected readonly cfg: OAuthCfg = DEFAULT_CFG,
    protected readonly now: () => Date = () => systemClock.date(),
    protected readonly opts: OAuthOptions = {},
  ) {}

  private get aliases(): ScopeAliases {
    return this.opts.aliases ?? {};
  }

  /** True when the user holds the leaf of `scope`, under `authorize: 'scopes'` too. */
  private async mayGrant(actor: Actor, scope: string): Promise<boolean> {
    return this.rbac.can(actor, scopeLeaf(scope, this.aliases), undefined, { tx: this.db });
  }

  /** True when the user of a key or token is active. True without an account reader. */
  private async active(tenantId: string, userId: string): Promise<boolean> {
    const accounts = this.opts.accounts?.();
    return accounts === undefined || (await accounts.status(tenantId, userId)) === 'active';
  }

  /** True when `keeps` of the options holds for the person of a token. Else the grant of the token ends here. */
  private async kept(row: TokenOwner): Promise<boolean> {
    if (this.opts.keeps === undefined || (await this.opts.keeps(row.tenantId, row.userId))) return true;
    await this.endFamily(row, 'access-lost');
    return false;
  }

  /** Ends the grant of a token with its tokens, or the token family of an issuer without grants. */
  private async endFamily(row: TokenOwner, reason: string): Promise<void> {
    if (this.cfg.grants.enabled && (await this.revokeGrant(row.tenantId, row.userId, row.family, reason))) return;
    await this.revokeFamily(row.family);
  }

  /** RFC 7591 registration of a public client. Each redirect must be https or http on a loopback host. */
  async register(input: { client_name?: unknown; redirect_uris?: unknown; token_endpoint_auth_method?: unknown }, opts: WriteOptions = {}): Promise<OAuthClient> {
    if (opts.tx) return withTx(this, opts.tx).register(input);
    const uris = input.redirect_uris;
    const native = this.cfg.nativeRedirects;
    if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10 || !uris.every((u) => typeof u === 'string' && validRedirect(u, { native }))) {
      throw new OAuthError('invalid_redirect_uri', `redirect_uris must be 1 to 10 https URLs or http URLs on a loopback host${native ? ', or native app schemes' : ''}`);
    }
    if (input.token_endpoint_auth_method !== undefined && input.token_endpoint_auth_method !== 'none') {
      throw new OAuthError('invalid_client_metadata', 'Only public clients: token_endpoint_auth_method must be none');
    }
    const name = typeof input.client_name === 'string' && input.client_name.trim() !== '' ? input.client_name.trim().slice(0, 200) : 'MCP client';
    const body = this.cfg.clientIdBody === 'uuid' ? randomUUID() : randomText(18);
    const [row] = await this.db
      .insert(apiOauthClients)
      .values({ clientId: `${this.cfg.tokenPrefixes.client}${body}`, name, redirectUris: uris as string[] })
      .returning();
    if (row === undefined) throw new LaunchwrightError('api.oauth.register', 'The client insert returned no row.');
    await this.opts.events?.emit(clientRegistered, { clientId: row.clientId, name: row.name }, { tx: this.db });
    return { clientId: row.clientId, name: row.name, redirectUris: row.redirectUris, createdAt: row.createdAt };
  }

  /**
   * The client of a `client_id`: a registered row, or, with `oauth.metadataDocuments`, the client
   * of a metadata document. A document is read at most once an hour, through `safeFetch`, with a
   * 64 KiB cap and a 3 s timeout. Its `client_id` must be its own URL.
   */
  async client(clientId: string): Promise<OAuthClient | undefined> {
    if (clientId === '' || clientId.length > this.cfg.uriMax) return undefined;
    const [row] = await this.db.select().from(apiOauthClients).where(eq(apiOauthClients.clientId, clientId)).limit(1);
    const fresh = row !== undefined && (row.metadataUrl === null || this.now().getTime() - (row.fetchedAt?.getTime() ?? 0) < this.cfg.metadataFreshMs);
    if (row !== undefined && fresh) return { clientId: row.clientId, name: row.name, redirectUris: row.redirectUris, createdAt: row.createdAt };
    if (!this.cfg.metadataDocuments || !isMetadataClientId(clientId, this.cfg.uriMax)) return undefined;
    const doc = await this.readMetadata(clientId);
    if (doc === undefined) return undefined;
    const values = { name: doc.name, redirectUris: doc.redirectUris, fetchedAt: this.now() };
    const [saved] = await this.db
      .insert(apiOauthClients)
      .values({ clientId, metadataUrl: clientId, ...values })
      .onConflictDoUpdate({ target: apiOauthClients.clientId, set: values })
      .returning();
    if (saved === undefined) throw new LaunchwrightError('api.oauth.metadata', 'The metadata client upsert returned no row.');
    return { clientId, name: saved.name, redirectUris: saved.redirectUris, createdAt: saved.createdAt };
  }

  /** Reads and checks a metadata document. Undefined, with one log line, on any refusal. */
  private async readMetadata(url: string): Promise<{ name: string; redirectUris: string[] } | undefined> {
    const host = new URL(url).host;
    const refuse = (reason: string): undefined => {
      this.opts.log?.warn('api.oauth.metadata.refused', { host, reason });
      return undefined;
    };
    if (this.opts.fetch === undefined) return refuse('no fetch');
    let text: string;
    try {
      const res = await this.opts.fetch(url, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(this.cfg.metadataTimeoutMs) });
      if (!res.ok) return refuse(`HTTP ${res.status}`);
      text = await cappedText(res, this.cfg.metadataMaxBytes);
    } catch (err) {
      if (err instanceof LaunchwrightError && err.code === 'api.oauth.metadata.size') return refuse('larger than 64 KiB');
      return refuse(err instanceof Error ? err.name : 'fetch failed');
    }
    let doc: unknown;
    try {
      doc = JSON.parse(text);
    } catch (err) {
      if (err instanceof SyntaxError) return refuse('not JSON');
      throw err;
    }
    const d = (typeof doc === 'object' && doc !== null ? doc : {}) as Record<string, unknown>;
    const uris = d.redirect_uris;
    if (d.client_id !== url) return refuse('client_id is not the document URL');
    if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10 || !uris.every((u) => typeof u === 'string' && validRedirect(u, { native: this.cfg.nativeRedirects, uriMax: this.cfg.uriMax }))) {
      return refuse('redirect_uris are not valid');
    }
    const name = typeof d.client_name === 'string' && d.client_name.trim() !== '' ? d.client_name.trim().slice(0, 200) : host;
    return { name, redirectUris: uris as string[] };
  }

  /**
   * Checks an authorization request. An unknown client or a redirect that the client did not
   * register throws an `OAuthError` without `redirect`: it must not go to the client. Other
   * faults throw an `OAuthError` with `redirect`.
   */
  async check(q: AuthorizeRequest): Promise<CheckedRequest> {
    const client = q.client_id === undefined ? undefined : await this.client(q.client_id);
    if (client === undefined) throw new OAuthError('invalid_client', 'Unknown client_id');
    const redirectUri = q.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
    if (redirectUri === undefined || !client.redirectUris.includes(redirectUri)) {
      throw new OAuthError('invalid_redirect_uri', 'redirect_uri is not a registered redirect of this client');
    }
    const fail = (error: string, description: string): never => {
      throw new OAuthError(error, description, { uri: redirectUri, state: q.state });
    };
    if (q.response_type !== 'code') fail('unsupported_response_type', 'response_type must be code');
    if (q.code_challenge_method !== 'S256') fail('invalid_request', 'code_challenge_method must be S256');
    if (!CHALLENGE.test(q.code_challenge ?? '')) fail('invalid_request', 'code_challenge must be a base64url SHA-256 (43 characters)');
    const asked = (q.scope ?? '').split(' ').filter((s) => s !== '');
    if (!asked.every((s) => validScope(s, this.aliases))) fail('invalid_scope', 'Each scope must be a permission leaf');
    return {
      client,
      redirectUri,
      codeChallenge: q.code_challenge as string,
      ...(asked.length > 0 ? { scopes: [...new Set(asked)].sort() } : {}),
      ...(q.state !== undefined ? { state: q.state } : {}),
      ...(q.resource !== undefined ? { resource: q.resource } : {}),
    };
  }

  /**
   * The user allows the request: a one-time code bound to the PKCE challenge, the client and the
   * redirect. The code grants `opts.scopes` in their order when the app sets them, for example
   * from a consent level, else the asked scopes. The user must hold each granted scope
   * (`invalid_scope`). Gives the redirect address.
   */
  async approve(actor: Actor, req: CheckedRequest, issuer?: string, opts: ApproveOptions = {}): Promise<string> {
    const { tx, ...grant } = opts;
    if (tx) return withTx(this, tx).approve(actor, req, issuer, grant);
    const scopes = grant.scopes === undefined ? req.scopes : this.grantedScopes(grant.scopes);
    for (const scope of scopes ?? []) {
      if (!(await this.mayGrant(actor, scope))) return redirectWith(req.redirectUri, { error: 'invalid_scope', error_description: `You do not hold ${scope}`, state: req.state, iss: issuer });
    }
    const max = this.cfg.grants.enabled ? this.cfg.grants.max : undefined;
    if (max !== undefined && (await this.activeGrants(actor.tenantId, actor.userId)) >= max) {
      return redirectWith(req.redirectUri, { error: 'access_denied', error_description: `At most ${max} connected apps`, state: req.state, iss: issuer });
    }
    const code = `${this.cfg.tokenPrefixes.code}${randomText(32)}`;
    await scopedQuery(this.db, apiOauthCodes, tenantScope(actor.tenantId)).insert({
      clientId: req.client.clientId,
      userId: actor.userId,
      codeHash: sha256Hex(code),
      codeChallenge: req.codeChallenge,
      redirectUri: req.redirectUri,
      scopes: scopes ?? null,
      resource: req.resource ?? null,
      expiresAt: new Date(this.now().getTime() + this.cfg.codeTtlSeconds * 1000),
    });
    return redirectWith(req.redirectUri, { code, state: req.state, iss: issuer });
  }

  /** The scopes an app grants, without repeats. An empty list or a bad scope throws `api.oauth.scopes`. */
  private grantedScopes(scopes: readonly string[]): string[] {
    const bad = scopes.find((s) => !validScope(s, this.aliases));
    if (scopes.length === 0 || bad !== undefined) {
      throw new LaunchwrightError('api.oauth.scopes', `The granted scopes must be permission leaves or aliases, at least one${bad === undefined ? '' : `: "${bad}" is neither`}.`);
    }
    return [...new Set(scopes)];
  }

  /** The user denies the request. Gives the redirect address with `access_denied`. */
  deny(req: CheckedRequest, issuer?: string): string {
    return redirectWith(req.redirectUri, { error: 'access_denied', state: req.state, iss: issuer });
  }

  /** `POST /oauth/token`: the code exchange or the refresh. Throws `OAuthError`. */
  async token(body: TokenRequest): Promise<TokenSet> {
    if (body.grant_type === 'authorization_code') return this.exchange(body);
    if (body.grant_type === 'refresh_token') return this.refresh(body);
    throw new OAuthError('unsupported_grant_type', 'grant_type must be authorization_code or refresh_token');
  }

  /**
   * The actor of a live access token, with `via: 'mcp'` and the granted scopes. Undefined for an
   * unknown, expired, revoked or refresh token, and for a token without `oauth.tokenPrefixes.access`.
   * With `tenantId`, the tenant of the request host, a token of another tenant throws 403 `api.key.tenant`.
   */
  async verifyAccessToken(token: string, tenantId?: string): Promise<ApiActor | undefined> {
    if (!token.startsWith(this.cfg.tokenPrefixes.access)) return undefined;
    const hash = sha256Hex(token);
    const [row] = await this.db.select().from(apiOauthTokens).where(eq(apiOauthTokens.hash, hash)).limit(1);
    if (row === undefined || !safeEqual(row.hash, hash) || row.kind !== 'access' || row.revokedAt !== null || row.expiresAt <= this.now()) return undefined;
    if (tenantId !== undefined && row.tenantId !== tenantId) throw wrongTenant();
    if (!(await this.active(row.tenantId, row.userId))) throw suspended();
    if (!(await this.kept(row))) return undefined;
    if (this.cfg.grants.enabled) await this.touchGrant(row.family);
    return {
      id: row.userId,
      userId: row.userId,
      tenantId: row.tenantId,
      via: 'mcp',
      clientId: row.clientId,
      ...(row.scopes !== null ? { scopes: row.scopes } : {}),
    };
  }

  /**
   * The revocation of RFC 7009: the client ends the grant of its access or refresh token, with
   * every token of it. False for an unknown token, which the client gets as a success. A token of
   * another client throws `invalid_client`.
   */
  async revokeToken(body: { token?: string; client_id?: string }, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).revokeToken(body);
    if (body.token === undefined || body.client_id === undefined) throw new OAuthError('invalid_request', 'token and client_id are required');
    const hash = sha256Hex(body.token);
    const [row] = await this.db.select().from(apiOauthTokens).where(eq(apiOauthTokens.hash, hash)).limit(1);
    if (row === undefined || !safeEqual(row.hash, hash)) return false;
    if (!safeEqual(row.clientId, body.client_id)) throw new OAuthError('invalid_client', 'The token belongs to another client');
    await this.db.transaction((tx) => withTx(this, tx).endFamily(row, 'client'));
    return true;
  }

  /** Revokes every token of a family. */
  async revokeFamily(family: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).revokeFamily(family);
    await this.db.update(apiOauthTokens).set({ revokedAt: this.now() }).where(and(eq(apiOauthTokens.family, family), isNull(apiOauthTokens.revokedAt)));
  }

  private async exchange(body: TokenRequest): Promise<TokenSet> {
    const invalid = new OAuthError('invalid_grant', 'The code is not valid');
    if (body.code === undefined || body.client_id === undefined || body.redirect_uri === undefined) {
      throw new OAuthError('invalid_request', 'code, client_id and redirect_uri are required');
    }
    if (body.code_verifier === undefined || !VERIFIER.test(body.code_verifier)) throw new OAuthError('invalid_request', 'code_verifier must be 43 to 128 characters');
    const hash = sha256Hex(body.code);
    const [row] = await this.db.select().from(apiOauthCodes).where(eq(apiOauthCodes.codeHash, hash)).limit(1);
    if (row === undefined) throw invalid;
    // The first attempt spends the code, right or wrong. A spent code ends its tokens (OAuth 2.1 section 4.1.3).
    const spent = await this.db
      .update(apiOauthCodes)
      .set({ usedAt: this.now() })
      .where(and(eq(apiOauthCodes.id, row.id), isNull(apiOauthCodes.usedAt)))
      .returning({ id: apiOauthCodes.id });
    if (spent.length === 0) {
      await this.db.transaction((tx) => withTx(this, tx).endFamily({ tenantId: row.tenantId, userId: row.userId, family: row.id }, 'code_reuse'));
      throw invalid;
    }
    if (row.expiresAt <= this.now()) throw invalid;
    if (body.resource !== undefined && row.resource !== null && body.resource !== row.resource) throw new OAuthError('invalid_target', 'resource does not match the request');
    const matches = safeEqual(row.clientId, body.client_id) && safeEqual(row.redirectUri, body.redirect_uri) && safeEqual(s256(body.code_verifier), row.codeChallenge);
    if (!matches) throw invalid;
    if (!(await this.active(row.tenantId, row.userId))) throw new OAuthError('invalid_grant', 'The account is blocked or deleted');
    if (this.opts.keeps !== undefined && !(await this.opts.keeps(row.tenantId, row.userId))) throw invalid;
    if (this.cfg.grants.enabled) {
      const [grant] = await scopedQuery(this.db, apiOauthGrants, tenantScope(row.tenantId)).insert({
        // The grant takes the id of its code, so the second use of the code finds the grant and its tokens.
        id: row.id,
        clientId: row.clientId,
        userId: row.userId,
        scopes: row.scopes,
        resource: row.resource,
      });
      if (grant === undefined) throw new LaunchwrightError('api.oauth.grant', 'The grant insert returned no row.');
      await this.opts.events?.emit(grantCreated, { grantId: grant.id, tenantId: grant.tenantId, userId: grant.userId, clientId: grant.clientId }, { tx: this.db });
    }
    return this.issue(row.tenantId, row.id, row.clientId, row.userId, row.scopes);
  }

  private async refresh(body: TokenRequest): Promise<TokenSet> {
    const invalid = new OAuthError('invalid_grant', 'The refresh token is not valid');
    if (body.refresh_token === undefined || body.client_id === undefined) throw new OAuthError('invalid_request', 'refresh_token and client_id are required');
    if (!body.refresh_token.startsWith(this.cfg.tokenPrefixes.refresh)) throw invalid;
    const hash = sha256Hex(body.refresh_token);
    const [row] = await this.db.select().from(apiOauthTokens).where(eq(apiOauthTokens.hash, hash)).limit(1);
    if (row === undefined || row.kind !== 'refresh') throw invalid;
    const spent = await this.db
      .update(apiOauthTokens)
      .set({ usedAt: this.now() })
      .where(and(eq(apiOauthTokens.id, row.id), isNull(apiOauthTokens.usedAt)))
      .returning({ id: apiOauthTokens.id });
    if (spent.length === 0) {
      // A refresh token used twice: someone has a copy. End the family.
      await this.revokeFamily(row.family);
      throw invalid;
    }
    if (row.revokedAt !== null || row.expiresAt <= this.now() || !safeEqual(row.clientId, body.client_id)) throw invalid;
    if (!(await this.active(row.tenantId, row.userId))) throw new OAuthError('invalid_grant', 'The account is blocked or deleted');
    if (!(await this.kept(row))) throw invalid;
    return this.issue(row.tenantId, row.family, row.clientId, row.userId, row.scopes);
  }

  // Grants (config `api.oauth.grants`).

  /** The live grants of a user, newest first, with the client name. */
  async grants(tenantId: string, userId: string): Promise<OAuthGrant[]> {
    const rows = await this.db
      .select()
      .from(apiOauthGrants)
      .where(scopedQuery(this.db, apiOauthGrants, tenantScope(tenantId)).where(eq(apiOauthGrants.userId, userId), isNull(apiOauthGrants.revokedAt)))
      .orderBy(desc(apiOauthGrants.createdAt));
    const ids = [...new Set(rows.map((r) => r.clientId))];
    const clients = ids.length === 0 ? [] : await this.db.select().from(apiOauthClients).where(inArray(apiOauthClients.clientId, ids));
    const names = new Map(clients.map((c) => [c.clientId, c.name]));
    return rows.map((grant) => ({
      id: grant.id,
      clientId: grant.clientId,
      clientName: names.get(grant.clientId) ?? grant.clientId,
      scopes: grant.scopes,
      lastUsedAt: grant.lastUsedAt,
      createdAt: grant.createdAt,
    }));
  }

  /** Ends a live grant of the user and every token of it. False when the user has no such grant. */
  async revokeGrant(tenantId: string, userId: string, grantId: string, reason: string, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).revokeGrant(tenantId, userId, grantId, reason);
    const [grant] = await scopedQuery(this.db, apiOauthGrants, tenantScope(tenantId)).update(
      { revokedAt: this.now(), revokedReason: reason },
      eq(apiOauthGrants.id, grantId),
      eq(apiOauthGrants.userId, userId),
      isNull(apiOauthGrants.revokedAt),
    );
    if (grant === undefined) return false;
    await this.revokeFamily(grantId);
    await this.opts.events?.emit(grantRevoked, { grantId, tenantId, userId, clientId: grant.clientId, reason }, { tx: this.db });
    return true;
  }

  private async activeGrants(tenantId: string, userId: string): Promise<number> {
    return scopedQuery(this.db, apiOauthGrants, tenantScope(tenantId)).count(eq(apiOauthGrants.userId, userId), isNull(apiOauthGrants.revokedAt));
  }

  /** Writes `last_used_at` of a grant at most once per `grants.touchMs`. */
  private async touchGrant(grantId: string): Promise<void> {
    const now = this.now();
    await this.db
      .update(apiOauthGrants)
      .set({ lastUsedAt: now })
      .where(and(eq(apiOauthGrants.id, grantId), or(isNull(apiOauthGrants.lastUsedAt), lt(apiOauthGrants.lastUsedAt, new Date(now.getTime() - this.cfg.grants.touchMs)))));
  }

  // Stored requests (config `api.oauth.storedRequests`).

  /** Stores a checked request. It lives `oauth.codeTtlSeconds`. Gives its id. */
  async storeRequest(req: CheckedRequest, opts: WriteOptions = {}): Promise<string> {
    if (opts.tx) return withTx(this, opts.tx).storeRequest(req);
    const [row] = await this.db
      .insert(apiOauthRequests)
      .values({
        clientId: req.client.clientId,
        redirectUri: req.redirectUri,
        codeChallenge: req.codeChallenge,
        scopes: req.scopes ?? null,
        state: req.state ?? null,
        resource: req.resource ?? null,
        expiresAt: new Date(this.now().getTime() + this.cfg.codeTtlSeconds * 1000),
      })
      .returning({ id: apiOauthRequests.id });
    if (row === undefined) throw new LaunchwrightError('api.oauth.request', 'The request insert returned no row.');
    return row.id;
  }

  /** A live, undecided stored request, or undefined. */
  async storedRequest(id: string): Promise<StoredRequest | undefined> {
    const loaded = await this.loadRequest(id);
    if (loaded === undefined || loaded.row.decision !== null) return undefined;
    const { row, req } = loaded;
    return {
      id: row.id,
      client: { client_id: req.client.clientId, name: req.client.name, registered_at: req.client.createdAt.toISOString() },
      redirect_uri: req.redirectUri,
      scopes: req.scopes ?? null,
      state: req.state ?? null,
      expires_at: row.expiresAt.toISOString(),
    };
  }

  /**
   * Decides a stored request once. Gives the redirect address. An unknown or expired request
   * throws `api.oauth.request.missing`; a second decision throws `api.oauth.request.decided`.
   * `opts.scopes` sets the granted scopes of an `allow`, as in `approve`.
   */
  async decide(actor: Actor, id: string, decision: 'allow' | 'deny', issuer?: string, opts: ApproveOptions = {}): Promise<string> {
    const { tx, ...grant } = opts;
    if (tx) return withTx(this, tx).decide(actor, id, decision, issuer, grant);
    // Bad scopes throw before the request is spent.
    if (grant.scopes !== undefined) this.grantedScopes(grant.scopes);
    const loaded = await this.loadRequest(id);
    if (loaded === undefined) throw new LaunchwrightError('api.oauth.request.missing', 'The authorization request is unknown or expired. Start again.');
    const taken = await this.db
      .update(apiOauthRequests)
      .set({ decision, decidedAt: this.now() })
      .where(and(eq(apiOauthRequests.id, id), isNull(apiOauthRequests.decision)))
      .returning({ id: apiOauthRequests.id });
    if (taken.length === 0) throw new LaunchwrightError('api.oauth.request.decided', 'The authorization request is already decided.');
    return decision === 'allow' ? this.approve(actor, loaded.req, issuer, grant) : this.deny(loaded.req, issuer);
  }

  private async loadRequest(id: string): Promise<{ row: typeof apiOauthRequests.$inferSelect; req: CheckedRequest } | undefined> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return undefined;
    const [row] = await this.db.select().from(apiOauthRequests).where(eq(apiOauthRequests.id, id)).limit(1);
    if (row === undefined || row.expiresAt <= this.now()) return undefined;
    const client = await this.client(row.clientId);
    if (client === undefined || !client.redirectUris.includes(row.redirectUri)) return undefined;
    const req: CheckedRequest = {
      client,
      redirectUri: row.redirectUri,
      codeChallenge: row.codeChallenge,
      ...(row.scopes !== null ? { scopes: row.scopes } : {}),
      ...(row.state !== null ? { state: row.state } : {}),
      ...(row.resource !== null ? { resource: row.resource } : {}),
    };
    return { row, req };
  }

  private async issue(tenantId: string, family: string, clientId: string, userId: string, scopes: string[] | null): Promise<TokenSet> {
    const access = `${this.cfg.tokenPrefixes.access}${randomText(32)}`;
    const refresh = `${this.cfg.tokenPrefixes.refresh}${randomText(32)}`;
    const now = this.now().getTime();
    await scopedQuery(this.db, apiOauthTokens, tenantScope(tenantId)).insert([
      { family, clientId, userId, kind: 'access', hash: sha256Hex(access), scopes, expiresAt: new Date(now + this.cfg.accessTtlSeconds * 1000) },
      { family, clientId, userId, kind: 'refresh', hash: sha256Hex(refresh), scopes, expiresAt: new Date(now + this.cfg.refreshTtlDays * 86_400_000) },
    ]);
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: this.cfg.accessTtlSeconds,
      refresh_token: refresh,
      ...(scopes !== null ? { scope: scopes.join(' ') } : {}),
    };
  }
}

/** The body text of a response, at most `maxBytes`. A longer body throws `api.oauth.metadata.size`. */
async function cappedText(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (reader === undefined) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new LaunchwrightError('api.oauth.metadata.size', `The document is larger than ${maxBytes} bytes.`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** The redirect with `extra` added to its query. Undefined values are left out. */
export function redirectWith(redirectUri: string, extra: Record<string, string | undefined>): string {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries(extra)) if (value !== undefined) url.searchParams.set(name, value);
  return url.toString();
}
