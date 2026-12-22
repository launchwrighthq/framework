# cli

`@launchwrighthq/cli` is `lw`, the only Launchwright command line. It is commander
with `@bomb.sh/tab` completion, bundled into `dist/main.mjs` by esbuild.

## Commands

| Command | Needs | What it does |
|---|---|---|
| `lw new <name> [--modules a,b] [--drivers k=v] [--dir path] [--no-install]` | nothing | Writes the skeleton, the stubs of each module, `launchwright.config.ts`, `env.toml` and `package.json`. The skeleton holds `VERSION` at `0.1.0` and a `CHANGELOG.md` with a title and no section, and each manifest it writes is at `0.1.0`. Each module with a Python side (`languages` holds `py`), required modules included, goes to `pyproject.toml` as `launchwright-<m>` when one module outside `kernel` has a Python side. A Python-only module (`languages = ["py"]`, such as `weights`) goes there only, not to `package.json`. Each requirement gets a `[tool.uv.sources]` entry: the framework git repo at tag `v<version>` with `subdirectory = "modules/<m>/py"`, or the editable workspace folder in the framework repo. With `env` it writes `.env.example`, with `dev` a `docker-compose.yml` of the local services, with `ci` the workflows (stubs). `launchwright.config.ts` gets section `apps` with each default app whose folder the stubs wrote: `api` (node), `client` and `console` (web, served by `api`) and `ai` (python). So `lw check` finds no missing app folder. Installs, then runs `lw harness sync` when `harness` is picked, then `lw check`. Without `--modules` it asks on the terminal. |
| `lw add <module> [--driver x] [--app <name>] [--no-install]` | a project | Adds the module and the modules it requires: config entry, package, stubs, env keys, and the `launchwright-<m>` Python packages as `lw new` writes them. A new `pyproject.toml` takes the version of `VERSION`. `--driver x` writes `drivers.<env>.<module>` for `local`, `production` and each environment that `drivers` names; the kernel makes it the `default` of the module's section. `--app <name>` adds the module, and each module it requires that has a package for the runtime of the app, to `apps.<name>.modules`. An app with no `modules` list keeps its config, because it starts every module of `modules` with a package for its runtime. A module with no package for the runtime of the app (`weights` for a `node` app) is refused. The Python requirements go to the `pyproject.toml` of that app when it is a Python app. A root `pyproject.toml` that is a virtual uv workspace root (`[tool.uv] package = false`, no `[project]`) stays one: the requirement goes to the app members and the source to the root. |
| `lw add app <name> --runtime node\|python\|web [--path <path>]` | a project | Writes the app folder (`<path>/src/`, and `package.json` for node and web or `pyproject.toml` for python), the entry in section `apps`, and the workspace entry: a `package.json` `workspaces` item, or a `[tool.uv.workspace] members` item. A project with no `pyproject.toml` gets a virtual uv root (`package = false`). A config with no section `apps` first gets the default apps whose folder exists. `--path` defaults to `apps/<name>`. |
| `lw remove <module> [--no-install]` | a project | Removes the config entry and the package. Deletes each stub file that the project did not change, and names each changed one. |
| `lw check` | a project | Checks the project anatomy: each file in its folder, with its suffix and shape. Each finding names the file and the folder where it belongs. Config key `check.ignore` lists folders and files from the project root that the anatomy, test and SSR rules leave out (default none); a value that is no list of relative paths gives the finding `check.ignore`. Then the app rules of section `apps`: an app names a module that `modules` does not hold, two apps share a path, an app folder is missing, or a Python app is not a uv workspace member. Then the finding `cli.commands` for each entry of `cli.commands` whose first word another command takes. Then the lane rule of `queue.lanes`: two patterns of equal length in two lanes that match one kind give the finding `queue.lanes`. The rule reads only `queue.lanes` (top-level `queue` first, else `modules.queue`), so the other keys of the section may hold code. The link-mode check reads only `release.base` the same way. With module `tenancy`, `db.tenant.undeclared` names each project table with no `tenant` option. `db.tenant.raw` names SQL text on a tenant table outside `rawInTenant` and `acrossTenants`, `sql.identifier(tableName(module, key))` included, and each `pgView(...).existing()` that `sharedView()` does not wrap. Then the version check of the `release` module: `VERSION`, each copy in `package.json`, `pyproject.toml` and the Expo app config, the top section of `CHANGELOG.md` and the tag `v<VERSION>`. Each finding names the file and its code, such as `release.version.copy`. Then the image rules on the Dockerfile of each Node and Python app, and on each one that an `images` step of `deploy/environments.toml` names in `build` or `extra`: `image.layer-order` for a dependency install after a copy of source, and `image.stamp-order` for one after an `LW_*` stamp build arg. The rules read a copied glob against the build context, less the paths of `.dockerignore` and of the root `.gitignore`, `node_modules`, `.git`, `.venv` and build output. A folder that `.dockerignore` leaves out still counts when a later `!` line adds a path below it. A comment `# lw-allow <rule>: <reason>` on the install or on the line above it turns a finding off, and the check prints it. "Dockerfile layers" in the `kernel` README has the details. |
| `lw make:endpoint\|page\|job\|command\|table\|feature <name>` | a project | Writes one file in the right folder with the right suffix. `make:page --console` writes a console page. |
| `lw make:status-probe <name> [--app <name>]` | a project with a status app | Writes `<app>/src/status/<name>.probe.mts`, the unit test `<app>/tests/unit/status/<name>.probe.test.mts` that runs the ops status contract suite on it, and the starter fixture `<app>/fixtures/<name>/answers.json`. `--app` defaults to `status`. |
| `lw make:module <name>`, `lw make:driver <module> <kind> <name>` | the framework repo | Writes a module or a driver under `modules/`. A driver comes with its contract suite run in `ts/tests/contract/<kind>.test.mts`. Both pass `lw module check`. |
| `lw upgrade [--to vX.Y.Z] [--no-install] [--no-backfill]` | a project | Sets every `@launchwrighthq/*` range to `^<to>` and runs `codemods/<version>/*.mjs` for each version after the current one, up to `<to>`. A config with no section `apps` gets the default apps whose folder exists, so the project keeps its layout. After the install it runs the data backfill `upgrades/<version>.mts` of each installed module in the same range, in version order. Each backfill boots the app of its module, runs in one transaction with its record in table `db_upgrades`, and runs once per database. `lw upgrade --backfills-from <version>` bumps nothing and runs the backfills after `<version>` that the database has not run, for example `lw --env production upgrade --backfills-from 0.1.0`. |
| `lw module check`, `lw completion install\|print` | nothing | Framework anatomy check, shell completion. The check covers the layout of `ts/src` and of the Python package, a contract and a fake per driver kind, the import boundaries (a module imports only its `requires`, its optional peers and the paths that the target `exports` lists) and the manifest match (`[contributes]` tables, permissions and commands against the code, both ways). |
| `lw add app <name> --template status [--path <path>]` | a project | Writes the app from the folder `templates/status/` of the catalogue: the entry in section `apps` with the modules of the template, the section `opsStatus` when the config has none, `<path>/env.toml` as the first entry of `env.files`, the workspace entry and a deploy target `status` (a copy of the first target). Fails when the project lacks a module of the template. |
| `lw doctor` | nothing | Tool versions and the project root. In a project: `core.hooksPath` and `receive.denyCurrentBranch` for the harness land flow, and a Codex trust record for each entry of `.codex/hooks.json`. Package auth: warns when `.npmrc` still maps `@launchwrighthq` to GitHub Packages; for another registry, the variable that `.npmrc` names in `_authToken=${NAME}` is set (never printed). With no mapping, npmjs.com needs no token. Status app: names each app other than the status app that loads `opsStatusProvider`. Exits 1 on a failed check. |
| `lw gpu ...`, `lw gpu weights ...` | a project with `gpu-image` or `weights` | Runs `uv run lw-gpu ...` or `uv run lw-weights ...` in the project root, with the values of the env file of `lw --env <name>` (`dev.envFiles`) under the shell environment, so a shell value wins. A named environment other than `local` needs its file. Completion reads the subcommands from the manifests. |
| `lw fleet up\|rent\|release\|down\|status\|shapes` | a project with `gpu` | Runs `uv run lw-fleet --config <file> ...` the same way. The file holds the `gpu`, `queue`, `storage`, `db` and `stamp` sections of the project config, is private to the user and goes away after the run. An explicit `--config` wins. |
| `lw dev`, `lw services`, `lw tunnel`, `lw ps`, `lw stop` | a project | The `dev` module. `lw` carries it. |
| `lw version [--env\|--json]`, `lw release [patch\|minor\|major\|<X.Y.Z>] [--push] [--dry-run]` | a project | The `release` module. `lw` carries it, so every project has both. `lw release` reads config section `release` (`base`, `verify`). |
| `lw <word> ...` of an installed module | a project | For example `lw db migrate`, `lw env check`, `lw verify`. See below. |
| `lw <name> ...` | a project | A product command: `<path>/src/commands/<name>.command.mts` of the first `node` app of section `apps` (default `apps/api`). |
| `lw <words> ...` of `cli.commands` | a project | A project command of one app. `cli: { commands: { 'acme svc': { app: 'reports', command: 'acme-svc' } } }` runs `lw acme svc restart` as `uv run acme-svc restart` in the folder of app `reports` (a `python` app), or as `npm exec --no -- <command> ...` for a `node` app. The command gets the env file of `lw --env <name>` under the shell environment. `command` is a string, or a list with one word per item when a word holds a space. `cwd: 'root'` runs it in the project root, as `uv run --project <app folder>` or `npm exec --no --prefix <app folder>`, so the program of the app is found there too. `keys: 'operator'` gives it the operator key set in place of the env file: `.env.ci`, then `LW_CI_SECRETS`, then the shell, then `<KEY>_<ENVIRONMENT>` over `<KEY>`. A `web` app runs no command. A name is lower case words with one space between them, and no name starts another (`acme` and `acme svc`). An entry whose first word another command takes is left out, and `lw check` reports it. `summary` is optional. |
| `lw install` | a project | Runs `npm install` (`pnpm install` with a `pnpm-lock.yaml`), then `uv sync --all-packages` when the project has a `pyproject.toml`, with `--locked` when `uv.lock` exists, so it installs the set that `lw test` checks. Link mode and the restore after it change the uv sources, so they sync without `--locked`. With `LW_FRAMEWORK_DIR=<framework checkout>` it turns on link mode (see below). Without it, it turns link mode off and installs the pinned versions. |

