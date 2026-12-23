---
title: API Versions
sources:
  - modules/api/README.md
  - modules/api/ts/src/config.mts
  - modules/api/ts/src/services/versions.mts
  - modules/api/ts/src/services/catalogue.mts
  - modules/api/ts/src/services/endpoint.mts
  - modules/api/ts/src/services/oauth.mts
  - modules/api/ts/src/services/mcp.mts
  - modules/api/ts/src/services/idempotency.mts
  - modules/api/ts/src/commands/contract.command.mts
  - modules/http/ts/src/services/routes.mts
  - playground/apps/api/src/routes.mts
  - playground/apps/api/src/http/notes.mts
  - playground/launchwright.config.ts
synced:
  commit: dbca66e79
  hash: sha256:63e46bfbbbbfb5f45f64ab36b2505e0161761df5664545128420f564acf2e127
---

# API Versions

- [Introduction](#introduction)
- [Creating a Version](#creating-a-version)
- [Adding a New Version](#adding-a-new-version)
- [Deprecating a Version](#deprecating-a-version)
  - [Deprecating One Endpoint](#deprecating-one-endpoint)
- [Retiring a Version](#retiring-a-version)
- [The Catalogue](#the-catalogue)
  - [Docs and llms.txt](#docs-and-llms-txt)
  - [MCP Clients and OAuth Tokens](#mcp-oauth-tokens)
- [Typed Clients](#typed-clients)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

An API version is a route group. Its routes live under `/v1`, `/v2` and so on. A mobile app that a
store reviewed cannot update at once, so it pins its version and keeps working while the web app
moves on. When a version ends, the API tells its callers in headers first and answers 410 later.
This page ships a second version of the `podcasts` episodes list, deprecates the first and retires
an older one.

## Creating a Version {#creating-a-version}

`r.api({ version: 'v1' }, fn)` puts the routes of `fn` under `/v1` and gives each route its
`version`. The `podcasts` API starts with `v1`:

```ts
// apps/api/src/routes.mts
r.api({ version: 'v1', auth: ['session', 'api-key'] }, (a) => {
  a.get('/episodes', episodes.listEpisodes, { id: 'episodes.list' });
  a.post('/episodes', episodes.createEpisode, { id: 'episodes.create' });
});
```

The group takes the options of any group, see [Routing](routing.md#route-groups). A version name
matches `[a-z0-9][a-z0-9.-]*`. Give the handlers of an API group as `endpoint()` objects. The
catalogue reads only those. See [Validation](validation.md).

An API that had no version segment before keeps its paths with `path: false`. The routes below
answer at `/episodes`, and the catalogue, the typed client and the version states still see `v1`:

```ts
r.api({ version: 'v1', path: false }, (a) => {
  a.get('/episodes', episodes.listEpisodes, { id: 'episodes.list' });
});
```

## Adding a New Version {#adding-a-new-version}

A change that breaks a client goes into a new version. The list of `v1` answers `{ items, page }`.
Version `v2` answers `{ data, total }`. The two endpoints share the domain service, and each has
its own output schema:

```ts
// apps/api/src/http/episodes.mts
export const listEpisodesV2 = endpoint({
  summary: 'List published episodes, with a total',
  input: z.object({ page: z.number().int().min(1).default(1) }),
  output: z.object({ data: z.array(Episode), total: z.number().int() }),
  permission: null,
  async handle({ input, ctx }) {
    const { items, total } = await ctx.get(EPISODES).listWithTotal(input);
    return { data: items, total };
  },
});
```

```ts
r.api({ version: 'v2', auth: ['session', 'api-key'] }, (a) => {
  a.get('/episodes', episodes.listEpisodesV2);
});
```

The `v2` route has no id. Route ids are unique in one table, and `episodes.list` belongs to `v1`.
A version needs only the endpoints that changed. A client of `v2` that needs an unchanged endpoint calls `v1`, or you add
the endpoint to `v2`.

## Deprecating a Version {#deprecating-a-version}

Config `api.versions` sets the state of a version. A version without an entry is active. A
deprecated version keeps answering. Each response gets headers that name the end date and the
successor:

```ts
// launchwright.config.ts
modules: {
  api: {
    versions: {
      v1: { status: 'deprecated', deprecatedAt: '2026-11-01T00:00:00Z', sunset: '2027-06-30', replacement: 'v2' },
    },
  },
},
```

A call to `GET /v1/episodes` answers 200 with these headers, and the normal body:

```text
deprecation: @1793491200
link: </v2/episodes>; rel="successor-version"
sunset: Wed, 30 Jun 2027 00:00:00 GMT
```

`Deprecation` holds `@` and the Unix seconds of `deprecatedAt`, or `true` without a date. `Sunset`
is the HTTP date of `sunset`. `Link` points at the same path in the replacement version. A
`replacement` that is not a version name, for example a URL, is used as it is.

### Deprecating One Endpoint {#deprecating-one-endpoint}

`deprecated: true` in `endpoint()` marks one endpoint. Its responses get `Deprecation: true`, and
the docs mark it. The version stays active:

```ts
export const listEpisodes = endpoint({
  summary: 'List published episodes',
  deprecated: true,
  permission: null,
  async handle({ ctx }) {
    return ctx.get(EPISODES).list();
  },
});
```

## Retiring a Version {#retiring-a-version}

Set `status: 'retired'` when the sunset date has passed. Each route of the version then answers
410 and runs no handler:

```ts
api: { versions: { v0: { status: 'retired', replacement: 'v1' } } },
```

The answer of `GET /v0/episodes`, with the header `link: </v1/episodes>; rel="successor-version"`:

```text
HTTP/1.1 410 Gone

{"error":{"code":"api.version.retired","message":"API v0 is retired. Use /v1/episodes.","replacement":"/v1/episodes"}}
```

Without `replacement`, the answer has the code and the message `API v0 is retired.` and no `Link`.
The version gate is a middleware in `HTTP_MIDDLEWARE`, so it runs before the guards. A caller with
no valid key still learns that the version is gone.

| State | Routes answer | Headers |
|---|---|---|
| `active` (default) | Normally. | None. |
| `deprecated` | Normally. | `Deprecation`, `Sunset` when set, and `Link` when a replacement is set. |
| `retired` | 410 `api.version.retired`. | `Link` when a replacement is set. |

> [!NOTE]
> Retire a version only after the traffic of that version stops. The `http.requests` counter has
> the tag `route`, and the path of a route holds its version. See
> [Logging and Metrics](logging-metrics.md#request-metrics).

## The Catalogue {#the-catalogue}

`buildCatalogue(tables)` collects each route whose handler is an `endpoint()`. An entry has an
`id`, a `method`, a `path`, a `version` and the endpoint. The catalogue drives the OpenAPI
documents, the Markdown docs, `llms.txt`, the MCP tools and the typed client, so a new endpoint
needs no second file. `apiRoutes(app, catalogue)` gives the routes that serve them. Add both to the
tables of the server:

```ts
// apps/api/src/main.mts
import { apiRoutes, buildCatalogue } from '@launchwrighthq/api';

const catalogue = buildCatalogue([table]);
const hono = buildHonoApp(app, [table, apiRoutes(app, catalogue)]);
```

The tool name of an entry is `mcp.name`, else the route id, else the method and the path. Two
entries with one tool name throw `api.catalogue.duplicate` when the catalogue builds.

### Docs and llms.txt {#docs-and-llms-txt}

| Route | Answer |
|---|---|
| `GET /openapi/<version>.json` | The OpenAPI 3.1 document of the version. |
| `GET /docs/<version>.md` | The Markdown reference of the version, grouped by tag. |
| `GET /docs/<version>/<tool>.md` | The Markdown page of one endpoint. |
| `GET /llms.txt` | For each version: the OpenAPI link, the reference link and one link per endpoint. |

An unknown or retired version answers 404 on the docs routes. Config `api.title`,
`api.description` and `api.baseUrl` set the title, the description and the public origin in these
documents.

`api.routes.options` sets the limits of a module route by id: `admission`, `rateLimit`, `bodyLimit`
and `timeout`. An unknown id throws `http.route.unknown` when the app builds its routes:

```ts
api: { routes: { options: { openapi: { rateLimit: '30/min' }, mcp: { admission: 'bulk' } } } },
```

### MCP Clients and OAuth Tokens {#mcp-oauth-tokens}

`POST /mcp` serves the tools of the catalogue to an MCP client. The client sends an API key or an
OAuth access token as its bearer. The module mints each OAuth token with a prefix of config
`api.oauth.tokenPrefixes`: `lwo_at_` for an access token and `lwo_rt_` for a refresh token. `/mcp`
refuses an access token without its prefix, and `POST /oauth/token` refuses such a refresh token. A
key or a token on the host of another tenant answers 403 `api.key.tenant`.

The `podcasts` API moves from an older server that minted `pc_oat_` and `pc_ort_` tokens. The move
copies each old token into `api_oauth_tokens` with the SHA-256 of the whole token. Then the config
sets the old prefixes:

```ts
// launchwright.config.ts
modules: {
  api: {
    oauth: { tokenPrefixes: { access: 'pc_oat_', refresh: 'pc_ort_' } },
  },
},
```

A connected client keeps its tokens, and its new tokens have the same form. A prefix has 2 to 16
url-safe characters and ends in `_`. An access prefix that starts with `api.keys.prefix` fails
boot, because `/mcp` gives such a bearer to the key check.

The old server had its own form for other answers too. These keys keep each form:

| Key | Keeps |
|---|---|
| `api.oauth.tokenPrefixes.code`, `.client`, `api.oauth.clientIdBody: 'uuid'` | The form of new codes and client ids, for example `pc_client_<uuid>`. |
| `api.oauth.scopes` | The order of `scopes_supported`, and `scope` in the register answer. |
| `api.mcp.serverVersion` | The `serverInfo.version` of `initialize`, in place of the `VERSION` file. |
| `api.mcp.instructions` as a function | Instructions that follow live config: `initialize` calls the function with the request context. |
| `mcp: { inputSchema }` on an endpoint | The tool input schema of the old converter, as it is. |
| `api.keys.wwwAuthenticate: false` | A key refusal without the `WWW-Authenticate` header. |
| `idempotency: false` on an endpoint | An `Idempotency-Key` that the handler stores itself. |
| `idempotency: { minLength, maxLength }` on an endpoint | A narrower key length in 1 to 255. A key outside it gives 400 `api.idempotency.key`. |
| `idempotency: { keepRefusals: true }` on an endpoint | A 4xx refusal of the handler as the answer of its key. A repeat gets the same status and body. |

Append prompts to the token `MCP_PROMPTS`, and the server of the module answers `prompts/list` and
`prompts/get`. A prompt or a resource can set `visible(ctx)`, which hides it from a caller.

A consent page that offers levels, such as read and write, grants the scopes of the level. It
calls `decide(actor, id, 'allow', undefined, { scopes })` of `OAUTH`, and the token gets that list
in its order.

A module can serve a second MCP server on its own host, such as the host of a console kind. It
appends an `McpHost` to the token `MCP_HOSTS`. `POST /mcp` and the two OAuth metadata documents of
a request go to the first host whose `matches(ctx)` is true. The server of that host is a
`new McpServer(ctx, entries, info, log, opts)`, where `opts.filter` hides a tool, `opts.resources`
replaces `MCP_RESOURCES`, and `opts.prompts` adds `prompts/list` and `prompts/get`. A second
`OAuthService` gets its register and token routes from `registerHandlerOf(issuer)` and
`tokenHandlerOf(issuer)`. The partner API of [Partners](../payments-growth/partners.md#partner-api)
works this way.

The second use of an authorization code ends the grant of the first use with every token of it.
`OAuthService.revokeToken({ token, client_id })` lets a client end its own grant (RFC 7009). An
unknown token counts as a success, and a token of another client gives `invalid_client`. The option
`keeps(tenantId, userId)` ends the grant of a person who lost access.

`KeyService` holds the key rules for the table of another module: `mint`, `verify`, `rotate` and
`revoke`. `ApiKeyService` uses it for `api_keys`, and `partners` for the partner keys.

## Typed Clients {#typed-clients}

`lw contract` imports the route sources, builds the catalogue and writes one typed client for all
versions and one OpenAPI file for each version. The default route source is
`<path>/src/routes.mts` of each `node` app of the `apps` section, `apps/api/src/routes.mts` by
default. A project with the `v1` and `v2` groups of this page, and no Python app, prints:

```text
wrote packages/contract/src/api.gen.mts
wrote contracts/api/v1.openapi.json
wrote contracts/api/v2.openapi.json
5 endpoints in 2 versions
```

The command also writes `contracts/apps.json`, the resolved apps that Python reads with
`load_apps(root)`. An app without a `modules` list gets each module that has a package for its
runtime: `languages` of the module manifest holds `py` for `python`, and `ts` for `node` and `web`.
A project with a Python app also gets the module `sections` in the file, which Python
`load_settings` reads. The command writes them as `lw apps contract` does, and prints one
`sections.<path>` line for each value that it leaves out.
A project with the `db` module also writes `contracts/db/snapshot.json`, and a
project with the `config` module writes the config document to the file of `config.document`,
`contracts/config.json` by default. A project with a Python app also
writes `tables.py` and `api_client.py` in each package of each `python` app. Config
`contract.python` and `contract.ts` name other folders for the Python files and for more copies of
`api.gen.mts`. Config key `db.python.tables` names one path for `tables.py`, and then the command
writes the file only there:

```ts
contract: { python: ['packages/core/src/core/db'], ts: ['packages/web/src'] },
```

`lw contract --check` writes nothing and exits 1 when a file is stale, so CI catches a forgotten
run:

```bash
lw contract
lw contract --check
```

The client has one object for each version, one for each resource and one function for each
endpoint. A route id with a dot names the function: `episodes.list` gives `list` on `episodes`.
A route with no such id takes its name from the path after the version. So `GET /v1/episodes` is
`api.v1.episodes.list(input)` and the `v2` route is `api.v2.episodes.list(input)`. Two endpoints of
one version with one client name throw `api.client.collision`.

Each endpoint is also an exported function, such as `v1EpisodesList({ baseUrl }, input)`. A page
that imports only these functions keeps the rest of the client out of its bundle. The call option
`keepalive: true` lets a last call finish after the page closes.

A refusal throws `ApiClientError` with `status` and `code`. A mobile build imports the client,
calls `api.v1`, and works until you retire `v1`. See [Pages and Loaders](pages-loaders.md#loaders)
for the client in a page.

## Testing {#testing}

The version gate is a function. A test binds it in `HTTP_MIDDLEWARE` with its own states and needs
no database. This test checks the three states of this page:

```ts
import { versionGate } from '@launchwrighthq/api';
import { buildHonoApp, HTTP_MIDDLEWARE, httpProvider, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';

const versions = {
  v0: { status: 'retired' as const, replacement: 'v1' },
  v1: { status: 'deprecated' as const, sunset: '2027-06-30', replacement: 'v2' },
  v2: { status: 'active' as const },
};

describe('the version gate', () => {
  let app: App;

  afterEach(async () => {
    await app.shutdown();
  });

  it('answers 410 for a retired version and marks a deprecated one', async () => {
    app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {} });
    await app.boot();
    app.instance(HTTP_MIDDLEWARE, [versionGate(() => versions)]);
    const table = routes((r) => {
      for (const version of Object.keys(versions)) r.api({ version }, (a) => a.get('/episodes', () => ({ version })));
    });
    const hono = buildHonoApp(app, [table]);

    const retired = await hono.request('/v0/episodes');
    expect(retired.status).toBe(410);
    expect(retired.headers.get('link')).toBe('</v1/episodes>; rel="successor-version"');
    const deprecated = await hono.request('/v1/episodes');
    expect(deprecated.status).toBe(200);
    expect(deprecated.headers.get('sunset')).toBe('Wed, 30 Jun 2027 00:00:00 GMT');
    expect((await hono.request('/v2/episodes')).headers.get('deprecation')).toBeNull();
  });
});
```

The writes of `ApiKeyService` (`create`, `createFor`, `revoke`, `rotate`), `OAuthService` and
`IdempotencyStore` take an optional `{ tx }` and then run in the transaction of the caller. See
[Joining a Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module api](../reference/modules/api.md): config keys `versions`, `title` and `baseUrl`, and
  the exports `versionGate`, `buildCatalogue` and `apiRoutes`.
- [CLI commands](../reference/cli.md): `lw contract` and `lw api import`.
- [Routing](routing.md), [Validation](validation.md) and [Errors](errors.md): the pages about the
  routes and endpoints of a version.
