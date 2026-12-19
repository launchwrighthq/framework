---
title: Example Apps
sources:
  - modules/build/ts/src/config.mts
  - modules/build/ts/src/commands/example.command.mts
  - modules/build/ts/src/commands/example-run.mts
  - modules/build/ts/src/services/examples/entries.mts
  - modules/build/ts/src/services/examples/recorder.mts
  - modules/build/ts/src/services/examples/fixtures.mts
  - modules/build/ts/src/services/examples/build-example.mts
  - modules/build/ts/src/services/examples/actions.mts
  - modules/http/ts/src/demo/index.mts
  - modules/http/ts/src/demo/services/mutate.mts
  - modules/console/ts/src/example/index.mts
  - modules/client/ts/src/example/index.mts
  - modules/client/ts/src/demo/index.mts
  - modules/client/ts/src/demo/services/back-button.mts
  - modules/client/ts/src/demo/services/pwa-status.mts
  - tools/docs/examples.mts
  - tools/docs/examples-publish.mts
  - playground/examples/server.mts
  - playground/examples/showcase/index.mts
  - playground/apps/media/src/screens.mts
synced:
  commit: e685b9ddd
  hash: sha256:1fe46e9aba322a69456600ab9d2cdcc08e477ccba3f2318293af0d1d2bfdad60
---

# Example Apps