## Module commands

1. `lw` reads `package.json` of the project. Each `@launchwrighthq/*` dependency with a
   `module.toml` is an installed module. The manifest is in the package folder, or in its
   parent folder in the framework repo (`modules/<m>/ts` then `modules/<m>`).
2. Each `[contributes] commands` entry, such as `"lw db migrate"`, registers its first word
   (`db`). Every later word and option goes to the module command as is.
3. A run loads `launchwright.config.ts`, imports the module's `src/commands/*.command.*` files,
   and calls the spec with the same `name`. The options are `{ cwd, out, err, config }`.
   `cwd` is the project root. `config` holds the config sections (`projectSections`), with the
   driver picks of `drivers.<env>`: `lw --env <name> ...` or `LW_ENV=<name>`, else `local`.
   Section `apps` holds the resolved apps. The default `modules` of an app lists each module of
   `modules` whose manifest `languages` has a package for the runtime: `py` for a `python` app,
   `ts` for a `node` app.
4. A module command spec declares what `run` gets besides these options. `app: 'boot' | 'register'`
   gives `app`: the providers of the module and of every module it requires, plus each project
   provider (`<path>/src/providers/*.provider.mts` of the first `node` app, default `apps/api`)
   whose `requires` are all in the app. `register` only registers, so the app opens no database
   connection. `withModules` adds modules to the app, and `optionalModules` adds each one that the
   project installs. `projectProviders: 'all'` adds every project provider with the modules it
   requires, as `lw tg` does to see the product features. `needs` names project data, such as `needs: ['schemaSources']`. A need fills
   the option of its name, and `{ need: 'schemaSources', as: 'sources' }` fills option `sources`.
   `subcommands: { build: { app: 'none', needs: [] } }` replaces each field it sets for
   `lw <word> build`.
