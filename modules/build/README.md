# @launchwrighthq/build

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

Vite 8 presets and plugins for the client builds of a Launchwright project, the generated entries
of a server-rendered web app, `lw build` and the dev SSR server. The module gives the app no
service at run time.

## What it gives

| Export | What it does |
|---|---|
| `webPreset(opts)` | The web client. Solid (default) or React through `ui`. By default one `vite build` writes the client to `<outDir>/client` with `.vite/manifest.json` and `.vite/ssr-manifest.json`, and the server entry to `<outDir>/server/entry-server.mjs`, from the generated entries. `ssr: false` gives a client-only SPA. `ssr: { entry }` builds an own server entry. `entries` changes the page folder, the root module or the entry files. |
| `miniAppPreset(opts)` | The Telegram Mini App, rendered on the server with base `mount` (default `/tg/`). `ssr: false` gives a SPA shell with base `./`. |
| `clientEntries(opts)` | The plugin of the generated entries. See below. |
| `buildWebApp(opts)` | `lw build` of one app: both bundles into `<root>/dist/<app>/client` and `/server`, the Mini App into `dist/<app>/mini/client` and `/server`, then the page budget. Returns a `BuildReport`. |
| `createDevSsr(opts)` | Vite in middleware mode for the serving node process of an SSR app. See below. |
| `budgetPages(opts)`, `pageDocument(...)` | The document budget of each page of a built client folder. |
| `consolePreset(opts)` | The admin console. A React SPA. |
| `ssrPreset(opts)` | A server bundle only, for example for a server entry that a separate client build serves. |
| `minifyHtml(opts)` | Removes comments and formatting whitespace from each built HTML document, minifies inline scripts with oxc, compacts inline JSON, and strips comments from each `.svg` in the output. |
| `documentBudget(opts)` | Fails `vite build` when the first document is too heavy. |
| `browserFloor(targets)` | Sets `build.target` and `build.cssTarget` of browser environments to `BROWSER_FLOOR`. |
| `hiddenSourcemaps({ upload })` | Sets `build.sourcemap: 'hidden'`, calls `upload` with the map files and `{ dir, environment, release }`, then deletes them. A build with release `dev` uploads nothing and still deletes the maps. |
| `buildStamp({ vars? })` | Defines `import.meta.env.LW_VERSION` and `import.meta.env.LW_RELEASE`: the bundle stamp. |
| `resolveBuildStamp(root, command, vars?)`, `stampDefines(stamp)` | The stamp of a build and its `define` entries. |
| `partytownLib(outDir?)` | Copies the Partytown 1.0.6 library to `<outDir>/~partytown/` after a browser build. See below. |
| `partytownTargets(sections)`, `PARTYTOWN_DIR` | The build targets (`web`, `mini`) whose GA4 surface uses the worker loader, from the raw config sections. The folder name `~partytown`. |
| `exampleEntries(sections)`, `exampleEntry(sections, name)` | The entries of the example registry `build.examples`, each with its name and its fixture folder. |
| `ExampleAdapter`, `registerExampleAdapter(adapter)`, `exampleAdapter(kind)`, `loadExampleAdapter(root, entry)` | The build adapter of an example kind, and its lookup. See below. |
| `recordExample(opts)`, `startExampleServer(opts)` | The recorder of `lw example record`, with the server and the browser as options. It gives the fixture files and the PNG of the first route. |
| `launchChromium(root, { executablePath? })` | The recorder browser: headless Chromium of the `@playwright/test` that `root` resolves. `executablePath` runs another Chromium binary. |
| `exampleCommand` | The `lw example` command spec. `exampleCommand.run(args, { cwd, out, err, config, parts })` runs it in process; `parts` replaces the launcher, the server or the clock. |
| `fixtureFiles(captures, opts)`, `writeFixtures(dir, files)`, `diffFixtures(dir, files)` | The fixture files of the recorded API answers, their write, and the call changes of `--check`. |
| `callKey(method, path, query)`, `shapeOf(value)`, `renderShape(shape)`, `callShapes(fixtures)`, `shapeChanges(committed, recorded)` | The comparison of `--check`: the calls with each date and UUID masked, and the JSON shape of each answer. |
| `shiftDates(values, now)`, `newestDate(values, notAfter?)` | Move every ISO date-time by one offset, so the newest date that is not after `now` is `now`. |
| `buildExample(opts)` | `lw example build` of one example. |

