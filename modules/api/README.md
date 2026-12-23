# api

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `api` module turns the endpoints of the route tables into one API catalogue. The catalogue
drives the router, the OpenAPI documents, the Markdown docs, `llms.txt`, the MCP tools and the typed
client. The module also gives API versioning, API keys with scopes, idempotency keys, per-caller
rate buckets, and OAuth 2.1 for MCP clients. Spec sections 2.6 (`api` contract), 2.11.3 (`api`
row), 2.15 and 2.26.2 to 2.26.3 describe it.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/api` | `import { endpoint, z, apiProvider, apiRoutes, buildCatalogue } from '@launchwrighthq/api'` |

The module is TS only. Python reads API keys later through the `auth` module.

## What it gives

| Part | Exports |
|---|---|
| Endpoint | `endpoint`, `isEndpoint`, `ApiError`, `Endpoint`, `EndpointDef`, `EndpointExample`, `EndpointErrorDoc`, `EndpointRate`, `RateCharge`, `UploadKind`, `z` |
| Errors | `errorResponse`, `mappedErrors`, `wireCode`, `bodyShape`, `errorFields`, `errorsMapped` |
| Scopes | `scopeLeaf`, `scopesAllow`, `validScope` |
| Catalogue | `buildCatalogue`, `Catalogue`, `CatalogueEntry` |
| Docs | `openApiDocument`, `docsPages`, `endpointMarkdown`, `versionMarkdown`, `llmsTxt`, `jsonSchema` |
| Versions | `versionGate`, `deprecationHeaders` |
| Keys | `ApiKeyService`, `KeyService`, `KeyFormat`, `apiKeyGuard`, `keyEndpoints`, `suspended`, token `API_KEYS` |
| Bearer limit | `checkBadBearer`, `countBadBearer` |
| Idempotency | `IdempotencyStore`, `withIdempotency`, `IdempotencyOptions`, `IdempotencyLength`, `IDEMPOTENCY_LENGTH`, `idempotencyKeySchema`, token `IDEMPOTENCY` |
| MCP | `McpServer`, `McpServerOptions`, `McpPrompt`, `McpHost`, `toolOf`, `mcpEntries`, `mcpResources`, `McpResource`, `mcpPrompts`, `McpInstructions`, `MCP_PROTOCOL_VERSIONS`, tokens `MCP_RESOURCES`, `MCP_PROMPTS`, `MCP_HOSTS` |
| OAuth | `OAuthService`, `OAuthError`, `ApproveOptions`, `validRedirect`, `isMetadataClientId`, `OAuthIssuer`, `registerHandlerOf`, `tokenHandlerOf`, token `OAUTH` |
| Events | `keyCreated`, `keyRevoked`, `keyRotated`, `clientRegistered`, `grantCreated`, `grantRevoked` (`contracts/events/api.json`). The services emit each one after the change commits. No payload holds a key, a token or a hash. |
| Import | `renderImport`, `sampleOf`, `pascal`, `apiCommand` |
| Client | `renderClient`, `clientName`, `tsType` |
| Routes | `apiRoutes(app, catalogue)` |
| Tables | `apiKeys`, `apiIdempotency`, `apiOauthClients`, `apiOauthCodes`, `apiOauthTokens`, `apiOauthGrants`, `apiOauthRequests`, `apiTables` (also from `@launchwrighthq/api/schema`) |
| Provider | `apiProvider`, config schema `apiConfig` |
| Jobs | `api.purge`, daily at 03:23 when the app has the `queue` module: OAuth codes, tokens and requests and idempotency records one day after expiry, 1,000 rows per statement |
| Commands | `lw contract [out] [--check]` (`commands/contract.command.mts`), `lw api import <openapi.json> [out] [--name <Name>] [--check]` (`commands/api.command.mts`) |

## Endpoints

`endpoint({ title?, summary, description?, tags?, input?, output?, permission, authorize?, rateLimit?, audit?, mcp?, deprecated?, status?, idempotency?, upload?, examples?, errors?, meta?, gate?, handle })`
gives `{ ...meta, handle }`. The route table keeps this object, so the catalogue reads the metadata.
`handle({ input, ctx })` gets the parsed input and the `RequestContext` of `http`.

A call runs these steps in this order. An MCP tool call runs the same steps.

1. The per-caller bucket of config `api.rateLimit`, then each bucket of the endpoint `rateLimit`.
   Over the limit: 429 `api.rate.limited` with `Retry-After`.
2. The permission. No actor: 401 `api.auth.required`. A key or token whose scopes do not have the
   leaf (or an alias of it, `api.scopes.aliases`): 403 `api.scope.missing`. A leaf that the user
   does not hold in the actor's tenant (through `RBAC`): 403 `api.permission.denied`.
   `permission: null` is a public endpoint. With `authorize: 'scopes'` (on the endpoint, or config
   `api.authorize`), a key or token caller needs only the scope; a session caller still needs the
   leaf. The scope stays bounded by RBAC: a user gives a key, or grants a token, only a leaf it
   holds when it creates the key or approves the token. See "Scope-only mode for users without
   roles" for a project whose users hold no role.
3. The gate. `gate(ctx)` runs when the endpoint sets it, and refuses the call with an `HttpError`,
   for example an account that waits for approval. It runs before the input parse, so a refused
   caller learns nothing about the input rules.
4. The input. The zod schema parses the query, the body and the path parameters. Number and boolean
   fields of the query and the path are parsed from text. A number is a plain decimal:
   `^-?[0-9]+(\.[0-9]+)?$`, for example `2`, `-3` or `0.5`. A text such as `1e3`, `0x10`, `+5`,
   `.5` or one with a space stays a text, so the schema refuses it. A bad input gives 400
   `{ "error": { "code": "api.input.invalid", "message", "fields": { "<path>": ["..."] } } }`.
5. The handler. `audit: true` wraps it with `withAudit` of the `audit` module. The default action is
   the permission (else the route id). The default entity is the action without its last part. The
   default entity id is `input.id`, then `result.id`. `audit: { action, entity, entityId, before }`
   sets each one. The row gets the client address in its `ip` column.
6. The output. The output schema checks the result when config `api.validateOutput` is true. When
   the key is absent, the check runs unless the app env is `production`. A bad result gives 500 and
   one log line with code `api.output.invalid`.

`deprecated: true` adds `Deprecation: true` to each response of the endpoint. `status` (for example
201) is the status of a successful answer with a body. `examples` (`{ title?, input?, params?,
query?, body?, output?, status? }`) and `errors` (`{ status, code, description }`) go to the
Markdown page and to the OpenAPI operation: the examples on the request body and on the answer,
each error as a response. An example gives its request as one `input`, or by its parts `params`,
`query` and `body`. The page shows the parts as a request line and a JSON body.

`title` is the heading of the Markdown page and the title of the MCP tool, with the summary below
the heading. Default: `summary`. `meta` is free data that `EndpointMeta.meta` keeps as it is, for an
app's own docs generator.

`idempotency: false` turns off the idempotency keys of the module for one endpoint. The endpoint
stores and replays nothing for an `Idempotency-Key` header, and its MCP tool has no
`idempotencyKey` argument. The handler reads the header (`ctx.req.headers`) or the argument (an
`idempotencyKey` field of `input`) and keeps its own record. The OpenAPI operation lists no
`Idempotency-Key` header and no 422. `EndpointMeta.idempotency` is false for such an endpoint.

`idempotency: { minLength, maxLength }` keeps the keys and narrows their length within 1 to 255. A
key outside it gives 400 `api.idempotency.key`, on HTTP and on MCP. The MCP argument and the
OpenAPI header carry the length. A bound outside 1 to 255 throws `api.endpoint.idempotency` when
the endpoint is declared.

`idempotency: { keepRefusals: true }` makes a refusal of the handler the answer of the key. See
"Idempotency keys".

### Uploads

`upload: 'binary'` takes one file as the whole body, and `upload: 'multipart'` takes a form with
files. The server parses no body: `input` holds the query and the path values, and the handler
reads `ctx.req` (`ctx.req.body` or `await ctx.req.formData()`).

```ts
export const putPhoto = endpoint({
  summary: 'Replace the photo of a note',
  input: z.object({ id: z.string() }),
  permission: 'notes.write',
  upload: 'binary',
  handle: ({ input, ctx }) => ctx.get(PHOTOS).put(input.id, ctx.req.body),
});
```

- Only `POST`, `PUT` and `PATCH` take an upload. Another method throws `api.catalogue.upload`.
- `mcp` or a key option of `idempotency` next to `upload` throws `api.endpoint.upload`. The module
  keeps no `Idempotency-Key` of an upload, because its hash does not cover the file.
- The route option `bodyLimit` sets the largest file.
- With `csrf: 'origin'`, an upload needs an allowed `Origin` or `Sec-Fetch-Site: same-origin`, else 403
  `http.csrf.origin`.
- The OpenAPI body is `application/octet-stream` or `multipart/form-data`. The clients take the
  file as the first argument.

### Error codes and body shapes

Config `api.errorCodes` maps a module code to the code on the wire, for example
`{ "api.scope.missing": "missing_scope" }`. Config `api.errorBody` sets the body shape: `nested`
(`{ "error": { "code", "message", ...fields } }`, the default) or `flat` (`{ ...fields, "error":
code }`). `errorBody.default` applies to every API route; `errorBody.groups` names a route group or an
API version, and the innermost group of a route wins. The endpoint, the `api-key` guard and the MCP
server answer in this form. `apiProvider` also binds `HTTP_ERROR_BODY` of `http` when the app has
none, so every other error of an API route has it too: a plain handler, a rate limit or a 500. An
API route is a route of `r.api()`, of a group that `errorBody.groups` names, or with an endpoint. The fields of an input error are `fields`; an `HttpError` with an object
`fields` property (the `http` extension) spreads it. Without these keys, every answer stays as in
v0.1. `fixtures/wire/contract.json` holds a sample wire contract, `fixtures/wire/oauth.json`
the OAuth flow, grants and metadata documents of a sample MCP server, and `fixtures/wire/mcp.json`
the MCP answers of a sample server that moved from its own MCP code.

The caller key of a bucket is the API key id, the OAuth client and user, the user, or the client
address, in that order.

### Named policies

`api.rateLimit` and the endpoint `rateLimit` take a rate such as `600/min`, or the name of a
policy of the `ratelimit` module. The `ratelimit` provider binds `RATE_POLICIES` of `http`, and
`api` reads it at each call, so `api` has no `ratelimit` dependency.

- Without `api.rateLimit`, the per-caller bucket uses policy `api.default` when it exists.
- The subject of a call has `api-key` (the caller key above, so each caller gets its own bucket),
  `user`, `tenant`, `ip` and `route` (`all` for the per-caller bucket, else the route id). A policy
  with `by: ['api-key']` gives one bucket per caller; `by: ['api-key', 'route']` gives one per
  caller and endpoint.
- Over the limit: 429 `api.rate.limited` with `Retry-After` and the `X-RateLimit-*` headers.
- A name that is not a rate and that no policy has gives 500 with code `api.rate.policy`.

The endpoint `rateLimit` also takes a list. An entry is a rate, a policy name or `{ policy, cost }`:

```ts
rateLimit: ['notes.write', { policy: 'tenant.write', cost: 5 }],
```

The call charges the entries in order. The first entry over its limit refuses the call, and the
policies before it get their takes back. An inline rate and the per-caller bucket stay charged. When a
refund fails, the log gets the warning `api.rate.refund_failed`. `cost` is a positive integer and belongs to a policy. Another cost,
or a cost on an inline rate, throws `api.endpoint.rate` when the endpoint is declared.

## Catalogue, docs and llms.txt

`buildCatalogue(tables)` collects each route whose handler is an `endpoint()`. An entry has `id`,
`method`, `path`, `version`, `params`, `tool`, `route` and `endpoint`. The tool name is `mcp.name`,
else the route id, else the method and the path in `[a-z0-9_]`, for example
`post_v1_notes_id_publish`. Two entries with one tool name throw `api.catalogue.duplicate`.

`apiRoutes(app, catalogue)` gives the module routes. Config `api.routes` moves the prefix, turns off
a route or replaces its handler by id. `api.routes.options` sets the `admission`, `rateLimit`,
`bodyLimit` and `timeout` of a route by id, for example `{ mcp: { admission: 'bulk', bodyLimit: '2mb' } }`.
Another key, such as `auth`, fails boot. An unknown id throws `http.route.unknown`.

| Id | Route | Answer |
|---|---|---|
| `openapi` | `GET /openapi/<version>.json` | The OpenAPI 3.1 document of the version. The JSON Schemas come from zod 4 (`z.toJSONSchema`). |
| `docs` | `GET /docs/<version>.md` | The Markdown reference of the version, grouped by tag. |
| `docs.endpoint` | `GET /docs/<version>/<tool>.md` | The Markdown page of one endpoint. |
| `llms` | `GET /llms.txt` | Per version: the OpenAPI link, the reference link and one link per endpoint. |
| `mcp`, `mcp.stream` | `POST /mcp`, `GET /mcp` | The MCP server. `GET` gives 405. |
| `oauth.metadata` | `GET /.well-known/oauth-authorization-server` | RFC 8414 metadata. |
| `oauth.resource`, `oauth.resource.mcp` | `GET /.well-known/oauth-protected-resource`, also at `/.well-known/oauth-protected-resource/mcp` | RFC 9728 metadata. The resource is `/mcp`. |
| `oauth.register` | `POST /oauth/register` | RFC 7591 registration of a public client. |
| `oauth.authorize` | `GET /oauth/authorize` | Checks the request, then goes to the consent page. |
| `oauth.request`, `oauth.decide` | `GET`, `POST /oauth/requests/:id` | The stored request and its one decision (`oauth.storedRequests`). |
| `oauth.grants`, `oauth.grants.revoke` | `GET /oauth/grants`, `DELETE /oauth/grants/:id` | The connected apps of the user (`oauth.grants.enabled`). |
| `oauth.approve` | `POST /oauth/authorize` | The decision of the signed-in user. |
| `oauth.token` | `POST /oauth/token` | The code exchange and the refresh. |

An unknown or retired version gives 404 on the docs routes. `docsPages(catalogue)` gives the data of
a docs site: one page per endpoint with its Markdown.

In OpenAPI, the path parameters are `in: path`. The other input fields are query parameters for
`GET` and `DELETE`, and the JSON body for `POST`, `PUT` and `PATCH`. An unsafe method also lists the
`Idempotency-Key` header. Each operation carries `x-permission`, and `x-mcp-tool` for a tool.

The access of an operation comes from the endpoint and from its route. `x-permission` is the
`permission` of the endpoint, else the `permission` of the route. An operation with a permission or
with a route `auth` lists the 401 and 403 answers. The Markdown page names the same access.

## Versions (spec 2.15)

`r.api({ version: 'v1' })` of `http` gives each route its version. Config `api.versions` sets the
state of a version. A version without an entry is active.

`r.api({ version: 'v1', path: false })` leaves the version out of the path: `/notes` in place of
`/v1/notes`. The routes still carry `version`, so the catalogue, the clients and the states below
work as for any version. The `replacement` of such a version adds the segment of the next one:
`/api/notes` points at `/api/v2/notes`.

- `retired`: each route of the version gives 410 `api.version.retired`. With `replacement`, the
  response has `Link: </v2/same/path>; rel="successor-version"` and the body has `replacement`. A
  replacement that is not a version name, for example a URL, is used as it is.
- `deprecated`: each response gets `Deprecation` (`@<unix seconds>` of `deprecatedAt`, else
  `true`), `Sunset` (HTTP date of `sunset`) and the `Link` of the replacement.

The provider adds this gate to `HTTP_MIDDLEWARE`, so it runs before the guards.

## API keys

A key is `lw_`, 12 lookup characters and 32 secret characters. The table `api_keys` keeps the
lookup part (`prefix`) and the hex SHA-256 of the whole key, never the key. `verify` finds the row by
the prefix and compares the hashes with `safeEqual`.

Config `api.keys` sets another format: `prefix`, `lookupLength`, `separator`, `secretLength` and
`alphabet` (`base64url` or `base62`). `{ prefix: 'ap_live_', lookupLength: 4, separator: '_',
secretLength: 32, alphabet: 'base62' }` gives `ap_live_<4>_<32>`. `pattern` is a regular expression
whose group 1 is the stored lookup part, for keys of an older format. The guards take a bearer as a
key when it starts with `prefix`.

When `ACCOUNTS` of the kernel is bound (the `auth` provider binds it), `verify` reads the state
of the key's user. A blocked or deleted user gives 403 `api.key.suspended`. The same rule holds for
an OAuth access token, and a refresh or a code exchange of such a user gives `invalid_grant`.

- `create(actor, { name, scopes, expiresAt? })` gives the key once. Each scope must be a permission
  leaf (`api.key.scope`) that the actor holds (`api.key.not-held`).
- `verify(key, tenantId?)` gives the record of a live key. It writes `last_used_at` at most once per
  `api.keys.touchSeconds`. With `tenantId`, a key of another tenant throws 403 `api.key.tenant`.
- `list(tenantId, userId?)` and `revoke(tenantId, id)` work in one tenant.
- `rotate(tenantId, id)` gives a live key a new secret on the same row: the name, the scopes and the
  lookup part stay, and the old key stops at once. It gives the new key once.
- A scope may be an alias of `api.scopes.aliases`, for example `aliases:read`. The key stores it as
  given. `create` refuses a scope whose leaf the actor does not hold, under `api.authorize: 'scopes'`
  too, so a key never holds more than its creator.

### Keys of another table

`KeyService` holds the key rules for the table of another module, such as the partner keys. The
table needs the columns `id`, `tenantId`, `prefix`, `hash`, `lastUsedAt` and `revokedAt`, and may
have `expiresAt`. `ApiKeyService` uses it for `api_keys`.

```ts
const keys = new KeyService(db, deviceKeys, {
  format: new KeyFormat({ prefix: 'dev_', lookupLength: 8, separator: '', secretLength: 35, alphabet: 'base64url' }),
  person: (row) => row.createdBy,
  accounts: () => (c.has(ACCOUNTS) ? c.get(ACCOUNTS) : undefined),
});
```

| Method | What it does |
|---|---|
| `mint(values, { tx }?)` | Inserts a row with a new key and gives `{ key, row }`. The key shows once. |
| `verify(key)` | The row of a live key, else undefined. A person whose account is not active gives 403 `api.key.suspended`. Writes `last_used_at` at most once per `touchSeconds` (60). |
| `rotate(tenantId, id, change?, { tx }?)` | A new secret on the same row. `change(row)` gives more columns to set, or throws to refuse. |
| `revoke(tenantId, where, set?, { tx }?)` | Revokes the live keys that match, and gives their rows. |

### Keys managed by a key

`listFor`, `createFor`, `rotateFor` and `revokeFor` take the caller `ApiActor`. Only an API key
caller may use them (403 `api.key.caller`), so a key never outlives a sign-out or a revoked grant.
A new or managed key must be no stronger than the caller, by leaf: 403 `api.key.not-held`. Under
`api.authorize: 'scopes'` the caller key alone bounds the new key; under `rbac` the user must also
hold each leaf. A new key ends no later than the caller: `createFor` gives it the caller's
`expiresAt` by default, and a later `expiresAt` gives 400 `api.key.expiry`. `createFor` writes
the caller key in `parent_key_id`. `rotateFor` rotates only the caller key or a key it created
(403 `api.key.not-child`), and the rotated key ends no later than the caller key, so a short-lived
key cannot rotate a lasting key and get its secret. A key of another
user or a revoked one gives 404 `api.key.not-found`. `listFor` marks the calling key with
`current: true`. `keyEndpoints({ read, write })` gives the four endpoints with
`authorize: 'scopes'`; mount them in a versioned table:

```ts
const keys = keyEndpoints({ read: 'keys.read', write: 'keys.write' });
r.api({ version: 'v1', auth: 'api-key' }, (a) => {
  a.get('/keys', keys.list);
  a.post('/keys', keys.create);
  a.post('/keys/:id/rotate', keys.rotate);
  a.delete('/keys/:id', keys.revoke);
});
```

### Scope-only mode for users without roles

Under `api.authorize: 'scopes'`, a key or token caller needs only the scope. The user still needs
each leaf of a scope to create a key in a session (`api.key.not-held`) or to approve an OAuth
grant. A user without a role holds no leaf, so that user cannot create a key or grant a token.

A project whose users have no roles must give each user a default role with the leaves
of its key and token scopes. The `rbac` module has no config key for a default role. Give the role
in two places:

1. A seed for the users that exist. It runs as the system actor: it creates the role, grants the
   leaves and assigns the role to each user.
2. A handler of the `auth` event `userCreated` (outbox name `auth.user_created`) for each new
   user. `assign` writes no second row, so a second delivery of the event is safe.

```ts
import { userCreated } from '@launchwrighthq/auth';
import { RBAC } from '@launchwrighthq/rbac';

