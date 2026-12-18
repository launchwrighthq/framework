---
title: Builds
sources:
  - modules/build/README.md
  - modules/build/module.toml
  - modules/build/ts/src/config.mts
  - modules/build/ts/src/provider.mts
  - modules/build/ts/src/index.mts
  - modules/build/ts/src/services/presets.mts
  - modules/build/ts/src/services/browser-floor.mts
  - modules/build/ts/src/services/document-budget.mts
  - modules/build/ts/src/services/hidden-sourcemaps.mts
  - modules/build/ts/src/services/minify-html.mts
  - modules/build/ts/src/services/build-stamp.mts
  - modules/build/ts/src/commands/build.command.mts
  - modules/build/ts/src/services/build-app.mts
  - modules/build/ts/src/services/client-entries.mts
  - modules/build/ts/src/services/dev-ssr.mts
  - modules/build/ts/src/services/page-budget.mts
  - modules/build/ts/src/services/framework-externals.mts
  - modules/build/ts/src/services/partytown.mts
  - playground/apps/client/vite.config.ts
  - modules/build/ts/tests/support/build.mts
  - modules/build/ts/tests/integration/services/presets.test.mts
synced:
  commit: 989a78477
  hash: sha256:84395a9e69b638bd43f1e15756f4256cf46e556183cda13c3088672e330d7a2c
---

# Builds

