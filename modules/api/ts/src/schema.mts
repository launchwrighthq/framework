// The tables of the `api` module. The table map can rename each one.
import { col, table } from '@launchwrighthq/db';
import { index, uniqueIndex } from 'drizzle-orm/pg-core';

/**
 * API keys. A key is `lw_` + 12 lookup characters + 32 secret characters. The table keeps the
 * lookup part (`prefix`) and the SHA-256 of the whole key, never the key.
 */
export const apiKeys = table(
  'api',
  'keys',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** The user the key acts as. */
    userId: col.text(),
    name: col.text(),
    /** `lw_` and the 12 lookup characters. Shown in lists. */
    prefix: col.text(),
    /** The hex SHA-256 of the whole key. */
    hash: col.text(),
    /** The permission leaves the key may use. */
    scopes: col.json<string[]>(),
    lastUsedAt: col.timestamp().nullable(),
    expiresAt: col.timestamp().nullable(),
    revokedAt: col.timestamp().nullable(),
    /** The key that created this key through `createFor`. NULL: a session, a grant or the server created it. */
    parentKeyId: col.text().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [uniqueIndex().on(t.prefix), index().on(t.tenantId, t.userId)],
);

/** One row per `Idempotency-Key` of a caller. `status` is null while the first request runs. */
export const apiIdempotency = table(
  'api',
  'idempotency',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** The actor id, or `anonymous`. */
    caller: col.text(),
    key: col.text(),
    /** The hex SHA-256 of the method, the path and the input. */
    requestHash: col.text(),
    status: col.integer().nullable(),
    /** `{ value }`: the endpoint result. */
    body: col.json<{ value: unknown }>().nullable(),
    expiresAt: col.timestamp(),
    createdAt: col.createdAt(),
  },
  (t) => [uniqueIndex().on(t.tenantId, t.caller, t.key), index().on(t.expiresAt)],
);

/**
 * OAuth clients from dynamic client registration (RFC 7591), and clients of a client ID metadata
 * document (`client_id` is the document URL). Public clients only: no secret.
 */
export const apiOauthClients = table(
  'api',
  'oauth_clients',
  {
    id: col.id(),
    clientId: col.text().unique(),
    name: col.text(),
    redirectUris: col.json<string[]>(),
    /** The document URL of a metadata client. Null for a registered client. */
    metadataUrl: col.text().nullable(),
    /** The last read of the metadata document. */
    fetchedAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
  },
);

/**
 * One consent of a user to a client (config `api.oauth.grants`). Its tokens carry the grant id as
 * their `family`, so a revoke of the grant ends them.
 */
export const apiOauthGrants = table(
  'api',
  'oauth_grants',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    clientId: col.text(),
    userId: col.text(),
    /** The granted leaves or aliases. Null: the user's own permissions. */
    scopes: col.json<string[]>().nullable(),
    resource: col.text().nullable(),
    lastUsedAt: col.timestamp().nullable(),
    revokedAt: col.timestamp().nullable(),
    /** Why the grant ended, for example `user` or `account`. */
    revokedReason: col.text().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [index().on(t.tenantId, t.userId)],
);

/**
 * A checked authorization request (config `api.oauth.storedRequests`). The consent page reads and
 * decides it by id, so the PKCE fields never pass through the page. One decision per row.
 */
export const apiOauthRequests = table(
  'api',
  'oauth_requests',
  {
    id: col.id(),
    clientId: col.text(),
    redirectUri: col.text(),
    codeChallenge: col.text(),
    scopes: col.json<string[]>().nullable(),
    state: col.text().nullable(),
    resource: col.text().nullable(),
    expiresAt: col.timestamp(),
    /** `allow` or `deny`. Null until the user decides. */
    decision: col.text().nullable(),
    decidedAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
  },
);

/** Authorization codes. Each lives `api.oauth.codeTtlSeconds` and works once. */
export const apiOauthCodes = table(
  'api',
  'oauth_codes',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    clientId: col.text(),
    userId: col.text(),
    codeHash: col.text().unique(),
    /** The S256 challenge: base64url SHA-256 of the verifier. */
    codeChallenge: col.text(),
    redirectUri: col.text(),
    /** The granted leaves. Null: the user's own permissions. */
    scopes: col.json<string[]>().nullable(),
    resource: col.text().nullable(),
    expiresAt: col.timestamp(),
    usedAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
  },
);

/** Access and refresh tokens, hashed. `family` is the code id, so a reused code or refresh token ends the family. */
export const apiOauthTokens = table(
  'api',
  'oauth_tokens',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    family: col.text(),
    clientId: col.text(),
    userId: col.text(),
    /** `access` or `refresh`. */
    kind: col.text(),
    hash: col.text().unique(),
    scopes: col.json<string[]>().nullable(),
    expiresAt: col.timestamp(),
    usedAt: col.timestamp().nullable(),
    revokedAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [index().on(t.family)],
);

/** Every table of the module, for `createTables` and the schema snapshot. */
export const apiTables = [apiKeys, apiIdempotency, apiOauthClients, apiOauthCodes, apiOauthTokens, apiOauthGrants, apiOauthRequests];
