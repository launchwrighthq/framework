---
title: Installation
sources:
  - cli/README.md
  - cli/src/commands/new.mts
  - cli/src/commands/doctor.mts
  - cli/src/commands/check.mts
  - cli/src/shim.mts
  - cli/src/scaffold.mts
  - skeleton/package.json
  - skeleton/_npmrc
  - modules/dev/ts/src/commands/services.command.mts
  - modules/dev/ts/src/services/compose.mts
  - modules/dev/ts/src/services/project.mts
  - modules/http/stubs/apps/api/src/routes.mts
  - modules/http/module.toml
  - modules/db/ts/src/commands/db.command.mts
synced:
  commit: 1c9f602f6
  hash: sha256:45b991b1f5ea8ef5b497138afc7b440f332d07ea6818834e732b2ffa7bb88530
---

# Installation

- [Introduction](#introduction)
- [Requirements](#requirements)
- [Installing the CLI](#installing-the-cli)
  - [Package Registry Access](#package-registry-access)
  - [The Global Package](#the-global-package)
  - [The Global and the Project Copy](#global-and-project-copy)
- [Creating a Project](#creating-a-project)
  - [Picking Modules](#picking-modules)
  - [Picking Drivers](#picking-drivers)
  - [What lw new Writes](#what-lw-new-writes)
- [Starting the Local Services](#starting-local-services)
- [Running the App](#running-the-app)
  - [Setting the Env Values](#setting-the-env-values)
  - [Creating the Tables](#creating-the-tables)
  - [Writing the Server Entry](#writing-the-server-entry)
  - [Starting lw dev](#starting-lw-dev)
- [Checking the Setup](#checking-the-setup)
- [Adding and Removing Modules](#adding-and-removing-modules)
- [Reference](#reference)

## Introduction {#introduction}

A Launchwright project is a TypeScript workspace with an optional Python side. The `lw` command
line creates the project, adds modules to it and runs every project task. This page installs
`lw`, creates a project, and runs its API on your machine. The example project is `podcasts`, an
API that stores podcast episodes and runs background jobs. The other pages of this section keep
working on it.

## Requirements {#requirements}

Install these tools before you install `lw`:

| Tool | Version | Used for |
|---|---|---|
| Node.js | 22.22 or newer | The `lw` CLI and the TypeScript apps. `package.json` of a new project sets `engines.node` to `>=22.22`. |
| npm | the version of your Node.js | The package install of a project. A project uses npm workspaces (`apps/*` and `packages/*`). |
| pnpm | optional | Only the framework repository installs with pnpm. A project does not need it. `lw doctor` prints its version, or `not found`, and fails no check on it. |
| git | any current version | The project checkout, the git hooks of the agent harness and the test impact of `lw test`. |
| Docker with Compose | any current version | The local services: Postgres, Redis and RabbitMQ (`lw dev services up`). |
| Python | 3.12 or newer | The Python side of a project (`requires-python = ">=3.12"`), the env engine of `lw env` and the `lw harness` commands. |
| uv | any current version | The Python packages of a project. `lw` runs each Python command through `uv run`. The `tables.py` renderer and the config export pass `--no-sync`, so run `uv sync` after a dependency change. |

## Installing the CLI {#installing-the-cli}

The CLI is the npm package `@launchwrighthq/cli`. Give npm access to the registry first, then
install the package.

### Package Registry Access {#package-registry-access}

The `@launchwrighthq` packages are on GitHub Packages, in the `launchwrighthq` organization. GitHub
Packages accepts a classic personal access token with the `read:packages` scope. Make the token on
a GitHub account that can read the packages of the organization.

Map the scope to the registry, and read the token from an environment variable:

```bash
npm config set @launchwrighthq:registry https://npm.pkg.github.com
npm config set //npm.pkg.github.com/:_authToken '${LW_PACKAGES_TOKEN}'
export LW_PACKAGES_TOKEN=<the token>
```

npm reads `${LW_PACKAGES_TOKEN}` when it runs, so the token never goes into a file. A new project
gets the same two lines in its own `.npmrc`.

> [!WARNING]
> Never write the token itself into an `.npmrc` file. `lw doctor` warns when an `.npmrc` holds a
> literal `_authToken` value.

### The Global Package {#the-global-package}

Install the CLI once on your machine:

```bash
npm install --global @launchwrighthq/cli
lw --version
```

npm needs the token for every install, also for a public package. Without a token, npm prints
`npm error 401 Unauthorized - GET https://npm.pkg.github.com/@launchwrighthq%2fcache`. The Python
wheels are assets of each [GitHub release](https://github.com/launchwrighthq/framework/releases).
The outputs on this page come from a project whose `node_modules` links the packages of a
framework checkout.

### The Global and the Project Copy {#global-and-project-copy}

Each project pins its own `lw` version as the dev dependency `@launchwrighthq/cli`. When you run
the global `lw` inside a project, it finds the project root and runs the project copy from
`node_modules`. An upgrade of one project therefore never changes another project.

The global copy runs some commands itself: `lw doctor`, `lw completion`, `lw module`, `lw help`
and `lw --version`. Set `LW_NO_LOCAL=1` to make the global copy run every command:

```bash
LW_NO_LOCAL=1 lw check
```

## Creating a Project {#creating-a-project}

`lw new` creates a project in a new folder. The name has lower case letters, digits and `-`:

```bash
lw new podcasts --modules http,queue,cache,dev,ci,harness
```

The command writes the files, runs `npm install`, runs `lw harness sync` when you pick `harness`,
and then runs `lw check`. A package install that runs longer than 15 minutes is stopped, and
`lw new` exits 1. These are the lines that `lw` prints; npm prints its own output after the third
line:

```text
wrote    .env.example
wrote    docker-compose.yml
created podcasts with http, db, queue, cache, env, tunnel, dev, testing, ci, harness (db, env, tunnel, testing required)
harness: 12 hooks, 9 rules, 11 skills, 2 git hooks; 102 changes
project anatomy: no findings
version 0.1.0: 1 copy agrees
```

| Option | What it does |
|---|---|
| `--modules <list>` | The modules, comma separated. Without it, `lw new` asks on the terminal. |
| `--drivers <list>` | The driver picks as `kind=name` pairs, comma separated. |
| `--dir <path>` | The project folder. The default is `./<name>`. |
| `--no-install` | Writes the files and runs no package install. |

The target folder must be absent or empty. Else `lw new` stops before it writes a file:

```text
/home/you/podcasts exists and is not empty; pick another --dir
```

### Picking Modules {#picking-modules}

Pick the modules that the product needs. `lw new` adds the modules that each picked module
requires. In the example, `queue` and `cache` require `db`, `dev` requires `env` and `tunnel`,
and `ci` requires `testing`. The summary line names these modules
after `required`.

The `podcasts` project picks `harness` too. The file subcommands of `lw env`, such as `lw env set`,
run the env engine that `lw harness sync` installs.

Every project has the `kernel` module, so you never pick it. Without `--modules`, `lw new` lists
each module with its summary and asks two questions:

```text
modules (comma separated): http,queue,cache,dev,ci,harness
drivers as kind=name (comma separated, empty for the defaults):
```

Outside a terminal, `lw new` needs `--modules`. The [module reference](../reference/modules/kernel.md)
has one page for each module.

### Picking Drivers {#picking-drivers}

A driver is one implementation of a driver kind, such as the `redis` driver of the kind `cache`.
Each module has a default driver, so a pick is optional. To use Redis for the cache in every
environment, pick the driver at create time:

```bash
lw new podcasts --modules http,queue,cache,dev,ci,harness --drivers cache=redis
```

`lw new` then writes the pick for the `local` and the `production` environments:

```ts
drivers: {
  local: { cache: 'redis' },
  production: { cache: 'redis' },
},
```

A kind must belong to a picked module, and the driver must exist. A wrong pick stops the
command before the first write, and the message names the known drivers:

```text
driver kind cache has no driver memcached; drivers: database, fake, memory, none, redis
```

The `podcasts` project keeps the default drivers here. [Configuration](configuration.md#drivers-per-environment)
picks Redis for production only.

### What lw new Writes {#what-lw-new-writes}

`lw new` copies the project skeleton and the stub files of each module. A stub file lands at its
real path, and the project owns it from then on. The main files:

| File | What it holds |
|---|---|
| `launchwright.config.ts` | The modules, their options, the import lines that the options call (`forwardTargets` of `http`), the driver picks and the `apps` section with each default app whose folder the stubs wrote. See [Configuration](configuration.md). |
| `env.toml` | The env keys that the modules declare. See [Environment](environment.md). |
| `.env.example` | The env template that `lw env template` writes from `env.toml`. |
| `contracts/apps.json` | The resolved `apps` section for the Python side. `lw apps contract` writes it again after a change to `apps` or `modules`. |
| `contracts/jobs/kinds/` | The job kind contracts that the picked modules ship. The folder exists, with a `.gitkeep`, also when no module ships one. See [Jobs Across Languages](../digging-deeper/queues.md#jobs-across-languages). |
| `apps/api/src/modules/` | An empty folder with a `.gitkeep` for the domain modules of the API. See [Project Structure](project-structure.md#domain-modules). |
| `apps/ai/` | A Python app with its `pyproject.toml`, when a picked module has the `py` role. |
| `VERSION`, `CHANGELOG.md` | The product version `0.1.0`, and a changelog with a title and no section. See [Versioning and Releases](../operations/versioning.md). |
| `package.json` | The `@launchwrighthq/*` packages at the version range of the CLI, such as `^0.1.0`, and the version `0.1.0` of the project. |
| `pyproject.toml` | The `launchwright-<module>` packages, when a picked module has a Python side. With `apps/ai/`, the root file is a virtual uv workspace root, and `apps/ai/pyproject.toml` gets the packages. |
| `docker-compose.yml` | The local services of the picked drivers, when `dev` is picked. `lw dev services` writes its own `.lw/compose.yml`. |
| `.github/workflows/` | The `gate`, `deploy`, `images` and `release` workflows, when `ci` is picked. |
| `.claude/`, `.codex/`, `.agents/`, `.githooks/` | The agent harness, when `harness` is picked. |
| `AGENTS.md`, `CLAUDE.md` | The project rules for coding agents. |

A Python package installs from the framework git repository at the release tag. For example:
`{ git = "https://github.com/launchwrighthq/framework", tag = "v0.1.0", subdirectory = "modules/db/py" }`.
[Directory Structure](directory-structure.md) describes every folder.

## Starting the Local Services {#starting-local-services}

The `dev` module runs the local services through Docker Compose. It reads the `db` and `dev`
sections of `launchwright.config.ts`. Add both keys below `modules`. The `db` key gives the
database URL, and the `dev` key names the Postgres service and the API surface:

```ts
export default defineConfig({
  name: 'podcasts',
  modules: {
    // ... the entries that lw new wrote
  },
  db: { url: process.env['DATABASE_URL'] },
  dev: {
    services: { postgres: { migrate: true } },
    surfaces: {
      api: { cmd: 'node --import tsx apps/api/src/main.mts', port: 3000, envSlice: 'api', foreground: true },
    },
  },
});
```

> [!NOTE]
> `lw dev services` and `lw dev` merge each top-level section over the same key under `modules`,
> as the module providers do. `lw new` writes `dev: {}` and `db: {}` under `modules`, so the keys
> can also go there. A top-level key wins over the same key under `modules`.

Start Postgres:

```bash
cd podcasts
lw dev services up
```

```text
services up: postgres on 127.0.0.1:5432
```

The local Postgres runs as user `lw` with password `lw`, and its database has the project name.
`lw dev services status` shows the container, and `lw dev services down` stops it and keeps its
volume. The built-in kinds of `dev.services` are `postgres`, `redis`, `rabbitmq` and `minio`, and
an entry with an `image` runs any other container. A local MinIO runs on
port 9000, with its console on the next port. `dev.services.minio.buckets` lists the buckets that
MinIO gets after its health check, for example `minio: { buckets: ['podcasts-audio'] }`.

## Running the App {#running-the-app}

Four steps take the new project to an API that answers on `127.0.0.1:3000`.

### Setting the Env Values {#setting-the-env-values}

Create the local env file from the template, then set the database URL. `lw env set` with `-`
reads the value from standard input:

```bash
lw env init .env.local
echo postgres://lw:lw@127.0.0.1:5432/podcasts | lw env set DATABASE_URL -
lw env get DATABASE_URL
```

```text
created .env.local from .env.example: 9 keys, empty
set DATABASE_URL in .env.local (replaced)
DATABASE_URL in .env.local: set, 40 chars, sha256:c50d9904
```

`lw dev` reads `.env.local` and gives its values to the API as environment variables.
[Environment](environment.md) explains the env files.

### Creating the Tables {#creating-the-tables}

The `queue` and `cache` modules keep their state in Postgres. `lw db schema` collects the tables of
the project and its modules, and `lw db diff` writes the first migration:

```bash
lw db schema
lw db diff init
```

```text
wrote packages/db/.lw/schema.gen.mts (6 tables)
wrote packages/db/.lw/schema.gen.mts (6 tables)
wrote packages/db/migrations/0000_init.sql (19 statements)
```

`migrate: true` of the Postgres service makes `lw dev` apply the pending migrations before the API
starts. `lw db diff --check` writes nothing. It exits 1 and prints the statements when the schema
has a change that no migration holds.

### Writing the Server Entry {#writing-the-server-entry}

The packages of Launchwright ship TypeScript source, so the API runs through tsx. The skeleton
does not list tsx, so add it:

```bash
npm install --save-dev tsx
```

`lw new` writes the routes and the app provider, and the project writes the server entry. Create
`apps/api/src/main.mts`:

```ts
import { cacheProvider } from '@launchwrighthq/cache';
import { dbProvider } from '@launchwrighthq/db';
import { buildHonoApp, entries, httpProvider } from '@launchwrighthq/http';
import { createApp, parseProjectConfig, projectSections } from '@launchwrighthq/kernel';
import { queueProvider } from '@launchwrighthq/queue';
import projectConfig from '../../../launchwright.config.ts';
import appProvider from './providers/app.provider.mts';
import routes from './routes.mts';

const env = process.env['LW_ENV'] ?? 'local';
const sections = projectSections(parseProjectConfig(projectConfig), env);

const app = createApp({
  providers: [httpProvider, dbProvider, queueProvider, cacheProvider, appProvider],
  config: sections,
  env,
});
await app.boot();

entries.node(buildHonoApp(app, [routes]), Number(process.env['PORT'] ?? 3000), { app });
```

[Configuration](configuration.md#loading-the-config) explains each step of this file.

### Starting lw dev {#starting-lw-dev}

`lw dev` starts the services, applies the migrations, gives the API its port and env values, and
runs it:

```bash
lw dev
```

```text
starting services postgres
 Container podcasts-postgres-1 Running
 Container podcasts-postgres-1 Waiting
 Container podcasts-postgres-1 Healthy
applied migrations 0000_init.sql
database schema is current
api on port 3000
```

The `http` module wrote one public route, `GET /status`. Call it from a second terminal:

```bash
curl http://127.0.0.1:3000/status
```

```text
{"ok":true}
```

`lw dev ps` lists every `lw dev` run on the machine. `lw dev stop` stops the run of this checkout,
and the API drains its requests before it exits. `lw dev logs api` prints the last lines of the
API from another shell.

## Checking the Setup {#checking-the-setup}

`lw doctor` prints the tool versions and checks the setup of the machine and the project:

```bash
lw doctor
```

In the `podcasts` folder before `git init`, it prints:

```text
node v22.22.0
pnpm 10.0.0
uv 0.5.0
docker 27.0.0
project /home/you/podcasts
land skip: the project is not in a git checkout
codex trust fail: 0 of 14 hook entries have a trust record in /home/you/.codex/config.toml; trust the rest in Codex /hooks
stray files skip: the project is not in a git checkout
devbox env skip: no .devbox/config.env; the project runs no test on devbox
packages fail: LW_PACKAGES_TOKEN is not set (named in /home/you/podcasts/.npmrc); set it to a GitHub token with read:packages
```

Each check prints `ok`, `warn`, `fail` or `skip`. Fix each `fail` line with the step that the line
names. Run `git init` in the project folder for the checks that need a git checkout.

`lw check` checks that each project file sits in its folder with its suffix, the rules of the
domain modules, that the apps of the `apps` section have their folders, and that every version
copy equals `VERSION`. The `podcasts` project has no findings. An older project with domain
findings adopts the rules with `lw check --baseline`, as
[Adopting Modules](project-structure.md#adopting-modules) shows.

## Adding and Removing Modules {#adding-and-removing-modules}

`lw add` adds a module and the modules it requires to an existing project. It writes the config
entry, the import lines that the entry calls, the package, the stubs and the env keys of each new
module, then runs the package install. `lw add auth` adds no `mail`. In a project that lists no
`mail`, it writes the auth options with every mail feature off and prints
`auth: the mail features need lw add mail`. See
[Auth Without Mail](../security/authentication.md#auth-without-mail).
`lw add` copies the job kind contracts of each new module into `contracts/jobs/kinds/`, with one
`wrote` or `replaced` line per file.
When the project has `ci`, `lw add` appends the gate steps of each new module to `modules.ci.gate`.
It skips a step whose name the gate already holds.
`--driver <name>` writes the driver pick into each environment of `drivers`. `--app <name>` also
adds the module to one app of the `apps` section. A root `pyproject.toml` that is a virtual uv
workspace root, with `[tool.uv] package = false`, stays one.
[Deployment](deployment.md#adding-the-module) adds the `deploy` module to `podcasts` this way.

A module that is in the config already gets no change:

```text
module cache is in launchwright.config.ts already
```

`lw remove <module>` removes the config entry and the package of one module. It also removes an
import line of the module when the config no longer uses its names. It deletes each stub
file that the project did not change, and names each changed one. It refuses a module that
another module requires, and it never removes `kernel`. The env keys of the module stay in
`env.toml`, so remove the keys that you do not need.

## Reference {#reference}

- [CLI commands](../reference/cli.md): every `lw` command with its summary.
- [Module kernel](../reference/modules/kernel.md): the core module of every project.
- [Module dev](../reference/modules/dev.md): `lw dev` and its subcommands.
- [The lw CLI](lw-cli.md): how `lw` finds commands, and shell completion.
