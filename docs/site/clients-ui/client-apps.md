---
title: Client Apps
sources:
  - modules/client/README.md
  - modules/client/module.toml
  - modules/client/ts/src/config.mts
  - modules/client/ts/src/provider.mts
  - modules/client/ts/src/index.mts
  - modules/client/ts/src/solid/index.mts
  - modules/client/ts/src/services/api.mts
  - modules/client/ts/src/services/api-toasts.mts
  - modules/client/ts/src/services/fetch.mts
  - modules/client/ts/src/services/fake-transport.mts
  - modules/client/ts/src/services/mini-app.mts
  - modules/client/ts/src/services/telegram.mts
  - modules/client/ts/src/services/dev-telegram.mts
  - modules/client/ts/src/services/platform.mts
  - modules/client/ts/src/services/pwa.mts
  - modules/client/ts/src/services/service-worker.mts
  - modules/client/ts/src/services/install.mts
  - modules/client/ts/src/services/push-ask.mts
  - modules/client/ts/src/services/stale-bundle.mts
  - modules/ui/ts/src/services/stale-reload.mts
  - modules/client/ts/src/services/device.mts
  - modules/client/ts/src/services/release.mts
  - modules/client/ts/src/services/bundle-stamp.mts
  - modules/client/ts/src/services/client-version.mts
  - modules/client/ts/src/services/min-version.mts
  - modules/client/ts/src/services/prerender.mts
  - modules/client/ts/src/services/qa-persona.mts
  - modules/client/ts/src/solid/services/client.mts
  - modules/client/ts/src/solid/services/start.mts
  - modules/client/ts/src/solid/services/app.mts
  - modules/client/ts/src/solid/services/session-gate.mts
  - modules/client/ts/src/services/request-state.mts
  - modules/client/ts/src/services/router.mts
  - playground/apps/client/src/root.tsx
  - playground/launchwright.config.ts
synced:
  commit: 2f1370342
  hash: sha256:576ce56684591bcef27e80e0308d606ad1ec4f5870986ecad9345869593d44b1
---

# Client Apps