// The seed. `apiLeaves` lists the leaves that the keys and the tokens of the project name.
const rbac = app.get(RBAC);
const system = { userId: 'seed', tenantId, via: 'system' as const };
const member = await rbac.createRole(system, { slug: 'member', label: 'Member', tenantId });
await rbac.grant(system, member.id, apiLeaves);
for (const userId of existingUserIds) await rbac.assign(system, userId, member.id, tenantId);

// In boot() of an app provider: each new user gets the role.
app.events.on(userCreated, async ({ userId, tenantId }) => {
  await app.get(RBAC).assign({ userId: 'system', tenantId, via: 'system' }, userId, memberRoleId, tenantId);
});
```

### Bad-bearer limit

Config `api.badBearer` (a rate such as `30/15min`, or a `ratelimit` policy name) limits failed keys
and tokens per client address, on the `api-key` guard and on `/mcp`. An address over the limit gets
429 `api.rate.limited` with `Retry-After` before its bearer is checked, a good bearer included.
Only a failed bearer counts. The count lives in the store of the `ratelimit` module, so every
replica sees one block. A policy name is peeked before and taken after a failure. An inline rate
becomes the policy `inline:api.bad-bearer` (fixed window by `ip`, `onStoreError: 'deny'`) through
`RATE_POLICIES.inline`, so a store outage refuses every bearer with 429 and never opens key
guessing. A named policy for `badBearer` sets `onStoreError: 'deny'` for the same reason.
Without the `ratelimit` module, a bearer request fails with `api.rate.store` (inline rate) or
`api.rate.policy` (policy name).

The provider adds `apiKeyGuard` to `HTTP_GUARDS`. It handles routes with `auth: 'api-key'` and
declares `enforces: ['auth']`. With a `Bearer lw_...` header, it sets `ctx.actor` to
`{ id, userId, tenantId, via: 'api-key', scopes, scopeLeaves, keyId }`, binds `TENANT_SCOPE`
and sets the ambient tenant of the queries.
When the host of the request already bound a tenant, a key of another tenant gives 403
`api.key.tenant`, and the message names no tenant. With config `db.defaultTenant`, that tenant is
the default tenant. On a host with no tenant, the key sets the tenant.
`scopeLeaves` holds each scope through `api.scopes.aliases`. A forward route of the `http` module
signs those leaves under `v2`, so a Python app checks them. A bad key gives
401 `api.key.invalid` with `WWW-Authenticate: Bearer error="invalid_token"`. Without a key, a route
whose only method is `api-key` gives 401 `api.key.missing` with `WWW-Authenticate: Bearer`. Config
`api.keys.wwwAuthenticate: false` leaves out the header of both, for clients of an API that never
sent it. The 401 of `/mcp` keeps its header. A route with more methods, for example
`['session', 'api-key']`, goes on to the other guards. Those guards must refuse a request that has
no actor.

## Idempotency keys

An `Idempotency-Key` header on `POST`, `PUT`, `PATCH` or `DELETE` makes the call run once per caller
and key. The table `api_idempotency` keeps the key, the tenant, the caller, the SHA-256 of the
method, the path and the input, and the response. A row lives `api.idempotency.ttlHours` (24).

- The same key with the same request gives the stored response with `Idempotent-Replayed: true`.
- The same key with another request gives 422 `api.idempotency.mismatch`.
- The same key while the first request runs gives 409 `api.idempotency.running`.
- A refusal (4xx) frees the key, so the client can retry with it. With
  `idempotency: { keepRefusals: true }`, a 4xx `HttpError` of the handler completes the key: a
  repeat gives the same status and body with `Idempotent-Replayed: true`, and the handler does not
  run again. The other headers of the refusal are not stored. A 408, 425 or 429, a `Response`, and a
  refusal before the handler (rate, permission, gate, input) still free the key.
- A server fault (5xx) can come after a write, so the key stays taken. A repeat gives the same status
  and code with `Idempotent-Replayed: true`. The client reads the state, then uses a new key.
- A key that is not 1 to 255 visible ASCII characters gives 400 `api.idempotency.key`.
- A call without a user counts by client address in the tenant of the request (`requestTenant`), so
  two tenant hosts never share a key.

`IdempotencyStore.prune()` deletes expired rows of every tenant. An endpoint with
`idempotency: false` leaves the header to its handler (see Endpoints).

## MCP server

`POST /mcp` is JSON-RPC 2.0 over HTTP. It is stateless and answers JSON only, with no event stream.
It takes one message or a batch of 1 to 100. A body of notifications only gives 202.

- Methods: `initialize`, `ping`, `tools/list`, `tools/call`, and the resource and prompt methods below.
- `initialize` gives `serverInfo` with `api.mcp.name`, `api.title` and the version: config
  `api.mcp.serverVersion`, else `version` of config section `stamp`. `api.mcp.instructions` is a
  text, or a function of the request context (`McpInstructions`) that each `initialize` calls, so
  the text can follow live config. No other method calls it.
- Auth: a `Bearer lw_...` API key or a `Bearer lwo_at_...` OAuth access token (see
  `api.oauth.tokenPrefixes`). A key or token of another tenant than the one of the request host gives
  403 `api.key.tenant`. The actor has
  `via: 'mcp'`, so the audit rows show the channel. Without a valid bearer: 401 with
  `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource"`.
