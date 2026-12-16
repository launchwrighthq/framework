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
  - modules/http/ts/src/demo/index.mts
  - modules/console/ts/src/example/index.mts
  - modules/client/ts/src/example/index.mts
  - modules/client/ts/src/demo/index.mts
  - tools/docs/examples.mts
  - tools/docs/examples-publish.mts
  - playground/examples/server.mts
synced:
  commit: 6a19ea6e1
  hash: sha256:d42175137d1bf2653b096901d9bb9588c053ce443233b9789116321415b55ad0
---

# Example Apps

- [Introduction](#introduction)
- [The Example Registry](#the-example-registry)
- [The Recorder Server](#the-recorder-server)
- [Recording the Fixtures](#recording-the-fixtures)
- [Building an Example](#building-an-example)
  - [Writes in the Browser](#writes-in-the-browser)
  - [The UI Elements Pages](#the-ui-elements-pages)
  - [The Client Platforms](#the-client-platforms)
- [Publishing on GitHub Pages](#publishing-on-github-pages)
  - [Deep Links](#deep-links)
  - [The Workflow](#the-workflow)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

An example app is a static build of a project app that runs in the browser on recorded API
answers, with no server. A visitor clicks through every page with sample data, and a change stays
until a reload. `lw example record` opens the real app in headless Chromium and saves each API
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
| `routes` | App paths that the recorder visits after the routes of the adapter. |
| `apiPattern` | The regular expression of the API paths. Default `^/(v1|account|auth)/`. |
| `fixtures` | The fixture folder. Default `examples/<name>/fixtures`. |

`lw example list` prints the entries with every default set. Add `--json` for a script.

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

## Recording the Fixtures {#recording-the-fixtures}

```bash
lw example record admin
lw example record client
```

The recorder starts the server, opens the sign-in path, then visits each route of the adapter and
each route of `routes`. It waits until the network is idle on each route. On a list page it also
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

A POST, PATCH or DELETE changes the list in memory and answers with the changed row. In the
`podcasts` admin, a new episode shows in the grid until the visitor reloads the page. A write that
has a fixture of its own method, path and query replays that answer and changes no list. A TOTP
enrolment works this way.

A GET with no fixture answers 404 and logs `demoFetch:` with the call on the console. A write on
a path that no recorded list holds answers 200 with `{}` and logs the same line.

### The UI Elements Pages {#the-ui-elements-pages}

Each example has a page per story group of its kit, under `/ui-elements/<group>`. Each page shows
every story of the group at its defaults and at each preset, inside the app shell. The pages read
the stories of the kit, so a new story shows with no page change. They exist in a demo build only.

### The Client Platforms {#the-client-platforms}

A client example reads its host from the query: `?platform=web`, `?platform=telegram` or
`?platform=pwa`, and `&theme=light` or `&theme=dark`. On `telegram`, the app runs on a fake
`TelegramWebApp` and draws the Telegram header bar. Its back button shows while a page holds a
handler of `platform().onBack`. The docs site shows the app in a phone frame with a platform
switch, and a phone opens the app full screen.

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

## Testing {#testing}

Three tests of the playground keep the examples working. `tests/integration/example-fixtures.test.mts`
runs `lw example record <name> --check` for each example. A new call, a missing call, or a field
that comes, goes or changes its type fails the gate until you record again.

`tests/integration/example-project.test.mts` makes a project with `lw new`, adds a console app, a
recorder server and one entry, then runs `lw example record` and `lw example build`. It checks the
fixture files, the `404.html` copy, the base path of the scripts and the recorded answer in the
bundle.

`tests/e2e/examples.e2e.mts` builds each example with the workflow step and serves the result with
the path rules of GitHub Pages. Each route must open with no failed request, no page error and no
`demoFetch:` miss. The test also creates a tenant and reloads, reloads a deep link, opens each
platform of the client and counts the cases of each UI elements page.

## Reference {#reference}

- [Build module reference](../reference/modules/build.md): the `examples` config and `lw example`.
- [HTTP module reference](../reference/modules/http.md): `@launchwrighthq/http/demo`.
- [Console module reference](../reference/modules/console.md): the `console` adapter and the demo console.
- [Client module reference](../reference/modules/client.md): the `client` adapter and `@launchwrighthq/client/demo`.
- [Builds](builds.md): the presets that an example build starts from.
