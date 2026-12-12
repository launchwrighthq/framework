---
title: Modules and Manifests
sources:
  - modules/kernel/README.md
  - modules/kernel/ts/src/services/manifest.mts
  - modules/kernel/ts/src/services/order.mts
  - modules/cache/module.toml
  - modules/http/module.toml
  - modules/storage/module.toml
  - modules/dev/ts/src/config.mts
  - cli/src/catalogue.mts
  - cli/src/commands/new.mts
  - cli/src/commands/module-check.mts
  - cli/src/commands/modules.mts
  - cli/src/registry.mts
  - cli/src/services/requires-check.mts
  - modules/llm/module.toml
  - cli/src/dev-table.mts
  - modules/gpu/module.toml
  - modules/auth/module.toml
  - modules/secrets/module.toml
  - cli/src/services/roles.mts
  - cli/src/services/kind-contracts.mts
synced:
  commit: d3d670711
  hash: sha256:aceb40f3bc8cb86a8f9b9e767185c8dade2ca1f22bb9a38139c6e729b25814d7
---

# Modules and Manifests

- [Introduction](#introduction)
- [What a Module Is](#what-a-module-is)
  - [The Module Folder](#the-module-folder)
  - [Packages](#packages)
- [The Manifest](#the-manifest)
  - [Fields](#fields)
  - [Runtime Role](#runtime-role)
  - [Contributions](#contributions)
  - [Submodules](#submodules)
- [Adding a Module to a Project](#adding-a-module-to-a-project)
  - [The Catalogue](#the-catalogue)
  - [Requires and Order](#requires-and-order)
- [Checking a Module](#checking-a-module)
- [Reading a Manifest in Code](#reading-a-manifest-in-code)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A module is the unit of reuse in Launchwright. Mail, cache, queue and auth are modules. Each one
lives in a folder with a `module.toml` that says what the module is, what it needs and what it
adds to a project. The tools read the manifest, and the code of the module does the work.

This page follows the `cache` module. The `podcasts` project of
[Installation](../getting-started/installation.md) already uses it.

## What a Module Is {#what-a-module-is}

### The Module Folder {#the-module-folder}

Every module has the same layout. The TypeScript side looks like this:

```text
modules/cache/
  module.toml
  env.toml
  README.md
  ts/
    package.json
    src/
      index.mts
      provider.mts
      config.mts
      tokens.mts
      schema.mts
      drivers/<kind>/
      services/
      jobs/
      testing/
    tests/
      unit/
      contract/
      integration/
  py/
  fixtures/contract/cache.cases.json
```

This tree is a cut view. The `ts/src` folder of a module may also hold `permissions.mts`,
`events.mts`, `routes.mts`, `http/`, `console/` and `commands/`, each only when the module has them.
`index.mts` is the public API, `provider.mts` is the provider ([Providers](providers.md)),
`config.mts` is the zod config section, and `tokens.mts` holds the container tokens
([Kernel and Container](kernel-container.md)). A driver kind has its own folder under `drivers/`
([Drivers and Contracts](drivers-contracts.md)).

### Packages {#packages}

The `languages` field of the manifest names the sides of a module. A `ts` or `py` module has a
second side only for its `surface`. The `ts` side is the package
`@launchwrighthq/<module>`, or the name in the `package` field. The `qa` module publishes as
`@launchwrighthq/qa-adapter`, because the standalone QA library keeps `@launchwrighthq/qa`. The
`py` side is the distribution `launchwright-<module>`, imported as
`launchwright.<module>`. A project imports only what the `package.json` of the module exports: `.`,
`./schema`, `./testing` and one path for each submodule. [TypeScript and Python](typescript-python.md)
covers the two sides.

A package loads an optional peer through `optionalPeer` and a loader file `services/peer-imports.mjs`, as [Providers](providers.md#boot) shows. The `deps` step refuses a literal import of an optional peer in any other file of `src/`.

Each package also carries the `fixtures/` folders that its code reads at run time. The npm package
lists them in `launchwright.fixtures` of `ts/package.json`. The wheel lists them in the hatch
`force-include` table of `py/pyproject.toml`. Code reads such a file with `moduleFixture` (TS) or
`module_fixture` (Python), as [Contract Suites](../testing/contract-suites.md#defining-a-suite-for-a-new-kind)
shows.

## The Manifest {#the-manifest}

### Fields {#fields}

This is the manifest of the `cache` module:

```toml
name = "cache"
summary = "Cache drivers (redis, memory, database, none, fake), wrap with single flight, a miss on an outage, a sweeper of expired rows"
requires = ["kernel", "db"]
role = "shared"
languages = ["ts", "py"]

[contributes]
providers = ["cacheProvider"]
schema    = "ts/src/schema.mts"
tables    = ["cache.entries"]

[testing]
services = ["postgres", "redis"]
```

| Field | Meaning |
|---|---|
| `name` | The module name. It is required and not empty. |
| `package` | Optional. The npm name of the `ts` side when it is not `@launchwrighthq/<name>`. `lw add` and `lw remove` use it. |
| `summary` | One line that says what the module gives. |
| `requires` | The modules that must be installed. The default is an empty list. |
| `role` | The language that owns the module: `shared`, `ts` or `py`. It is required. See [Runtime Role](#runtime-role). |
| `languages` | `ts`, `py` or both. At least one. It must agree with `role` and `surface`. |
| `surface` | Optional. For a `ts` or `py` module, the names that the package of the other language exports. |
| `runtime-only` | Optional. For a `shared` module, a driver kind that runs in one language only, with the reason. |
| `submodules` | A table of optional parts. The default is empty. |
| `contributes` | What the module adds to a project. The default is empty. |

The `[testing]` table belongs to `lw test`. It names the services that the integration tests
start, here Postgres and Redis. The kernel reader keeps only the fields of the table above.

The `[dev]` table belongs to `lw dev`. It adds processes and services to every dev run of a
project that enables the module. The `gpu` module declares its broker so:

```toml
[dev.processes.broker]
runtime = "python"
command = "lw-gpu-broker --config {config} --port {port}"
port = true
tunnel = "fleet"
tunnelDriver = "cloudflared"
when = "fleet != off"
```

A process runs as the surface `<module>.<name>`. A `[dev.services.<name>]` entry runs a container
image as a Compose service. [Dev Services](../operations/dev-services.md#module-processes) lists
the keys of both.

### Runtime Role {#runtime-role}

One language owns each module. `role` names it, and the first line of the module README states it:

| Role | Meaning |
|---|---|
| `shared` | A process of each language needs the module inside the process, such as `kernel`, `db` or `cache`. Both languages are full, and one contract suite keeps them equal. |
| `ts` | Only the TS apps run the module, such as `api`, `auth` or `mail`. |
| `py` | Only the Python workers run the module, such as `gpu`, `lora` or `ai-media`. |

A `ts` or `py` module can give the other language a small, closed surface: a verify surface or
a dispatch surface. `surface` lists its exported names. The `auth` module is `ts`, and its Python
package exports only the two verify functions:

```toml
name = "auth"
role = "ts"
languages = ["ts", "py"]

[surface]
py = ["verify_session", "verify_api_key"]
```

A `shared` module has each driver kind in both languages. A kind that only one language can run
goes in `[runtime-only]` with its reason. The `secrets` module lists its `store` kind there:

```toml
[runtime-only]
store = "TS only: the TS boot and lw env push and pull read a store. A Python process takes its values from its config."
```

[Project Structure](../getting-started/project-structure.md#framework-roles) lists the role of
each module.

### Contributions {#contributions}

`contributes` tells the tools what the module brings. A module lists only the parts that it has:

| Key | Holds |
|---|---|
| `providers` | The exported provider names, for example `["cacheProvider"]`. |
| `schema` | The file of the table definitions. |
| `tables` | The tables of the module, for example `cache.entries`. |
| `routes` | The route ids, for example `storage.get` and `storage.put` in `storage`. |
| `permissions`, `commands`, `console` | The permission leaves, the `lw` commands and the console pages. |
| `gate` | The gate steps of the module, `[{ name, cmd }]`, for example `lab` with `lw lab check`. `lw new` writes them into `modules.ci.gate`. In a project that already has `ci`, `lw add` appends each step of a new module whose name the gate does not hold. |
| `dev_fleet` | The fleet hook of a `lw dev` run: the `status` and `stop` commands, the `drain` process and the `planner` export. `gpu` declares one. |
| `env`, `stubs`, `harness` | The `env.toml` file, the stub folder and the harness items. |
| `stub_config`, `stub_imports` | The first options text of `modules.<m>` in a new project config, and the one-line `import ... from '<package>';` statements that this text calls. |
| `stub_config_without` | A table of module name to options text. When the project does not list that module, its text replaces `stub_config`. `auth` gives one for `mail`. |

The `http` module writes the forward targets into a new project config:

```toml
[contributes]
stub_imports = ["import { forwardTargets } from '@launchwrighthq/http';"]
stub_config = "{ forward: { targets: forwardTargets(process.env) } }"
```

`lw new` and `lw add` write each import line once, after the last import of the config. `lw remove`
removes the line when the config no longer uses its names. An entry that is not one import line
stops `lw new` with exit code 1 before it writes a file.

A `stub_config` may call the kernel function `envProfiles` with no `stub_imports` entry. The `llm`
and `proxy` stubs do this. `lw new` and `lw add` then add `envProfiles` to the import from
`@launchwrighthq/kernel`, and write that import when the config has none.

The `auth` module turns its mail features off in a project without `mail`:

```toml
[contributes]
stub_config_without = { mail = "{ methods: { default: 'password' }, passwordReset: false, invites: false }" }
```

A check compares these lists with the code. A table, command or permission that the manifest names
and the code lacks fails the check, and so does the reverse.

### Submodules {#submodules}

A module may split an optional part into a submodule. A light part is a subpath of the package. A
part with heavy dependencies is its own package. The manifest marks each one:

```toml
[submodules]
engine  = { default = true }
miniapp = { default = true }
stars   = { requires = ["payments"] }
```

A submodule with `default = true` comes with the module. A submodule with `requires` needs the
named modules. The `requires` of a default submodule count as the `requires` of the module: `lw add`
installs them, an app closes over them, and `lw` looks for a provider of `[contributes] providers`
in the package root and then in the subpath of each default submodule. The `llm` module requires
only `kernel`, and its default submodule `store` (`@launchwrighthq/llm/store`) requires `db`,
`cache` and `secrets`, so the root of the package loads without a database. The `cache` module has
no submodules.

A provider of an opt-in submodule (no `default = true`) does not join by itself. When neither the
package root nor a default submodule exports a name of `[contributes] providers`, and the module
has an opt-in submodule, `lw` leaves the name out. The project adds that provider itself, as
`opsStatusProvider` of `@launchwrighthq/ops/status` shows. Without an opt-in submodule, the name
fails the command.

## Adding a Module to a Project {#adding-a-module-to-a-project}

The `podcasts` project has the cache already. To add a module that it lacks, such as `mail`, it runs
one command. `lw add` also adds each module that `mail` requires:

```bash
lw add mail
```

The command adds the module to `launchwright.config.ts`, adds the package to `package.json`, copies
the stubs of the module, merges its `env.toml` and runs the package install. `--driver <name>` writes
the pick `drivers.<env>.<module>` for each environment. `--no-install` skips the install. The command
fails when the module has no such driver, and the message lists the drivers. With `--driver`, it also
fails when the module is in `launchwright.config.ts` already. Without `--driver`, it reports that
the module is there already and exits 0. To change the driver of `cache` in `podcasts`, edit
`drivers.<env>.cache` in that file ([Configuration](../getting-started/configuration.md)).

A project with several apps names the app that gets the module. `--app <name>` adds the module,
and each module it requires that has a package for the runtime of the app, to
`apps.<name>.modules`:

```bash
lw add mail --app api
```

A module with no package for the runtime of the app is refused, for example `weights` for a `node`
app. For a Python app, the Python requirement goes to the `pyproject.toml` of that app.
`lw add app <name> --runtime node|python|web` adds an app.
[Directory Structure](../getting-started/directory-structure.md) shows the `apps` section.

A module can ship job kind contracts in its `contracts/jobs/kinds/` folder. `lw new`, `lw add` and
`lw upgrade` copy them into `contracts/jobs/kinds/` of the project, and the module owns each copy.
`lw new` also writes the Python app `apps/ai` when a chosen module has the `py` role.

`lw remove <module>` undoes it. The `kernel` module is part of every project, so `lw remove kernel`
fails. A module that another installed module requires also stays. The command then fails with
`module <name> is required by <modules>; remove those first`. [The lw CLI](../getting-started/lw-cli.md) lists the other commands.

### The Catalogue {#the-catalogue}

`lw add`, `lw new` and `lw check` read the modules from the catalogue. Inside the framework repo, the
catalogue is `modules/`. A published CLI carries a copy in its `dist/catalogue/` folder, written at
build time. For each module the catalogue holds the manifest, the `env.toml`, the stub folder and the
driver names. It finds the driver names in `ts/src/drivers/<kind>/`: every `.mts` file except
`contract` and `fake`.

### Requires and Order {#requires-and-order}

The `requires` list of a manifest names modules, and `lw add` installs the closure. The cache module
requires `db`, so a project that adds `cache` also needs `db`. The manifest says what the module can use.
The provider can need less. `cacheProvider` requires only `kernel`, because the `db` module matters
only for the `database` driver.

The order of modules follows `requires`. Each module comes after the modules it requires. A cycle or
a missing module is an error. The kernel applies the same rule to the providers of an app, with
`kernel.provider.cycle` and `kernel.provider.missing`.

The module list of an app closes over `requires` too. `resolveApps` adds each module that a listed
module requires, when the project holds it and it has a package for the runtime of the app.
The `modules` list of a process closes the same way, inside the modules of its app. So a process
that lists `audit` gets `secrets` when its app holds `secrets`. `lw apps contract` reads `requires`
from the manifests, writes the closed lists to `contracts/apps.json` and prints one line for each
app and each process that got modules:

```text
apps.api: added db (required by its modules)
apps.api.processes.worker: added secrets (required by its modules)
```

So an app can start a module that `apps.<app>.modules` does not list. After an upgrade, `lw check`
reports `apps.contract.stale` for such an app. Run `lw apps contract` and commit the file.

The closure adds only a module that the project lists. `lw check` warns about each listed module
whose `requires` names a module that the project does not list, with the rule `modules.requires`:

```text
launchwright.config.ts modules.requires warning: module ratelimit requires http, cache, which the project does not list; apps that use them need lw add http and lw add cache
```

The warning keeps exit code 0, and `lw apps contract` still leaves the module out. A project can
leave a required module out on purpose, for example `http` when no route uses `rateLimit:`. Add
the module with `lw add` when an app needs it.

## Checking a Module {#checking-a-module}

`lw module check` checks that each module follows the anatomy. It works in the framework repo only.
Outside it, the command prints a message and exits 2. A module name that does not exist also exits 2.
With no name, it checks every module:

```bash
lw module check cache
```

A finding has a rule, a file and a message. The rules include `layout.required` for a missing file,
`layout.folder` and `layout.file` for a path outside the anatomy, `driver.contract` and
`driver.fake` for a driver kind that lacks a contract or a fake, and `manifest.invalid` for a bad
`module.toml`. The rule `imports.boundary` flags an import of a module that `requires` does not
list. The rule `manifest.match` flags a table, command or permission on which the manifest and the
code disagree. The rule `manifest.dev` flags a bad key of the `[dev]` table, such as a process
without `runtime` or a service outside the built-in kinds without `image`.
The role guard checks `role` and `surface`. `module.role.invalid` flags a missing or unknown role,
and `module.role.languages` a `languages` list that disagrees with the role. `module.role.runtime`
flags a `ts` module with a `py/` folder and no `surface.py`, or the reverse. `module.surface.export`
flags a surface package that exports a name that `surface` does not list. `module.shared.driver`
flags a driver kind of a `shared` module in one language only, unless `[runtime-only]` lists it.
In a Python package, a `.py` file directly in the package or in a submodule folder must be
`__init__.py`, `provider.py`, `settings.py` or `tables.py`. Any other file there is a `layout.file`
finding. The `kernel` package is exempt, because it keeps its base types at the top. A Python
package needs `__init__.py`, `provider.py` and `settings.py`, else `py.required` flags it. The
surface package of a `ts` module is a set of functions, so it needs only `__init__.py`.
The check also finds a test outside a tier folder. The command exits 1 on an
error, and prints a count when none is left.

In a project, `lw check` checks the project layout. [Directory
Structure](../getting-started/directory-structure.md) shows it.

## Reading a Manifest in Code {#reading-a-manifest-in-code}

The kernel exports two functions for tools. `readManifest(dir)` reads and validates
`<dir>/module.toml`. `orderModules(manifests)` sorts manifests by `requires`:

```ts
import { orderModules, readManifest } from '@launchwrighthq/kernel';

const cache = await readManifest('modules/cache');
const ordered = orderModules([cache, await readManifest('modules/db'), await readManifest('modules/kernel')]);
console.log(ordered.map((m) => m.name));
```

```text
[ 'kernel', 'db', 'cache' ]
```

A file that cannot be read fails with `kernel.manifest.read`. A file that is not TOML, or that fails
the schema, fails with `kernel.manifest.invalid` and names each bad key. A cycle or a missing module
fails with `kernel.manifest.order`.

## Testing {#testing}

A test of a manifest reads a real folder. Put the test in the `guards` tier, because it reads
files. This test checks that the `cache` manifest names its provider:

```ts
import { readManifest } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';

describe('cache manifest', () => {
  it('names the provider that the module exports', async () => {
    const manifest = await readManifest(new URL('../../../', import.meta.url).pathname);
    expect(manifest.contributes['providers']).toEqual(['cacheProvider']);
  });
});
```

The test needs no cleanup, because it opens no resource.

## Reference {#reference}

- [Module kernel](../reference/modules/kernel.md): `readManifest`, `orderModules` and `ModuleManifest`.
- [Module cache](../reference/modules/cache.md) and [Module http](../reference/modules/http.md): two manifests.
- [CLI commands](../reference/cli.md): `lw add`, `lw remove`, `lw module check` and `lw check`.
- [Providers](providers.md): the provider that a manifest lists.
- [Drivers and Contracts](drivers-contracts.md): the driver folders that the check looks for.
- [Directory Structure](../getting-started/directory-structure.md): the layout of a project.
