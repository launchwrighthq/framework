---
title: Directory Structure
sources:
  - cli/src/commands/check.mts
  - cli/src/services/requires-check.mts
  - cli/src/commands/make.mts
  - cli/src/commands/new.mts
  - skeleton/package.json
  - skeleton/README.md
  - skeleton/AGENTS.md
  - skeleton/REVIEW.md
  - skeleton/apps/api/src/providers/app.provider.mts
  - skeleton/_gitignore
  - modules/http/stubs/apps/api/src/routes.mts
synced:
  commit: eb440f581
  hash: sha256:24655a81a640ae4ab15364aab874461cac1d59491d18ce5caed2025001e57205
---

# Directory Structure

- [Introduction](#introduction)
- [The Root Folder](#the-root-folder)
  - [The Review Guide](#the-review-guide)
- [The apps Folder](#the-apps-folder)
  - [The apps Section](#the-apps-section)
  - [The API App](#the-api-app)
  - [The Client and Console Apps](#client-and-console-apps)
  - [The AI App](#the-ai-app)
- [The packages Folder](#the-packages-folder)
- [Tests and Fixtures](#tests-and-fixtures)
- [Generated and Local Folders](#generated-and-local-folders)
- [Making Files](#making-files)
- [Checking the Layout](#checking-the-layout)
- [Reference](#reference)

## Introduction {#introduction}

A Launchwright project has a fixed layout inside each app. The `apps` section of the config names
the apps and their folders. A file suffix marks the kind of a file, such as
`.job.mts` for a job. `lw` finds each kind by its suffix in its folder. A file in the wrong
folder or with the wrong suffix is not found, and `lw check` names it. This page walks through
the folders of the `podcasts` project and shows where each kind of file goes.

## The Root Folder {#the-root-folder}

`lw new` writes these files in the project root:

| Path | What it holds |
|---|---|
| `launchwright.config.ts` | The modules, their options and the driver picks. It also marks the project root for `lw`. |
| `env.toml` | The env key registry and the values per environment. Never a secret value. |
| `.env.example` | The env template. `lw env template` writes it from `env.toml`. |
| `VERSION` | The product version, `0.1.0` in a new project. Only `lw release` moves it. Each `package.json` with a `version` field and each `pyproject.toml` holds a copy. |
| `CHANGELOG.md` | A title and no section. `lw release` writes one section per release. |
| `package.json` | The npm workspaces `apps/*` and `packages/*`, the `@launchwrighthq/*` packages, and the scripts `check`, `dev`, `lint`, `test` and `verify`. |
| `pyproject.toml` | The `launchwright-<module>` packages, when a picked module has a Python side. With the AI app, it is a virtual uv workspace root, and `apps/ai/pyproject.toml` holds the packages. |
| `contracts/jobs/kinds/` | The job kind contracts: one file per job kind that crosses languages. `lw new` writes the folder with a `.gitkeep`, and copies the contracts of the picked modules. |
| `tsconfig.base.json`, `eslint.config.mjs`, `ruff.toml` | The TypeScript, ESLint and ruff settings that the apps extend. |
| `vitest.config.mts`, `playwright.config.mts` | `export default lwVitest()` and `export default lwPlaywright()` of the `testing` module. |
| `docker-compose.yml` | The local services of the picked drivers, when `dev` is picked. |
| `.gitignore` | `node_modules/`, `dist/`, `.lw/`, `.venv/`, every `.env*` except the examples, Terraform state and `.local/secrets/`. `lw new` and `lw add` append the lines of each module, such as `lw_state_override.tf.json` and `.lw/tfstate/` of `deploy`. |
| `README.md` | The first commands of the project: `lw dev`, `lw check`, `lw verify`, `lw version` and `lw release`. |
| `AGENTS.md`, `CLAUDE.md` | The project rules for coding agents. |
| `REVIEW.md` | The guide for the review of a diff. See [The Review Guide](#the-review-guide). |
| `docs/` | The product docs, one file per product area. |

The `harness` module adds `.claude/`, `.codex/`, `.agents/` and `.githooks/`. The `ci` module adds
`.github/workflows/`. The `deploy` module reads `deploy/targets.toml` and the tenant folders under
`deploy/tenants/`.

### The Review Guide {#the-review-guide}

`/code-review` of Claude Code follows the `REVIEW.md` in the project root, from Claude Code 2.1.333.
The file that `lw new` writes has these parts:

- The meaning of an Important finding: wrong behavior, lost data, a leaked secret, a broken public
  API, or code that fails with two replicas.
- The evidence rule. Each finding names a file, a line and the input that triggers it. A claim about
  a visible page is `SUSPECTED` until a row of a [QA run](../testing/qa-runs.md) shows it.
- The limit of five nits.
- An empty section, `Product checks`. Add one line for each check that every review must do.

For `podcasts`, a product check could be: "A feed URL from a user is never fetched without a
timeout."

`lw new` writes the file one time, and the project owns it. `lw upgrade` does not add it to an older
project, so copy it by hand.

## The apps Folder {#the-apps-folder}

Each folder under `apps/` is one app of the product. An app is a workspace package with its own
`package.json` or `pyproject.toml` and its own tests.

### The apps Section {#the-apps-section}

The `apps` section of `launchwright.config.ts` names each app, its runtime, its folder, its modules
and its processes. `lw new` writes the default apps whose folder the stubs create:

```ts
apps: {
  api: { runtime: 'node', path: 'apps/api' },
  client: { runtime: 'web', path: 'apps/client', servedBy: 'api' },
  console: { runtime: 'web', path: 'apps/console', servedBy: 'api', ssr: false },
  ai: { runtime: 'python', path: 'apps/ai', processes: { worker: { command: 'podcasts-worker', lanes: ['media'] } } },
},
```

| Field | Meaning | Default |
|---|---|---|
| name (the key) | The app name. It names the env slice, the dev surface and the deploy service. | Required. |
| `runtime` | `node`, `python` or `web`. A `web` app is a browser bundle. | Required. |
| `path` | The folder of the app. | `apps/<name>` |
| `modules` | The modules that the app starts. Each one must be in `modules`. | Each module of `modules` with a package for the runtime. |
| `processes` | The commands of the app: `command`, `port` and `lanes`. | One process named after the app. |
| `servedBy` | For a `web` app: the `node` app that serves its files and renders its pages. | The only `node` app. |
| `ssr` | For a `web` app: render each page on the server. `true`, `false`, or `{ enabled, fallback, stream }`. | `true`. The console entry that `lw new` writes sets `false`. |
| `miniApp` | For a `web` app: also build and serve its Telegram Mini App. `true`, `false`, or `{ mount, ssr }`. | `false`. `mount` defaults to `/tg/`, and `ssr` to the app value. |

The object form of `ssr` has three keys. `enabled` defaults to `true`. `fallback` picks the body
after a render error: `'shell'` (the default in production) or `'error'` (the default in
`lw dev`). `stream: false` waits for the full render before the first byte. The kernel refuses
`ssr` and `miniApp` on an app whose runtime is not `web`, and a web app with SSR on when the
project has no `node` app to serve it.
[Pages and Loaders](../basics/pages-loaders.md#server-rendering) explains the switch of a group and
a page.

Each process of an app gets only the env keys of the modules that the app starts.
`createApp({ app, project })` in Node and `make_sync_container(app, ...)` in Python wire only those
modules. `lw add app <name> --runtime node|python|web [--path <path>]` adds an app: the folder, the
config entry and the workspace entry. `lw upgrade` writes the default apps into a config that has
no `apps` section, so an older project keeps its layout.

### The API App {#the-api-app}

`apps/api/` is the TypeScript server. It holds the product domain, the routes, the jobs and the
other server code. The `podcasts` API:

```text
apps/api/src/
  main.mts                        the server entry
  routes.mts                      the route groups
  permissions.mts                 the product permission leaves
  providers/app.provider.mts      project bindings, driver extensions, event listeners
  http/episodes.mts               the endpoints of one resource
  middleware/                     route middleware
  modules/episodes/               one domain module: domain.toml, index.mts and its private files
  domain/episodes/                the services and repositories of one area
  derived/                        files that a module build writes, such as lw brand build
  jobs/transcribe.job.mts         one job
  commands/import-feed.command.mts  one project command, run as lw import-feed
  telegram/<name>.feature.mts     one Telegram bot feature
  cards/<name>.card.tsx           one renderer card
```

`lw new` writes `apps/api/src/modules/` with a `.gitkeep`. A domain module groups the code of one
business area. [Project Structure](project-structure.md#domain-modules) gives the rules of
`modules/<name>/`.

The top of `apps/api/src/` holds only `routes.mts`, `permissions.mts`, `main.mts` and the entry
file of each other process, `<name>.main.mts`, such as `bot.main.mts`. The name has lower case
letters, digits and `-` only. Each other file goes into a folder:

| Folder | Holds | Rule |
|---|---|---|
| `http/` | Endpoints, one file per resource | Files only, no subfolders. |
| `middleware/` | Route middleware | Files only, no subfolders. |
| `domain/<area>/` | Services and repositories | One folder per area. A file directly in `domain/` is refused. |
| `derived/` | Files that a module build writes | Written by tools, not by hand. |
| `jobs/` | `<name>.job.mts` | A default `job()` export. |
| `commands/` | `<name>.command.mts` | A default export: a command spec. |
| `providers/` | `<name>.provider.mts` | A default export: the provider. |
| `telegram/` | `<name>.feature.mts` | A default export. A QA world file `<name>.world.mts` sits beside its feature. |
| `cards/` | `<name>.card.tsx` | A default export: the card component. |

For a file in a subfolder of `http/` or `middleware/`, the `anatomy.nested` finding names the
target path. For `apps/api/src/http/v1/users.mts`, the target is `apps/api/src/http/v1-users.mts`.

`lw new` writes `providers/app.provider.mts` and, with the `http` module, `routes.mts`. The
project writes `main.mts` itself: [Configuration](configuration.md#loading-the-config) shows how it
boots the app. The app provider is the place for the bindings of the project:

```ts
import { provider } from '@launchwrighthq/kernel';

export default provider({
  name: 'app',
  requires: ['kernel'],
  register: () => undefined,
});
```

The `http` module writes `routes.mts` with one public group:

```ts
import { routes } from '@launchwrighthq/http';

export default routes((r) => {
  r.group({ name: 'public' }, (g) => {
    g.get('/status', () => ({ ok: true }));
  });
});
```

### The Client and Console Apps {#client-and-console-apps}

`apps/client/` is the web client and the Telegram Mini App. Its pages are
`apps/client/src/pages/<path>.page.tsx`, with nested folders for nested paths. Other client code
goes into `apps/client/src/components/`. The app has no entry file and no page map: the build
writes them from the page files. `apps/client/src/root.tsx` wraps every page, and
`apps/client/index.html` is the document template with the three `<!--ssr-*-->` markers.

`apps/console/` holds the product pages of the admin console. Its pages are
`apps/console/src/pages/<name>.page.tsx`. The console module gives the shell and the generic pages.

A pages folder holds page files only. `lw check` sends every other file to the `components/`
folder of the same app.

### The AI App {#the-ai-app}

`apps/ai/` is the Python side of the product: a FastAPI app, workers, pipelines and engines. Its
package is `apps/ai/src/<project>_ai/`. The `podcasts` project keeps its transcription pipeline
there, in `apps/ai/src/podcasts_ai/`. `lw new` writes `apps/ai/` only when a picked module has the
role `py`, such as `ai-media` or `gpu`. The root `pyproject.toml` then becomes a virtual uv
workspace with the member `apps/ai`. Without such a module, the project adds the folder with
`lw add app ai --runtime python` when it needs a Python app. A project can have several Python
apps, each one a member of the uv workspace. A root `pyproject.toml` with `[tool.uv] package = false` is a virtual workspace
root, and `lw add` keeps it one.

## The packages Folder {#the-packages-folder}

`packages/` holds the workspace packages that two or more apps share.

| Path | Holds |
|---|---|
| `packages/db/src/schema/<area>.mts` | The product tables of one area. |
| `packages/db/src/extend/<module>.mts` | The columns that the project adds to the tables of one framework module. |
| `packages/db/src/index.mts` | The entry of the package. No other file sits at the top of `src/`. |
| `packages/db/migrations/` | The SQL migrations of the project. |
| `packages/contract/` | The generated wire types and the product types. |

The `db` module writes the `packages/db/` folders when you pick it.

## Tests and Fixtures {#tests-and-fixtures}

Tests sit in `tests/`, never beside the source files. Each app and each package has a `tests/`
folder beside its `src/`. The folder name is the test tier:

```text
apps/api/tests/
  unit/            the code with fakes; no child process, no real service
  contract/        one file per driver kind, every driver of the kind
  integration/     real Postgres, Redis or RabbitMQ
  guards/          rules about source text, manifests and lockfiles
  e2e/             one user flow in Playwright
  live/            one real provider sandbox; runs only with lw test --live
  support/         test helpers
```

A test file mirrors the path of its source file. The test of `apps/api/src/domain/episodes/feed.mts`
is `apps/api/tests/unit/domain/episodes/feed.test.mts`. A test that spans apps goes into
`tests/<tier>/` at the project root. `fixtures/` holds the data that tests read, such as
`fixtures/http/` for recorded HTTP.

## Generated and Local Folders {#generated-and-local-folders}

`.lw/` holds the local state of `lw` on this checkout. That is the run files, the Compose file
of `lw dev services`, the files of the local storage driver and the test run records. Git ignores
the folder. Never edit a file there by hand.

`dist/` holds build output, and `.venv/` holds the Python environment of uv. Git ignores both.

## Making Files {#making-files}

A generator writes a file in the right folder, with the right suffix and a valid shape. The name
has lower case letters, digits and `-`:

```bash
lw make:endpoint episodes
lw make:job transcribe
lw make:command import-feed
lw make:table episodes
lw make:page episodes/[id]
lw make:page reports --console
lw make:feature start
```

The generators write into the folders of the `apps` section. The table shows the default apps:

| Command | Writes |
|---|---|
| `lw make:endpoint <resource>` | `apps/api/src/http/<resource>.mts` with one endpoint |
| `lw make:page <path>` | `apps/client/src/pages/<path>.page.tsx`. `--console` writes `apps/console/src/pages/<path>.page.tsx`. A path part can be a `[param]`. |
| `lw make:job <name>` | `apps/api/src/jobs/<name>.job.mts` with a default `job()` export |
| `lw make:command <name>` | `apps/api/src/commands/<name>.command.mts`, run as `lw <name>` |
| `lw make:table <area>` | `packages/db/src/schema/<area>.mts` with one product table. `--tenant` writes `{ tenant: true }`, and `--shared` writes `{ tenant: false }`. With the `tenancy` module, the command exits 2 without one of them. |
| `lw make:feature <name>` | `apps/api/src/telegram/<name>.feature.mts` |
| `lw make:test <source file>` | The test at its mirror path, with one failing `it` per export |

`lw make:job transcribe` writes this file:

```ts
import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';

/** The transcribe job. Enqueue it with its kind; the payload must match the schema. */
export default job({
  kind: 'app.transcribe',
  schema: z.object({}),
  async handle(_payload, ctx) {
    ctx.log.info('app.transcribe.done', {});
  },
});
```

A generator never replaces a file. When the file exists, it stops with `<path> exists; pick
another name`.

## Checking the Layout {#checking-the-layout}

`lw check` reads the files of `apps/` and `packages/` as text and runs no project code. So it works
before the package install. Each finding names the file and the folder where the file belongs:

```bash
lw check
```

```text
apps/api/src/helpers.mts anatomy.file apps/api/src/ holds only routes.mts, permissions.mts, main.mts, <name>.main.mts; put services in apps/api/src/domain/<area>/, endpoints in apps/api/src/http/
apps/api/src/jobs/transcribe.mts anatomy.suffix apps/api/src/jobs/ holds only <name>.job.mts files; rename it or move it to apps/api/src/domain/<area>/
```

`lw check` walks each `node` and `web` app folder of the `apps` section, also outside `apps/`.
Then it checks the apps themselves. It fails when an app names a module that `modules` does not
hold, when two apps share a path, when an app folder is missing, or when a Python app is not a uv
workspace member. It checks the lanes of `queue.lanes` too: two patterns of equal length in two
lanes that match one job kind give the finding `queue.lanes`. The lane rule reads only the
`lanes` key, from the top-level `queue` section first, else from `modules.queue`. The other keys
of the section may hold code, such as `url: process.env['RABBITMQ_URL']` or `60_000`. A `lanes`
value that is not a literal still gives a finding that names `queue.lanes`.

With config key `db.python.tables`, `lw check` also compares that file with the `tables.py` that
`lw db tables` renders from `contracts/db/snapshot.json`. A difference gives the finding
`db.tables.stale`. This is the one check that runs code: it loads `@launchwrighthq/db` of the
project and needs `uv`. When the package does not load, the finding is a warning. See
[Python Access](../database/python-access.md#the-tables-py-file).

Config key `check.ignore` lists folders and files, relative to the project root, that `lw check`
leaves out. The anatomy rules, the test rules, the SSR rules and the image rules skip each file
below them. Use it for a third-party app with a layout of its own, or for a file such as a
migration runner in `packages/db/src/`. The default is an empty list:

```ts
export default defineConfig({
  check: { ignore: ['apps/webmail', 'packages/db/src/statements', 'packages/db/src/migrate.mts'] },
});
```

An entry matches the path itself and every path below it, so `apps/webmail` does not match
`apps/webmail-old`. A value that is not a list of relative paths gives the finding `check.ignore`.

`lw check` also runs the version check: every `package.json` and `pyproject.toml` copy must hold
the version of `VERSION`. See [Versioning and Releases](../operations/versioning.md#the-version-check).

`lw check` warns about each module of `modules` whose manifest requires a module that `modules`
does not hold. The warning has the rule `modules.requires` and names the `lw add` command. See
[Requires and Order](../architecture/modules-manifests.md#requires-and-order).

`lw check` also checks the layer order of each Dockerfile and the names in `cli.commands`. With the
`tenancy` module, it checks the tenant option of each table. See [The lw CLI](lw-cli.md).

`lw check` exits 1 on an error. A warning keeps exit code 0, and the summary line then reads
`project anatomy: no errors, <n> warnings`. On a clean project it prints
`project anatomy: no findings` and `version 0.1.0: 1 copy agrees`. The
`check` script of `package.json` runs it, and `AGENTS.md` lists it as a gate beside `lw verify`.

## Reference {#reference}

- [CLI commands](../reference/cli.md): `lw check` and every `lw make:*` generator.
- [Module testing](../reference/modules/testing.md): the test tiers and `lw make:test`.
- [Module db](../reference/modules/db.md): the tables and the migrations.