5. `src/command-needs.mts` holds one provider per need name, so a new module command needs no
   CLI edit. An unknown need, or a need of the app for a command without app, fails with a message
   that names the need. Every module command and project command gets the need `envFileConfig`
   first, also a subcommand that declares its own needs. A subcommand that declares `runKeyConfig`
   (`lw deploy run`) does not get it. The set `SHELL_CONFIG` of `src/commands/modules.mts` names the
   commands that keep a config that reads the shell only: `verify`, `ci`, `test`, `contract` and
   `harness`. `lw verify` sets `LW_SHELL_CONFIG=1` for its steps, so each `lw` step keeps that config
   too. A gate and a generated file then give one result on each machine. `lw` evaluates the config
   once with the shell only before it reads the env file, so the config must load without that file.

   | Need | Gives |
   |---|---|
   | `envFileDb` | Section `db` with `DATABASE_URL` of the env file when `db.url` is not set |
   | `envFileConfig` | The project with the config evaluated again: `process.env` is the env file of `--env` (`dev.envFiles`) under the shell environment, so a shell value wins. A missing file gives no values. |
   | `runKeyConfig` | The project with the config evaluated with the run key set of `lw <word> <verb> <environment>`: `.env.ci` or `--env-file`, then `LW_CI_SECRETS`, then the shell, then `<KEY>_<ENVIRONMENT>` over `<KEY>` (`runKeySet` of `@launchwrighthq/env`) |
   | `runKeySet` | That key set: the values, the source of each key, and the keys that the shell replaced |
   | `envProject` | The project of `--env <name>`, with the files of section `env` resolved against the root |
   | `schemaSources` | The schema sources of `lw db schema`: `<package>/schema` of each module, then `packages/db/src/schema/` and `extend/` |
   | `envFileValues` | The values of the env file of the environment (`dev.envFiles`) |
   | `envFile` | The path of that env file, relative to the root |
   | `appEnv` | `appEnv(app)`: the env slice of a Python app (`src/commands/python.mts`) |
   | `appsSections` | The module sections of `contracts/apps.json` for the given apps |
   | `configDocument` | With module `config`: the text of `contracts/config.json`, as `lw config export` writes it |
   | `moduleSection` | The config section of the module of the command |
   | `harnessSources` | The manifest folder of each installed module |
   | `sectionLoader` | A loader of the sections that `{{lw:<section>.<key>}}` names |
   | `readStdin` | A function that reads standard input |
   | `installedModules` | The names of the installed modules |
   | `configRegistry` | App: the `CONFIG_REGISTRY` of module `config` |
   | `edge` | App: the `EdgeManager` of module `edge` |
   | `archive` | App: the archive of chunk retention, the `storage` driver of the environment |
   | `secretStore` | App: `secretStore(name)`, a store driver of module `secrets` |