Each preset returns a `UserConfig`. `overrides` merges over it with `mergeConfig` from Vite. Arrays
such as `plugins` add to the preset. The client presets add `browserFloor`, `minifyHtml` and
`documentBudget` by default. Pass `false` for `browserFloor`, `minifyHtml` or `budget` to turn one
off. Pass `sourcemaps` to add `hiddenSourcemaps`. Pass `partytown: true` to add `partytownLib`.

### Generated entries

`clientEntries({ ui, mini?, pagesDir?, rootFile?, entry?, serverEntry? })` gives four virtual
modules. The SSR presets add it.

| Module | Exports |
|---|---|
| `virtual:lw-client-pages` | `pages`: one lazy `import()` per `<pagesDir>/**/*.page.tsx` (default `src/pages`), by page name. The name is the path below the page folder with no suffix, such as `auth/sign-in`. `pageFiles`: the file of each page relative to the app folder, the key of the Vite manifest. |
| `virtual:lw-client-entry` | Calls `startClient({ pages, pageFiles, root, mini })` of `@launchwrighthq/client/<ui>`. `root` is the module `src/root.tsx` when the file exists. |
| `virtual:lw-server-entry` | `library`, `pages` and `createRenderer(opts)`, which calls `createSolidServerEntry` or `createReactServerEntry` of `@launchwrighthq/client/<ui>/server` with `opts`, the pages, the page files and the root module. |
| `virtual:lw-routes` | `routes`: the page routes of the payload in the browser, none on the server. |

The plugin puts `<script type="module" src="/@lw/client-entry">` after `<!--ssr-scripts-->` of
`index.html`, so a build takes the client entry as an input. The three markers `<!--ssr-head-->`,
`<!--ssr-body-->` and `<!--ssr-scripts-->` stay in the built `index.html`. An app with no
`index.html` gets `DOCUMENT_TEMPLATE`, which holds the three markers. `entry` and `serverEntry`
name own files that replace the generated entries. When a config holds two `clientEntries`
plugins, the first one wins. A `miniAppTarget(mount)` plugin in the config makes the client entry
start the Mini App. The dev server reloads the page map when a page file is added or removed.

The generated code imports `@launchwrighthq/client` by name. The app lists that package; `build`
does not.

### lw build

`lw build [APP] [--mode MODE]` builds the named web app, or each web app with SSR on, a Mini App
or the generated entries. It uses the `vite.config.*` of the app folder when there is one, else `webPreset` with the UI
library of the app `package.json` (`react` when it lists `react-dom`, else `solid`). It prints each
output folder, prints each page over budget, and exits 1 when a page is over budget. The limits
are `scriptKbBrotli`, `maxPreloads` and `maxStylesheets` of config `build.budget`.

| App setting | Output |
|---|---|
| `ssr` on | `dist/<app>/client` and `dist/<app>/server/entry-server.mjs` |
| `ssr: false`, on the generated entries | `dist/<app>/client` and `dist/<app>/server/entry-server.mjs`. The server sends each page with its `fallback`, and a group or page with `ssr: true` renders on the server. |
| `ssr: false`, with own entries | `dist/<app>/client`, a client-only build |
| `miniApp` | also `dist/<app>/mini/client` and `dist/<app>/mini/server`, with base `miniApp.mount` and `miniAppShell()` of `@launchwrighthq/client` |

A web app is on the generated entries when its `index.html` is absent or loads no own module script
(a `<script type="module" src>` with a path in the app). `rendersDocuments` of
`@launchwrighthq/kernel` takes this decision for `lw build`, `lw dev` and the serving node app. An
app on the generated entries whose Vite config does not add them fails with `build.app.entries`.

`lw build` owns the output folders. A client-only build whose config moves the client folder fails
with `build.app.out_dir`.

The page budget measures the document of each page: the built `index.html` with the page's
stylesheets and module preloads from the Vite manifest, and no data. The limits are
`DEFAULT_BUDGET` (375 KiB of brotli script, 5 preloads, 2 stylesheets).

The server bundle keeps each package that resolves into `node_modules` external. The serving node
app imports it where those packages resolve. It also keeps the framework packages outside
(`frameworkExternal`): a second copy brings its own container tokens and request scope, which the
serving app does not know. Their imports are relative to the server folder. The JSX kits
(`@launchwrighthq/client/solid`, `/react` and `@launchwrighthq/ui/solid`, `/react`) stay inside,
because Node cannot load JSX source. The dev SSR server lists the same packages in
`resolve.external` (`frameworkSpecifiers(root)`).