- Tools: each catalogue entry with `mcp` set. `tools/list` shows only the tools the caller may call.
  A hidden tool and a missing tool give the same error, `Unknown tool`.
- `mcp: { confirm: true }` adds a required `confirm` argument (`const: true`). A call without it
  gives a tool error `api.mcp.confirm` and changes nothing.
- The title of a tool is the endpoint `title`, else `summary`. Its description is the summary,
  then the description.
- A GET tool is read-only. Another tool gets `destructiveHint` for DELETE and `idempotentHint` for
  PUT and DELETE, unless `mcp: { annotations: { destructive, idempotent } }` sets them. Annotations
  on a GET tool throw `api.mcp.annotations`.
- An unsafe tool takes an `idempotencyKey` argument with the rules of the header. With config
  `api.mcp.idempotencyArgument: false`, or `idempotency: false` on the endpoint, the tool has no
  such argument, and an `idempotencyKey` argument goes to the input like any other.
- The input schema of a tool is the JSON Schema that zod gives for `input`.
  `mcp: { inputSchema }` replaces it with a JSON Schema as it is, for example the output of the
  converter of an older server. The tool still adds `confirm` and `idempotencyKey` where they apply.
  The endpoint still parses the arguments with `input`.
- A refusal is a tool result with `isError: true` and `{ code, message, ...fields, retryAfter? }`:
  the wire code, and the fields of the error as the HTTP body has them (`fields` of an input error,
  the `fields` of an `HttpError`). `retryAfter` comes from `Retry-After`. When `HTTP_ERROR_BODY` of
  `http` is bound, it shapes the refusal from the same facts and the request context of the tool's
  route. A shaped `{ error: { ... } }` gives its inner object; any other value is the result as it
  is. A shaper that throws keeps the default refusal and logs `api.mcp.error_body.failed`.
