import { type RequestContext, routeLimitsConfig } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { validScope } from './services/scopes.mts';

/** The longest MCP batch, in messages. */
const BATCH_MAX = 100;
/** The longest redirect URI and client ID URL, in characters. */
const URI_MAX = 2048;
const METADATA_MAX_BYTES = 64 * 1024;
const METADATA_TIMEOUT_MS = 3000;
const METADATA_FRESH_MS = 3_600_000;
const TOUCH_MS = 60_000;

/** An OAuth token prefix: 2 to 16 url-safe characters that end in `_`. */
const tokenPrefix = z.string().regex(/^[A-Za-z0-9_-]{1,15}_$/, { message: 'must be 2 to 16 url-safe characters (A-Z, a-z, 0-9, _ or -) that end in _' });

const isoDate = z.string().refine((v) => !Number.isNaN(Date.parse(v)), { message: 'must be an ISO date such as 2027-06-30' });

/** The state of one API version. */
export const versionConfig = z.strictObject({
  status: z.enum(['active', 'deprecated', 'retired']),
  /** The date the version was deprecated. It gives the `Deprecation` header. */
  deprecatedAt: isoDate.optional(),
  /** The date after which the version stops. It gives the `Sunset` header. */
  sunset: isoDate.optional(),
  /** The version that replaces this one, for example `v2`, or a URL. */
  replacement: z.string().min(1).optional(),
});
export type VersionConfig = z.infer<typeof versionConfig>;

const handler = z.custom<unknown>(
  (v) => typeof v === 'function' || (typeof v === 'object' && v !== null && typeof (v as { handle?: unknown }).handle === 'function'),
  { message: 'must be a handler function or an object with a handle() function' },
);

/** The MCP instructions of one request. */
export type McpInstructions = (ctx: RequestContext) => string | Promise<string>;

const instructionsFn = z.custom<McpInstructions>((v) => typeof v === 'function', { message: 'must be a text or a function of the request' });

/**
 * Config section `api`.
 * - `title`: the title of the OpenAPI documents, the Markdown docs, `llms.txt` and the MCP server.
 * - `baseUrl`: the public origin, for example `https://api.example.com`. Absent: the request origin.
 * - `versions`: the state of each version. A version without an entry is active.
 * - `rateLimit`: one bucket per caller across all endpoints, for example `600/min`, or a `ratelimit` policy name.
 * - `validateOutput`: validates each endpoint result. Absent: on unless the app env is `production`.
 * - `idempotency.ttlHours`: how long a stored response answers a repeated `Idempotency-Key`.
 * - `oauth`: lifetimes of codes and tokens, the token prefixes, the offered scopes, and the consent page.
 * - `routes`: moves the prefix, and turns off, replaces or limits a route by id.
 * - `errorCodes`: maps a module error code to the code on the wire, for example
 *   `api.scope.missing` to `missing_scope`.
 * - `errorBody`: the error body shape, `nested` (`{ error: { code, message } }`) or `flat`
 *   (`{ error: code, ...fields }`), as a default and per route group name or API version.
 * - `authorize`: `rbac` checks the scope and the RBAC leaf; `scopes` checks only the scope for a
 *   key or token caller. An endpoint can set its own.
 * - `scopes.aliases`: a wire scope name and the leaf it names, for example `aliases:read`.
 * - `badBearer`: a rate or a `ratelimit` policy for bearers that fail, per client address.
 */