- [Introduction](#introduction)
- [The Client Apps](#the-client-apps)
  - [The Web Client](#the-web-client)
  - [Browser and Server Entries](#browser-and-server-entries)
  - [The Client Router](#the-client-router)
  - [Browser-Only Parts](#browser-only-parts)
  - [Server Facts](#server-facts)
  - [State per Request](#state-per-request)
  - [The Console](#the-console)
- [The API Client](#the-api-client)
  - [Errors](#errors)
  - [Timeouts and Shared Calls](#timeouts-and-shared-calls)
  - [Error Toasts](#error-toasts)
- [The Telegram Mini App](#the-telegram-mini-app)
  - [Building the Mini App](#building-the-mini-app)
  - [Starting the Mini App](#starting-the-mini-app)
  - [The Session State](#the-session-state)
  - [Developing Outside Telegram](#developing-outside-telegram)
- [The Platform Seam](#the-platform-seam)
- [Installable Apps](#installable-apps)
  - [The Manifest](#the-manifest)
  - [The Service Worker](#the-service-worker)
  - [Install and Push Prompts](#install-and-push-prompts)
  - [Session Carry-Over](#session-carry-over)
- [Devices and Bearer Sessions](#devices-and-bearer-sessions)
- [Releases](#releases)
  - [The New Version Notice](#the-new-version-notice)
  - [Stale Bundles](#stale-bundles)
- [Static Export](#static-export)
- [Demo Builds](#demo-builds)
- [Dev-Only QA Tools](#dev-only-qa-tools)
- [Native Apps](#native-apps)
- [Client Config](#client-config)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A Launchwright product has up to three client apps: the web client, the Telegram Mini App and the
admin console. The `client` module gives the code that they share: the API client, the page
renderer, the Telegram session, the PWA helpers and the release signal. The core of the module
imports no UI library. The Solid and React adapters add the renderers, the hydration and the client
router. This page builds the client side of the `podcasts` project: a web client that renders on
the server, a Mini App inside Telegram, error toasts, an installable shell and a notice for a new
release.
[Pages and Loaders](../basics/pages-loaders.md) explains the page files, the loaders and the
renderer. This page does not repeat them.

## The Client Apps {#the-client-apps}

Each app is a Vite project of its own, built by a preset of the [Builds](builds.md) page. The apps
differ in how they render and in how they sign in:

| App | UI library | Rendering | Preset |
|---|---|---|---|
| Web client | Solid (default) or React | Server rendering with streaming and hydration | `webPreset` |
| Telegram Mini App | Solid (default) or React | Server rendering of the visitor view, under its mount | `miniAppPreset` |
| Admin console | React | A shell with no server rendering (`ssr: false` on its app entry) | `consolePreset` |

Server rendering is on for each web app by default. Set `ssr: false` on the app entry in
`launchwright.config.ts` to keep an app client-rendered. [Pages and
Loaders](../basics/pages-loaders.md#server-rendering) explains the switch of a group and a page.

A web app with `ssr: false` and its own module script in `index.html` gets no renderer. When the
node app renders the documents of none of its web apps, the node app mounts the build of its first such app at `/`. The build is
`dist/<app>/client` of `lw build`, else `<app path>/dist` of a plain Vite build. A navigation that
no route answers gets `index.html` with `Cache-Control: no-store`, and a path under `/api` never
gets the document. With no build, the boot logs `client.web_build.missing` and mounts nothing. A
dev process mounts nothing, because Vite serves the app there.
[Deployment](../getting-started/deployment.md) describes the image check of this build.

### Browser and Server Entries {#browser-and-server-entries}

The `client` package has browser-safe entries and server entries. A browser file imports only the
browser-safe entries. No file that they load imports a `node:` module or `@hono/node-server`, so a
browser build does not depend on tree shaking to stay free of Node built-ins.

| Entry | Runs in | Holds |
|---|---|---|
| `@launchwrighthq/client` | Browser and server | The API client, the page and route types, the `Platform` seam, the Mini App and PWA helpers. |
| `@launchwrighthq/client/solid`, `@launchwrighthq/client/react` | Browser and server | `startClient`, `loader`, `head`, `SessionGate` and the hooks of one UI library. |
| `@launchwrighthq/client/server` | Server only | `clientProvider`, `clientRoutes`, the page renderer, `prerender` and the minimum versions. |
| `@launchwrighthq/client/qa` | Vite config | `qaStatesPage`, the plugin of the QA state page. |
| `@launchwrighthq/client/solid/server`, `@launchwrighthq/client/react/server` | Server only | `createSolidServerEntry` or `createReactServerEntry`, and the adapter of the library. |
| `@launchwrighthq/client/demo` | Browser | `startDemo`, the host emulation from the query, the demo banner and the UI elements pages of a [demo build](#demo-builds). |
| `@launchwrighthq/client/example` | Build only | The example adapter of kind `client` that `lw example` loads. |

The node app registers the provider from the server entry:

```ts
import { clientProvider } from '@launchwrighthq/client/server';
```

### The Web Client {#the-web-client}

`podcasts` keeps the web client in `apps/client`. You write the page files and `src/root.tsx`. The
build writes the client entry, which calls `startClient`:

```ts
// the generated client entry, for a Solid app
import { startClient } from '@launchwrighthq/client/solid';

void startClient({ pages, pageFiles, root, mini: false });
```

`startClient` reads the payload that the server wrote and hydrates `#app` with the router on the
route of the payload. The first render reads the payload data, so the loaders do not run a second
time. It then mounts the new-version notice after `#app` (`notice: false` turns it off). It
returns `{ payload, release, miniApp, navigate(href), dispose() }`. For a React client, import the
same names from `@launchwrighthq/client/react`. `hydratePage` is the same function under its
earlier name.

A hydration mismatch is reported, never hidden:

| Case | Dev | Production |
|---|---|---|
| Solid: a node that the server did not render, or other text | Throws `client.hydration.mismatch` and keeps the server markup. | The client renders the page, and one report goes out. |
| React: `onRecoverableError` | Throws `client.hydration.mismatch`. | React renders the tree on the client, and one report goes out. |

The production report is one `POST /_lw/client/hydration` per page load with
`{ page, path, node, kind }`. `onMismatch` sees each mismatch in dev and in production. When
hydration ends, `startClient` sets the performance mark `lw:hydrated`.

### The Client Router {#the-client-router}

After the first document, the router opens each page in the browser. The Solid adapter uses
`@solidjs/router`, and the React adapter `react-router` in data mode. Both are optional peer
dependencies, so install the one of your UI library. A click on a same-origin link to a page of
the route table:

1. Loads the page module and its i18n namespaces.
2. Runs `load` with the browser API client. `redirect()` navigates again, and `notFound()` shows
   the `notFound` page of `src/root.tsx`.
3. Swaps the outlet and writes the head of the page: title, meta, link and JSON-LD tags.
4. Scrolls to the top or to the hash, and to the saved position on back and forward.

These links make a document request instead: a link with `data-lw-reload`, `download`,
`rel="external"` or a target, a link to another origin, another locale or a path outside the route
table, and a click with a modifier key. A page with `ssr: false` navigates the same way.

### Browser-Only Parts {#browser-only-parts}

`<ClientOnly fallback>` renders `fallback` on the server and during the hydration, and its
children after mount. Use it for a part that needs the browser, such as a player or a canvas. Give
the fallback the final size, with a width and a height or an `aspect-ratio`:

```tsx
import { ClientOnly } from '@launchwrighthq/client/solid';

<ClientOnly fallback={<div style={{ 'aspect-ratio': '16 / 9' }} />}>
  <WaveformPlayer episode={props.data} />
</ClientOnly>
```

Both sit in a `[data-lw-client-only]` box with display `contents`. `lw qa ssr` masks that box and
fails a URL whose box changes its size at mount.

### Server Facts {#server-facts}

The first client render must equal the server render. So a value that differs between the server
and the browser comes from the payload until mount:

| Hook | During the server render and the hydration | After mount |
|---|---|---|
| `useNow()` | `payload.facts.now`, the request time | a live clock |
| `useTimeZone()` | the `lw_tz` cookie, else `UTC` | the browser zone, written to `lw_tz` |
| `useViewport()` | the `lw_vp` cookie, else `Sec-CH-UA-Mobile`, else `desktop` | the media query (phone below 600 px, tablet below 1024 px), written to `lw_vp` |

Each adapter exports the hooks, and `ui` has them too. `RelativeTime` and `Timeline` of the
[UI Kit](ui-kit.md) read `useNow()` and `useTimeZone()`. Use CSS media queries for layout, and
`useViewport()` only for a choice that CSS cannot make.

### State per Request {#state-per-request}

One server process renders the pages of many readers. A signal or a store at module scope is
shared by every request, so one reader's data can reach the HTML of another. `requestState(key,
init)` gives one value per request on the server, and one value per tab in the browser:

```ts
import { requestState } from '@launchwrighthq/client';
import { createSignal } from 'solid-js';

export const queue = () => requestState('podcasts.queue', () => createSignal<string[]>([]));
```

On the server outside a render, it throws `client.request_state.scope`. `lw check` refuses state at
module scope and browser globals in a render, in each app with SSR on
([lw CLI](../getting-started/lw-cli.md)).

### The Console {#the-console}

The admin console is a React app that the `console` module fills with generic pages. Build it with
`consolePreset`. [Console Pages](../basics/console-pages.md) explains how a project adds its own
pages.

## The API Client {#the-api-client}

`lw contract` writes the typed client of the API catalogue to `api.gen.mts`.
`createApiClient` wraps its `createClient` for client code:

```ts
// apps/client/src/api.mts
import { createApiClient } from '@launchwrighthq/client';
import { createClient } from '../../../packages/contract/src/api.gen.mts';

export const api = createApiClient({ create: createClient });
```

Each call sends the session cookie and, on an unsafe method, the CSRF header of the `http` module.
It adds `Authorization: Bearer` when the option `token` returns a value, and `Accept-Language` when
`locale` returns one. The client of a browser uses the cookie. A native app uses a token.

### Errors {#errors}

A refusal or a network failure rejects with `ClientApiError`. It has `status`, `code` and `kind`.
The `kind` is one of `auth`, `forbidden`, `not_found`, `conflict`, `invalid`, `rate_limited`,
`server` and `network`. `retryAfter` holds the seconds of a `Retry-After` header, or null.

The option `onError` sees every failure. The `podcasts` client opens the sign-in screen on `auth`:

```ts
export const api = createApiClient({
  create: createClient,
  onError: (err) => {
    if (err.kind === 'auth') openSignIn();
  },
});
```

### Timeouts and Shared Calls {#timeouts-and-shared-calls}

Two options are off by default. `timeoutMs` aborts a call with no response in time. The call
rejects with `ClientApiError` status 0, code `client.timeout` and kind `network`. `singleFlight`
makes identical GET calls at the same time share one request. Each caller gets its own copy of the
response, and a call with a `signal` never shares:

```ts
export const api = createApiClient({ create: createClient, timeoutMs: 10_000, singleFlight: true });
```

### Error Toasts {#error-toasts}

`apiToasts` turns failures into toasts of the [UI Kit](ui-kit.md#toasts). It takes the presets of
`toastPresets` and gives the hooks `onError` and `onResponse` for `createApiClient`:

```ts
// apps/client/src/api.mts
import { apiToasts, createApiClient } from '@launchwrighthq/client';
import { createToastStore, toastPresets } from '@launchwrighthq/ui/solid';
import { createClient } from '../../../packages/contract/src/api.gen.mts';

export const toasts = createToastStore();
const hooks = apiToasts(toastPresets(toasts), {
  sentence: (err) => (err.code === 'episodes.not_ready' ? 'This episode is not ready yet.' : undefined),
});

export const api = createApiClient({ create: createClient, onError: hooks.onError, onResponse: hooks.onResponse });
```

The rules of `apiToasts`:

- A failure with no response, or a timeout, raises the persistent `network` toast. The next
  response of any call clears it.
- A 429 raises `rateLimited` with the wait of `Retry-After`.
- A kind in `silent` raises nothing. The default is `auth`, `invalid` and `not_found`, because a
  screen shows those itself.
- Any other kind raises `failed` with `sentence(err)`, or the general sentence when it returns
  undefined. The message of the server never reaches a toast.

## The Telegram Mini App {#the-telegram-mini-app}

The `podcasts` Mini App lists the episodes inside Telegram. Telegram opens it with `initData`, a
signed string in the URL hash. The app posts the string to the `auth` module, which checks the
signature and starts the session. The server never sees the hash, so it renders the visitor view.
The reader's parts appear after the `initData` exchange.

### Building the Mini App {#building-the-mini-app}

The Mini App is a second build of `apps/client`. Set `miniApp` on the app entry:

```ts
// launchwright.config.ts
apps: {
  client: { runtime: 'web', path: 'apps/client', servedBy: 'api', miniApp: { mount: '/tg/' } },
},
```

| Key | Values | Default |
|---|---|---|
| `miniApp.mount` | The path prefix of the Mini App documents and assets | `/tg/` |
| `miniApp.ssr` | The values of `apps.<name>.ssr` | the app value |

`lw build client` then also writes `dist/client/mini/client` and `dist/client/mini/server`. The
serving node app renders each Mini App document under the mount, so the Mini App URL of the bot is
`<origin>/tg/`. A Mini App path has no locale segment. [Builds](builds.md#the-mini-app-and-the-console)
shows the build.

The build adds `miniAppShell()`. It puts the Telegram SDK script and `telegramThemeScript()` at the
start of `<head>`. The theme script sets `data-theme`, `color-scheme` and the `--tg-theme-*`
variables on `<html>` before the first paint, so the first paint carries the Telegram theme. It
also sets the `<html>` background and text colour from `bg_color` and `text_color`. A page that
sets no background of its own then shows Telegram's background. A Mini
App page reads the theme, the viewport height and the safe area through these CSS variables only.
The theme script has the id `lw-tg-theme`, so the page renderer adds no second copy to a built
document.
Config `client.ssr.miniSdk: false` leaves the SDK script out of the document.

### Starting the Mini App {#starting-the-mini-app}

The generated client entry of the Mini App calls `startClient` with `mini`. `startClient` calls
`startMiniApp`, which sets the Telegram platform and syncs the theme and the header colours. It
calls `ready()` and `expand()`, and posts `{ initData }` to the sign-in route. A partner bot opens
the Mini App at `?bot=<id>`, and `startMiniApp` then posts `{ initData, bot }`. `useMiniApp()`
gives the Mini App and its session.

A start parameter routes on the client, because Telegram puts it in the URL hash. After the
hydration, `startClient` reads `tgWebAppStartParam` of the hash, else `start_param` of `initData`,
and decodes it with `decodeStartParam`. The router then opens the route of the continuation below
the mount, so `/reader` opens `/tg/reader`. The action of the continuation runs after the sign-in,
through `useMiniApp().deepLinks.registerArrival(kind, runner)`. A foreign or broken value does
nothing, and a reload of the same launch does not route again. A continuation route is
`client.deepLinks.routeMax` characters at most (default 512).

`SessionGate` holds the reader's parts. It renders `pending` on the server and during the
hydration, then the children or the error screen after the exchange. Give `pending` the final size
of the reader's parts, so nothing moves:

```tsx
// apps/client/src/pages/library.page.tsx
import { SessionGate } from '@launchwrighthq/client/solid';

export default function Library() {
  return (
    <main>
      <h1>Your library</h1>
      <SessionGate pending={<div class="library-skeleton" style={{ height: '320px' }} />}>
        <SavedEpisodes />
      </SessionGate>
    </main>
  );
}
```

A Mini App document passes `mini: true` to each `load`, on the server and in the browser. A loader
that reads the reader's data returns none there, and the page puts that part in `SessionGate`
([Pages and Loaders](../basics/pages-loaders.md#loader-arguments)). With config `http.csrf` set to
`true`, a Mini App document gets the CSRF cookie as a page route does, so the first write after the
exchange passes the CSRF check.

`SessionGate` takes `session` from its props, else from the Mini App context. Its box
`<div data-lw-session-gate="pending|ready|error">` has `display: contents`. An own client entry
passes the options of `startMiniApp` as `mini`, for example
`startClient({ pages, root, mini: { chrome: chromeColors(defaultTheme.tokens) } })`. `chromeColors`
takes the header and background colours from the theme tokens.

The route defaults to `/auth/telegram/initdata`, the `auth` route `telegram.initdata`. Config
`client.telegram.authPath` moves it. `readLaunchParams()` reads the URL hash in the browser only.
On the server it throws `client.telegram.server`.

### The Session State {#the-session-state}

The session state is `idle`, `pending`, `ready` or `error`. An `error` has a reason:

| Reason | Cause |
|---|---|
| `missing` | The app did not start inside Telegram, so there is no `initData`. |
| `expired` | The `auth_date` is older than `maxAgeSeconds` (default 86400), or the server code has `expired` or `stale`. |
| `invalid` | The server refused the signature. |
| `network` | No response. |
| `server` | A server error. |

`SessionGate` never shows a blank page. On an error it renders a block with `role="alert"` and the
message. For `network` and `server` it adds a retry button. Pass `pending` and `error` to draw your
own states.

### Developing Outside Telegram {#developing-outside-telegram}

`devTelegramHost({ botToken })` is a plugin of the dev server. It signs `initData` with the dev bot
token, so the real `auth` route accepts it. The token is a fake value for local runs, never the
token of the production bot. The plugin puts the launch parameters into the URL hash, and its
script runs before the SDK script of `miniAppShell()` in any plugin order. It applies to the dev server only, so a production
build never runs it. `fakeInitData`, `fakeLaunchHash` and `signInitData` are the building blocks,
for a test that needs its own launch.

## The Platform Seam {#the-platform-seam}

A component that needs the host calls `platform()`. The default is `webPlatform`. `startMiniApp`
sets the Telegram platform once, before the first render. The seam hides the difference:

| Member | Web | Telegram |
|---|---|---|
| `isHost`, `hostDark` | false, undefined | true, the Telegram colour scheme |
| `haptic(kind)` | nothing | `HapticFeedback` impact, notification or selection |
| `onBack(handler)` | nothing | shows `BackButton` while a handler is registered; the last one wins |
| `openLink`, `share` | new tab, false | `openTelegramLink` for `t.me`, else `openLink`; share through `t.me/share/url` |
| `safeAreaInset`, `launchUser`, `survivesReload` | zero, null, true | the WebApp values, the user without host ids, true |

The `podcasts` play button gives a tap of haptic feedback on Telegram and nothing on the web:

```ts
import { platform } from '@launchwrighthq/client';

export function onPlay(play: () => void): void {
  platform().haptic('impact');
  play();
}
```

A platform also declares its traits. Shared code reads these members, never the name, so a new
adapter needs no change in the module. `PlatformName` is any string.

| Trait | Meaning | Default |
|---|---|---|
| `native` | A native app host. It keeps the session token in the secure store of the app. | not native |
| `os` | `ios` or `android` on a native host. | none |
| `surface` | The surface that `auth` records for a sign-in. | the `os` of a native host (else `ios`), else `browser` |
| `bearer` | The host keeps the session as a bearer token, not as a cookie. | the value of `native` |

The Telegram platform declares the surface `miniapp` and `bearer: true`. `pwaPlatform` is the web
platform with the name and the surface `pwa`. A React Native adapter sets `native: true` and `os`
([Native Apps](#native-apps)).

## Installable Apps {#installable-apps}

A listener who installs `podcasts` to the home screen gets an app that opens at once and shows a
shell offline. Four parts make this: the manifest, the service worker, the install prompt and the
push prompt.

### The Manifest {#the-manifest}

`buildManifest(brand, { icons, claim, lang, dir })` builds the web app manifest. A tenant `Brand`
of the `tenancy` module goes in as it is. The manifest needs a 192x192 and a 512x512 icon, and a
missing size throws `client.manifest.icons`. `manifestResponse(manifest)` makes the response. A
manifest with a claim token is `no-store`:

```ts
import { buildManifest, manifestResponse } from '@launchwrighthq/client';

const manifest = buildManifest(
  { name: 'Podcasts', manifest: { backgroundColor: '#fbf8ff', themeColor: '#4f5b92' } },
  {
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  },
);

export const manifestRoute = (): Response => manifestResponse(manifest);
```

### The Service Worker {#the-service-worker}

`precacheServiceWorker(opts)` is a Vite plugin for the client build. It stamps the hashed output
files and a build id into the worker and writes `sw.js`. The default worker (`serviceWorkerSource`)
precaches the stamped files, tries the network first for navigations and falls back to the offline
page. It never caches `/auth/`, `/_lw/`, `/oauth/`, `/mcp` and the `/v<n>/` API paths. It also shows
a notification for each Web Push message:

```ts
// apps/client/vite.config.ts
import { webPreset } from '@launchwrighthq/build';
import { precacheServiceWorker } from '@launchwrighthq/client';
import { defineConfig } from 'vite';

export default defineConfig(
  webPreset({
    overrides: { plugins: [precacheServiceWorker({ offlinePage: '/en' })] },
  }),
);
```

The options `networkOnly`, `offlinePage` and `cachePrefix` change the worker. Do not put a file
named `sw.js` in `public/`.

### Install and Push Prompts {#install-and-push-prompts}

`watchInstallPrompt()` holds the `beforeinstallprompt` event. `prompt()` shows it once and returns
`accepted`, `dismissed` or null. `shouldOffer()` is false on a desktop and when the app is
installed. iOS has no event, so `installPlatform()` and `installSteps(platform, iosMajor)` give the
manual steps for `ios-safari`, `ios-chrome`, `ios-other`, `android` and `desktop`. Your app writes
the words of each step id.

`pushAsk({ vapidPublicKey })` decides when to ask for push permission. `shouldAsk(serverAllows)` is
true when the server allows it, the permission is unanswered, iOS runs the installed app and the
last `dismiss()` is older than the cool-off. The cool-off is `client.push.cooloffMs` (default 14
days), which the page gives as `payload.settings.pushCooloffMs`. Pass it as `cooloffMs`. `accept()` subscribes and posts the subscription to
`POST /v1/notifications/push-subscriptions` of the `notify` module:

```ts
import { pushAsk, watchInstallPrompt } from '@launchwrighthq/client';

const install = watchInstallPrompt();
const push = pushAsk({ vapidPublicKey: 'BK3example' });

if (install.shouldOffer()) showInstallButton(() => install.prompt());
if (push.shouldAsk(true)) showPushQuestion({ yes: () => push.accept(), no: () => push.dismiss() });
```

When another account of the browser holds the subscription, `accept()` makes a new one and posts it
once more. A new subscription that the server did not save is removed again. For a visitor before
sign-in, give `pushAsk` the `path` `/v1/notifications/push-subscriptions/visitor`.

A native app with Expo push has no browser keys that prove the install. It makes a secret with
`installSecret(store)`, where `store` keeps one value in the keychain of the device, and posts it
with the token. `clientFetch` is the fetch of `createClientFetch()`:

```ts
import { installSecret, NOTIFY_PUSH_PATH } from '@launchwrighthq/client';

const body = { channel: 'expo', token, installSecret: await installSecret(keychain) };
await clientFetch(NOTIFY_PUSH_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
```

`notify` moves the token to the next account that signs in on the device only when the secret is the
same. A token that was saved without a secret stays with its account.

### Session Carry-Over {#session-carry-over}

An installed PWA can have its own cookie jar. The server puts a one-time token in the `start_url`
of the manifest. `takeSessionClaim()` reads the token when the installed app opens, and
`claimSession(token, { path })` spends it at `POST /auth/handoff/claim` of the `auth` module. That
route sets the session cookie. Set `client.pwa.claimPath` to the route.

## Devices and Bearer Sessions {#devices-and-bearer-sessions}

A Mini App and a native app keep a token, because a cookie does not cross to them. The device part
of the module serves the account of the `auth` module across devices:

| Export | What it does |
|---|---|
| `deviceKey(store?)` | A key made once and kept in `localStorage` under `lw.device.key`, or in the `KeyStore` of a native app. |
| `deviceTimezone()` | The IANA zone of `Intl`, or undefined for an unknown name. |
| `reportDevice(...)` | Posts the launch report to `POST /auth/devices/seen` once per launch. A failure throws `ClientApiError`, and the next call tries again. |
| `deviceHeaders({ platform, store? })` | `x-lw-device`, `x-lw-surface`, `x-lw-timezone` and, on a platform with `bearer` (Telegram and native), `x-lw-transport: bearer`. |
| `sessionTokenStore(platform, native?)`, `rememberSession(body, store)` | The token store and the call that keeps the `sessionToken` of a sign-in answer. The store is the given secure store on a native platform, else `localStorage`. |

Each of `deviceHeaders`, `reportDevice`, `surfaceOf`, `usesBearer` and `sessionTokenStore` takes
the `PlatformTraits` of a platform (`native`, `os`, `surface` and `bearer`), for example
`platform()`. See [The Platform Seam](#the-platform-seam).
| `bearerFetch({ store, onUnauthorized })` | Sends `Authorization: Session` with the token and no cookie. A 401 clears the token and calls `onUnauthorized`. |

Pass `deviceHeaders` to `createClientFetch({ headers })`, so a sign-in names its device. The Mini
App of `podcasts` stores its token like this:

```ts
import { bearerFetch, platform, sessionTokenStore } from '@launchwrighthq/client';

const store = sessionTokenStore(platform());
export const fetchWithToken = bearerFetch({ store, onUnauthorized: openSignIn });
```

## Releases {#releases}

A client build and the server deploy at different times, so a tab can run an old bundle against a
new API. The module gives two defences.

### The New Version Notice {#the-new-version-notice}

The `http` module sends the release id of the server in `x-lw-release` on every answer. The
`build` preset gives each bundle its own release (`bundleStamp()`). `createReleaseWatch()` compares
the two on each API answer and each document answer. Any difference counts, so a rollback asks for
a reload too. `NewVersionNotice` shows a notice with a reload button:

```tsx
import { createApiClient, createReleaseWatch } from '@launchwrighthq/client';
import { NewVersionNotice } from '@launchwrighthq/client/solid';
import { createClient } from '../../../packages/contract/src/api.gen.mts';

export const release = createReleaseWatch();
export const api = createApiClient({ create: createClient, release });

release.observeDocument();
export const Notice = () => <NewVersionNotice watch={release} />;
```

The notice shows once per release. After a reload that keeps the old bundle, it stays hidden for
that release: the watch keeps the last notified release in `sessionStorage` key
`lw.release.notified`. A bundle with release `dev`, as on a dev server, never becomes outdated.
`useNewVersion(watch)` gives the state for a notice of your own. `http.cors.exposeHeaders` lists
`x-lw-release` by default, so a cross-origin API needs no change.

### Stale Bundles {#stale-bundles}

After a deploy, a tab can ask for a chunk that no longer exists. `reloadOnStaleBundle()` reloads the
page once per session on `vite:preloadError`, or when you call `recover()` after a failed
`import()`. The flag (`sessionStorage` key `lw.stale-bundle-reload`) clears after
`client.staleBundle.settledMs` (default 15 seconds), so a later deploy can reload again and a broken
deploy cannot loop. The page gives that value as `payload.settings.staleSettledMs`: pass it as
`settledMs`.

The reload loads `<path>?b=<ms>` with `location.replace`, and keeps the hash and the other query
keys. A WebView that keeps the stale document in its cache has no copy of that URL, so it loads the
new document. On start, `reloadOnStaleBundle()` removes `b` from the address bar with
`history.replaceState`, so a shared link carries no `b`. The console reload
(`createStaleBundleReload`) does the same. Both run on `createStaleReload` of `@launchwrighthq/ui`.
A test passes an `env` whose `navigate(url)` records the load.

With chunk retention on, a deploy carries the old chunks of the last 14 days, so the reload is
rare.
[Deploying a Client](../operations/edge.md#deploying-a-client) explains the asset 404 and the chunk
archive.

## Static Export {#static-export}

A marketing site needs no server at request time. `prerender` renders each public page route to a
file. `fetch` is the `fetch` of the Hono app of `buildHonoApp` with a bound `PAGE_RENDERER`:

```ts
import { prerender } from '@launchwrighthq/client/server';

const result = await prerender({
  routes: [publicRoutes],
  locales: ['en', 'es'],
  out: 'dist/site',
  fetch: hono.fetch,
  params: { episode: [{ id: 'pilot' }] },
});
```

The rules of the export:

- A route with GET, no `auth` and no `permission` counts as public. A route of a `locales: 'prefix'`
  group gives one file per locale. Any other route gives one file in the default locale, the first
  of `locales`.
- `layout: 'file'` (default) writes `/en/pricing` as `en/pricing.html`. `layout: 'folder'` writes
  `en/pricing/index.html`.
- A route with a parameter and no value in `params` is listed in `skipped`.
- The folder gets a `_redirects` file and a `_headers` file. A loader `redirect()` becomes a rule.

A page that answers a status other than 200 or a redirect throws `client.prerender.status`. Upload
the folder with `lw deploy static <out> --project <name>`.

## Demo Builds {#demo-builds}

A demo build runs the client app in the browser on recorded API answers, with no server and no
server render. `lw example build` makes it with the adapter of `@launchwrighthq/client/example`.
[Example Apps](examples.md) explains the record and the build. The adapter visits the page routes
of `apps/<app>/src/routes.mts`, and leaves out a route with a parameter and the sign-in pages.

The generated demo entry calls `startDemo` of `@launchwrighthq/client/demo` before `startClient`:

```ts
import { startDemo } from '@launchwrighthq/client/demo';
import { startClient } from '@launchwrighthq/client/solid';

const demo = startDemo({ fixtures, routes, base: '/podcasts/app/', apiPattern: '^/(v1|account|auth)/' });
void startClient({ pages: { ...pages, ...demo.pages }, root, mini: false, notice: false });
```

A project writes none of this code. `demo.pages` holds the UI elements pages.

`startDemo` does these steps:

- It sets the platform from `?platform=web|telegram|pwa`, default `web`, and draws the chrome of
  the host at the top. On `telegram`, the app runs on a fake `TelegramWebApp` in the colours of
  `?theme=light|dark`, under a header bar of 56 pixels. The bar shows the back button while the
  app holds a `platform().onBack` handler. On `pwa`, a status area of 36 pixels shows a clock and
  the signal, Wi-Fi and battery glyphs. The chrome sets `--lw-host-top` to its height, so a
  sticky app bar sets `top: var(--lw-host-top, 0px)`.
- It sends each same-origin call on an `apiPattern` path to `demoFetch` of
  `@launchwrighthq/http/demo`. A write gets its recorded answer and changes the answers in memory
  until a reload. A write with no recording answers 501.
- It shows the banner "Example with sample data. Changes stay until you reload."
- It writes the page payload of the URL with `ssr: false`, so `startClient` runs each `load` in the
  browser. A path of no route moves to `base`.
- With `uiElements: { stories, el }`, it adds the pages `/ui-elements/<group>`: each story of the
  kit at its defaults and at each preset, inside the app shell.

The Lab frames take the same host emulation from `platformFromQuery`, so the Lab and the examples
show the same hosts.

## Dev-Only QA Tools {#dev-only-qa-tools}

Two Vite plugins serve the `qa` module in the dev server. Both are `apply: 'serve'`, and both carry
the string `lw-qa-dev-only`. `lw qa check` fails when that string is in a production build.

`devTelegramHost({ botToken, qa: { apiOrigin, sessionPath } })` opens the Mini App as a QA persona.
Open any dev address with `?qa=<persona>`, for example `/library?qa=reader`. The plugin
signs `initData` for the persona and reads the seeded user from `GET /__qa/persona/<persona>`. It
posts the `initData` to the session route and checks that the answer names the seeded user. A
refused launch shows the page "QA persona refused" and logs one error line. Each call of the check
has the budget `qa.timeoutMs` (default 10000 ms). Run `lw qa world reset` to seed the personas.

`qaStatesPage(options)` serves `/__states?c=<Component>&props=<json>`. The page mounts one
component with the JSON props, so a QA run can capture each member of a state union:

```ts
// apps/client/vite.config.ts
import { qaStatesPage } from '@launchwrighthq/client/qa';

qaStatesPage({
  framework: 'solid',
  components: { EpisodeRow: './src/components/episode-row.tsx' },
});
```

The subject is `<div data-qa-subject="<Component>">`. An unknown name, bad props or a component that
throws draws a panel with `role="alert"` that names the fault.

The page HTML runs through the `transformIndexHtml` hooks of Vite and its official plugins only
(plugin names that start with `vite:`). A project hook that rewrites the app page, such as one that
adds a script or a font link, leaves the state page alone. When a component needs that hook, name
its plugin in `htmlTransforms`, or pass `htmlTransforms: 'all'` to run every hook:

```ts
qaStatesPage({ framework: 'solid', components: { EpisodeRow: './src/components/episode-row.tsx' }, htmlTransforms: ['app-fonts'] });
```

The states host is part of the public QA library `launchwrighthq/qa`. `@launchwrighthq/client/qa`
re-exports `qaStatesPage`, `QA_STATES_PATH` and `QA_STATES_ATTRIBUTE` from its `./states-host`
export, so a library fix reaches the project with the next pin of the library.

## Native Apps {#native-apps}

Every client contract is free of UI and platform code, so a React Native app can reuse it. The API
client, the i18n runtime, the tokens and the screen logic live in the core of `client`. The module
gives no native adapter. The app implements `Platform` and `KeyStore` itself. Its platform sets
`native: true` and `os`, and the app registers it with `setPlatform`. On a platform with
`native: true`, `sessionTokenStore` needs the secure store of the app, and throws
`client.token.store` without one. The option `token` of
`createApiClient` sends that token as `Authorization: Bearer`. A sign-in keeps its token with
`rememberSession`:

```ts
// apps/mobile/src/api.ts
import { createApiClient, type KeyStore, rememberSession, sessionTokenStore } from '@launchwrighthq/client';
import { createClient } from '../../../packages/contract/src/api.gen.mts';
import { secureStore } from './secure-store.ts';

const tokens: KeyStore = sessionTokenStore({ native: true }, secureStore);

export const api = createApiClient({
  create: createClient,
  baseUrl: 'https://api.podcasts.example',
  token: async () => (await tokens.get()) ?? undefined,
});

export async function afterSignIn(answer: unknown): Promise<boolean> {
  return rememberSession(answer, tokens);
}
```

`secureStore` is your `KeyStore` over the secure storage of the phone. The first argument takes any
object with the traits, so this file can call it before `setPlatform` runs. Versioned APIs
([API Versions](../basics/api-versions.md)) let a store build pin its API.

A platform with `native: true` and `os` (`ios` or `android`) sends
`x-lw-client: <surface>/<version>/<release>`, for example `ios/1.4.0/1842-a1b2c3d`. A CLI client
passes `createApiClient({ surface: 'cli' })`. The minimum version of each surface is dynamic config:
`client.min_version.ios`, `client.min_version.android` and `client.min_version.cli`. Merge
`clientRegistrySchema` into the project registry, so a change needs no deploy. A request below the
minimum of its surface gets `426` with code `client.outdated` and `minVersion`. A request with no
header passes. Pass `createUpdateGate()` as `createApiClient({ update })`, and render the update
screen with `useUpdateRequired(gate)`.

## Client Config {#client-config}

The `client` section of `launchwright.config.ts` has no required key. The page renderer puts the
public values into each page, so client code reads the same settings:

```ts
client: {
  telegram: { authPath: '/account/auth/telegram/initdata' },
  push: { subscribePath: '/v1/notifications/push-subscriptions', vapidPublicKey: 'BK3example' },
  pwa: { claimPath: '/account/auth/handoff/claim' },
},
```

A bad key fails `app.boot()` with a `BootError` that names the key, for example
`client.telegram.authPath`. `CLIENT_SETTINGS` holds the values. The
[reference page](../reference/modules/client.md) lists each key with its default.

## Testing {#testing}

`fakeTransport` answers API calls in memory. A handler value is JSON with status 200, a `Response`
such as `fakeError(429, 'code')` goes as it is, and a call with no handler gets 404
`fake.not_found`. `calls` records each call. This test checks that a 429 from the `podcasts` API
raises the rate limit toast:

```ts
// apps/client/tests/unit/api-toasts.test.mts
import { apiToasts, createClientFetch, fakeError, fakeTransport, responseError } from '@launchwrighthq/client';
import { createToastStore, TOAST_WORDS, toastPresets } from '@launchwrighthq/ui';
import { describe, expect, it } from 'vitest';

describe('the API toasts', () => {
  it('raises the rate limit toast for a 429 answer', async () => {
    const transport = fakeTransport({
      'GET /v1/episodes': () => fakeError(429, 'ratelimit.exceeded', 'slow down', { 'retry-after': '30' }),
    });
    const store = createToastStore();
    const hooks = apiToasts(toastPresets(store));
    const fetch = createClientFetch({ fetch: transport.fetch, cookies: () => '' });

    hooks.onError(await responseError(await fetch('/v1/episodes', {}), '/v1/episodes'));

    expect(store.list().map((toast) => toast.message)).toEqual([TOAST_WORDS.rateLimited.replace('{seconds}', '30')]);
  });
});
```

The `dom` tests of the module hydrate the server document of each library in jsdom and count the
nodes that hydration removes. They check the mismatch reports, follow links with the client router,
and run the Mini App sign-in on a fake `window.Telegram.WebApp`. `lw qa ssr` compares each page
before and after hydration in a browser ([QA Runs](../testing/qa-runs.md)). A project test of a Mini App passes `webApp` to `startMiniApp` instead of
a global. [Pages and Loaders](../basics/pages-loaders.md#testing) shows how to test a loader.

## Reference {#reference}

- [Module client](../reference/modules/client.md): the exports, the config keys and the tests.
- [Module build](../reference/modules/build.md) and [Builds](builds.md): the presets of each app.
- [UI Kit](ui-kit.md) and [Themes](themes.md): the components and the tokens that the apps use.
- [Pages and Loaders](../basics/pages-loaders.md): the page files, the loaders and the renderer.
- [Authentication](../security/authentication.md): the routes that the Mini App and the PWA call.