- An MCP tool needs an object input schema. `apiRoutes` throws `api.mcp.input` otherwise.

### Resources

Append `McpResource` objects (`{ uri, name, title?, description?, mimeType, read(ctx) }`) to
token `MCP_RESOURCES`. With one resource or more, `initialize` adds `capabilities.resources`, and
the server answers three methods:

| Method | Answer |
|---|---|
| `resources/list` | `{ resources: [{ uri, name, title?, description?, mimeType }] }` |
| `resources/read` | `{ contents: [{ uri, mimeType, text }] }`, the text of `read(ctx)`. An unknown URI gives error -32002. |
| `resources/templates/list` | `{ resourceTemplates: [] }` |

Two resources with one URI throw `api.mcp.resource`. Without a resource, the three methods give
-32601.

```ts
app.instance(MCP_RESOURCES, [
  ...(app.has(MCP_RESOURCES) ? app.get(MCP_RESOURCES) : []),
  { uri: 'notes://reference', name: 'reference', mimeType: 'text/markdown', read: () => referenceMarkdown() },
]);
```

`visible(ctx)` on a resource hides it from a caller when it gives false. The lists leave it out,
and `resources/read` answers as for an unknown URI. `capabilities.resources` stays.

### Prompts

Append `McpPrompt` objects (`{ name, title?, description?, arguments?, visible?(ctx), text(args,
ctx) }`) to token `MCP_PROMPTS`. With one prompt or more, `initialize` adds `capabilities.prompts`,
and `/mcp` answers `prompts/list` and `prompts/get`. A missing required argument gives error -32602.
Without prompts, both methods give -32601. Two prompts with one name throw `api.mcp.prompt`.
`visible(ctx)` hides a prompt as it hides a resource.