6. `lw --tenant <slug> <command>` runs a module command or a project command as one tenant: its
   queries on tenant tables read and write that tenant only. The flag stands before the command word,
   beside `--env`, because some commands have a `--tenant` of their own. The project needs module
   `tenancy`. `lw` first reads the tenant in an app that only registers its providers, and closes
   that app before the command runs. Exit 1 without the module or for an unknown slug. A
   Python command and a command of `lw` itself, such as `lw check`, exit 2.
7. `lw dev` gets `@launchwrighthq/db` from the project for the migration gate, so the CLI bundle
   does not carry `pg`, PGlite or `drizzle-kit`.
8. `lw secrets reseal --plan ... --app <app>` gets `appEnv`. It refuses an app that section `apps`
   does not hold and an app that is not a `python` app. It gives this process env without each key
   of the env file (`dev.envFiles`, of `lw --env <name>`) that the `env.toml` slice of the app
   leaves out.
9. `lw apps contract` evaluates the config again in a worker thread with env markers
   (`src/env-probe.mts`). The kernel exports the marker (`envMarker`, `holdsEnvMarker`), so config
   code that parses an env value can test for it. The worker has its own `process.env`, so the probe never changes the env
   of the `lw` process.
10. `lw rbac types` reads `<path>/src/permissions.mts` of each `node` app of section `apps`.
11. `loadProject(root, env, { vars })` imports the config again with the query `?lw-env=<n>` while
    `process.env` is a copy of `vars`. The real `process.env` comes back after the import, also
    on an error. The resolve hook passes the query on to each project file under the folder of the
    config, outside `node_modules`, so a file that reads `process.env` when it loads runs again.
    `vars` also gives section `stamp`.
12. A provider of `[contributes] providers` comes from the package root, from the `./server`
    export of the package, or from a default submodule. A name that none of them
    exports is left out when the module has an opt-in submodule, such as `opsStatusProvider` of
    `@launchwrighthq/ops/status`. The project adds that provider itself. Without an opt-in
    submodule, the name fails the command.

## Loading TypeScript

Launchwright packages ship TypeScript source. Node 22 type stripping refuses files under
`node_modules` and syntax such as parameter properties. So `lw` registers the tsx ESM hooks
(`register()` from `tsx/esm/api`) once, before it loads project code. Each file loads from its
real path: `import.meta.url` of a module still finds its own assets, and every module shares one
`@launchwrighthq/kernel`. tsx is a dependency of the CLI and stays outside the bundle.

## Tab completion

Tab never runs project code. `lw __complete` reads the module manifests and `env.toml` as data.
Surface names come from `.lw/complete.json`, which `lw` writes each time it loads the project
config. So `lw dev <Tab>` lists the surfaces after the first `lw` command that loads the config.