- [Introduction](#introduction)
- [Choosing a Preset](#choosing-a-preset)
  - [The Web Client](#the-web-client)
  - [The Mini App and the Console](#the-mini-app-and-the-console)
  - [The Server Bundle](#the-server-bundle)
- [Generated Entries](#generated-entries)
- [Building With lw build](#lw-build)
- [The Dev Server](#the-dev-server)
- [Changing a Preset](#changing-a-preset)
- [Cutting the First Document](#cutting-the-first-document)
- [Squeezing HTML](#squeezing-html)
- [Budgeting the First Document](#budgeting-the-first-document)
  - [Setting the Budget](#setting-the-budget)
  - [Reading a Failure](#reading-a-failure)
- [The Browser Floor](#the-browser-floor)
- [Hidden Source Maps](#hidden-source-maps)
- [Partytown](#partytown)
- [Example Builds](#example-builds)
- [The Build Config Section](#the-build-config-section)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `build` module gives Vite presets and plugins for the client builds of a project. It writes
the entries of a server-rendered web app, so a project writes pages and no entry file. `lw build`
builds the client bundle and the server bundle of each web app, and `lw dev` serves the app
through Vite. A preset returns a Vite `UserConfig` for one app type. Its plugins keep the first
document small, make the HTML compact, set the oldest supported browsers and hide the source maps.
This page builds the three client apps of the `podcasts` project from [Client Apps](client-apps.md):
the web client, the Telegram Mini App and the admin console. The module needs Vite 8.

## Choosing a Preset {#choosing-a-preset}

Each app type has one preset. Put the call in the `vite.config.ts` of the app:

| Preset | App | Output |
|---|---|---|
| `webPreset(opts)` | The web client, Solid (default) or React | `<outDir>/client` and `<outDir>/server/entry-server.mjs` from the generated entries. `ssr: false` gives one folder with a client-only app. |
| `miniAppPreset(opts)` | The Telegram Mini App | The same two folders with base `mount` (default `/tg/`). `ssr: false` gives a shell with base `./`. |
| `consolePreset(opts)` | The admin console | A React shell. |
| `ssrPreset(opts)` | A server bundle only | `dist/server` by default. |

### The Web Client {#the-web-client}

By default, one `vite build` writes the client to `<outDir>/client`, with the Vite manifest and
`.vite/ssr-manifest.json`, and the server entry to `<outDir>/server/entry-server.mjs`. Both come
from the generated entries (below). The `podcasts` web client renders with Solid:

```ts
// apps/client/vite.config.ts
import { webPreset } from '@launchwrighthq/build';
import { defineConfig } from 'vite';

export default defineConfig(webPreset({ ui: 'solid' }));
```

A web app needs no `vite.config.ts` at all. Without one, `lw build` and `lw dev` use `webPreset`
with the UI library of the app `package.json`: `react` when it lists `react-dom`, else `solid`.

| `webPreset` option | Build |
|---|---|
| none | The client and the server from the generated entries. |
| `ssr: false` | A client-only app from `index.html`, into `<outDir>`. |
| `ssr: { entry }` | The server from an own entry module. `index.html` names the client entry. |
| `entries` | The page folder, the root module or own entry files of the generated entries. |

The server bundle keeps each package of `node_modules` outside, and also the framework packages.
A second copy of a framework package brings its own container tokens and request scope, which the
serving node app does not know. The bundle imports those files by a path relative to its folder,
so the project tree of the build must stay as it is. The JSX kits
(`@launchwrighthq/client/solid`, `/react` and the `ui` kits) go into the bundle, because Node
cannot load JSX source. A Solid preset also compiles `lucide-solid` for the server, in `lw dev` and
in the server build (`ssr.noExternal`). The package ships JSX source, and its plain DOM build
throws "Client-only API called on the server side" in Node.

### The Mini App and the Console {#the-mini-app-and-the-console}

The Mini App is a second build of the web client tree. Set `miniApp` on the app entry in
`launchwright.config.ts`, and `lw build` builds it too:

```ts
// launchwright.config.ts
apps: {
  client: { runtime: 'web', path: 'apps/client', servedBy: 'api', miniApp: { mount: '/tg/' } },
},
```

The Mini App build uses `miniAppPreset` with base `mount` (default `/tg/`), or the app's own
`vite.config.ts` with that base. It adds `miniAppShell()` of the `client` module, which puts the
Telegram SDK and the theme script at the start of `<head>`. The server renders each Mini App
document under the mount. `miniAppPreset({ ssr: false })` builds the earlier shell with base `./`
and no server rendering. [Client Apps](client-apps.md#building-the-mini-app) explains the plugins.

`consolePreset` takes the same options and builds a React shell:

```ts
// apps/console/vite.config.ts
import { consolePreset } from '@launchwrighthq/build';
import { defineConfig } from 'vite';

export default defineConfig(consolePreset({ outDir: 'dist/console' }));
```

### The Server Bundle {#the-server-bundle}

`ssrPreset({ entry })` builds a server bundle with no client. Use it when a separate client build
serves the assets. It targets `SERVER_TARGET` (`node22`) and leaves out the public folder. Pass `ui`
to compile JSX for the server, or omit it for a server with no JSX.

## Generated Entries {#generated-entries}

`clientEntries({ ui, mini?, pagesDir?, rootFile?, entry?, serverEntry? })` is the plugin of the
generated entries. `webPreset` and `miniAppPreset` add it. It gives four virtual modules:

| Module | What it gives |
|---|---|
| `virtual:lw-client-pages` | The page map: one lazy `import()` per `<pagesDir>/**/*.page.tsx` (default `src/pages`). The name is the path below the page folder with no suffix, such as `auth/sign-in`. |
| `virtual:lw-client-entry` | Calls `startClient` of `@launchwrighthq/client/<ui>` with the pages and `src/root.tsx` when the file exists. |
| `virtual:lw-server-entry` | `createRenderer(opts)`, which calls `createSolidServerEntry` or `createReactServerEntry` of `@launchwrighthq/client/<ui>/server` with the pages and the root module. |
| `virtual:lw-routes` | The page routes for the client router. |

The plugin puts the client entry script after `<!--ssr-scripts-->` in `index.html`, so a build
takes it as an input. Keep the three markers in `index.html`: `<!--ssr-head-->` at the end of
`<head>`, then `<!--ssr-body-->` and `<!--ssr-scripts-->` in `<body>`
([The Document](../basics/pages-loaders.md#the-document)). An app with no `index.html` gets a
template with the three markers. The dev server reloads the page map when you add or remove a page
file.

`entry` and `serverEntry` name own files that replace the generated entries. The generated code
imports `@launchwrighthq/client`, so the app lists that package.

## Building With lw build {#lw-build}

`lw build [app] [--mode <mode>]` builds the named web app. With no name, it builds each web app
with SSR on, a Mini App or the generated entries:

```bash
lw build client
```

| App setting | Output |
|---|---|
| `ssr` on (the default) | `dist/<app>/client` and `dist/<app>/server/entry-server.mjs` |
| `ssr: false`, on the generated entries | `dist/<app>/client` and `dist/<app>/server/entry-server.mjs`. The server sends each page with its `fallback`, and a group or page with `ssr: true` renders on the server. |
| `ssr: false`, with own entries | `dist/<app>/client`, a client-only build |
| `miniApp` | also `dist/<app>/mini/client` and `dist/<app>/mini/server` |

A web app is on the generated entries when its `index.html` is absent or loads no own module script
(a `<script type="module" src>` with a path in the app). `rendersDocuments` of
`@launchwrighthq/kernel` takes this decision for `lw build`, `lw dev` and the serving node app. An
app on the generated entries whose Vite config does not add them fails with `build.app.entries`.

`lw build` owns the output folders. A client-only build whose config moves the client folder fails
with `build.app.out_dir`.

The command prints each output folder. It then measures the document of each page: the built
`index.html` with the stylesheets and module preloads of that page, and no data. It prints each
page over budget and exits 1. The limits come from `build.budget` of the config
([The Build Config Section](#the-build-config-section)). The defaults are 375 KiB of brotli script,
5 preloads and 2 stylesheets. When a GA4 surface uses the worker loader, the build also copies the
Partytown library ([Partytown](#partytown)).

The serving node app reads `dist/<app>/server/entry-server.mjs` at boot. Run `lw build <app>` in
the image of that node app, after the install step, so the framework packages resolve next to the
bundle. `lw deploy` refuses the image of a node app that renders a web app and runs no `lw build`
([Deployment](../getting-started/deployment.md)).

## The Dev Server {#the-dev-server}

For a web app with SSR on, or with `ssr: false` on the generated entries, `lw dev` starts no Vite
process of its own. The serving node app runs
Vite in middleware mode (`createDevSsr`). Vite serves the modules, the assets and the hot updates,
and the node app renders each document. The server entry loads through the Vite module runner, so
an edited page shows on the next request with no restart. The hot update socket attaches to the
HTTP server of the node app, so no second port opens. With `ssr: false` on the generated entries,
the node app sends each page with its `fallback`, and a group or page with `ssr: true` renders. A
web app with `ssr: false` and its own module script in `index.html` keeps its own dev process. [Dev Services](../operations/dev-services.md) lists the processes of `lw dev`.

Behind a tunnel of `lw dev`, a phone opens the dev server at the tunnel host. The Vite config of
the app then sets `server.allowedHosts` from `LW_TUNNEL_HOSTS`, and the hot update client port
from `LW_TUNNEL_URL`, through `overrides.server`.
[Vite Behind a Tunnel](../digging-deeper/tunnels.md#vite-behind-a-tunnel) shows the function.

## Changing a Preset {#changing-a-preset}

`overrides` merges over the preset with `mergeConfig` of Vite. A key that you set replaces the key
of the preset, and an array such as `plugins` adds to it. So you change one key and keep the rest:

```ts
webPreset({
  overrides: { server: { port: 5173 } },
});
```

The client presets add `browserFloor`, `minifyHtml` and `documentBudget` by default. Pass `false`
for `browserFloor`, `minifyHtml` or `budget` to turn one off. Pass `sourcemaps` to add
`hiddenSourcemaps`.

Every client preset also adds `buildStamp`. It defines the version and the release id of the build
as `import.meta.env.LW_VERSION` and `import.meta.env.LW_RELEASE`, from the `LW_*` build variables
of the CI run. Without them, the build reads `VERSION` and sets release `dev`, and a dev server
always gets release `dev`. The release watch of the client and the console release toast read these
constants. See [Versioning and Releases](../operations/versioning.md).

## Cutting the First Document {#cutting-the-first-document}

A browser fetches every `modulepreload` of the first document before it runs a script. Automatic
splitting can cut the first-document graph into many small chunks, and each chunk costs a round
trip. The client presets put the whole first-document graph in one `core` chunk with the rolldown
tag `$initial` (`DEFAULT_CHUNK_GROUPS`). Each lazy route stays in its own chunk.

Pass `chunkGroups` to name more groups, or `false` for automatic splitting:

```ts
import { DEFAULT_CHUNK_GROUPS, webPreset } from '@launchwrighthq/build';

webPreset({
  chunkGroups: [...DEFAULT_CHUNK_GROUPS, { name: 'player', test: /audio-player/, priority: 1 }],
});
```

## Squeezing HTML {#squeezing-html}

`minifyHtml` removes comments and formatting whitespace from each built HTML document. It minifies
inline scripts with oxc, compacts inline JSON and strips comments from each `.svg` in the output.
The server fills some places of the document at run time, for example the page payload. A marker
names such a place, and the squeeze keeps it:

- A comment that holds a marker stays. The default markers are `<!--ssr-*-->`, `<!--app-*-->`,
  `%NAME%` and `/*__NAME__*/`. Add more with `markers`.
- A script or JSON body that holds a marker stays exactly as written.
- `<style>`, `<pre>` and `<textarea>` bodies stay as written.
- Whitespace between two tags that holds a line break goes. Whitespace on one line becomes one
  space.

When the count of a marker drops, the build fails with the code `build.minify.marker`. The message
names the marker and how many matches it lost. A script that does not minify fails with
`build.minify.script`, invalid inline JSON with `build.minify.json`, and a file that it cannot
read or write with `build.minify.io`.

```ts
webPreset({
  minifyHtml: { markers: [/<!--podcasts-[a-z]+-->/] },
});
```

## Budgeting the First Document {#budgeting-the-first-document}

`documentBudget` fails `vite build` when the first document costs too much before first paint. It
counts the scripts and the module preloads that the document fetches first, and it weighs their
compressed bytes.

### Setting the Budget {#setting-the-budget}

| Option | Default | Meaning |
|---|---|---|
| `scriptKbBrotli` | `375` | Cap on the brotli bytes of the entry scripts and module preloads, in KiB (1024 bytes). |
| `maxPreloads` | `5` | The most `<link rel="modulepreload">` tags. |
| `maxStylesheets` | `2` | The most `<link rel="stylesheet">` tags. |
| `forbiddenChunks` | `[]` | Chunk names (`errors` matches `errors-<hash>.js`) or RegExps on the `src` or `href`. |
| `forbiddenStrings` | `[]` | Text that no document script may hold. |
| `document` | `index.html` | The document to check. |
| `compression` | `brotli` | `gzip` weighs the bytes with gzip instead. |
| `requireProduction` | `true` | Refuse a build where `NODE_ENV` is not `production`. |

The `podcasts` web client keeps its error reporter and the player out of the first document:

```ts
webPreset({
  budget: { forbiddenChunks: ['errors', 'player'], forbiddenStrings: ['@sentry/browser'] },
});
```

A script on another origin is listed in the error and is not weighed. `documentBudget` checks the
built `index.html`. `lw build` also checks the document of each page with `DEFAULT_BUDGET`
([Building With lw build](#lw-build)).

> [!WARNING]
> Vitest sets `NODE_ENV` to `test`, and a child `vite build` inherits it. A test build then keeps
> the development code of each library, which is not the production document. So the budget refuses
> such a build with the code `build.budget.mode`. Set `requireProduction: false` only in a test that
> builds on purpose.

### Reading a Failure {#reading-a-failure}

A failed budget throws `LaunchwrightError` with the code `build.budget.exceeded`. The message names
every breach and the measured numbers, so one build reports all of them. The shape is below. The
sizes and the count of preloads are an example:

```text
index.html is over budget:
  7 modulepreload links, budget 5
  /assets/player-3f9a1c.js is a forbidden chunk (player)
  measured: 7 preloads, 1 stylesheets, 301.2 KiB brotli over 8 scripts
```

Two more codes mark a wrong setup. `build.budget.document` means that the build wrote no file with
the name in `document`, and the error context lists the HTML files that it did write. `build.budget.asset`
means that the document names a file that the output does not hold.

## The Browser Floor {#the-browser-floor}

`browserFloor(targets)` sets `build.target` and `build.cssTarget` of each browser environment. The
floor tells the minifier what it may not use. Without it, the CSS minifier rewrites range syntax
that old browsers do not read, and it drops a `100vh` line that stands before `100dvh`. The default
is `BROWSER_FLOOR`: `chrome87`, `edge87`, `firefox78` and `safari14.1`. A target that the config
already names stays, so `vite build --target` and an explicit override still win. A server
environment keeps its own target.

```ts
webPreset({ browserFloor: ['chrome100', 'safari15.4'] });
```

## Hidden Source Maps {#hidden-source-maps}

A source map in the output publishes the source, because a static host serves every file. The
`sourcemaps` option writes hidden maps, which no chunk names. It calls your `upload` function with
the map files, then deletes them, also when the upload fails. The plugin knows no tracker: you pass
the call.

```ts
// apps/client/vite.config.ts
import { webPreset } from '@launchwrighthq/build';
import { defineConfig } from 'vite';
import { uploadToTracker } from './tools/upload-maps.mts';

export default defineConfig(
  webPreset({
    sourcemaps: { upload: (files, { release }) => uploadToTracker(release, files.map((file) => file.path)) },
  }),
);
```

`upload` gets `{ fileName, path }` for each map, and a context with the output `dir`, the Vite
`environment` and the `release` id of the build. The error tracker matches the maps to the events
of that release. A build with release `dev` uploads nothing and still deletes the maps.
`environments` (default `['client']`) picks the builds that get maps. A rejected upload fails the
build with the code `build.sourcemaps.upload`.

After the build, the maps are at the tracker and not in `dist/client/client`.

## Partytown {#partytown}

The GA4 worker loader of [Analytics](../payments-growth/analytics.md#loading-the-tag) runs the
Google tag in a Partytown web worker. The page loads `partytown.js` from `~partytown/` below its
base. `partytownLib(outDir?)` copies the library files of `@qwik.dev/partytown` there after each
browser build. The debug build stays out. The dev server serves the same files from the package.

`lw build` reads `analytics.ga4` of the project config with `partytownTargets(sections)`. A surface
gets the copy when it has a tag, the mode is not `server`, and its loader is `worker`. The default
loaders are `web: worker` and `mini: main`. So the `podcasts` web client gets
`dist/client/client/~partytown/`, and its Mini App output gets no copy.

A `vite build` with an own config does not read the project config. Pass `partytown: true` to the
preset of each worker surface:

```ts
webPreset({ ui: 'solid', partytown: true });
```

`staticFiles` of `http` serves `~partytown/` with `Cache-Control: no-cache`, because the Partytown
service worker must change with a deploy. The page budget lists a script under `~partytown/` and
does not weigh it, because no page loads it before the tag starts.

## Example Builds {#example-builds}

An example is a static build of one app on recorded API answers, with no server. The `build`
module records and builds it with three commands:

```bash
lw example list                                   # the entries of build.examples
lw example record admin                           # the API answers as fixtures, and a screenshot
lw example build admin --out dist/examples/admin  # the static app on those fixtures
```

Each entry of `build.examples` names an app, its kind (`console` or `client`), its kit, the
server that the recorder starts, and the base path of the build. `lw example record` also sends
the reads and the primary actions of `examples/<name>/actions.json` and keeps their answers.
`lw example record admin --check` compares the recorded calls and answer shapes with the committed
fixtures and writes nothing. [Example Apps](examples.md) explains each field, the recorder server and the publish on
GitHub Pages.

## The Build Config Section {#the-build-config-section}

The presets and plugins take their options as code in `vite.config.ts`. The `build` section of
`launchwright.config.ts` holds the example registry `examples`, which
[Example Builds](#example-builds) describes, and the four keys of `budget`:

| Key | Default | Meaning |
|---|---|---|
| `budget.payloadKb` | `64` | The cap on the payload JSON of one page render, in KiB. The server reads it at run time. A larger payload logs `client.ssr.payload_large`. |
| `budget.scriptKbBrotli` | `375` | The cap on the brotli bytes of the entry scripts and module preloads of one page document, in KiB. |
| `budget.maxPreloads` | `5` | The most `modulepreload` links of one page document. |
| `budget.maxStylesheets` | `2` | The most stylesheets of one page document. |

`lw build` measures each page against the last three keys. Set them in the config, so that CI and
a workstation apply the same limits. They do not change the `documentBudget` plugin of a preset,
which takes its limits from the `budget` option in `vite.config.ts`.

The section is strict, so an unknown key under `build` fails the boot with a `BootError` instead
of being ignored:

```ts
modules: {
  // ...
  build: { budget: { payloadKb: 96, maxPreloads: 8 } },
},
```

## Testing {#testing}

The module tests run real Vite builds on small fixture apps and read the output. A project can do
the same for its own budget. The test belongs in the `integration` tier, because it builds files.
It calls `buildWebApp`, the function behind `lw build`, with a tight budget, and asserts that the
report lists a page over budget.

The budget only checks a production build. Vitest sets `NODE_ENV` to `test`, and Vite then reads
`isProduction` as false. So the test sets `NODE_ENV` to `production` around the build and restores
it after:

```ts
// apps/client/tests/integration/build.test.mts
import { join } from 'node:path';
import { buildWebApp } from '@launchwrighthq/build';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';

const project = join(import.meta.dirname, '..', '..', '..', '..');
const nodeEnv = process.env['NODE_ENV'];

afterEach(() => {
  process.env['NODE_ENV'] = nodeEnv;
});

describe('buildWebApp', () => {
  it('reports the home page over a tight budget', async () => {
    process.env['NODE_ENV'] = 'production';
    const app = { name: 'client', path: join(project, 'apps/client'), ssr: { enabled: true, stream: true } };

    const report = await buildWebApp({ root: await tmpDir(), app, budget: { scriptKbBrotli: 1 } });

    expect(report.overBudget.map((p) => p.page)).toContain('home');
  });
});
```

`buildWebApp` writes the bundles under `<root>/dist/<app>/`, so the test passes a temp folder as
`root` and an absolute app path. The `ts/tests/` folder of the module has the fixtures
(`modules/build/fixtures`) and the helpers that do the same for the module's own tests.

## Reference {#reference}

- [Module build](../reference/modules/build.md): the exports and the config section.
- [Client Apps](client-apps.md): the apps that these presets build.
- [Example Apps](examples.md): `lw example` and the `build.examples` registry.
- [Pages and Loaders](../basics/pages-loaders.md#server-rendering): how the renderer reads the client manifest.
- [lw CLI](../getting-started/lw-cli.md): `lw build` and `lw dev`.
- [Deployment](../getting-started/deployment.md): how a build reaches a server.