```ts
app.instance(MCP_PROMPTS, [
  ...(app.has(MCP_PROMPTS) ? app.get(MCP_PROMPTS) : []),
  { name: 'summary', arguments: [{ name: 'id', required: true }], text: ({ id }) => `Summarize note ${id}.` },
]);
```

### Servers of other hosts

A module that runs a second MCP server on its own host, such as the host of a console kind, appends
an `McpHost` to token `MCP_HOSTS`: `{ name, matches(ctx), mcp, authorizationServer,
protectedResource }`. `POST /mcp` and the two metadata documents of a request go to the first host
whose `matches` is true, else to the server of the module.

Such a server builds `new McpServer(ctx, entries, info, log, opts)`. `opts.filter(entry)` hides a
tool as a tool that the caller may not call. `opts.resources` replaces `MCP_RESOURCES`.
`opts.prompts` gives its prompts. Such a server does not read `MCP_PROMPTS`.

`registerHandlerOf(issuer)` and `tokenHandlerOf(issuer)` give `POST /oauth/register` and
`POST /oauth/token` for a second `OAuthService`: `issuer` is `{ service(ctx), scopes?(ctx),
rate?(ctx, route) }`.

## OAuth 2.1 for MCP clients

1. The client registers at `POST /oauth/register` with `redirect_uris`. Each redirect must be
   `https`, or `http` on `127.0.0.1`, `localhost` or `[::1]`, with no fragment. Only public clients:
   `token_endpoint_auth_method` is `none`.
