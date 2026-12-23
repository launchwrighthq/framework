---
title: Requests and Responses
sources:
  - modules/http/README.md
  - modules/http/ts/src/config.mts
  - modules/http/ts/src/services/context.mts
  - modules/http/ts/src/services/app.mts
  - modules/http/ts/src/services/dispatch.mts
  - modules/http/ts/src/services/limits.mts
  - modules/http/ts/src/services/cors.mts
  - modules/http/ts/src/services/csrf.mts
  - modules/http/ts/src/services/client-ip.mts
  - modules/http/ts/src/testing/index.mts
synced:
  commit: d7c8172a3
  hash: sha256:b2b0d45b57bbd8d04d0057fac0d75d8a931ab031e225b16dd0f7ff6775a589b7
---

# Requests and Responses

- [Introduction](#introduction)
- [Handlers](#handlers)
  - [Function Handlers](#function-handlers)
  - [Object Handlers](#object-handlers)
- [The Request Context](#the-request-context)
- [Reading Input](#reading-input)
  - [Raw Bodies](#raw-bodies)
- [Returning Responses](#returning-responses)
  - [Setting Headers and Status](#setting-headers-and-status)
- [Client Address and Host](#client-address-and-host)
- [Request Limits](#request-limits)
- [Cache Headers](#cache-headers)
- [CORS](#cors)
- [CSRF Checks](#csrf-checks)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A handler is the code that answers one route. It gets the context of the request and the input,
and it returns a value. The `http` module turns the value into a response. This page writes the
handlers of the `podcasts` feed and the upload route. The same rules hold on Node, on Cloudflare
Workers, on Fastly Compute, on AWS Lambda and on Bunny, because every runtime gives the app a web
standard `Request`.

## Handlers {#handlers}

A route takes a function or an object with a `handle` function. Both forms get `{ ctx, input }`.

### Function Handlers {#function-handlers}

A function handler fits a route that needs no schema. The `podcasts` status route and the feed
route:

```ts
// apps/api/src/http/feeds.mts
import type { HandlerArgs } from '@launchwrighthq/http';

export function getFeed({ input }: HandlerArgs<{ podcastId: string }>): Response {
  const xml = `<rss version="2.0"><channel><title>${input.podcastId}</title></channel></rss>`;
  return new Response(xml, { headers: { 'content-type': 'application/rss+xml; charset=utf-8' } });
}
```

```ts
// apps/api/src/routes.mts
g.get('/feeds/:podcastId', getFeed, { id: 'feeds.get' });
```

### Object Handlers {#object-handlers}

An object handler carries data next to `handle`. The route table keeps the object, so the `api`
module reads it. `endpoint()` makes such an object, with a summary, an input schema and an output
schema. Use it for each route of the public API. See [Validation](validation.md).

## The Request Context {#the-request-context}

`ctx` is the `RequestContext` of the request. `buildHonoApp` makes one per request and binds it
as `REQUEST` in the request scope of the container.

| Field | Holds |
|---|---|
| `req` | The web standard `Request`. |
| `url` | The parsed `URL`. |
| `params` | The path parameters of the matched route, decoded. |
| `query` | The query parameters. The last value of a repeated name wins. |
| `locale` | The locale of the request. See [Routing](routing.md#locale-prefixes). |
| `actor` | The account or key that sends the request. A guard sets it. |
| `ip`, `host` | The client address and the host of the request (see below). |
| `route` | The matched route entry. It is undefined when no route matches. |
| `vars` | A `Map` for values that a middleware gives to later middleware and to the handler. |
| `signal` | An `AbortSignal` that aborts when the route `timeout` passes. |
| `env` | The env object that the runtime entry gives the app, such as the bindings of a Cloudflare Worker. |
| `container` | The request scope of the container. |
| `get(token)` | The same as `container.get(token)`. |

A handler reads a service from the container with `ctx.get`. A service that you bind with
`app.scoped` lives as long as the request and ends with the scope:

```ts
const feed = ctx.get(FEEDS).forPodcast(input.podcastId);
```

## Reading Input {#reading-input}

`input` merges three sources: the query, the JSON or form body, and the path parameters. One key
can come from two sources only when the values are equal. Two values answer 400
`http.input.conflict`, so a body field or a query value never replaces a path parameter.

| Case | Answer |
|---|---|
| A key in one source only. | Merged. |
| A key in two sources with equal values. A body value is equal when it is a string, a number or a boolean whose `String()` form equals the query or path string. | Merged. |
| A key in two sources with other values, or a body object, array or `null` against a string. | 400 `http.input.conflict`. The message names the key and the two sources, and no value. The answer also has `key` and `sources`. |
| A query name or a form field repeated with two values, such as `?id=1&id=2`. A repeat with one value is merged. | 400 `http.input.conflict`. The message names the key and its source, and no value. `sources` names that source twice. |
| A JSON body that is not an object. | `input` is the body. No compare runs. |

The handler also gets `body`: the parsed JSON or form body alone, or `undefined` when the request
has none. Read `body` when you need to know that a field came from the body.

```ts
r.post('/episodes/:id/publish', ({ input, body }) => ({ id: input.id, fromBody: body }));
```

| Request | `input` |
|---|---|
| `GET /feeds/p1?format=rss` | `{ format: 'rss', podcastId: 'p1' }` |
| `POST /episodes` with `{"title":"Pilot"}` | `{ title: 'Pilot' }` |
| `POST /episodes/e1/publish` with a form body `at=now` | `{ at: 'now', id: 'e1' }` |

The content types `application/json`, `application/*+json` and
`application/x-www-form-urlencoded` are parsed. A body that claims to be JSON and is not answers
400 `http.body.invalid`. Another content type, such as `multipart/form-data`, adds nothing to
`input`. Read it from `ctx.req`. The audio upload of the `podcasts` API reads the file with
`formData()`. The path parameter `id` still arrives in `input`:

```ts
export async function receiveAudio({ ctx, input }: HandlerArgs<{ id: string }>): Promise<Response> {
  const form = await ctx.req.formData();
  const file = form.get('audio');
  if (!(file instanceof File)) {
    throw new HttpError(400, 'episodes.audio_missing', 'Send the audio file in the field audio.');
  }
  await ctx.get(EPISODES).attachAudio(input.id, file.name, file.type, await file.arrayBuffer());
  return Response.json({ id: input.id, bytes: file.size }, { status: 201 });
}
```

Raise `bodyLimit` for this route, see [Request Limits](#request-limits). `formData()` reads the
whole body into memory, so keep `bodyLimit` as small as the largest file you accept.

### Raw Bodies {#raw-bodies}

The input reader works on a clone of the request, so `ctx.req` stays readable. A webhook handler
that checks a signature reads the raw text:

```ts
export async function receivePartner({ ctx }: HandlerArgs): Promise<{ ok: true }> {
  const raw = await ctx.req.text();
  verifySignature(ctx.req.headers.get('x-partner-signature'), raw);
  return { ok: true };
}
```

Turn the CSRF check off for such a route: `{ csrf: false }`. The signature is its check.

## Returning Responses {#returning-responses}

The return value of a handler becomes the response:

| Return value | Response |
|---|---|
| A `Response` | Used as it is. |
| `undefined` or `null` | 204 with no body. |
| A string | 200 with `text/plain; charset=utf-8`. |
| Any other value | 200 with the value as JSON. |

A thrown `HttpError` answers with its status. Any other error answers 500 `http.internal` and
writes one log line `http.request.failed`. [Errors](errors.md) explains both.

### Setting Headers and Status {#setting-headers-and-status}

A string or a JSON value answers 200. To set another status or a header, return a `Response`. The
upload route of the `podcasts` API answers 201 with a `Location` header:

```ts
export async function receiveUpload({ ctx, input }: HandlerArgs<{ title: string }>): Promise<Response> {
  const episode = await ctx.get(EPISODES).create(input.title);
  return Response.json(episode, { status: 201, headers: { location: `/v1/episodes/${episode.id}` } });
}
```

An `endpoint()` sets the status of a successful answer with its `status` field instead.

The app adds headers to every answer: `x-lw-release`, `x-request-id` ([Tracing](tracing.md#the-request-id))
and the security headers of `http.securityHeaders` ([Routing](routing.md#security-headers)).

## Client Address and Host {#client-address-and-host}

`ctx.ip` is the address of the client. `clientIp` sets it before any route middleware. On Node it
starts from the socket address. On Cloudflare Workers it reads `CF-Connecting-IP`. Behind a proxy,
the socket holds the proxy address. Config `http.trustedProxies` lists the proxies that may speak
for a client: addresses, CIDR ranges or the preset `cloudflare`. `clientIp` then reads
`X-Forwarded-For` from the right, through the trusted proxies only:

```ts
modules: {
  http: { trustedProxies: ['10.0.0.0/8', 'cloudflare'] },
},
```

An edge that writes the client address in its own header, such as `cf-connecting-ip`, needs
`http.clientIpHeader`. `clientIp` reads the header only from a direct peer in `peers`, and a value
that is not an IP address falls back to `X-Forwarded-For`. List the proxy between the edge and the
app in `peers` too:

```ts
modules: {
  http: { clientIpHeader: { name: 'cf-connecting-ip', peers: ['cloudflare', '172.18.0.0/16'] } },
},
```

`ctx.host` is the host of the request URL. With `http.forwardedHost: true`, it is the last value of
`X-Forwarded-Host`, but only when a trusted proxy or a valid origin secret sent the request.

> [!WARNING]
> An empty `trustedProxies` list ignores `X-Forwarded-For`. Do not set it to a wide range to make
> a header work: any client in that range could then choose its own address, and rate limits key
> on that address.

## Request Limits {#request-limits}

Two limits apply to every route. Config `http.bodyLimit` (default `1mb`) caps the request body, and
`http.timeoutMs` (default `30000`) caps the time to answer. A group or a route overrides each one:

```ts
g.post('/uploads', receiveUpload, { bodyLimit: '200mb', timeout: 600_000 });
```

A body over the limit answers 413 `http.body.too_large`. A `Content-Length` over the limit fails at
once, and a stream fails when the count passes the limit. A route that takes longer than its
timeout answers 504 `http.timeout`, and `ctx.signal` aborts so the handler can stop its work. The
timeout reads time from the kernel `CLOCK`, so a fake clock that a test binds moves it. A
size is a byte count or a text such as `1mb`. A bad size throws `http.size.invalid`. Config
`http.bodyLimitRefusal` changes the answer to a large body, for example
`{ status: 400, code: 'bad_request' }`.

The body limit runs before the group middleware. Set `bodyLimitAfterMiddleware: true` on a group or
a route to run it after the route middleware. A middleware of the group can then answer an
oversized request, for example with 404 or 451, before the limit answers 413.

Each route also belongs to an admission class that caps the requests in flight per process. A
request of a full class answers 503 `http.admission.full` with `Retry-After`. Set the class with
`admission: 'bulk'` for exports and uploads.

## Cache Headers {#cache-headers}

The `cache` option of a group or a route sets `Cache-Control` on GET and HEAD answers that have
none. The feed group of the `podcasts` API lets a CDN keep a feed for five minutes:

```ts
r.group({ name: 'feeds', prefix: '/feeds', cache: 'public, max-age=300' }, (g) => {
  g.get('/:podcastId', getFeed, { id: 'feeds.get' });
});
```

A handler that sets its own `Cache-Control` keeps it.

## CORS {#cors}

Without config, no CORS header is sent. Config `http.cors` turns CORS on for every route. A group
can set `cors` for its routes, with the same options, or `false` for none. The rules of a group
replace the config rules for the routes of that group, also for the preflight. The browser app of
`podcasts` calls the API from another origin:

```ts
r.api({ version: 'v1', cors: { origins: ['https://app.podcasts.example'], credentials: true } }, (a) => {
  a.get('/episodes', episodes.listEpisodes, { id: 'episodes.list' });
});
```

A preflight from an allowed origin answers 204, and a preflight from any other origin answers 403.
`origins: '*'` allows any origin. `credentials: true` also allows cookies and the `Authorization`
header, so list the origins when you set it. `exposeHeaders` defaults to `['x-lw-release']`, so
the release watch of the browser app reads the release id of each answer. A list of your own
replaces the default, so add `x-lw-release` to it.

Config `http.corsRules` sets rules by path prefix, also for the routes of other modules. The first
rule with a prefix of the request path applies, and any other path gets `http.cors`:

```ts
modules: {
  http: {
    corsRules: [
      { paths: ['/v1/'], origins: '*', exposeHeaders: ['ratelimit', 'retry-after'], grantErrors: true },
      { paths: ['/api/'], origins: ['https://app.podcasts.example'], credentials: true, ungranted: 'empty' },
    ],
  },
},
```

`grantErrors: true` sends the grant headers on a refusal that a guard, a rate limit or a middleware
throws, so the browser app reads the 401 or the 429. `ungranted: 'empty'` answers an `OPTIONS` with
no grant with an empty 204, and `preflightStatus` sets the status of a preflight answer.

## CSRF Checks {#csrf-checks}

Config `http.csrf` sets the default mode of every route. A group or a route overrides it.

| Mode | Check |
|---|---|
| `true` (default) | The double-submit cookie. An unsafe request with cookies sends `x-csrf-token` equal to the `__Host-lw_csrf` cookie, else it answers 403 `http.csrf.invalid`. |
| `'origin'` | For clients that send no CSRF header. A write answers 403 `http.csrf.origin` when its `Origin` is not the request host or an allowed origin. A write with a body that is not JSON answers 415 `http.csrf.media_type`. |
| `false` | No check. Use it for a webhook that carries a signature. |

The allowed origins of `'origin'` are the origins of the CORS rule of the route. Config
`http.csrfOrigin` or the group option `csrfOrigin` sets them in its own list with `origins`.
`sameHost: false` refuses the request host, and `httpsHosts` admits an origin of those hosts only
with `https`. A console group that only its own site may write to:

```ts
r.group({ prefix: '/api/console', csrf: 'origin', csrfOrigin: { sameHost: false, origins: ['https://console.podcasts.example'] } }, (g) => {
  g.post('/shows', shows.create, { id: 'shows.create' });
});
```

## Testing {#testing}

A test calls `hono.request(path, init)` and reads the `Response`. The third argument is the Hono
env. `{ lwRemoteAddr }` sets the client address, because no socket exists. This test checks the
return value rules and the input merge of the `podcasts` handlers:

```ts
import { buildHonoApp, httpProvider, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';

describe('podcasts handlers', () => {
  let app: App;

  afterEach(async () => {
    await app.shutdown();
  });

  it('turns a return value into a response', async () => {
    app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {} });
    await app.boot();
    const table = routes((r) => {
      r.get('/status', () => ({ ok: true }));
      r.get('/empty', () => undefined);
      r.post('/episodes/:id/publish', ({ input }) => input);
      r.get('/ip', ({ ctx }) => ctx.ip ?? 'none');
    });
    const hono = buildHonoApp(app, [table]);

    expect(await (await hono.request('/status')).json()).toEqual({ ok: true });
    expect((await hono.request('/empty')).status).toBe(204);
    const publish = await hono.request('/episodes/e1/publish?at=now', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ at: 'later', title: 'Pilot' }),
    });
    expect(await publish.json()).toEqual({ at: 'later', title: 'Pilot', id: 'e1' });
    expect(await (await hono.request('/ip', {}, { lwRemoteAddr: '203.0.113.7' })).text()).toBe('203.0.113.7');
  });
});
```

## Reference {#reference}

- [Module http](../reference/modules/http.md): config keys `bodyLimit`, `timeoutMs`, `csrf`,
  `cors`, `trustedProxies`, `forwardedHost` and `admission`.
- [Routing](routing.md), [Guards](guards.md), [Validation](validation.md) and
  [Errors](errors.md): the other pages about one request.
- [Request Lifecycle](../architecture/request-lifecycle.md): the full path of a request.