export const apiConfig = z.strictObject({
  title: z.string().min(1).default('API'),
  description: z.string().default(''),
  baseUrl: z.url().optional(),
  versions: z.record(z.string().regex(/^[a-z0-9][a-z0-9.-]*$/), versionConfig).default({}),
  rateLimit: z.string().min(1).optional(),
  validateOutput: z.boolean().optional(),
  idempotency: z.strictObject({ ttlHours: z.number().int().positive().default(24) }).default({ ttlHours: 24 }),
  keys: z
    .strictObject({
      touchSeconds: z.number().int().nonnegative().default(60),
      /** The text before the lookup part of a new key. */
      prefix: z.string().regex(/^[A-Za-z0-9_]{1,32}$/).default('lw_'),
      /** The random lookup characters after the prefix. The table keeps prefix and lookup. */
      lookupLength: z.number().int().min(4).max(32).default(12),
      /** The text between the lookup part and the secret part. */
      separator: z.string().regex(/^[_-]?$/).default(''),
      secretLength: z.number().int().min(24).max(64).default(32),
      alphabet: z.enum(['base64url', 'base62']).default('base64url'),
      /**
       * A regular expression that a key must match. Group 1 is the stored lookup part. Absent: the
       * expression of the fields above. Set it to accept keys of an older format.
       */
      pattern: z.string().min(1).optional(),
      /** Off: the 401 of the `api-key` guard carries no `WWW-Authenticate` header. */
      wwwAuthenticate: z.boolean().default(true),
    })
    .prefault({}),
  errorCodes: z.record(z.string(), z.string().min(1)).default({}),
  errorBody: z
    .strictObject({
      default: z.enum(['nested', 'flat']).default('nested'),
      /** A route group name or an API version, and its shape. The innermost group wins. */
      groups: z.record(z.string(), z.enum(['nested', 'flat'])).default({}),
    })
    .prefault({}),
  authorize: z.enum(['rbac', 'scopes']).default('rbac'),
  scopes: z.strictObject({ aliases: z.record(z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/), z.string()).default({}) }).prefault({}),
  badBearer: z.string().min(1).optional(),
  /** The server info of `initialize`. Its version is `serverVersion`, else `version` of config section `stamp`. */
  mcp: z
    .strictObject({
      name: z.string().min(1).default('launchwright'),
      /** A text, or a function of the request that `initialize` calls, so the text can follow live config. */
      instructions: z.union([z.string(), instructionsFn]).optional(),
      serverVersion: z.string().min(1).optional(),
      version: z.never({ error: 'is removed: set serverVersion, else the MCP server names the version of config section stamp (the VERSION file)' }).optional(),
      /** The most messages that one JSON-RPC batch holds. */
      batchMax: z.number().int().positive().default(BATCH_MAX),
      /** An unsafe tool takes an `idempotencyKey` argument. Off: the argument is not special. */
      idempotencyArgument: z.boolean().default(true),
    })
    .prefault({}),
  oauth: z
    .strictObject({
      codeTtlSeconds: z.number().int().positive().default(600),
      accessTtlSeconds: z.number().int().positive().default(3600),
      refreshTtlDays: z.number().int().positive().default(30),
      /**
       * The prefixes of new access tokens, refresh tokens, codes and client ids. `/mcp` takes only
       * an access token, and `POST /oauth/token` only a refresh token, with its prefix. Set them to
       * keep migrated tokens and clients.
       */
      tokenPrefixes: z
        .strictObject({ access: tokenPrefix.default('lwo_at_'), refresh: tokenPrefix.default('lwo_rt_'), code: tokenPrefix.default('lwo_c_'), client: tokenPrefix.default('lwc_') })
        .prefault({}),
      /** The part of a new client id after its prefix: 24 random characters, or a uuid. */
      clientIdBody: z.enum(['random', 'uuid']).default('random'),
      /**
       * The scopes that clients may ask, in order: `scopes_supported` of both metadata documents
       * and `scope` of the register answer. Absent: every leaf and alias, sorted, and no `scope`.
       */
      scopes: z.array(z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/)).min(1).optional(),
      /** The consent page. `GET /oauth/authorize` redirects a valid request to it with the same query. */
      consentUrl: z.string().min(1).optional(),
      /** The auth method of `POST /oauth/authorize`, for example `session`. A guard must set the actor. */
      consentAuth: z.string().min(1).optional(),
      /** Rates or `ratelimit` policies per client address for `POST /oauth/register` and `POST /oauth/token`. */
      rateLimit: z.strictObject({ register: z.string().min(1).optional(), token: z.string().min(1).optional() }).default({}),
      /** Allows a native app redirect with a private-use scheme, for example `cursor://` (RFC 8252 7.1). */
      nativeRedirects: z.boolean().default(false),
      /** Reads a client ID metadata document when a `client_id` is an `https` URL. */
      metadataDocuments: z.boolean().default(false),
      /** The read of a metadata document: the largest body, the timeout, and how long a read stays fresh. */
      metadataMaxBytes: z.number().int().positive().default(METADATA_MAX_BYTES),
      metadataTimeoutMs: z.number().int().positive().default(METADATA_TIMEOUT_MS),
      metadataFreshMs: z.number().int().positive().default(METADATA_FRESH_MS),
      /** The longest redirect URI and client ID URL, in characters. */
      uriMax: z.number().int().positive().default(URI_MAX),
      /**
       * One `api_oauth_grants` row per consent, with list and revoke routes. `max`: grants per user.
       * `touchMs`: the shortest time between two writes of `last_used_at` of a grant.
       */
      grants: z
        .strictObject({ enabled: z.boolean().default(false), max: z.number().int().positive().optional(), touchMs: z.number().int().nonnegative().default(TOUCH_MS) })
        .prefault({}),
      /** Stores each checked authorization request; the consent page reads and decides it by id. */
      storedRequests: z.boolean().default(false),
    })
    .prefault({}),
  routes: z
    .strictObject({
      prefix: z.string().optional(),
      disable: z.array(z.string()).optional(),
      replace: z.record(z.string(), handler).optional(),
      options: z.record(z.string(), routeLimitsConfig).optional(),
    })
    .default({}),
}).superRefine((cfg, ctx) => {
  // `/mcp` gives a bearer that starts with `keys.prefix` to the key check, so the token never reaches OAuth.
  if (cfg.oauth.tokenPrefixes.access.startsWith(cfg.keys.prefix)) {
    ctx.addIssue({ code: 'custom', path: ['oauth', 'tokenPrefixes', 'access'], message: `must not start with keys.prefix "${cfg.keys.prefix}"` });
  }
  for (const [i, scope] of (cfg.oauth.scopes ?? []).entries()) {
    if (!validScope(scope, cfg.scopes.aliases)) ctx.addIssue({ code: 'custom', path: ['oauth', 'scopes', i], message: `"${scope}" is not a permission leaf or an alias of scopes.aliases` });
  }
});
export type ApiConfig = z.infer<typeof apiConfig>;