### lw example

An example is a static build of one app on recorded API answers, with no server. The entries of
config `build.examples` name each example. `lw example list --json` prints them, with every default
set, for the docs tooling.

`lw example record <name>` records the fixtures of an example:

1. It starts `server.command` of the entry in the project root, with env `PORT` on a free port, and
   waits up to 600 seconds until `server.readyPath` answers below 500. The server serves the app
   and the API on one origin. A slower server fails with `build.example.server`.
2. It opens headless Chromium of the `@playwright/test` that the project resolves. It opens
   `signIn` first when the entry sets it.
3. It visits each route of the adapter, then each route of `routes`, and waits until the network
   is idle. When the page shows a next-page control, it clicks it once.
4. It sends each read of `actions.json` once, then each action once, from the page, with its
   cookies and the CSRF header. The page answers that come after the visits are not kept, so a
   write never changes a recorded read. See the action file below.
5. It keeps each answer whose path matches `apiPattern`. An answer of 400 or above fails the
   command with `build.example.api`, which names the call and the route.
6. It writes one JSON file per method, path and sorted query into the fixture folder, in the
   `DemoFixture` shape of `@launchwrighthq/http/demo`, named by its `fixtureFileName`. The name
   masks each date in the query, so a date range of the browser keeps one name. Each ISO
   date-time of all bodies moves by one offset, so the newest date that is not after the record
   time becomes the record time. A future date, such as a session expiry, moves by the same
   offset. A write with no JSON answer, such as a 204, keeps a `null` body. It deletes each other
   `.json` file of the folder.
7. It writes a PNG of the first route, before its next-page click, to `screenshot.png` beside the
   fixture folder. The viewport is 1440 x 900 CSS pixels for frame `desktop` and 390 x 844 for
   `phone`.

The action file is `actions.json` beside the fixture folder, by default
`examples/<name>/actions.json`. It lists the primary actions of the pages of the example, and the
reads that no route visit makes, such as the row that a sheet opens on a click. With no file, the
recorder sends no read and no action:

```json
{
  "actions": [
    { "page": "/domains", "label": "Add domain", "method": "POST", "path": "/v1/console/domains", "body": { "hostname": "blog.example.com" } },
    { "page": "/domains", "label": "Verify", "method": "POST", "path": "/v1/console/domains/:id/verify", "row": { "list": "/v1/console/domains", "where": { "state": "pending" } } }
  ],
  "reads": [
    { "page": "/queue", "label": "Open a job", "path": "/v1/console/queue/jobs/:id", "row": { "list": "/v1/console/queue/jobs", "where": { "state": "failed" } } }
  ]
}
```

| Field | Meaning |
|---|---|
| `page` | The app route of the page that shows the action. An error names it. |
| `label` | The button text. An error names it. |
| `method` | `POST`, `PUT`, `PATCH` or `DELETE`. |
| `path` | The API path. The segment `:id` stands for one row. |
| `id` | The value of `:id`, for a row that the action names by a fixed key. |
| `row` | `{ list, where, key }`: the value of `:id` is field `key` (default `id`) of the first recorded row of GET `list` whose fields equal `where`. |
| `body` | The JSON body. |

A read has the fields `page`, `label`, `path`, `id` and `row` of an action, and no `method` or
`body`: it is a GET. `reads` is optional. The fixture of an action keeps `:id` in its path, so a
demo build answers the action on any row of the list. The fixture of a read keeps the path that the
recorder sent, with the row filled in. A path with `:id` and no `id` or `row`, in an action or a
read, or a file that does not parse, fails with `build.example.actions`. A `row` that matches no recorded row, or a `path` outside `apiPattern`,
fails with `build.example.action`.

The server and the browser always stop. `--check` records, writes nothing, and exits 1 when a
wire change shows: a call that comes or goes, or a call whose status or answer shape changes. A
call is the method, the path and the sorted query, with each date and UUID masked. A shape is the
keys and the value types of the answer; an array has the union of its item shapes, and a key that
one item lacks is optional. Values, generated ids and dates do not count, and the screenshot is
not compared. A committed file that is not a fixture fails with `build.example.fixture`.

