---
title: Pages and Loaders
sources:
  - modules/client/README.md
  - modules/client/ts/src/config.mts
  - modules/client/ts/src/services/page.mts
  - modules/client/ts/src/services/renderer.mts
  - modules/client/ts/src/solid/index.mts
  - modules/http/README.md
  - modules/http/ts/src/services/routes.mts
  - playground/apps/api/src/routes.mts
  - modules/client/ts/src/services/in-process-api.mts
  - modules/client/ts/src/services/ssr-binding.mts
  - modules/client/ts/src/services/template.mts
  - modules/build/ts/src/services/client-entries.mts
  - playground/apps/client/index.html
  - playground/apps/client/src/root.tsx
  - playground/apps/client/src/pages/discover.page.tsx
synced:
  commit: f30bb8346
  hash: sha256:9f79855c3148ac17475cdda82e6939a9c89a45cbb983519bf0656a7f01cd7ba4
---

# Pages and Loaders

- [Introduction](#introduction)
- [Registering a Page](#registering-a-page)
  - [The Route](#the-route)
  - [The Page File](#the-page-file)
  - [The Page Map](#the-page-map)
  - [The Root File](#the-root-file)
- [Loaders](#loaders)
  - [Loader Arguments](#loader-arguments)
- [Head Tags](#head-tags)
- [Loader Failures](#loader-failures)
- [Server Rendering](#server-rendering)
  - [The Document](#the-document)
  - [Binding the Renderer](#binding-the-renderer)
  - [Pages Without SSR](#pages-without-ssr)
- [Hydration](#hydration)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A page is a UI component that a route renders as an HTML document. A page can have a loader, a
function that fetches the data of the page. Each web app renders its pages on the server by
default: the loader runs before the render, and its result goes into the HTML. In the browser,
the same loader runs through the typed API client when a link opens the page. You write the route
and the page file, and the build writes the entries and the page map. This page builds the public
page of one episode of the `podcasts` project in Solid. The React adapter has the same names
under `@launchwrighthq/client/react`.

## Registering a Page {#registering-a-page}

A page needs a route and a page file. The build finds the page file and adds it to the page map.

### The Route {#the-route}

`g.page(path, name)` adds a page route. The name selects the page file. The `public` group of the
`podcasts` project:

```ts
// apps/api/src/routes.mts
r.group({ name: 'public', locales: 'prefix' }, (g) => {
  g.page('/', 'home');
  g.page('/episodes/:id', 'episodes/[id]');
});
```

With `locales: 'prefix'`, the page answers at `/en/episodes/42`. A group can set `ssr` for its
pages, as [Server Rendering](#server-rendering) explains. [Routing](routing.md) explains groups,
locales and the options that a page route inherits, such as `auth` and `cache`.

### The Page File {#the-page-file}

A page file is `apps/client/src/pages/<name>.page.tsx`. The default export is the component. The
file can also export `load`, `head`, `namespaces`, `ssr`, `fallback` and `examples`. The episode
page:

```tsx
// apps/client/src/pages/episodes/[id].page.tsx
/** @jsxImportSource solid-js */
import { head as defineHead, loader, notFound, type PageProps } from '@launchwrighthq/client/solid';

export const load = loader(async ({ api, params }) => {
  const episode = await api.v1.episodes.get({ id: params['id'] ?? '' });
  if (episode.publishedAt === null) notFound();
  return episode;
});

export const head = defineHead<typeof load>(({ data }) => ({ title: data.title, description: data.summary }));

export const examples = ['/en/episodes/pilot'];

export default function EpisodePage(props: PageProps<typeof load>) {
  return (
    <main>
      <h1>{props.data.title}</h1>
      <p>{props.data.summary}</p>
    </main>
  );
}
```

`PageProps<typeof load>` types `props.data` as the result of the loader. The component also gets
`locale`, `params`, `query`, `path` and `t`, the translate function of the page. `examples` lists
URLs of a route with parameters, which the parity check of `lw qa ssr` visits
([QA Runs](../testing/qa-runs.md)).

### The Page Map {#the-page-map}

The page map joins a page name to its file. The `build` module writes it as the virtual module
`virtual:lw-client-pages`, with one lazy `import()` per `src/pages/**/*.page.tsx`. Each page
therefore gets its own chunk. The page name is the path below `src/pages/` with no
`.page.tsx` suffix, so `src/pages/episodes/[id].page.tsx` is `episodes/[id]`. The server and the
browser use the same map. [Builds](../clients-ui/builds.md#generated-entries) lists the generated
modules.

A page file with no default export throws `client.page.invalid`. A route that names a page with no
file throws `client.page.unknown`.

### The Root File {#the-root-file}

`src/root.tsx` holds the parts around every page. The file is optional:

| Export | What it is |
|---|---|
| `default` | A component that wraps the page outlet. It gets `children`, not page props. |
| `notFound` | The page of a `notFound()`. |
| `error` | The page of a failed `load`. |
| `createApi` | The typed API client of `load`, over the fetch that the server or the browser gives. |

The root file of `podcasts`:

```tsx
// apps/client/src/root.tsx
/** @jsxImportSource solid-js */
import type { SolidPage } from '@launchwrighthq/client/solid';
import type { JSX } from 'solid-js';
import { createClient } from '../../../packages/contract/src/api.gen.mts';
import './styles/root.css';

export default function Root(props: { children?: JSX.Element }) {
  return <div class="podcasts">{props.children}</div>;
}

export const notFound: SolidPage = () => <main><h1>Episode not found</h1></main>;
export const error: SolidPage = () => <main><h1>Something went wrong</h1></main>;
export const createApi = createClient;
```

## Loaders {#loaders}

`loader(fn)` declares the loader of a page and gives the function back with its types. The
function can be async. A page with no `load` has `props.data` undefined.

The typed API client comes from the catalogue: `lw contract` writes `api.gen.mts`, a client with
one function per endpoint. The route id `episodes.get` gives `api.v1.episodes.get`. See
[API Versions](api-versions.md#the-catalogue). A loader calls the API and never opens a database
connection, so the same code runs on the server and in the browser.

### Loader Arguments {#loader-arguments}

| Argument | Holds |
|---|---|
| `api` | The typed API client. On the server, it is the in-process API (below). In the browser, it is the client of `root.createApi`. |
| `locale` | The locale of the page. |
| `params` | The path parameters, such as `{ id: '42' }`. |
| `query` | The query parameters. |
| `url` | The `URL` of the page. |
| `request` | The `Request` on the server. It is undefined in the browser. |
| `mini` | True in a Telegram Mini App document, on the server and in the browser. |

On the server, the `api` of a loader calls the Hono app in the same process. No socket opens. Each
inner call carries the `cookie`, `accept-language` and `x-forwarded-*` headers of the document
request, so the session middleware sees the session of the reader. A `Set-Cookie` of an inner call
goes to the document response. A URL of another origin throws `client.api.origin`, so the cookie of
the reader never leaves the app. Without `root.createApi`, the loader gets a plain
`{ fetch(path, init) }`.

In a Mini App the server never knows the reader, because Telegram puts `initData` in the URL hash.
So a loader that reads the reader's data returns none when `mini` is true. The page then shows that
part through `SessionGate`, which loads it after the `initData` exchange
([Client Apps](../clients-ui/client-apps.md#starting-the-mini-app)):

```tsx
export const load = loader(async ({ api, mini }) => (mini ? { saved: undefined } : { saved: await api.v1.library.list() }));
```

The `discover` page of the playground reads the query only:

```tsx
export const load = loader(async ({ query }) => ({ q: query['q'] ?? '' }));
```

## Head Tags {#head-tags}

`head` builds the tags of the document head from the loader data. The renderer writes each tag
with escaped values. The `HeadTags` fields are `title`, `description`, `image`, `imageAlt`,
`canonical`, `noindex`, `meta`, `links` and `jsonLd`. `meta` and `links` take a list of attribute
maps. Each value of `jsonLd` becomes one `<script type="application/ld+json">`.

The tags come from three places. The renderer option `head` comes first. The tags of `PAGE_HEAD`
follow, which the `seo` module binds ([SEO](../digging-deeper/seo.md)). The `head()` of the page
comes last and wins for the same key.

`head` gets `data`, `t`, `locale`, `params`, `query` and `url`. The key `namespaces` lists the i18n
namespaces that the page needs. The renderer loads the catalogs once per locale and puts them in
the page:

```tsx
export const namespaces = ['episodes'];
```

See [Localization](../digging-deeper/localization.md) for the catalogs and
[SEO](../digging-deeper/seo.md) for the og:image option of a group.

## Loader Failures {#loader-failures}

A loader can end the request in four ways:

| Cause | Result |
|---|---|
| `redirect(location, status)` | The answer has that status (301, 302, 303, 307 or 308), a `Location` header and no body. The default status is 302. |
| `notFound()` | 404 with the `notFound` page of `src/root.tsx`. |
| An API refusal with a 4xx status, such as the 404 of `api.v1.episodes.get` | That status. A 404 shows the `notFound` page, and another status shows the `error` page. |
| Any other failure | 500 with the `error` page, and one log line with the code `client.ssr.load_failed`. |

The server renders the `notFound` and `error` pages inside the root wrapper. When `src/root.tsx`
has no such page, the renderer writes a short HTML page with the status. The `podcasts` loader sends
an old episode id to its new address:

```tsx
import { redirect } from '@launchwrighthq/client/solid';

export const load = loader(async ({ api, params }) => {
  const episode = await api.v1.episodes.get({ id: params['id'] ?? '' });
  if (episode.slug !== undefined && episode.slug !== params['id']) redirect(`/en/episodes/${episode.slug}`, 301);
  return episode;
});
```

## Server Rendering {#server-rendering}

Three levels decide whether the server renders a page. The narrowest level that sets a value wins:

| Level | Where | Default |
|---|---|---|
| Page | `export const ssr = false` in the page file | the group value |
| Group | `r.group({ ssr: false }, ...)` | the app value |
| App | `apps.<name>.ssr` in `launchwright.config.ts` | `true`. The console entry of the framework sets `false`. |

[Directory Structure](../getting-started/directory-structure.md#the-apps-section) lists the object
form of `apps.<name>.ssr`.

An app with `ssr: false` that uses the generated entries (no `index.html`, or one that loads no
module script of its own) still gets its server bundle. The server then sends each page as the
document with its `fallback`, and a group or a page with `ssr: true` still renders on the server.
An app whose `index.html` loads its own module script keeps a client-only build, as the console does.

A page that the server renders runs the loader, writes the head and streams the markup:
`renderToStream` for Solid and `renderToPipeableStream` for React. The status and the head are
fixed before the first byte, because `load` completes first. A crawler, and an app with
`ssr: { stream: false }`, gets the document after every Suspense boundary resolves.

### The Document {#the-document}

The document template is the built `index.html` of the web app. It holds three markers:

```html
<!-- apps/client/index.html -->
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <link rel="icon" href="/favicon.svg" />
    <!--ssr-head-->
  </head>
  <body>
    <!--ssr-body-->
    <!--ssr-scripts-->
  </body>
</html>
```

| Marker | What the renderer writes there |
|---|---|
| `<!--ssr-head-->` | The head tags, the stylesheet links of the page and its module preloads (5 at most). |
| `<!--ssr-body-->` | `<div id="app">` with the rendered markup, then the payload in `<script type="application/json" id="__lw_page">`. |
| `<!--ssr-scripts-->` | The hydration script of the adapter and the client entry. |

The rest of the head, such as fonts and inline styles, stays as you wrote it. An app with no
`index.html` gets a framework template with the three markers. The renderer sets `lang` and `dir`
on `<html>` from the locale. The payload holds the loader data, the locale, the catalogs, the
public client settings and the server facts. Its JSON escapes `<`, `>`, `&`, U+2028 and U+2029,
so data cannot end the script element. When the request has a CSP nonce, each inline script
carries it.

A document answer has `cache-control: private, no-store`, `vary: cookie, accept-language` and
`x-lw-ssr: 1`. Each render records `client.ssr.duration_ms` and `client.ssr.payload_bytes` with
the page name. A payload above `build.budget.payloadKb` (default 64 KiB) logs
`client.ssr.payload_large`.

### Binding the Renderer {#binding-the-renderer}

You bind nothing. The node app that `servedBy` names renders the pages of its web apps. At boot,
the `client` provider imports `dist/<app>/server/entry-server.mjs`, the server bundle of
`lw build <app>`. It binds `PAGE_RENDERER` and serves `dist/<app>/client`. A missing bundle stops
the boot with `client.ssr.bundle_missing` and the expected path, also for an app with `ssr: false`
on the generated entries. Config
`client.ssr.missingBundle: 'skip'` logs the same code at warn and serves no page of that app. A
`lw dev` process renders through Vite instead, so it needs no bundle
([Builds](../clients-ui/builds.md#lw-build)). A web app with `ssr: false` and its own module
script in `index.html` gets no renderer. The node app serves its build at `/` instead
([Client Apps](../clients-ui/client-apps.md#the-client-apps)).

When the render itself throws, the server logs `client.ssr.failed` and answers 500. The option
`ssr.fallback` of the app picks the body:

| `ssr.fallback` | Body |
|---|---|
| `'shell'` (default in production) | The document with no page markup. The browser renders the page. |
| `'error'` (default in `lw dev`) | The stack page in dev, else a short 500 page. |

A project that keeps its own entries passes `entry` and `serverEntry` to `clientEntries` of the
`build` module. Its server entry exports `createRenderer(opts)`, which calls
`createSolidServerEntry({ ...opts, pages, root })` or `createReactServerEntry`.

### Pages Without SSR {#pages-without-ssr}

A page with `ssr: false` still gets its document from the server: the head, the stylesheets and the
root wrapper. The page slot holds the `fallback` export of the page, or nothing. The browser then
runs the loader and renders the page. Use it for a page that needs the browser, such as a camera
or a canvas:

```tsx
// apps/client/src/pages/studio.page.tsx
export const ssr = false;
export const fallback = () => <div class="studio-placeholder" style={{ height: '480px' }} />;
```

Give the fallback the final size of the page, so the page does not move when it mounts. For one
part of a page, use `ClientOnly` ([Client Apps](../clients-ui/client-apps.md#browser-only-parts)).

## Hydration {#hydration}

The generated client entry calls `startClient`. It hydrates the server HTML with the data that the
server serialized, so the loader does not run a second time. A project that keeps its own client
entry calls it too:

```ts
// apps/client/src/entry-client.mts (an own entry only)
import { startClient } from '@launchwrighthq/client/solid';

await startClient({ pages, root });
```

`hydratePage` is the same function under its earlier name. A hydration mismatch is never patched.
In dev it throws `client.hydration.mismatch`. In production the client renders the page and sends
one report. `onMismatch` sees each mismatch.

After the first document, the client router opens each page. A click on a link to a page of the
route table loads the page module, runs its `load` with the browser API client, swaps the page and
writes its head. No document request follows. [Client Apps](../clients-ui/client-apps.md#the-client-router)
lists the links that still make a document request.

## Testing {#testing}

A loader is a plain function, so a unit test calls it with a fake `api`. The project test setup
compiles the `.tsx` page file with the Solid plugin. This test checks that an unpublished episode
ends in a 404. `notFound()` throws a `PageSignal` with `status` 404:

```ts
// apps/client/tests/unit/pages/episodes/id.test.mts
import { describe, expect, it } from 'vitest';
import { load } from '../../../../src/pages/episodes/[id].page.tsx';

describe('the episode page loader', () => {
  it('ends with not found for an unpublished episode', async () => {
    const api = { v1: { episodes: { get: async () => ({ title: 'Pilot', summary: '', publishedAt: null }) } } };
    const args = { api, locale: 'en', params: { id: 'e1' }, query: {}, url: new URL('http://localhost/en/episodes/e1') };
    await expect(load(args)).rejects.toMatchObject({ status: 404 });
  });
});
```

`fakeTransport` of `@launchwrighthq/client` answers typed client calls in memory, for a test of a
page that needs the real client.

## Reference {#reference}

- [Module client](../reference/modules/client.md): the renderers, the hydration, the API client
  and the config keys.
- [Module http](../reference/modules/http.md): `PAGE_RENDERER` and the page routes.
- [Routing](routing.md), [API Versions](api-versions.md) and
  [Client Apps](../clients-ui/client-apps.md): the related guides.