- [Introduction](#introduction)
- [The Example Registry](#the-example-registry)
- [The Recorder Server](#the-recorder-server)
  - [The Showcase Seed](#the-showcase-seed)
- [Recording the Fixtures](#recording-the-fixtures)
  - [Recording the Writes](#recording-the-writes)
- [Building an Example](#building-an-example)
  - [Writes in the Browser](#writes-in-the-browser)
  - [The UI Elements Pages](#the-ui-elements-pages)
  - [The Client Platforms](#the-client-platforms)
- [The Client Template](#the-client-template)
- [Publishing on GitHub Pages](#publishing-on-github-pages)
  - [Deep Links](#deep-links)
  - [The Workflow](#the-workflow)
  - [The Examples Sidebar](#the-examples-sidebar)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

An example app is a static build of a project app that runs in the browser on recorded API
answers, with no server. A visitor clicks through every page with sample data, and a change stays
until a reload. Each primary action of a page answers with a recorded answer of the real API. `lw example record` opens the real app in headless Chromium and saves each API
answer as a fixture file. `lw example build` builds the app with a fetch that answers from those
files. This page publishes the console and the web client of the `podcasts` project. The framework
publishes the [Admin example and the Client example](../examples/index.md) of its playground the same way.

## The Example Registry {#the-example-registry}

The examples of a project are the entries of `build.examples` in `launchwright.config.ts`. The
name of an entry names its fixture folder and its build folder:

```ts
build: {
  examples: {
    admin: {
      title: 'Podcasts admin',
      kind: 'console',
      app: 'apps/console',
      kit: 'react',
      frame: 'desktop',
      base: '/podcasts/admin/',
      server: { command: 'node --import tsx examples/server.mts admin', readyPath: '/__example/ready' },
      signIn: '/__example/sign-in',
      routes: ['/episodes/new', '/shows/night-talk'],
    },
    client: {
      title: 'Podcasts app',
      kind: 'client',
      app: 'apps/client',
      kit: 'solid',
      frame: 'phone',
      platforms: ['web', 'telegram', 'pwa'],
      base: '/podcasts/app/',
      apiPattern: '^/(v1|account|auth|me)(/|$)',
      server: { command: 'node --import tsx examples/server.mts client', readyPath: '/__example/ready' },
      signIn: '/__example/sign-in',
    },
  },
},
```

| Field | Meaning |
|---|---|
| `kind` | The build adapter: `console` loads `@launchwrighthq/console/example`, `client` loads `@launchwrighthq/client/example`. |
| `app` | The app folder, relative to the project root. |
| `kit`, `frame` | The UI kit of the app, and the desktop or phone viewport of the recorder. |
| `platforms` | The hosts that a client example emulates: `web`, `telegram`, `pwa`. |
| `base` | The URL path of the build. It starts and ends with `/`. Default `/`. |
| `server` | The command that the recorder starts with env `PORT`, and a path that answers below 500 when it is ready. |
| `signIn` | A path that the recorder opens first, to get a session cookie. |
| `routes` | App paths that the recorder visits after the routes of the adapter, such as a create page or the page of one seeded row that no sidebar link opens. |
| `apiPattern` | The regular expression of the API paths. Default `^/(v1|account|auth)/`. |
| `fixtures` | The fixture folder. Default `examples/<name>/fixtures`. |

`lw example list` prints the entries with every default set. Add `--json` for a script.

A route of one row names the row by a fixed key of the seed, such as the slug `night-talk`. A
generated id changes on each record, so a route with it records a new call each time.

## The Recorder Server {#the-recorder-server}

The recorder needs the app and the API on one origin, with sample data and a signed-in user. The
project writes this server, because only the project knows its seeds. The server of the
`podcasts` project boots the app on PGlite, runs the seed, and serves the app on a Vite dev server
in middleware mode:

```ts
const booted = await bootPodcasts({ database: 'pglite' });
await seedEpisodes(booted.app);
const vite = await createVite({ root: appDir, appType: 'spa', server: { middlewareMode: true, hmr: false } });
createServer((req, res) => {
  if (api.test(req.url ?? '/')) void answer(req, res); // the API, `/__example/ready` and `/__example/sign-in`
  else vite.middlewares(req, res);
}).listen(Number(process.env.PORT), '127.0.0.1');
```

The sign-in path makes the demo user and sets its session cookie. A console example signs in an
operator who holds every leaf. Give the leaves through a global role, because some console pages
read tables that have no tenant. A client example signs in a member.

The client renders its first document on the server, and the browser then sees no API call of
that page. So the server of a client example serves the app with no server render: the demo
entry of `demoViteConfig` from `@launchwrighthq/client/example`, with an empty fixture folder and
an `apiPattern` that matches no path. Each page `load` then calls the real API from the browser.
`playground/examples/server.mts` is the full server of the playground.

### The Showcase Seed {#the-showcase-seed}

The fixtures show what the seed holds, so a seed made for test assertions gives near-empty pages.
Give the recorder server a seed made for a reader: lists of 12 to 40 rows, 30 days of events,
every state of every pill, and people with names and emails on `example.com`. Use invented names
only. Write the seed through the services of each module, so its rows have the shape of real
rows.

The playground keeps its seed beside the example server, in `playground/examples/showcase/`.
`seedShowcase(app, clock)` fills every console page and client screen. A seed step moves its clock
into the past, so a service that stamps its rows from `CLOCK` writes 30 days of history. The
server then runs on the real time again. A seed under `packages/db/seeds/` gets only the database,
and these steps need the booted app. `beatOnline` marks the seeded people online again on a timer
of the server, so the realtime pages and the header counters show values above zero. Before it,
`beatHistory` beats a different number of people in each of the last 29 minutes on the seed clock,
so the bars per minute of the Realtime page are not flat. Only the example server and
`lw example record` run the seed.

## Recording the Fixtures {#recording-the-fixtures}

```bash
lw example record admin
lw example record client
```

The recorder starts the server, opens the sign-in path, then visits each route of the adapter and
each route of `routes`. The routes of the `console` adapter are the sidebar links, then each tab
page of a section bar that no sidebar link opens, then the UI elements pages. A route with a path
param is left out. The recorder waits until the network is idle on each route. On a list page it also
clicks the next-page control once. Each JSON answer on an API path becomes one file:
`GET__v1__console__users__q-1a2b3c4d.json` holds the method, the path, the sorted query, the status
and the body. The hash in the name reads the query with each date value masked, so a date range
that the browser fills with the visit time keeps one file name.

All ISO date-times of all bodies move by one offset. The newest date that is not after the record
time becomes the record time. A future date, such as a session expiry, moves by the same offset.
The record deletes each other `.json` file of the fixture folder.

The record also writes `screenshot.png` beside the fixture folder, by default
`examples/<name>/screenshot.png`. It shows the first route before the next-page click, at 1440 x
900 CSS pixels for frame `desktop` and 390 x 844 for `phone`. The docs site shows it on the card of
the example.

> [!WARNING]
> An API answer of 400 or above stops the record with `build.example.api` and names the call and
> the route. Fix the seed or the route, and never commit a fixture of a failed call.

A fixture is public once you publish the example. Read the folder before you commit it. Replace a
generated secret, such as a TOTP key, with a fixed example value in the recorder server.

`lw example record <name> --check` records into memory and writes nothing. It compares the calls
and the shape of each answer with the committed folder, and never the values. Two records of one
seed differ in each generated id and each date, so a value check fails on every run.

- A call is the method, the path and the sorted query, with each date and UUID masked:
  `GET /v1/users/<uuid>?to=<date>`.
- A shape is the keys and the value types of the answer. An array has the union of its item
  shapes, and a key that one item lacks is optional.
- The screenshot is not compared.

The check exits 1 when a call comes, goes, or changes its status or its shape. It prints one line
per call: `added <call>`, `removed <call>`, or `changed <call>: <was> became <now>`. A committed
file that is not a fixture fails with `build.example.fixture`.

### Recording the Writes {#recording-the-writes}

A write of a real server adds fields that the form never posts, such as the DNS record of a new
domain. A page that reads such a field needs the recorded answer. List the primary actions of each
page in `actions.json` beside the fixture folder, by default `examples/<name>/actions.json`:

```json
{
  "actions": [
    { "page": "/episodes", "label": "New episode", "method": "POST", "path": "/v1/console/episodes", "body": { "title": "Pilot" } },
    { "page": "/episodes", "label": "Publish", "method": "POST", "path": "/v1/console/episodes/:id/publish", "row": { "list": "/v1/console/episodes", "where": { "state": "draft" } } }
  ]
}
```

A page can also read a row that no route visit loads, such as the row that a sheet opens on a
click. List such a GET in `reads`, with the fields of an action and no `method` or `body`:

```json
"reads": [
  { "page": "/episodes", "label": "Open an episode", "path": "/v1/console/episodes/:id", "row": { "list": "/v1/console/episodes", "where": { "state": "draft" } } }
]
```

After the visits, the recorder sends each read once and then each action once, from the page,
with the session cookie and the CSRF header. `:id` takes `id` of the action, or field `key` (default `id`) of the first
recorded row of `row.list` whose fields equal `row.where`. The fixture of an action keeps `:id` in
its path, so the example answers the action on any row of the list. The fixture of a read keeps
the path of the row that it read. The answers of the actions do not change the recorded reads.

An action or a read with `:id` and no `id` or `row` fails with `build.example.actions`. A `row` that matches
no recorded row fails with `build.example.action`: seed such a row, or visit the page that lists
it. An action that answers 400 or above fails the record like a failed read. The playground lists
the actions of its examples in `playground/examples/admin/actions.json` and
`playground/examples/client/actions.json`.

## Building an Example {#building-an-example}

```bash
lw example build admin --out dist/examples/admin
```

The build takes the client-only Vite config of the adapter, sets the `base` of the entry, and
reads no env file. `--base <path>` replaces the base, and the output folder is
`dist/examples/<name>` without `--out`. It writes `index.html` and a copy as `404.html`. A console example signs in
with no sign-in screen, and its sign-out opens the first page. A banner at the top says
"Example with sample data. Changes stay until you reload." and links to the docs.

### Writes in the Browser {#writes-in-the-browser}

`demoFetch` of `@launchwrighthq/http/demo` answers each API call from the fixtures. A GET gets the
fixture of its method, path and query. When the query differs from the recorded one in its date
values only, the GET still gets that fixture, because the browser puts the visit time in a date
range. Else `demoFetch` filters, sorts and pages a list answer of the same path in memory.

The recorder opens one row of a list, but a visitor can open any row. A GET of `<list>/<id>` with
no fixture gets the recorded answer of another row of the list, with the fields of its own row.
A GET under the row, such as `<list>/<id>/plays`, gets the recorded answer of the same path under
another row. `<id>` names a row by its `id` or its `slug`.

A POST, PUT, PATCH or DELETE gets its recorded write: the fixture of its method, path and query,
else the write fixture of its method whose path has `:id` where the request names a row. The
answer is the recorded answer, with the posted fields on its row. The write also changes the list
in memory: a POST adds a row with a new id, a DELETE on `<list>/<id>` removes the row, and another
write changes the row. In the `podcasts` admin, a new episode shows in the grid until the visitor
reloads the page. A write on a path that is no row of a list, such as `/v1/console/settings/<key>`,
gets the recorded answer with the posted fields on it and changes no list. A write on a row that
an earlier DELETE removed answers 404 `http.demo.not_found`. The full rules are in the
[HTTP module reference](../reference/modules/http.md).

A write with no recorded write answers 501 with the code `http.demo.no_recording`, and the page
shows the error. `demoFetch` never echoes the posted body as the answer, because the page then
misses each field that the server adds. A GET with no fixture answers 404. Both log `demoFetch:`
with the call on the console. To fix a 501, add the action to `actions.json` and record again.

### The UI Elements Pages {#the-ui-elements-pages}

Each example has a page per story group of its kit, under `/ui-elements/<group>`. Each page shows
every story of the group at its defaults and at each preset, inside the app shell. The pages read
the stories of the kit, so a new story shows with no page change. They exist in a demo build only.

### The Client Platforms {#the-client-platforms}

A client example reads its host from the query: `?platform=web`, `?platform=telegram` or
`?platform=pwa`, and `&theme=light` or `&theme=dark`. The demo draws the chrome of the host above
the app:

| Platform | Chrome |
|---|---|
| `web` | None. The app draws its own top bar. |
| `telegram` | The app runs on a fake `TelegramWebApp`. A Telegram header bar of 56 px shows the close button, the title of the document and the menu dots, in the Telegram colours of the theme. The back button takes the place of the close button while a page holds a handler of `platform().onBack`. |
| `pwa` | The status area of a standalone app, 36 px high: a clock and the signal, Wi-Fi and battery glyphs, in the `theme-color` of the app. |

The chrome sets the CSS variable `--lw-host-top` to its height. A sticky top bar of the app sets
`top: var(--lw-host-top, 0px)`, so it stays below the chrome. The docs site shows the app in a
phone frame with a platform switch, and a phone opens the app full screen.

## The Client Template {#the-client-template}

The Client example of the framework runs a template app, `playground/apps/media`: a media library
for a phone, built from the Solid kit. Copy it to start the client of your product. It has a top
bar with search, a tab bar of five tabs (Home, Browse, Library, Rewards and Profile) and eight
screens:

| Screen | Content |
|---|---|
| Home `/` | A hero carousel and three rails of poster cards. |
| Browse `/browse` | Filter chips and a two-column poster grid with badges. |
| Detail `/story` | Hero art, title, tag chips, counters, a synopsis with "Read more", and two actions. |
| Library `/library` | Saved and History tabs, an empty state with art, and a list of items. |
| Ranking `/ranking` | Period chips and a numbered list. |
| Plans `/plans` | A plan picker with a selected row, the savings and a pay action. |
| Rewards `/rewards` | The balance, reward cards with progress and a claim action. |
| Profile `/profile` | The avatar, settings rows, the language and Sign out. |

The content is invented, and the poster art is drawn in code as SVG, with no photo and no face. A
product replaces `src/catalogue.mts` with its own content API. The app config sets `ssr: false`,
and the app keeps its own entry, `src/main.tsx`. A demo build drops that entry, because the demo
entry starts the pages. A screen below Home registers a handler of `platform().onBack`, so the
Telegram header bar shows the back button there.

## Publishing on GitHub Pages {#publishing-on-github-pages}

The build folder is static, so any static host serves it. This section publishes the `podcasts`
examples on the GitHub Pages site of the project.

### Deep Links {#deep-links}

GitHub Pages serves the `404.html` of the site root for every missing path. It never serves the
`404.html` of a folder. So a reload on `/podcasts/admin/users` gets the root page, and the app
must take the path back. `tools/docs/examples-publish.mts` of the framework adds two scripts:

- The root `404.html` keeps a path below an example base in session storage and opens the base.
- The `index.html` of the example puts the kept path back with `history.replaceState` before the
  app starts, so the router opens the page of the deep link.

A host that serves the `404.html` of a folder, or that rewrites every path to one file, needs
neither script.

### The Workflow {#the-workflow}

Build the site first, then each example into its folder of the site output. The docs workflow of
the framework, `.github/workflows/docs-pages.yml`, runs these steps:

```bash
pnpm install --frozen-lockfile
tools/repo/cli-dist.sh
pnpm --dir docs/site exec vitepress build .
node --import tsx tools/docs/examples-publish.mts build docs/site/.vitepress/dist
```

The last step runs `lw example build <name> --out <dist>/<base>` for each entry of the registry,
then adds the deep link scripts. A new entry needs no change in the workflow, the docs navigation
or the examples index page. `pnpm lw-docs gen` writes the pages under `docs/site/examples/` from
the registry, and copies the `examples/<name>/screenshot.png` of each example to
`docs/site/public/examples/<name>.png` for its card on the index. `pnpm lw-docs gen --check` fails
when one of these files differs.

### The Examples Sidebar {#the-examples-sidebar}

`pnpm lw-docs gen` also writes `docs/site/examples/sidebar.json`: an Examples group with the index
and one link per example. The pages under `/examples/` show this sidebar in place of the guide
sidebar. A link to an example app makes a full page load, so the browser leaves the docs site and
opens the static build.

## Testing {#testing}

The gate step `examples` of the framework runs `playground/examples/check.mts`. It runs
`lw example record <name> --check` for each example at the same time, on the showcase seed. A new
call, a missing call, or a field that comes, goes or changes its type fails the gate until you
record again. The seed takes longer than the hook limit of Vitest, so no test holds the check. In
a project, run the same command in a CI step of its own.

After the check, the step runs the three e2e tests below with
`lw test <files> --tier e2e --target local` in `playground/`. The default tiers leave `e2e` out, so
the `playground` step does not run them.

`tests/integration/example-project.test.mts` makes a project with `lw new`, adds a console app, a
recorder server and one entry, then runs `lw example record` and `lw example build`. It checks the
fixture files, the `404.html` copy, the base path of the scripts and the recorded answer in the
bundle.

`tests/e2e/examples.e2e.mts` builds each example with the workflow step and serves the result with
the path rules of GitHub Pages. Each route must open with no failed request, no page error and no
`demoFetch:` miss. The test also creates a tenant and reloads, reloads a deep link, opens each
platform of the client and counts the cases of each UI elements page.
`tests/e2e/example-parity.e2e.mts` opens each page of the Admin example at 1440 x 900 pixels and
each screen of the Client example at 390 x 844 pixels on each platform. A page must show its
data with no page error, no failed request and no `demoFetch:` miss. An empty grid or an empty
state fails the page. The test presses each primary action and each read of `actions.json` in the
Admin example, and each one must complete.
`tests/e2e/media-template.e2e.mts` opens the eight screens of the Client template on each platform
at 390 x 844 pixels. It fails on a page error or a horizontal scroll, and it checks the Telegram
header bar with back below Home and the PWA status area.

## Reference {#reference}

- [Build module reference](../reference/modules/build.md): the `examples` config and `lw example`.
- [HTTP module reference](../reference/modules/http.md): `@launchwrighthq/http/demo`.
- [Console module reference](../reference/modules/console.md): the `console` adapter and the demo console.
- [Client module reference](../reference/modules/client.md): the `client` adapter and `@launchwrighthq/client/demo`.
- [Builds](builds.md): the presets that an example build starts from.