`lw example build <name> [--out <dir>] [--base <path>]` runs `vite build` with the config of the
adapter. The base is `--base`, else `base` of the entry. The output is `--out`, else
`dist/examples/<name>`. The build sets `envDir: false`, so it reads no env file. It then copies
`index.html` to `404.html`, so GitHub Pages serves each deep link with the app.

The adapter of kind `<kind>` is the default export of `@launchwrighthq/<kind>/example`, as the app
folder resolves it. `build` imports no app module. A module can also register an adapter with
`registerExampleAdapter`, which wins over the import.

```ts
interface ExampleAdapter {
  kind: string;
  routes(ctx: { root: string; entry: ExampleEntry }): Promise<string[]>;
  viteConfig(ctx: { root: string; entry: ExampleEntry; fixturesDir: string; base: string }): Promise<InlineConfig>;
}
```

`viteConfig` gives the client-only config of the demo entry, which answers the API from the files
of `fixturesDir`. The app folder is the default `root`. An unknown kind fails with
`build.example.kind`, and a default export of another shape with `build.example.adapter`.

### Dev SSR server

`createDevSsr({ root, mini?, httpServer?, plugins?, config? })` starts Vite with
`server.middlewareMode` and `appType: 'custom'` for the app folder `root`.

| Member | What it does |
|---|---|
| `middleware(req, res, next)` | Serves the modules, the assets and the hot updates. A document goes to `next`. |
| `loadServerEntry()` | Loads `virtual:lw-server-entry` through `ssrLoadModule`. An edited source file loads again on the next call, with no restart. |
| `template(url)` | `index.html` (or `DOCUMENT_TEMPLATE`) after `transformIndexHtml`. |
| `server`, `close()` | The Vite dev server, and its stop. |

With `httpServer`, the hot update socket attaches to the HTTP server of the node app
(`server.hmr.server`), so no second port opens. Without it, hot updates are off.

### Bundle stamp

Every client preset adds `buildStamp` (versioning spec 2.7). The bundle gets the version and the
release id of the build as `import.meta.env.LW_VERSION` and `import.meta.env.LW_RELEASE`.
`bundleStamp()` of `client` and the console release banner read them.

| Build | `LW_VERSION` | `LW_RELEASE` |
|---|---|---|
| `vite build` in CI | the variable `LW_VERSION` | the variable `LW_RELEASE`, for example `1842-a1b2c3d` |
| `vite build` without the variables | `VERSION` of the project root, else `0.0.0` | `dev` |
| dev server (`vite`) | the same as a build | always `dev` |

The presets run in the build process, so they read the `LW_*` variables that the CI `stamp` job
sets once per run. The preset option `vars` replaces the process environment. A variable that is
not a valid stamp value fails the build with `kernel.stamp.invalid`. `hiddenSourcemaps` takes the
release id from the same variables.

The client presets cut the first-document graph into one `core` chunk with the rolldown
`$initial` tag (`DEFAULT_CHUNK_GROUPS`). Pass `chunkGroups` to name more groups, or `false` for
automatic splitting.

### Partytown copy

The GA4 worker loader of `analytics` loads `partytown.js` from `~partytown/` below the base of
the page. `partytownLib(outDir?)` copies the library files of `@qwik.dev/partytown` there after
each browser build. The debug build stays out. `outDir` is relative to the Vite root, and the
default is the output folder of the environment. The dev server serves the same files from the
package, debug build included.

`lw build` reads `analytics.ga4` of the project config with `partytownTargets`. A surface gets
the copy when it has a tag, the mode is not `server`, and its loader is `worker`. The loader of a
surface is the loader that one of its tags sets, else `analytics.ga4.loader.<surface>` (default
`web: worker`, `mini: main`). So a default config copies the library to `dist/<app>/client/` and
not to `dist/<app>/mini/client/`. The `build` module does not import `analytics`.

A `vite build` with an own config does not read the project config. Pass `partytown: true` to
the preset of each worker surface.

`staticFiles` of `http` serves `~partytown/` with `Cache-Control: no-cache`, because the
Partytown service worker must change with a deploy. The page budget lists a script under
`~partytown/` and does not weigh it: no page loads it before the tag starts.

### HTML squeeze rules

- A comment that holds a marker stays. The default markers are `<!--ssr-*-->`, `<!--app-*-->`,
  `%NAME%` and `/*__NAME__*/`. Add more with `markers`.
- A script or JSON body that holds a marker stays exactly as written.
- `<style>`, `<pre>` and `<textarea>` bodies stay as written.
- Whitespace between two tags that holds a line break goes. Whitespace on one line becomes one
  space.