2. The client sends the user to `GET /oauth/authorize` with `response_type=code`,
   `code_challenge_method=S256` and a 43 character `code_challenge`. Other methods give an error.
   `scope` is a space-separated list of permission leaves. No scope: the token acts with all the
   user's leaves. An unknown client or redirect gives 400 JSON; other faults go to the redirect.
3. With `api.oauth.consentUrl`, a valid request goes to that page with the same query. Else, or
   with `Accept: application/json`, the answer is the request summary for a consent page.
4. The consent page posts the same fields and `decision` (`allow` or `deny`) to
   `POST /oauth/authorize`. This route needs `ctx.actor`; set `api.oauth.consentAuth` (for
   example `session`) so a guard sets it. The user must hold each scope, else the redirect carries
   `invalid_scope`. A form post gets 303; a JSON post gets `{ redirect }`. The redirect carries
   `code`, `state` and `iss`.
5. The client calls `POST /oauth/token` with `grant_type=authorization_code`, `code`, `client_id`,
   `redirect_uri` and `code_verifier`. The first attempt spends the code. A spent code that comes
   back revokes every token of that code.
6. `grant_type=refresh_token` rotates the refresh token. A used refresh token that comes back
   revokes the family.

### OAuth options

Each option is off by default.

| Config `api.oauth.` | Effect |
|---|---|
| `rateLimit.register`, `rateLimit.token` | A rate or a policy per client address on `POST /oauth/register` and `POST /oauth/token`. Over it: 429 `api.rate.limited`. |
| `nativeRedirects` | A redirect may use a private-use scheme of a native app, for example `cursor://` (RFC 8252 7.1). `javascript:`, `data:`, `file:`, `vbscript:`, `blob:`, `about:`, `ws:`, `wss:` and `ftp:` stay refused. |
| `metadataDocuments` | A `client_id` that is an `https` URL with a path names a client ID metadata document. The module reads it through `safeFetch`, at most 64 KiB in 3 s, and again after an hour. Its `client_id` must be its own URL. The metadata gets `client_id_metadata_document_supported: true`. |
| `grants.enabled`, `grants.max` | A code exchange writes an `api_oauth_grants` row, and its tokens carry the grant id. `GET /oauth/grants` lists the connected apps of the signed-in user; `DELETE /oauth/grants/:id` ends one and its tokens (`revoked_reason = 'user'`). At `max` live grants, a new consent gets `access_denied`. |
| `storedRequests` | `GET /oauth/authorize` stores the checked request (`api_oauth_requests`, it lives `codeTtlSeconds`) and sends only `request=<id>` to the consent page. `GET /oauth/requests/:id` gives `{ id, client: { client_id, name, registered_at }, redirect_uri, scopes, state, expires_at }`; `POST /oauth/requests/:id` with `decision` decides it once. A second decision gives 409 `api.oauth.request.decided`. |

`scopes_supported` of both metadata documents lists the leaves and the scope aliases, sorted.
Config `api.oauth.scopes` sets the list and its order instead, for example the grantable scopes
from the weakest to the strongest. With it, the register answer has `scope`: the same list,
separated by spaces. Each entry must be a permission leaf or an alias of `api.scopes.aliases`, else
boot fails.

`approve(actor, req, issuer?, { tx?, scopes? })` and `decide(actor, id, decision, issuer?, { tx?,
scopes? })` grant the asked scopes by default. `scopes` grants that list in its order instead, for
example the scopes of a consent level that the consent page picks. The user must hold each leaf,
else the redirect carries `invalid_scope`. The token answer and the grant keep the list.
An empty list, or an entry that is not a leaf or an alias, throws `api.oauth.scopes`, and `decide`
then leaves the request undecided.

Codes and tokens are random, and the tables keep only their SHA-256. A code lives
`api.oauth.codeTtlSeconds` (600), an access token `accessTtlSeconds` (3600), a refresh token
`refreshTtlDays` (30).

An access token starts with `api.oauth.tokenPrefixes.access` (`lwo_at_`) and a refresh token with
`tokenPrefixes.refresh` (`lwo_rt_`). The module mints new tokens with these prefixes. `/mcp`
refuses an access token, and `POST /oauth/token` a refresh token, without its prefix. An app that
copies the tokens of an older system into `api_oauth_tokens`, with the SHA-256 of each whole token,
sets the prefixes of that system, so its live tokens keep working. A prefix has 2 to 16 url-safe
characters and ends in `_`. An access prefix that starts with `api.keys.prefix` fails boot, because
`/mcp` gives such a bearer to the key check.

A code starts with `tokenPrefixes.code` (`lwo_c_`) and 43 random characters. A client id starts
with `tokenPrefixes.client` (`lwc_`). Its body is 24 random characters, or a uuid with
`api.oauth.clientIdBody: 'uuid'`. These two only shape new values: an exchange finds a code by its
hash, and a client by its id.

## Typed client and `lw contract`