The commands of `cli.commands` come from the same file. The file also holds the change time and
size of `launchwright.config.ts`. When the config file changed after that load and the project has
its packages, `lw` loads the config again before it registers the commands, so a new entry runs at
once. When that load fails, `lw` prints why and uses the list of the last load.

## Link mode

Link mode lets a project in development use the packages of a framework checkout.

1. Run `pnpm install` in the checkout, and `pnpm --dir cli build` when the project uses
   `@launchwrighthq/cli`.
2. `LW_FRAMEWORK_DIR=<checkout> lw install` writes the current uv source of each `launchwright-*`
   package to `.lw/link.json`. It sets each source to `{ path = "<path>", editable = true }`, where `<path>` is
   `<checkout>/modules/<m>/py` relative to the project root, and installs. Then it replaces each `node_modules/@launchwrighthq/<name>` that the checkout
   holds with a link to its checkout folder.
3. A second link keeps the sources of the first one in `.lw/link.json`.
4. `lw install` with no `LW_FRAMEWORK_DIR` removes the links, writes back the sources of
   `.lw/link.json`, installs the pinned versions and deletes the file.
5. `linkModeCheck(root)` (`src/services/link-mode.mts`) reads the mode from files only. It gives a
   summary line for `lw check`, and the error `link.release-branch` when the project is linked on
   the release branch. The release branch is key `release.base` of the `release` module config
   (default `main`). Spec 2.11 calls it `release.branch`, but the strict schema of section
   `release` has `base` only. A project inside the framework repo uses the pnpm workspace and is
   never in link mode, so `lw install` refuses it.
6. A tag `v<X.Y.Z>` runs `.github/workflows/publish.yml` of the framework: the full gate, then
   `npm publish` of each package to npmjs.com with public access, after a check that every
   `launchwright-*` package resolves as a uv git dependency of the tag. A project installs them
   with no token.

`lw install` edits only one-line `launchwright-<m> = { ... }` entries of `[tool.uv.sources]` in
the root `pyproject.toml`. It refuses a source written as its own table.

## The catalogue

`lw new`, `lw add` and `lw upgrade` read the module catalogue: each `module.toml`, `env.toml`,
`stubs/` and the driver names, plus `skeleton/` and `codemods/`. In the framework repo that is the
repo itself. `pnpm build` also writes `dist/catalogue/` (`scripts/catalogue.mjs`), so a published
CLI works outside the repo. The `@launchwrighthq/*` range is `workspace:*` for a project in the
framework repo and `^<cli version>` elsewhere.

Stub files land at their real paths. A file named `_gitignore` lands as `.gitignore`. `__NAME__`
becomes the project name. A module sets other placeholders in `[contributes] stub_values`, for
example `ci` sets `__LW_RUNS_ON__`. `[contributes] stub_config` is the first options text of
`modules.<m>` in the project config, for a key with no default (`i18n` writes `{ locales: ['en'] }`).
`[contributes] stub_imports` lists the one-line `import ... from '<package>';` statements that the
stub config calls. `lw new` and `lw add` write each one once, after the last import of the config
(`http` imports `forwardTargets` from `@launchwrighthq/http`). `lw remove` removes such a line when
the config no longer uses its names. Any other value stops `lw new` before the first write.
`[contributes] packages` names npm packages that `lw new` and `lw add` add next to the module
(`ui` adds `@launchwrighthq/theme-default`).

`lw add` merges the `env.toml` of each new module into the project `env.toml`, then writes
`.env.example` again in the text of `lw env template`. It keeps a `.env.example` that does not
open with the generated top block.

## Packaging

`node tools/release/pack.mjs [--version X.Y.Z] [--out DIR] [--no-wheels] [module ...]` builds the
release packages in `dist/release/`. A module package is `modules/<m>/ts` plus the `module.toml`,
`env.toml`, `README.md`, `stubs/`, `harness.toml`, `assets/` and `harness/` of the module. The
script sets the version, `files` and `exports`, and runs `npm pack --dry-run`. It builds a wheel of
each `py/` with `uv build`. `lw` looks for `module.toml` in the package folder first. The `ci`
module reads its workflow stubs from `stubs/` in the package folder, else from `modules/ci/stubs`.
`pnpm test:release` runs `tools/tests/integration/release/pack.test.mts` through `lw test`. It packs `ci`,
`harness` and `env` and checks the contents, then installs every tarball with npm.
