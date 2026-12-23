# client

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `client` module gives the client side of a Launchwright app: a UI-free core, the `Platform`
seam, the Solid and React SSR adapters, the Telegram Mini App and the PWA. Spec sections D13, D27,
2.11.7, 2.14, 2.16, 2.18 and 2.26.4 describe it.

| Import | Runs in | Content |
|---|---|---|
| `@launchwrighthq/client` | browser, Node, React Native | API client factory, i18n runtime, tokens, `Platform` seam, Telegram, Mini App, PWA, release signal, page and route types, document helpers |
| `@launchwrighthq/client/server` | Node | `clientProvider`, `clientRoutes`, the page renderer core (`createPageRenderer`, `createServerRenderer`, `bindPageRenderers`), `runInRequestScope`, the hydration report route, the SSR metrics, `prerender` and the minimum versions (`MinVersions`, `clientRegistrySchema`) |
| `@launchwrighthq/client/qa` | Vite config | `qaStatesPage`, `QA_STATES_PATH`, `QA_STATES_ATTRIBUTE` and `QaStatesOptions` of the state page `/__states`. It imports Node modules, so no browser bundle loads it. |
| `@launchwrighthq/client/solid` | browser and Node | `loader`, `head`, `PageProps`, `SolidPage`, `startClient` (also `hydratePage`), `ClientOnly`, `SessionGate`, `useMiniApp`, `FactsProvider`, `useNow`, `useTimeZone`, `useViewport`, `useStore`, `useNewVersion`, `NewVersionNotice`, `useUpdateRequired` |
| `@launchwrighthq/client/solid/server` | Node | `solidAdapter`, `createSolidServerEntry` |
| `@launchwrighthq/client/react` | browser and Node | the same names as `@launchwrighthq/client/solid` for React 19, with `ReactPage` |
| `@launchwrighthq/client/react/server` | Node | `reactAdapter`, `createReactServerEntry`; the server renderer needs Node |
| `@launchwrighthq/client/demo` | browser | the start of a static demo build (`startDemo`), the host emulation from the query (`platformQuery`, `platformFromQuery`, `fakeTelegramWebApp`), the host chrome (`drawTelegramBackButton`, `drawPwaStatus`), the demo banner and the UI elements pages ([Demo build](#demo-build)) |
| `@launchwrighthq/client/example` | Node | the example adapter of kind `client` that `lw example` of `build` loads ([Demo build](#demo-build)) |

The core imports no UI library. The root, `./solid` and `./react` are browser-safe: no file that
they load imports a `node:` module or `@hono/node-server`, so a browser build does not depend on
tree shaking to stay free of Node built-ins. Code that runs in the server process imports the
`/server` entries. A browser file never imports one.

The Solid adapter routes with `@solidjs/router`, and the React adapter with `react-router` in data
mode. Both are optional peer dependencies: install the one of your UI library.

## Pages with loaders

A page file exports the component as the default export. It can also export `load`, `head` and
`namespaces` (the i18n namespaces that the page needs).

```tsx
// apps/client/src/pages/explore.page.tsx (Solid)
import { head as defineHead, loader, type PageProps } from '@launchwrighthq/client/solid';

export const load = loader(async ({ api, query }) => api.v1.articles.list({ page: Number(query.page ?? 1) }));
export const head = defineHead<typeof load>(({ data, t }) => ({ title: t('explore.title', { count: data.items.length }) }));
export const namespaces = ['explore'];

export default function Explore(props: PageProps<typeof load>) {
  return <ArticleGrid items={props.data.items} />;
}
```

A page file can also export `ssr` (false renders the page in the browser only), `fallback` (the
component that the server renders in the page slot of a page with `ssr` false) and `examples`
(URLs of a route with parameters, for the parity check). `src/root.tsx` exports `default` (the
wrapper of the outlet), `notFound`, `error` and `createApi`.

A loader can end with `redirect(url, status)` or `notFound()`. An API refusal with a 4xx status
(the generated `ApiClientError`) gives that status. Any other loader failure gives 500 and one log
line with code `client.load.failed`.

## Entries (server and browser)

The build generates both entries of a web app. A project that keeps its own entries calls the
same functions.

```ts
// entry-server: the boot binding of the serving node app calls createRenderer
import { createSolidServerEntry } from '@launchwrighthq/client/solid/server';
export const createRenderer = (opts) => createSolidServerEntry({ ...opts, pages, root });

// entry-client
import { startClient } from '@launchwrighthq/client/solid';
await startClient({ pages, root, onMismatch: (m) => tracker.capture(m) });
```

`createSolidServerEntry` and `createReactServerEntry` call `createServerRenderer` of the core with
the adapter of the library. The core runs `load`, writes the document and binds `PAGE_RENDERER`.
The stream adapter renders the app tree at the request URL: `FactsProvider` with the facts of the
payload, the router, `root.default` around the outlet, and in the outlet the content that the
payload names (the page, its `fallback`, `root.notFound` or `root.error`). A reader gets a stream:
`renderToStream` for Solid, `renderToPipeableStream` with `onShellReady` for React. With
`complete` (a crawler, or `ssr.stream` false) the stream holds the document after every Suspense
boundary resolved.

A web app with `ssr: false` and its own module script in `index.html` gets no renderer. When the
node app renders the documents of none of its web apps, the boot binding mounts the build of the first such app at `/` through `staticFiles` of
`http`. The build is `dist/<app>/client` of `lw build`, else `<app path>/dist` of a plain Vite
build. A file gets its cache header, and a navigation that no route answers gets `index.html`
with `Cache-Control: no-store`. A path under `/api` and a path of a route never get the document.
When the node app binds `WEB_DOCUMENT_HEADERS` of `http`, the document answer also carries the
headers of that function, such as a `Content-Security-Policy` from `documentCsp`. A file answer
carries none of them. The binding is read on each request.
With no build, the binding logs `client.web_build.missing` and mounts nothing. A dev process mounts
nothing, because Vite serves the app there.

## Client start and hydration

`startClient({ pages, root, api, mini, onMismatch, dev, i18nLoader, notice })` reads the payload
and hydrates `#app` with the router on the route of the payload. The first render reads the
payload data and facts, so it runs no `load`. It then mounts the new-version notice after `#app`
(`notice: false` turns it off). A page that the server sent with its `fallback` loads and renders
in the browser after the hydration. A document with no markup (a failed server render) renders in
the browser. `startClient` returns `{ payload, release, miniApp, navigate(href), dispose() }`.

The API client of `load` in the browser is `api`, else `root.createApi` through
`createApiClient`, else a raw `fetch`. Each API answer goes to the release watch of the notice.

A hydration mismatch is reported, never hidden:

| Case | Dev (`import.meta.env.DEV`, or `dev`) | Production |
|---|---|---|
| Solid: a node that the server did not render | report, throw `client.hydration.mismatch`, the server markup stays | one report, the client renders the page |
| Solid: other text (a second render with the payload facts compares the text; `checkText: false` turns it off) | the same | the same |
| React: `onRecoverableError` | report, throw `client.hydration.mismatch` | one report; React renders the tree on the client |

The production report is one `POST /_lw/client/hydration` per page load with
`{ page, path, node, kind }`, sent with `navigator.sendBeacon`, else a `keepalive` fetch.
`onMismatch` sees each mismatch in dev and in production.

## Client router

The router takes the page routes of the payload (`payload.routes`, with the locale segments of
`payload.segments`). `matchRoute(routes, segments, path)` of the core gives the route, the
parameters and the locale of a path.

A click on a same-origin link to a page of the route table:

1. Loads the page module and its namespaces.
2. Runs `load` with the browser API client. `redirect()` navigates again, and `notFound()` shows
   `root.notFound`.
3. Swaps the outlet and writes the head of the page: title, meta, link and JSON-LD tags.
4. Scrolls to the top or to the hash, and to the saved position on back and forward.

A link with `data-lw-reload`, `download`, `rel="external"` or a target, a link to another origin,
another locale or a path outside the route table, and a click with a modifier key make a
document request. A page with `ssr` false navigates the same way.

## Browser-only parts and server facts

`<ClientOnly fallback>` renders `fallback` on the server and during the hydration, and its
children after mount. Give the fallback the final size (a width and a height, or an
`aspect-ratio`). Both sit in a `[data-lw-client-only]` box with display `contents`, which
`lw qa ssr` masks and checks for a size change.

`startClient` sets the performance mark `lw:hydrated` (`HYDRATED_MARK`) when hydration ends.
`lw qa ssr` notes a page whose client sets no such mark.

| Hook (from `ui`, also from each adapter) | During the server render and the hydration | After mount |
|---|---|---|
| `useNow()` | `payload.facts.now`, the request time | a live clock |
| `useTimeZone()` | the `lw_tz` cookie, else `UTC` | the browser zone, written to `lw_tz` |
| `useViewport()` | the `lw_vp` cookie, else `Sec-CH-UA-Mobile`, else `desktop` | the media query (phone below 600 px, tablet below 1024 px), written to `lw_vp` |

`RelativeTime` and `Timeline` of `ui` read `useNow()` and `useTimeZone()` and pass the locale and
the zone to `Intl`. Use CSS media queries for layout, and `useViewport()` only for a choice that
CSS cannot make.

## API client

`createApiClient({ create, baseUrl, token, locale, release, update, surface, onError })` wraps
`createClient` of the `api.gen.mts` that `lw contract` writes. Each call sends the session cookie,
the CSRF header of `http` on unsafe methods, `Authorization: Bearer` when `token` gives one (a
native app), `Accept-Language`, and `x-lw-client` for a native or CLI client. A refusal or a network failure rejects with `ClientApiError`: `status`, `code`
and `kind` (`auth`, `forbidden`, `not_found`, `conflict`, `invalid`, `rate_limited`, `server`,
`network`).

`createClientFetch` and `createApiClient` take two more options. Both are off by default.

| Option | What it does |
|---|---|
| `timeoutMs` | A call with no response in time is aborted and rejects with `ClientApiError` status 0, code `client.timeout`, kind `network`. The wait runs on `clock` (default: the system clock). |
| `singleFlight` | Identical GET calls (URL and headers) at the same time share one request. Each caller gets its own copy of the response. A call with a `signal` never shares. |

`ClientApiError.retryAfter` holds the seconds of a `Retry-After` header, or null.

`apiToasts(presets, { silent?, sentence? })` gives `onError` and `onResponse` for `createApiClient`
over the toast presets of `ui`. A failure before a response or a timeout raises the persistent
`network` toast until the next response. A 429 raises `rateLimited` with the wait. Any other kind
outside `silent` (default `auth`, `invalid`, `not_found`) raises `failed` with `sentence(err)`, or
the general sentence. The server message never reaches a toast.

`fakeTransport({ 'GET /v1/me': (call) => ({ id: 'u1' }) })` answers calls in memory: a value is
JSON with status 200, a `Response` (for example `fakeError(429, 'code')`) goes as it is, and a call
without a handler gets 404 `fake.not_found`. `calls` records each call. A `:name` path segment
matches any value.

## Static export

`prerender({ routes, locales, out, fetch })` writes a static site (v0.2 spec 2.8). `fetch` is the
`fetch` of the Hono app of `buildHonoApp` with a bound `PAGE_RENDERER`.

| Rule | What it does |
|---|---|
| Pages | Each public page route (GET, no `auth`, no `permission`) is rendered. A route of a `locales: 'prefix'` group gives one file per locale; any other route gives one file in the default locale (the first of `locales`). |
| Files | `layout: 'file'` (default) writes `/en/pricing` as `en/pricing.html` and `/` as `index.html`, which Cloudflare Pages serves at the clean path. `layout: 'folder'` writes `en/pricing/index.html`. |
| Parameters | `params` gives the values of a route by id or path, for example `{ post: [{ slug: 'hello' }] }`. A route with a parameter and no values is listed in `skipped`. |
| `_redirects` | The path of each prefixed route without its segment goes to the default locale (302, with `:name` placeholders; a final `*` becomes `:splat` in the target, so `/docs/*` goes to `/en/docs/:splat`), `/` goes to the default locale when no route answers it, and a loader `redirect()` becomes a rule. |
| `_headers` | `headers` for `/*`, and the `cache` of the route group of each written path. |

A page that answers a status other than 200 or a redirect throws `client.prerender.status`. Upload
the folder with `lw deploy static <out> --project <name>` (the `staticSite` capability of `edge`).

## Demo build

`lw example build <name>` of the `build` module builds a client app as a static example, with no
server and no server render. It loads the default export of `@launchwrighthq/client/example`, the
adapter of kind `client`.

| Part | What it does |
|---|---|
| `routes({ root, entry })` | The paths that `lw example record` visits. The routes come from the page routes of `apps/<app>/src/routes.mts` whose page the client app holds. Each page file `src/pages/<name>.page.tsx` that no such route holds gets `/<name>`, and `home` gets `/`, unless a route already has that path. A route with a parameter, a `sign-in` or `two-factor` page and the `signIn` path are left out. `/ui-elements` comes last. |
| `viteConfig({ root, entry, fixturesDir, base })` | The client-only config: the plugins of the app's Vite config without the generated entries, the Mini App target, the bundle checks, the server import paths, the Mini App shell and the service worker. The app `index.html` gets `<div id="app">` and the demo entry at its render markers. The generated entry and an own module script of the app, such as `src/main.tsx`, go, because the demo entry starts the pages. |
| Demo entry | Imports `@launchwrighthq/theme-default/theme.css` (from the app folder or the project root, else `client.example.theme`), the stories of the kit, `src/root.tsx` and each page file. It holds the fixtures of `fixturesDir` (else `client.example.fixtures`) and calls `startDemo`, then `startClient`. |

`startDemo({ fixtures, routes, base, apiPattern, platforms?, uiElements? })` runs in the browser
before `startClient`:

- It sets the platform of `?platform=web|telegram|pwa` (default `web`) and draws the chrome of the
  host at the start of the body. Web gets none.
- Telegram runs on a fake `TelegramWebApp` with the Telegram theme colours of `?theme=light|dark`.
  `drawTelegramBackButton(doc, theme, { title })` draws its header bar, `TELEGRAM_BAR_HEIGHT` (56)
  pixels high: the close button, or the back button while the app holds a `platform().onBack`
  handler, then the title of the document and the menu dots.
- The PWA gets the status area of a standalone app from `drawPwaStatus(doc, theme)`,
  `PWA_STATUS_HEIGHT` (36) pixels high: a clock and the signal, Wi-Fi and battery glyphs.
  `statusColor` gives its colour: the `theme-color` meta of the app, else white or black.
- Both set the CSS variable `HOST_TOP_VAR` (`--lw-host-top`) on the root element to their height.
  A sticky app bar sets `top: var(--lw-host-top, 0px)` to stay below the chrome.
- It sends each same-origin call on an `apiPattern` path to `demoFetch` of `@launchwrighthq/http/demo`
  over the fixtures. A write gets its recorded answer and changes the answers in memory until a
  reload. A write with no recording answers 501.
- It shows the banner "Example with sample data. Changes stay until you reload." after the host
  chrome, with a link to the framework docs and to the UI elements pages.
- It writes the page payload of the URL with `ssr: false`, so `startClient` runs `load` in the
  browser. Every route matches with no locale segment. A path of no route moves to `base`, so the
  `404.html` copy of the build opens deep links.
- With `uiElements: { stories, el }`, it adds the pages `/ui-elements` and `/ui-elements/:group`:
  one page per story group, with each story at its defaults and at each preset, inside the app
  shell. `el` is the element factory of the kit, so this code imports no UI library.

The Lab frames use `platformFromQuery` with the project's copy of the client (`parts`), so the Lab
and the examples emulate the same hosts.

## Browser parts

| Export | What it does |
|---|---|
| `createDeepLinks()` | The arrival registry: `registerArrival(kind, runner)`, `run({ route, action })` and `installHost({ currentRoute, navigate, whenSettled })`. `run` opens the route once, waits for the session, then runs the action once. A runner that registers later gets the action, and a newer continuation replaces one that waits. A route that is not a same-origin path throws `client.deeplink.route`. |
| `isSameOriginPath(route)` | True for a path of this origin. `//host`, `/\host`, spaces and control characters are refused. |
| `encodeStartParam(c)`, `decodeStartParam(p)` | A continuation as a Telegram start parameter (base64url JSON, 64 characters at most, else `client.deeplink.too_long`). A foreign or broken value decodes to undefined. |
| `reloadOnStaleBundle({ env?, clock?, settledMs? })` | Reloads the page once per session on `vite:preloadError` or `recover()` from a failed `import()`. The reload loads `<path>?b=<ms>` with `location.replace`, so a WebView cache cannot serve the stale document again, and start removes `b` from the address bar. The flag (`sessionStorage` `lw.stale-bundle-reload`) clears after 15 s, so a later deploy can reload again, and a broken deploy cannot loop. It runs on `createStaleReload` of `ui`. The test hook `env.navigate(url)` replaces the load. |
| `watchInstallPrompt(env?)` | Holds `beforeinstallprompt`, gives `prompt()` once (`accepted`, `dismissed` or null), records `appinstalled` in `localStorage` (`lw.install.installed`), and gives `shouldOffer()` (never on a desktop or when installed) and `guide()`. |
| `installPlatform()`, `installSteps(platform, iosMajor)` | The manual install path: `ios-safari` (the iOS 26 walk through the More menu, or the share bar walk), `ios-chrome`, `ios-other`, `android`, `desktop` (no steps). The app gives the words of each step id. |
| `pushAsk({ vapidPublicKey })` | `shouldAsk(serverAllows)`: the server allows it, the permission is unanswered, iOS runs as the installed app, and the last `dismiss()` is older than 14 days. `accept()` subscribes and posts to `POST /v1/notifications/push-subscriptions` of `notify` (`NOTIFY_PUSH_PATH`). |

## Platform seam

`platform()` gives the host. `setPlatform(p)` sets it once, before the first render. The default is
`webPlatform`.

| Member | Web | Telegram |
|---|---|---|
| `isHost`, `hostDark` | false, undefined | true, the Telegram colour scheme |
| `haptic(kind)` | nothing | `HapticFeedback` impact, notification or selection |
| `onBack(handler)` | nothing | shows `BackButton` while a handler is registered; the last one wins |
| `openLink`, `share` | new tab, false | `openTelegramLink` for `t.me`, else `openLink`; share through `t.me/share/url` |
| `safeAreaInset`, `launchUser`, `survivesReload` | zero, null, true | the WebApp values, the user without host ids, true |
| `hostInset`, `onInsets` (optional) | absent | the header of Telegram (`contentSafeAreaInset`), and a listener for both inset events |

`kitPlatform(platform())` gives the platform to the kit of `ui`:
`<KitProvider platform={kitPlatform(platform())}>`. The kit then fires the haptics of the host, keeps
its bars free (`safeAreaInset` plus `hostInset`), and closes the top overlay on its back button.

`pwaPlatform` is the web platform with the name `pwa`. The `native` name is the slot of a React
Native adapter, which implements the same interface in the app.

## Telegram Mini App

The Mini App renders on the server too. Telegram puts `initData` in the URL hash, so the server
renders the visitor view, and the reader's parts appear after the `initData` exchange.

```tsx
// the client entry of the Mini App
import { chromeColors } from '@launchwrighthq/client';
import { startClient } from '@launchwrighthq/client/solid';

await startClient({ pages, root, mini: { chrome: chromeColors(tokens) } });

// a page: the reader's parts
<SessionGate pending={<ProfileSkeleton />}>
  <Profile />
</SessionGate>
```

- `startClient({ mini })` calls `startMiniApp()` and gives its session through the Mini App
  context (`useMiniApp()`). `SessionGate` takes `session` from its props, else from that context.
- The start parameter routes on the client, because Telegram puts it in the URL hash. After the
  hydration, `startClient` reads `tgWebAppStartParam` of the hash, else `start_param` of
  `initData`, and decodes it with `decodeStartParam`. The client router then opens the route of
  the continuation below the mount (`/reader` opens `/tg/reader`) in place of the launch entry.
  The action of the continuation runs after the `initData` exchange, through the arrival registry
  `miniApp.deepLinks` (`useMiniApp().deepLinks.registerArrival(kind, runner)`). A foreign or
  broken value does nothing. A reload of the same launch does not route again
  (`sessionStorage` key `lw.tg.start-param`).
- `SessionGate` renders `pending` on the server and during the hydration, then the children or
  the error screen after the exchange. Give `pending` the final size of the reader's parts. Its box
  `<div data-lw-session-gate="pending|ready|error">` has `display: contents`.

- `miniAppShell()` adds the Telegram SDK script and `telegramThemeScript()` at the start of
  `<head>`. The theme script sets `data-theme`, `color-scheme` and the `--tg-theme-*` variables
  before first paint, from the SDK, else the launch hash, else the copy of an earlier load. Its
  element has the id `lw-tg-theme` (`TELEGRAM_THEME_SCRIPT_ID`). The page renderer adds no second
  copy when the template holds a script with that id, also after the build minified its body.
- `startMiniApp()` sets the Telegram platform, syncs the theme and the header colours, calls
  `ready()` and `expand()`, and posts `{ initData }` to `POST /auth/telegram/initdata` (the `auth`
  route `telegram.initdata`). With a `?bot=<id>` page query (a partner bot launch), or the `bot`
  option, it posts `{ initData, bot }`. `readLaunchParams()` reads the hash on the client only; on the server
  it throws `client.telegram.server`.
- The session state is `idle`, `pending`, `ready` or `error`. The error reasons are `missing`,
  `expired` (an `auth_date` older than `maxAgeSeconds`, default 86400, or a server code with
  `expired` or `stale`), `invalid`, `network` and `server`. `SessionGate` renders the error screen
  (`role="alert"`, a retry button for `network` and `server`), never a blank page.
- `devTelegramHost({ botToken })` is a dev server plugin. It signs `initData` with the dev bot
  token, so the real `auth` route accepts it, and puts the launch parameters into the URL hash.
  Its script goes before the SDK script of `miniAppShell()` in any plugin order. A production
  build never runs it.

## PWA

| Export | What it does |
|---|---|
| `buildManifest(brand, { icons, claim, lang, dir })` | The web app manifest. A tenant `Brand` of `tenancy` goes in as it is. It needs a 192x192 and a 512x512 icon. |
| `manifestResponse(manifest)` | The response. A manifest with a claim token is `no-store`. |
| `precacheServiceWorker(opts)` | A Vite plugin. It stamps the hashed output files and a build id into the worker and writes `sw.js`. |
| `serviceWorkerSource(opts)` | The default worker: precache, network first for navigations, no cache for `/auth/`, `/_lw/`, `/oauth/`, `/mcp` and `/v<n>/`, Web Push notifications. |
| `subscribePush({ vapidPublicKey, path })` | Asks for permission, subscribes and posts the subscription to the `notify` route. When another account holds the subscription of this browser (409 `notify.subscription.taken`), it makes a new one and posts once more. A new subscription whose post failed is removed. A visitor before sign-in uses `path` `/v1/notifications/push-subscriptions/visitor`. |
| `installSecret(store)` | The secret of one install of a native app: 32 random bytes as hex, made at the first call and kept in the `SecretStore` of the app (`get`, `set`, such as the device keychain). Send it as `installSecret` with the Expo push token. `notify` then moves the token to the next account of the same install only. |
| `takeSessionClaim()`, `claimSession(token, { path })` | Session carry-over: the token in `start_url` of the installed app goes to the claim route, which sets the session cookie. The `auth` route is `POST /auth/handoff/claim`. |

## Device and bearer session

The device part serves the account of `auth` across devices (v0.2 spec 2.3).

| Export | What it does |
|---|---|
| `deviceKey(store?)` | A key made once and kept in `localStorage` (key `lw.device.key`), or in the `KeyStore` of a native app. When the store refuses a write, the key lives for this tab only. |
| `deviceTimezone()` | The IANA zone of `Intl`, or undefined for an unknown name. |
| `reportDevice({ platform, os?, path?, appVersion?, tgPlatform?, locale? })` | Posts the launch report to `POST /auth/devices/seen` once per launch. A failure throws `ClientApiError`, and the next call tries again. |
| `deviceHeaders({ platform, os? })` | `x-lw-device`, `x-lw-surface`, `x-lw-timezone` and, on Telegram and native, `x-lw-transport: bearer`. Pass them to `createClientFetch({ headers })`, so a sign-in names its device. |
| `sessionTokenStore(platform, native?)`, `rememberSession(body, store)` | The bearer token store: `localStorage` in a Mini App, the given secure store in a native app. `rememberSession` keeps the `sessionToken` of a sign-in answer. |
| `bearerFetch({ store, onUnauthorized })` | Sends `Authorization: Session <token>` and no cookie. A 401 clears the token and calls `onUnauthorized`, which opens the sign-in door. |
| `memoryStore()`, `webStorageStore(storage, name)` | `KeyStore` implementations. |

## Release signal

The `build` presets write the stamp of the build into the bundle, and `bundleStamp()` reads it:
`{ version, release }`. A dev server and code outside a Vite build give release `dev`. The `http`
module sends `x-lw-release` with the release id of the server stamp on every answer, and the
page renderer puts it into each page as `payload.settings.release`. Versioning spec 2.7 describes it.

`createReleaseWatch()` compares the bundle release with the server release. Pass it to
`createApiClient({ release })` for API answers, and call `watch.observeDocument()` once for the
page document. Any difference counts, so a rollback asks for a reload too. A `dev` bundle never
turns outdated.

| State field | Meaning |
|---|---|
| `build` | The bundle release. |
| `latest` | The server release, when it differs. |
| `outdated` | True once the server named another release. It stays true. |
| `notice` | True while the notice shows. |

The notice shows once per release. The watch keeps the last notified release in `sessionStorage`
(key `lw.release.notified`), so a reload that keeps the old bundle does not show it again for that
release. Every storage access is guarded: without storage, the notice shows once per page.
`watch.dismiss()` hides it until the server names another release.

`NewVersionNotice` of each adapter renders the notice: a `role="status"` block with the text, a
reload button and a dismiss button (props `watch`, `text`, `reloadLabel`, `dismissLabel`,
`onReload`). `useNewVersion(watch)` gives the state for an own notice.

```tsx
import { createApiClient, createReleaseWatch } from '@launchwrighthq/client';
import { NewVersionNotice } from '@launchwrighthq/client/solid';

const release = createReleaseWatch();
release.observeDocument();
export const api = createApiClient({ create: createClient, release });

export const Notice = () => <NewVersionNotice watch={release} />;
```

A cross-origin API must list `x-lw-release` in `http.cors.exposeHeaders`. The `http` module lists
it by default.

## Native and CLI clients

A native client and a CLI client send `x-lw-client: <surface>/<version>/<release>`, for example
`ios/1.4.0/1842-a1b2c3d` (versioning spec 2.10). `createApiClient` adds it from the bundle stamp:

| Client | Surface |
|---|---|
| `native` platform | `Platform.os` (`ios` or `android`). A native platform with no `os` fails each call with `client.surface`. |
| CLI | `createApiClient({ surface: 'cli' })` |
| web, Telegram, PWA | none: no header |

The minimum version of each surface is dynamic config, so a change needs no deploy:
`client.min_version.ios`, `client.min_version.android` and `client.min_version.cli` (semver, or
null for no minimum). Merge `clientRegistrySchema` into the project registry:

```ts
import { defineConfigRegistry } from '@launchwrighthq/config';
import { clientRegistrySchema } from '@launchwrighthq/client/server';

export const registry = defineConfigRegistry(z.object({ client: clientRegistrySchema, ...own }));
```

When the app binds `DYNAMIC_CONFIG`, the provider reads the keys on each request. A request whose
`x-lw-client` version is below the minimum of its surface gets `426` with
`{ error: { code: 'client.outdated', message, minVersion } }`. A request with no header, a
malformed header or a surface with no minimum passes. A project without the `config` module can
set its own reader: `app.get(CLIENT_MIN_VERSIONS).use((surface) => ...)` in a provider `boot`.

The client side: `isOutdated(error)` and `minVersionOf(error)` read the answer.
`createUpdateGate()` keeps `{ required, minVersion }`. Pass it to `createApiClient({ update })`,
and render the update screen with `useUpdateRequired(gate)` of each adapter.

## QA persona launch (dev only)

`devTelegramHost({ botToken, qa: { apiOrigin, sessionPath, timeoutMs } })` opens the Mini App as a
QA persona of the `qa` module (QA spec 2.6). `timeoutMs` (default 10000) is the budget of each call of the check. Open any dev address with `?qa=<persona>`, for example
`/catalog?qa=plan-expiring`.

```ts
// apps/miniapp/vite.config.ts
devTelegramHost({ botToken: devBotToken, qa: { apiOrigin: 'http://127.0.0.1:9101', sessionPath: TELEGRAM_AUTH_PATH } });
```

1. The plugin signs `initData` for the user `qaTelegramId(persona)`, with the name `QA <persona>`.
2. It reads the seeded user of the persona from `GET /__qa/persona/<persona>` of the QA API. A
   404 means the QA world holds no such persona.
3. It posts that `initData` to `apiOrigin` + `sessionPath` (default `/auth/telegram/initdata`, the
   `auth` route `telegram.initdata`) with `Authorization: tma <initData>` and the body
   `{ initData }`. The `userId` of the answer must be the seeded user. `qaSessionProblem` makes this
   comparison, and `POST /__qa/session` of the `qa` module makes the same one.
4. The page gets one script first in `<head>`. It removes `?qa=` from the address with
   `history.replaceState`, then puts the launch in the hash. No component can read `?qa=`.

A refused launch gets the page "QA persona refused" instead of the app, and one error line in the
dev server log. The refusals are: a persona id that is not lowercase letters, digits, dots and
hyphens; no `qa` option; a dev API that does not answer (`client.qa.session`); a launch that
creates a new account (`client.qa.persona.unseeded`); a launch that opens another account
(`client.qa.persona.mismatch`). Run `lw qa world reset` to seed the personas.

`qaTelegramId(persona)` is FNV-1a (32 bit) over the persona id, folded into
`900_000_000 + hash % 1_000_000`. The `qa` world imports it from `@launchwrighthq/client`, so the
seed and the launch give the same id.

## State page `/__states` (dev only)

`qaStatesPage(options)` is a Vite dev server plugin (`apply: 'serve'`). It serves
`/__states?c=<Component>&props=<json>` under the Vite `base`. The page mounts one component with
the JSON props, so a QA run captures each member of a state union (QA spec 2.7, `mounted`).

```ts
// apps/client/vite.config.ts
import { qaStatesPage } from '@launchwrighthq/client/qa';

qaStatesPage({
  framework: 'solid',
  components: { NoteCard: './src/ui/NoteCard.tsx', PlanBadge: './src/ui/PlanBadge.tsx' },
  wrapper: './src/dev/StateProviders.tsx',
});
```

| Option | Meaning |
|---|---|
| `framework` | `solid` or `react`. |
| `components` | Component name to module path. A relative path starts at the Vite root. The page mounts the export with the component name, else the default export. |
| `wrapper` | Optional. A module whose default export renders its children inside the project providers, filled with fakes (QA spec 2.14 C2). |
| `htmlTransforms` | Optional. Which `transformIndexHtml` hooks run on the page. `'vite'` (the default) runs only the hooks of plugins whose name starts with `vite:`. `'all'` runs every hook. A list of plugin names runs the `vite:` hooks and the named ones. |

The modules of the page go through every plugin of the project, so the JSX transform applies. The
page HTML gets the Vite client and only the HTML hooks that `htmlTransforms` keeps, so a project hook
that rewrites the app page leaves the state page alone. The page root is
`<main id="lw-qa-states" data-qa-states="lw-qa-dev-only">`. It has `aria-busy="true"` until the
component is mounted. The subject is `<div data-qa-subject="<Component>">`, the element that a
capture shoots. An unknown name, props that are not a JSON object, a module that does not load and
a component that throws while it renders each draw a panel with `role="alert"`. The panel names
the fault and the mountable components.

The states host lives in the public QA library `launchwrighthq/qa` (QA library spec 2.3). The
package depends on it as `@launchwrighthq/qa-engine`, the same pin as module `qa`, and re-exports
`qaStatesPage`, `QA_STATES_PATH`, `QA_STATES_ATTRIBUTE` and `QaStatesOptions` from its
`./states-host` export through its own entry `./qa`. The page runtime and the Solid and React mounts are files of the library.
Its errors keep the `client.qa.states.*` codes.

## The dev-only marker

The persona launch, the state page and their scripts carry the string `lw-qa-dev-only`
(`QA_DEV_MARKER`). Both plugins are `apply: 'serve'`, so a production build does not run them.
`lw qa check` scans the production client build and fails when the marker is in it.

## Config keys

Section `client`. No key is required.

| Key | Default | Meaning |
|---|---|---|
| `release` | refused | Removed. Boot fails with the key `client.release`: the release id comes from config section `stamp`. |
| `telegram.authPath` | `/auth/telegram/initdata` | The `initData` exchange route. |
| `push.subscribePath` | none | The `notify` route that stores a push subscription. |
| `push.vapidPublicKey` | none | The public VAPID key, base64url. |
| `push.cooloffMs` | `1209600000` | The cool-off of `pushAsk` after a "not now": 14 days. The page carries it as `settings.pushCooloffMs`. |
| `pwa.claimPath` | none | The route that spends a carry-over token. |
| `pwa.claimParam` | `lw_claim` | The query parameter of the token in `start_url`. |
| `deepLinks.routeMax` | `512` | The longest route of a continuation. The page carries it as `settings.continuationRouteMax`, and `startClient` gives it to the deep links of the Mini App. |
| `staleBundle.settledMs` | `15000` | How long a new document runs before its stale-bundle reload counts as done. The page carries it as `settings.staleSettledMs`: pass it as `settledMs` of `reloadOnStaleBundle`. |
| `ssr.missingBundle` | `fail` | A web app with SSR on and no server bundle. `fail` stops the boot with `client.ssr.bundle_missing`. `skip` logs it at warn and serves no page of that app. |
| `ssr.miniSdk` | `true` | `false` leaves the Telegram SDK script out of a Mini App document. |

A bad key fails `app.boot()` with `BootError` that names the key, for example
`client.telegram.authPath`. `CLIENT_SETTINGS` holds these values and the release id of the
stamp; the page renderer puts them into each page as `payload.settings`.

## Drivers

None. The `Platform` seam is a client interface, not a server driver kind.

## Tests

```bash
pnpm --filter @launchwrighthq/client test
pnpm --filter @launchwrighthq/client typecheck
```

Two Vitest projects. `node` renders the Solid and React test pages with each stream adapter and
through a server entry with `buildHonoApp`, runs real Vite builds (service worker stamping, client
bundles without the server renderer) and tests the API client against the client that
`renderClient` of `api` writes. `dom` (jsdom) hydrates the server document of each library, counts
the nodes that hydration removes, checks the mismatch reports, follows links with the client router,
and runs the Telegram adapter and the Mini App sign-in on a fake `window.Telegram.WebApp`. The
Solid server HTML of the `dom` tests comes from a Vite SSR server, so the server build of
`solid-js` renders it.

The QA tests are in the tier folders of `ts/tests/` (`pnpm lw-test modules/client/ts/tests`). They
run the persona launch against a stub session route, serve `/__states` from a Vite dev server,
mount components with the React and the Solid mount in jsdom, and build a production bundle with
both QA plugins to prove that it has no `lw-qa-dev-only`.

## Links

- Reference: [client](../../docs/site/reference/modules/client.md).
- Guide: [Client Apps](../../docs/site/clients-ui/client-apps.md).