`lw contract [out]` imports the route sources, builds the catalogue and writes the files below.
The default route source is `<path>/src/routes.mts` of each `node` app of section `apps` that has
the file. The command option `sources` replaces it.

- `out` (default `packages/contract/src/api.gen.mts`): a typed `fetch` client per version.
- `contracts/api/<version>.openapi.json`: the OpenAPI document of each version.
- `contracts/db/snapshot.json`: the merged schema snapshot, from the sources of `lw db schema`.
- `contracts/apps.json`: the resolved apps (`runtime`, `path`, `modules`, `processes` with
  `command`, `port` and `lanes`). Python reads it with `launchwright.kernel.load_apps(root)`.
  An app without a `modules` list gets each module of `modules` that has a package for its
  runtime: `languages` of the module manifest holds `py` for `python`, `ts` for `node` and `web`.
  The file also holds the module `sections` that `lw apps contract` writes. The CLI
  gives the command the `appsSections` option for them. Without the option, the command keeps
  the sections of the current file.
- `tables.py` from that snapshot (the renderer of `launchwright.db`, run with
  `uv run --no-sync python`) and `api_client.py`, the Python client with the same names in snake
  case. They go to each folder of `contract.python`. Without `contract.python`, they go to each
  package of each `python` app (`<path>/src/<package>/` with an `__init__.py`).
- `api.gen.mts` in each folder of `contract.ts`. Without `contract.ts`, the only TS client is
  `out`, the shared package that every `node` and `web` app imports.
- `contracts/config.json` when the project has module `config`: the TS config registry with the
  keys of the Python modules of `config.pythonKeys` merged in, as `lw config export` writes it.
  The CLI gives the command the `configDocument` option for it. `lw contract` writes the config
  document to the file of setting `config.document` (default `contracts/config.json`).

```ts
contract: { python: ['packages/core/src/core/db'], ts: ['packages/web/src'] },
```

`lw contract --check` writes nothing and exits 1 when a file is stale.

## `lw api import`

`lw api import <openapi.json> [out] [--name <Name>] [--check]` reads the OpenAPI 3 document of
another service, for example a FastAPI app, and writes one TS file (default
`packages/contract/src/<file name>.gen.mts`):

- one type per component schema, with the prefix `<Name>`;
- `<Name>Operations`: the input (path, query and `body`) and the answer of each `operationId`;
- `create<Name>Client({ baseUrl, fetch?, headers? })`: one function per operation. A non-2xx
  answer throws `<Name>Error` with `status` and `body`;
- `fake<Name>(handlers)`: an in-process `fetch` for the client. An operation answers from its
  handler, else from the example or a sample of its answer schema. An unknown route gives 404.

`--check` writes nothing and exits 1 when the file is stale. An operation without `operationId`
fails with `api.import.operation`; a file that is not OpenAPI 3 fails with `api.import.document`. A Drizzle schema edit makes
the snapshot and `tables.py` stale, so the check fails until `lw contract` runs.

The Python client: `ApiClient(base_url, headers=..., client=httpx.Client())`, then
`client.v1.notes.list({"page": 2}, idempotency_key=None)`. A refusal raises `ApiClientError`. An
upload takes the file first: `content` (bytes or an iterable of bytes) for `binary`, `files` (as
httpx takes it) for `multipart`. It has no `idempotency_key`.

The client has one object per version, one per resource and one function per endpoint:
`api.v1.notes.list(input, { idempotencyKey })`. A route id with a dot names the function
(`notes.list`). Else the path after the version names it: `GET /notes` is
`notes.list`, `GET /notes/:id` is `notes.get`, `POST /notes` is
`notes.create`, `POST /notes/:id/publish` is `notes.publish`. Two endpoints with one
name throw `api.client.collision`. A refusal throws `ApiClientError` with `status` and `code`.

Each endpoint is also an exported function, named after the version, the resource and the action:
`v1NotesList({ baseUrl }, input, options)`. `createClient` calls these functions. A page that
imports only the functions it needs lets the bundler drop the others.

`CallOptions` has `idempotencyKey`, `signal`, `headers` and `keepalive`. `keepalive: true` lets the
call finish after the page closes, and a browser then limits the body to 64 KiB. An upload takes the
file first: `api.v1.photos.replace(blob, { id })`, with a `Blob` for `binary` and a `FormData` for
`multipart`. Its options have no `idempotencyKey`, because the module keeps none for an upload.

## Config keys

Section `api`:

| Key | Default | Meaning |
|---|---|---|
| `title`, `description` | `API`, empty | The title of the docs, OpenAPI and `llms.txt`. |
| `baseUrl` | the request origin | The public origin, for example `https://api.example.com`. |
| `versions.<v>` | active | `{ status: active, deprecated or retired, deprecatedAt?, sunset?, replacement? }`. |
| `rateLimit` | none | One bucket per caller across all endpoints: a rate such as `600/min`, or a `ratelimit` policy name. Absent: policy `api.default` when it exists. |
| `validateOutput` | on unless env is `production` | Checks each result against the output schema. |
| `idempotency.ttlHours` | `24` | The life of an idempotency row. |
| `keys.touchSeconds` | `60` | The shortest time between two `last_used_at` writes of a key. |
| `keys.prefix`, `keys.lookupLength`, `keys.separator`, `keys.secretLength`, `keys.alphabet`, `keys.pattern` | `lw_`, `12`, empty, `32`, `base64url`, none | The key format. |
| `keys.wwwAuthenticate` | `true` | `false`: the 401 of the `api-key` guard has no `WWW-Authenticate` header. |
| `errorCodes` | `{}` | Module code to wire code. |
| `errorBody.default`, `errorBody.groups` | `nested`, `{}` | The error body shape, per route group or version. |
| `authorize` | `rbac` | `scopes`: a key or token caller needs only the scope. |
| `scopes.aliases` | `{}` | A wire scope name and the leaf it names. |
| `badBearer` | none | A rate or a policy for failed bearers per client address. |
| `mcp.name` | `launchwright` | The server name of `initialize`. |
| `mcp.instructions` | none | The instructions of `initialize`: a text, or a function of the request context that each `initialize` calls. |
| `mcp.serverVersion` | none | The `serverInfo.version` of `initialize`. Absent: `version` of config section `stamp`. |
| `mcp.batchMax` | `100` | The most messages of one JSON-RPC batch. A larger batch gets 400. |
| `mcp.idempotencyArgument` | `true` | An unsafe tool takes the `idempotencyKey` argument. `false`: no such argument. |
| `mcp.version` | refused | Removed. Boot fails with the key `api.mcp.version`: set `mcp.serverVersion`, else the MCP server names the version of config section `stamp`. |
| `oauth.codeTtlSeconds`, `oauth.accessTtlSeconds`, `oauth.refreshTtlDays` | `600`, `3600`, `30` | Lifetimes. |
| `oauth.tokenPrefixes.access`, `oauth.tokenPrefixes.refresh` | `lwo_at_`, `lwo_rt_` | The prefix of new access and refresh tokens. A token without its prefix is refused. Set them to keep migrated tokens. |
| `oauth.tokenPrefixes.code`, `oauth.tokenPrefixes.client` | `lwo_c_`, `lwc_` | The prefix of new codes and client ids. |
| `oauth.clientIdBody` | `random` | The body of a new client id after its prefix: `random` (24 characters) or `uuid`. |
| `oauth.scopes` | none | The ordered `scopes_supported` of both metadata documents and `scope` of the register answer. Absent: every leaf and alias, sorted, and no `scope`. |
| `oauth.metadataMaxBytes`, `oauth.metadataTimeoutMs`, `oauth.metadataFreshMs` | `65536`, `3000`, `3600000` | The read of a client ID metadata document: the largest body, the timeout, and the time before a new read. |
| `oauth.uriMax` | `2048` | The longest redirect URI and client ID URL, in characters. |
| `oauth.grants.touchMs` | `60000` | The shortest time between two `last_used_at` writes of a grant. |
| `oauth.consentUrl`, `oauth.consentAuth` | none | The consent page and the auth method of the decision route. |
| `oauth.rateLimit.register`, `oauth.rateLimit.token` | none | Rates per client address. |
| `oauth.nativeRedirects`, `oauth.metadataDocuments`, `oauth.storedRequests` | `false` | See OAuth options. |
| `oauth.grants.enabled`, `oauth.grants.max` | `false`, none | See OAuth options. |
| `routes.prefix`, `routes.disable`, `routes.replace` | none | Moves, turns off or replaces the module routes. |
| `routes.options.<id>` | none | The `admission`, `rateLimit`, `bodyLimit` and `timeout` of one module route. |

A bad key fails `app.boot()` with `BootError` that names the key, for example
`api.versions.v1.status`. The provider requires `db`, `http`, `rbac` and `audit`.

## Tables

Each table belongs to module `api`; the table map can rename it.

| Key | Default name | Tenant | Content |
|---|---|---|---|
| `keys` | `api_keys` | yes | `user_id`, `name`, `prefix` (unique), `hash`, `scopes`, `last_used_at`, `expires_at`, `revoked_at` |
| `idempotency` | `api_idempotency` | yes | `caller`, `key` (unique with tenant and caller), `request_hash`, `status`, `body`, `expires_at` |
| `oauth_clients` | `api_oauth_clients` | no | `client_id` (unique), `name`, `redirect_uris`, `metadata_url`, `fetched_at` |
| `oauth_grants` | `api_oauth_grants` | yes | `client_id`, `user_id`, `scopes`, `resource`, `last_used_at`, `revoked_at`, `revoked_reason` |
| `oauth_requests` | `api_oauth_requests` | no | `client_id`, `redirect_uri`, `code_challenge`, `scopes`, `state`, `resource`, `expires_at`, `decision`, `decided_at` |
| `oauth_codes` | `api_oauth_codes` | yes | `client_id`, `user_id`, `code_hash`, `code_challenge`, `redirect_uri`, `scopes`, `resource`, `expires_at`, `used_at` |
| `oauth_tokens` | `api_oauth_tokens` | yes | `family`, `client_id`, `user_id`, `kind`, `hash`, `scopes`, `expires_at`, `used_at`, `revoked_at` |

A key, a code or a token names its tenant, so `verify` reads these tables across tenants. Every
other query goes through `scopedQuery` with the tenant.

## Drivers

The module has no driver kind.

## Example

```ts
// apps/api/src/http/notes.mts
import { endpoint, z } from '@launchwrighthq/api';

export const publishNote = endpoint({
  summary: 'Publish a note',
  input: z.object({ id: z.string().uuid() }),
  output: Note,
  permission: 'notes.publish',
  audit: true,
  mcp: { confirm: true },
  async handle({ input, ctx }) {
    return ctx.get(NOTES).publish(input.id, ctx.actor);
  },
});

// apps/api/src/server.mts
import { apiProvider, apiRoutes, buildCatalogue } from '@launchwrighthq/api';
import { buildHonoApp, entries } from '@launchwrighthq/http';
import table from './routes.mts';

const app = createApp({
  providers: [dbProvider, httpProvider, rbacProvider, auditProvider, apiProvider],
  config: { db: { url }, api: { title: 'Notes API', versions: { v1: { status: 'deprecated', sunset: '2027-06-30', replacement: 'v2' } } } },
});
await app.boot();
const catalogue = buildCatalogue([table]);
entries.node(buildHonoApp(app, [table, apiRoutes(app, catalogue)]), 3000);
```

## User data

`api_keys` and the OAuth grants, codes and tokens key rows by `user_id`. They hold ids, scopes,
times and the hash of each secret, and no personal column. The export leaves out each `hash`
column. An erased user reads as deleted, so the keys and the tokens of the user stop working.

## Tests

```bash
pnpm --filter @launchwrighthq/api test
pnpm --filter @launchwrighthq/api typecheck
```

The tests run on PGlite. `client.test.mts` writes the client of the fixture catalogue, compiles it
with a usage file through the TypeScript API, and calls the fixture app through it.

## Links

- Reference: [api](../../docs/site/reference/modules/api.md).
- Guide: [API Versions](../../docs/site/basics/api-versions.md).
