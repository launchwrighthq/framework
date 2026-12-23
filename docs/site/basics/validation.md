---
title: Validation
sources:
  - modules/api/README.md
  - modules/api/ts/src/config.mts
  - modules/api/ts/src/services/endpoint.mts
  - modules/api/ts/src/services/errors.mts
  - modules/http/ts/src/services/context.mts
  - modules/http/ts/src/testing/index.mts
synced:
  commit: 616547c53
  hash: sha256:e81202e4e9aacaf4db3a9f53401c143545c89bc990a9b0ef077a215c40e6a3a5
---

# Validation

- [Introduction](#introduction)
- [Declaring Input](#declaring-input)
  - [Where Input Comes From](#where-input-comes-from)
  - [Defaults and Text Values](#defaults-and-text-values)
  - [Files](#files)
- [Validation Errors](#validation-errors)
- [Rules Across Fields](#rules-across-fields)
- [Checking the Output](#checking-the-output)
- [Documenting an Endpoint](#documenting-an-endpoint)
- [Validating in a Plain Handler](#validating-in-a-plain-handler)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

An endpoint declares its input once, as a Zod schema. The `api` module parses each request with
that schema before the handler runs, so the handler gets typed and checked values. The same schema
feeds the OpenAPI document, the MCP tool and the typed client, so the contract and the check never
drift apart. A request that fails the schema answers 400 and never reaches your code. This page
validates the `createEpisode` endpoint of the `podcasts` API.

## Declaring Input {#declaring-input}

`endpoint()` and `z` come from `@launchwrighthq/api`. `z` is Zod 4. The `input` field takes a
schema, and `handle` gets the parsed value:

```ts
// apps/api/src/http/episodes.mts
import { endpoint, z } from '@launchwrighthq/api';
import { EPISODES } from '../domain/episodes/tokens.mts';

const Episode = z.object({ id: z.string(), title: z.string() });

export const createEpisode = endpoint({
  summary: 'Create an episode',
  input: z.object({
    title: z.string().min(1).max(200),
    podcastId: z.string().uuid(),
    durationSeconds: z.number().int().min(1),
  }),
  output: Episode,
  permission: 'episodes.write',
  status: 201,
  async handle({ input, ctx }) {
    return ctx.get(EPISODES).create(input);
  },
});
```

An endpoint with no `input` takes an empty object. `permission` is required: give a leaf, or `null`
for a public endpoint. [Guards](guards.md) explains permissions.

### Where Input Comes From {#where-input-comes-from}

The schema parses one object that merges the query, the JSON or form body and the path parameters.
So the schema of `POST /v1/episodes/:id/publish` lists `id` next to the body fields.

One key in two sources with two values is refused with 400 `http.input.conflict`, so a body field
never replaces a path parameter. A query name or a form field repeated with two values, such as
`?page=1&page=2`, is refused with the same code. A proxy that reads the first value and a handler
that reads the last would act on two inputs. The message names the key and holds no value.
[Requests and Responses](requests-responses.md#reading-input) lists each case.

### Defaults and Text Values {#defaults-and-text-values}

A query value and a path parameter are text. The endpoint parses a number or a boolean field from
that text before it checks the schema, so `?page=2` gives the number 2. A number is a plain
decimal: digits, with an optional `-` before them and an optional fraction after them. `?page=1e3`,
`?page=0x10` and `?page=+5` answer 400 `api.input.invalid`. A field of the body keeps its JSON type.
The list endpoint of the `podcasts` API uses a default for the page:

```ts
export const listEpisodes = endpoint({
  summary: 'List published episodes',
  input: z.object({
    page: z.number().int().min(1).default(1),
    published: z.boolean().optional(),
  }),
  output: z.object({ items: z.array(Episode), page: z.number().int() }),
  permission: null,
  async handle({ input, ctx }) {
    return ctx.get(EPISODES).list(input);
  },
});
```

`GET /v1/episodes?page=2&published=true` gives `{ page: 2, published: true }`. `GET /v1/episodes`
gives `{ page: 1 }`.

### Files {#files}

`upload: 'binary'` takes one file as the whole body, and `upload: 'multipart'` takes a form with
files. The schema then parses the query and the path values only, and the handler reads the file from
`ctx.req`. The OpenAPI document and the typed clients know the file:

```ts
export const putCover = endpoint({
  summary: 'Replace the cover of an episode',
  input: z.object({ id: z.string() }),
  permission: 'episodes.write',
  upload: 'binary',
  async handle({ input, ctx }) {
    return ctx.get(COVERS).put(input.id, ctx.req.body);
  },
});
```

Mount it on `POST`, `PUT` or `PATCH`. The route option `bodyLimit` sets the largest file. An upload
is no MCP tool, and the module stores no `Idempotency-Key` for it. With `csrf: 'origin'`, an upload
must name its origin with `Origin` or `Sec-Fetch-Site: same-origin`, else it gets 403
`http.csrf.origin`.

## Validation Errors {#validation-errors}

A bad input answers 400 with the code `api.input.invalid`. The body lists each bad field under
`fields`, with the messages of Zod. A field with a nested path joins the names with a dot, for
example `guests.0.name`. This request breaks all three rules of `createEpisode`:

```bash
curl -X POST http://127.0.0.1:3000/v1/episodes \
  -H 'content-type: application/json' \
  -d '{"title":"","podcastId":"abc","durationSeconds":0}'
```

The answer, complete:

```text
HTTP/1.1 400 Bad Request

{
  "error": {
    "code": "api.input.invalid",
    "message": "The input is not valid",
    "fields": {
      "title": ["Too small: expected string to have >=1 characters"],
      "podcastId": ["Invalid UUID"],
      "durationSeconds": ["Too small: expected number to be >=1"]
    }
  }
}
```

The body is JSON as the server sends it, shown here with line breaks. A body that is not JSON
never reaches the schema. It answers 400 `http.body.invalid`. A client reads `fields` to mark the
bad inputs of a form. The message texts are for people and can change. A client branches on the
code and the field names.

## Rules Across Fields {#rules-across-fields}

A rule that needs two fields belongs in a `refine` on the object. An issue on the whole object
has the path `_` in `fields`. The `podcasts` API refuses a draft with a publish time:

```ts
const Schedule = z
  .object({ publishAt: z.string().datetime().optional(), draft: z.boolean().default(false) })
  .refine((v) => v.draft === false || v.publishAt === undefined, { message: 'A draft has no publish time' });
```

A request with `draft: true` and a `publishAt` answers 400 with
`"fields": { "_": ["A draft has no publish time"] }`.

## Checking the Output {#checking-the-output}

The `output` schema describes the result. It feeds the docs and the client. Config
`api.validateOutput` also checks each result against it. When the key is absent, the check runs in
every environment except `production`. A result that does not match answers 500 and writes one log
line with the code `api.output.invalid`. The caller sees only `http.internal`, because the bug is
yours and not the caller's.

```ts
modules: {
  api: { validateOutput: true },
},
```

An endpoint with no `output` skips the check and has no response schema in the docs.

## Documenting an Endpoint {#documenting-an-endpoint}

`summary` is required. `description`, `tags`, `examples` and `errors` go to the Markdown page and
to the OpenAPI operation of the endpoint. `examples` become the request and answer samples. Each
entry of `errors` becomes a response in the document:

```ts
export const createEpisode = endpoint({
  summary: 'Create an episode',
  tags: ['episodes'],
  input: CreateEpisode,
  output: Episode,
  permission: 'episodes.write',
  status: 201,
  examples: [{ title: 'A new episode', input: { title: 'Pilot', podcastId: '2f4b1d1e-5c1a-4b0e-9d63-0f6f0c1d7a11', durationSeconds: 1800 } }],
  errors: [{ status: 400, code: 'api.input.invalid', description: 'The input does not match the schema.' }],
  async handle({ input, ctx }) {
    return ctx.get(EPISODES).create(input);
  },
});
```

See [API Versions](api-versions.md#the-catalogue) for the pages that the catalogue builds.

## Validating in a Plain Handler {#validating-in-a-plain-handler}

A function handler gets `input` unchecked. Parse it with a schema and throw `HttpError` with the
facts. The `fields` option spreads into the error object, next to `code` and `message`:

```ts
import { type HandlerArgs, HttpError } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/api';

export function searchEpisodes({ input }: HandlerArgs): unknown {
  const parsed = z.object({ q: z.string().min(2) }).safeParse(input);
  if (!parsed.success) {
    throw new HttpError(400, 'episodes.input.invalid', 'The input is not valid', {
      fields: { q: parsed.error.issues.map((issue) => issue.message) },
    });
  }
  return parsed.data;
}
```

`q=a` answers `{ "error": { "code": "episodes.input.invalid", "message": "The input is not valid",
"q": ["Too small: expected string to have >=2 characters"] } }`. Prefer `endpoint()` for a public
route, because the schema then reaches the docs and the client.

## Testing {#testing}

A public endpoint (`permission: null`) runs with the `http` provider alone. A test builds the app,
sends a request and checks the 400 body. An endpoint with a leaf needs the `db`, `rbac` and `audit`
providers as well. See [Testing](../testing/getting-started.md).

```ts
import { endpoint, z } from '@launchwrighthq/api';
import { buildHonoApp, httpProvider, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';

const listEpisodes = endpoint({
  summary: 'List published episodes',
  input: z.object({ page: z.number().int().min(1).default(1) }),
  permission: null,
  async handle({ input }) {
    return input;
  },
});

describe('GET /v1/episodes', () => {
  let app: App;

  afterEach(async () => {
    await app.shutdown();
  });

  it('parses the page from the query text', async () => {
    app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {} });
    await app.boot();
    const table = routes((r) => r.api({ version: 'v1' }, (a) => a.get('/episodes', listEpisodes)));
    const hono = buildHonoApp(app, [table]);

    expect(await (await hono.request('/v1/episodes?page=2')).json()).toEqual({ page: 2 });
    const bad = await hono.request('/v1/episodes?page=0');
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: { code: 'api.input.invalid', fields: { page: expect.any(Array) } } });
  });
});
```

## Reference {#reference}

- [Module api](../reference/modules/api.md): `endpoint`, `ApiError`, config `validateOutput` and
  the other keys.
- [Errors](errors.md): the error body and how to change it.
- [Routing](routing.md), [Requests and Responses](requests-responses.md) and
  [API Versions](api-versions.md): the other pages about endpoints.