- When the count of a marker drops, the build fails and names the document and the marker.

### Document budget

| Option | Default | Meaning |
|---|---|---|
| `scriptKbBrotli` | `375` | Cap on the brotli bytes of the entry scripts and module preloads, in KiB (1024 bytes). |
| `maxPreloads` | `5` | The most `<link rel="modulepreload">` tags. |
| `maxStylesheets` | `2` | The most `<link rel="stylesheet">` tags. |
| `forbiddenChunks` | `[]` | Chunk names (`errors` matches `errors-<hash>.js`) or RegExps on the `src`/`href`. |
| `forbiddenStrings` | `[]` | Text that no document script may hold. |
| `document` | `index.html` | The document to check. |
| `compression` | `brotli` | `gzip` weighs the bytes with gzip instead. |
| `requireProduction` | `true` | Refuse a build where `NODE_ENV` is not `production`. Vitest sets `test`, and a test build then keeps the development code of each library. |

The error names every breach and the measured numbers. Scripts on another origin are listed and
not weighed.

## Config keys

| Key | Default | Meaning |
|---|---|---|
| `build.budget.payloadKb` | `64` | The cap on the payload JSON of one page render, in KiB. The page renderer reads it. |
| `build.budget.scriptKbBrotli` | `375` | The cap on the brotli bytes of the entry scripts and module preloads of one page document, in KiB. `lw build` reads it. |
| `build.budget.maxPreloads` | `5` | The most `modulepreload` links of one page document. `lw build` reads it. |
| `build.budget.maxStylesheets` | `2` | The most stylesheets of one page document. `lw build` reads it. |
| `build.examples.<name>` | none | One example of the registry, by its name: a lowercase letter, then lowercase letters, digits and `-`. `lw example record <name>` and `lw example build <name>` read it. |
| `build.examples.<name>.title`, `.kind`, `.app`, `.kit`, `.frame` | required | The title, the adapter kind (`console` or `client`), the app folder relative to the project root, the kit (`react` or `solid`) and the frame (`desktop` or `phone`). |
| `build.examples.<name>.server` | required | `{ command, readyPath }`: the server that `lw example record` starts with env `PORT`. |
| `build.examples.<name>.platforms` | none | The client platforms that the example page offers: `web`, `telegram`, `pwa`. |
| `build.examples.<name>.base` | `/` | The URL base path of the build. It starts and ends with `/`. |
| `build.examples.<name>.signIn` | none | A path that the recorder opens first to get a session. |
| `build.examples.<name>.routes` | `[]` | The routes that the recorder visits after the routes of the adapter, such as the page of one seeded row that no sidebar link opens. Name the row by a fixed key of the seed, such as a slug. |
| `build.examples.<name>.apiPattern` | `^/(v1\|account\|auth)/` | The regex source of the API paths that the recorder keeps. |
| `build.examples.<name>.fixtures` | `examples/<name>/fixtures` | The fixture folder, relative to the project root. |

The three page budget keys have the values of `DEFAULT_BUDGET` as defaults. They set the limits of
`lw build` only: the `documentBudget` plugin of a preset takes its limits from the `budget` option
in `vite.config.ts`.

The presets and plugins take their options as code in `vite.config.ts`. The section is strict,
so an unknown key under `build` fails boot with a `BootError`.

## Provider

`buildProvider` registers nothing and has no `boot` step. The module has no run-time service, no
token and no driver. The provider exists so that the module has the standard shape and so that
`createApp` validates the `build` section.

## Drivers

None.

## Example

```ts
// apps/web/vite.config.ts
import { webPreset } from '@launchwrighthq/build';
import { defineConfig } from 'vite';
import { uploadToTracker } from './tools/upload-maps.mts';

export default defineConfig(
  webPreset({
    ui: 'solid',
    budget: { forbiddenChunks: ['errors'], forbiddenStrings: ['@sentry/browser'] },
    sourcemaps: { upload: (files, { release }) => uploadToTracker(release, files.map((f) => f.path)) },
    overrides: { server: { port: 5173 } },
  }),
);
```

`vite build` then writes `dist/client` and `dist/server`. The source maps go to the tracker under
the release id and are not in `dist/client`.

## Links

- Reference: [build](../../docs/site/reference/modules/build.md).
- Guide: [Builds](../../docs/site/clients-ui/builds.md).
