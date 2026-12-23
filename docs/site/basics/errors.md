---
title: Errors
sources:
  - modules/http/README.md
  - modules/http/ts/src/services/context.mts
  - modules/http/ts/src/services/app.mts
  - modules/http/ts/src/services/dispatch.mts
  - modules/http/ts/src/services/limits.mts
  - modules/http/ts/src/services/rate.mts
  - modules/http/ts/src/tokens.mts
  - modules/api/README.md
  - modules/api/ts/src/config.mts
  - modules/api/ts/src/services/errors.mts
  - modules/http/ts/src/testing/index.mts
synced:
  commit: d7c8172a3
  hash: sha256:cb928643b800e7cfebe9050de3565e1a9bdf38230c2d97270caaf2506a7a670a
---

# Errors

- [Introduction](#introduction)
- [Throwing an Error](#throwing-an-error)
  - [Extra Fields and Headers](#extra-fields-and-headers)
  - [Mapping Domain Errors](#mapping-domain-errors)
- [The Error Body](#the-error-body)
  - [Built-in Error Codes](#built-in-error-codes)
- [Unexpected Errors](#unexpected-errors)
- [Changing the Wire Format](#changing-the-wire-format)
  - [Wire Codes](#wire-codes)
  - [Body Shape](#body-shape)
  - [Shaping the Body Yourself](#shaping-the-body-yourself)
- [Errors in Pages](#errors-in-pages)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

Every failed request of a Launchwright API answers with one JSON shape: a status, a stable
`code` and a `message`. A handler does not build that response. It throws an `HttpError`, and
`buildHonoApp` turns it into the response. Any other thrown value becomes a 500 with a log line
and no detail for the caller. This page writes the error handling of the `podcasts` endpoint that
publishes an episode.

## Throwing an Error {#throwing-an-error}

`HttpError` takes a status, a code and a message. The code is a stable text that a client branches
on. The message is for people. Use a code with a module prefix, such as `episodes.not_found`:

```ts
// apps/api/src/http/episodes.mts
import { endpoint, z } from '@launchwrighthq/api';
import { HttpError } from '@launchwrighthq/http';
import { EPISODES } from '../domain/episodes/tokens.mts';

export const publishEpisode = endpoint({
  summary: 'Publish an episode',
  input: z.object({ id: z.string() }),
  permission: 'episodes.publish',
  async handle({ input, ctx }) {
    const episode = await ctx.get(EPISODES).find(input.id);
    if (episode === undefined) {
      throw new HttpError(404, 'episodes.not_found', `No episode with the id ${input.id}.`);
    }
    if (episode.publishedAt !== null) {
      throw new HttpError(409, 'episodes.already_published', 'The episode is already published.', {
        fields: { episodeId: episode.id },
      });
    }
    return ctx.get(EPISODES).publish(episode.id);
  },
});
```

`HttpError` extends `LaunchwrightError`, so it also carries `cause` and `context` for the log.

### Extra Fields and Headers {#extra-fields-and-headers}

The fourth argument takes `fields`, `headers`, `cause` and `context`:

| Option | Effect |
|---|---|
| `fields` | More facts for the caller. They join `code` and `message` in the error object. In the default body, a field never replaces `code` or `message`. |
| `headers` | Headers of the response, for example `{ 'retry-after': '30' }`. |
| `cause` | The error that led to this one. It stays in the log and never reaches the caller. |
| `context` | Facts for the log. They never reach the caller. |

### Mapping Domain Errors {#mapping-domain-errors}

A service of the domain throws its own errors and knows nothing about HTTP. The endpoint maps them
at the boundary. Keep the original as `cause`:

```ts
try {
  return await ctx.get(EPISODES).publish(episode.id);
} catch (cause) {
  if (cause instanceof EpisodeLocked) {
    throw new HttpError(423, 'episodes.locked', 'The episode is locked for editing.', { cause });
  }
  throw cause;
}
```

Do not catch an error to hide it. Map the errors that the caller can fix, and let the rest go up.

## The Error Body {#the-error-body}

A thrown `HttpError` answers with its status and this body:

```text
HTTP/1.1 409 Conflict

{"error":{"code":"episodes.already_published","message":"The episode is already published.","episodeId":"e1"}}
```

The body of an input error also holds `fields`, a map from field name to a list of messages. See
[Validation](validation.md#validation-errors). The body is the same for a handler, a guard, a
middleware and a built-in check, because all of them go through the same path.

### Built-in Error Codes {#built-in-error-codes}

The `http` module answers these codes without your code:

| Status | Code | Cause |
|---|---|---|
| 400 | `http.body.invalid` | A body that claims to be JSON and is not. |
| 400 | `http.input.conflict` | One input key with two values in two of the query, the body and the path, or a query name or form field repeated with two values. |
| 400 | `http.path.ambiguous` | A path that a proxy and the router could read in two ways (config `http.strictPath`). |
| 403 | `http.csrf.invalid`, `http.csrf.origin` | The CSRF check failed. |
| 403 | `http.origin.denied` | A request to an origin-auth path without the edge secret. |
| 404 | `http.not_found` | No route matches the path. |
| 413 | `http.body.too_large` | The body is over `bodyLimit`. Config `http.bodyLimitRefusal` changes the status and the code. |
| 415 | `http.csrf.media_type` | A write with a body that is not JSON, in `'origin'` CSRF mode. |
| 429 | `http.rate.limited` | An inline rate limit without the `ratelimit` module. With the module, the code is `ratelimit.limited`. See [Rate Limiting](rate-limiting.md). |
| 500 | `http.internal` | An error that is not an `HttpError`. |
| 502 | `http.forward.unreachable` | A [forward route](routing.md#forward-routes) could not reach its app process. |
| 503 | `http.admission.full` | The admission class of the route is full. |
| 504 | `http.timeout` | The route took longer than its `timeout`. |

The `api`, `auth` and `rbac` modules add their own codes, such as `api.input.invalid`,
`api.permission.denied` and `auth.required`. The page of each module lists them.

A request that the Node adapter refuses before Hono runs, such as a path with a backslash, gets an
empty 400 with no code. The `errorHandler` option of `serveNode` gives it your own error body. See
[The Request Lifecycle](../architecture/request-lifecycle.md).

## Unexpected Errors {#unexpected-errors}

Any thrown value that is not an `HttpError` answers 500 with the code `http.internal` and the
message `Internal server error`. The caller learns nothing about the failure. The server writes
one `error` log line `http.request.failed` with the fields `code`, `error`, `method` and `path`.
The `code` is the code of a `LaunchwrightError`, or `http.internal` for any other value.
The `error` field holds the error code or type. The `path` field holds the route template,
such as `/orders/:id`, or `unmatched` when no route matched. The line
also carries `requestId` and `traceId`, and the answer carries the same id in `x-request-id`. Search
the logs for that id to find the line ([Tracing](tracing.md#the-request-id)).

Wrap a failure from outside with `LaunchwrightError` and a `cause`, as the project rules ask:

```ts
import { LaunchwrightError } from '@launchwrighthq/kernel';

try {
  await ctx.get(FEEDS).rebuild(podcastId);
} catch (cause) {
  throw new LaunchwrightError('episodes.feed_rebuild', 'The feed rebuild failed', { cause });
}
```

> [!WARNING]
> Keep user values and credentials out of error codes and route names. The HTTP server omits
> exception messages, request parameters and query strings from its error logs.

## Changing the Wire Format {#changing-the-wire-format}

A project with an existing client keeps the error format of that client. The `api` module has
three config keys for this. They apply to the endpoints, the API key guard and the MCP server.

### Wire Codes {#wire-codes}

`api.errorCodes` maps a module code to the code on the wire. The `podcasts` API sends
`already_published` for the code of the domain:

```ts
modules: {
  api: { errorCodes: { 'episodes.already_published': 'already_published' } },
},
```

### Body Shape {#body-shape}

`api.errorBody` sets the shape. `nested` is the default. `flat` writes the fields and the code at
the top level. `default` applies to every route. `groups` names a route group or an API version,
and the innermost group of a route wins:

```ts
modules: {
  api: { errorBody: { default: 'nested', groups: { v0: 'flat' } } },
},
```

The same `HttpError` answers in the two shapes:

```text
nested: {"error":{"code":"episodes.already_published","message":"The episode is already published.","episodeId":"e1"}}
flat:   {"episodeId":"e1","error":"episodes.already_published"}
```

The `flat` shape has no `message`. With `errorCodes` set, the flat body holds
`"error":"already_published"`. Without these keys, every answer keeps the default body.

### Shaping the Body Yourself {#shaping-the-body-yourself}

`HTTP_ERROR_BODY` shapes the body of every error answer: a thrown error, a 500, the 404 of an
unknown path and the error of a guard. The function gets the facts (`status`, `code`, `message`,
`fields`) and the request context. It returns the JSON body, or `undefined` for the default body.
The status and the headers stay. The `api` module binds this token when `errorCodes` or
`errorBody` is set and the app has no shaper. Its shaper covers the API routes: a route of `r.api()`,
of a group that `errorBody.groups` names, or with an endpoint. A project can bind its own shaper:

```ts
app.instance(HTTP_ERROR_BODY, (error) => ({
  type: `https://errors.podcasts.example/${error.code}`,
  title: error.message,
  status: error.status,
}));
```

A shaper that throws keeps the default body and logs `http.error_body.failed`.

The MCP server of the `api` module passes each tool refusal through the same shaper. It gives the
facts and the request context of the tool's route, so a tool refusal and its HTTP answer agree.
A shaped `{ error: { ... } }` becomes the inner object of the tool result.

## Errors in Pages {#errors-in-pages}

A page route that fails does not answer JSON. A loader ends with `notFound()` or `redirect()`, and
an API refusal of the loader with a 4xx status gives that status. The renderer then writes the
error page of the app. See [Pages and Loaders](pages-loaders.md#loader-failures).

## Testing {#testing}

A test throws from a handler and checks the status, the body and the log line. `jsonLogger`
takes a `write` function, so the test keeps the lines:

```ts
import { buildHonoApp, httpProvider, HttpError, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';

describe('podcasts errors', () => {
  let app: App;

  afterEach(async () => {
    await app.shutdown();
  });

  it('answers 409 with the fields of the error', async () => {
    app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {} });
    await app.boot();
    const table = routes((r) =>
      r.post('/episodes/:id/publish', () => {
        throw new HttpError(409, 'episodes.already_published', 'The episode is already published.', { fields: { episodeId: 'e1' } });
      }),
    );
    const res = await buildHonoApp(app, [table]).request('/episodes/e1/publish', { method: 'POST' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: { code: 'episodes.already_published', message: 'The episode is already published.', episodeId: 'e1' },
    });
  });

  it('hides an unexpected error from the caller', async () => {
    const lines: Array<Record<string, unknown>> = [];
    const logger = jsonLogger({ write: (line: string) => lines.push(JSON.parse(line) as Record<string, unknown>) });
    app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {}, logger });
    await app.boot();
    const table = routes((r) =>
      r.get('/boom', () => {
        throw new Error('the database is down');
      }),
    );
    const res = await buildHonoApp(app, [table]).request('/boom');
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: { code: 'http.internal', message: 'Internal server error' } });
    expect(lines).toContainEqual(expect.objectContaining({ msg: 'http.request.failed', path: '/boom', error: 'Error' }));
  });
});
```

## Reference {#reference}

- [Module http](../reference/modules/http.md): `HttpError`, `HTTP_ERROR_BODY` and the `http` codes.
- [Module api](../reference/modules/api.md): config `errorCodes`, `errorBody` and `ApiError`.
- [Validation](validation.md), [Guards](guards.md) and [Rate Limiting](rate-limiting.md): the
  pages about errors that a request can meet.
