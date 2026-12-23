---
title: The lw CLI
sources:
  - cli/README.md
  - cli/src/main.mts
  - cli/src/shim.mts
  - cli/src/project.mts
  - cli/src/commands/modules.mts
  - cli/src/command-needs.mts
  - cli/src/services/command-tenant.mts
  - cli/src/services/tenant-check.mts
  - cli/src/loader.mts
  - cli/src/commands/make.mts
  - cli/src/services/ssr-check.mts
  - cli/src/services/ssr-rules.mts
  - cli/src/services/image-check.mts
  - modules/kernel/ts/src/services/dockerfile.mts
  - modules/build/ts/src/commands/build.command.mts
  - cli/src/commands/python.mts
  - cli/src/commands/completion.mts
  - modules/harness/README.md
synced:
  commit: 4d715b577
  hash: sha256:3b663699dfde48574614e390f8c613f0fe3c992df6d79c53eb7e4a7a560e7a18
---

# The lw CLI

- [Introduction](#introduction)
- [Running Commands](#running-commands)
  - [The Project Copy](#the-project-copy)
  - [Picking an Environment](#picking-an-environment)
  - [Running as a Tenant](#running-as-a-tenant)
  - [Exit Codes](#exit-codes)
- [Built-in Commands](#built-in-commands)
  - [The SSR Rules](#ssr-rules)
  - [The Image Rules](#image-rules)
- [Module Commands](#module-commands)
- [Python Commands](#python-commands)
- [Writing Project Commands](#writing-project-commands)
  - [Commands of an App](#commands-of-an-app)
- [Linking a Framework Checkout](#linking-a-framework-checkout)
- [The Agent Harness](#the-agent-harness)
  - [What the Guards Stop](#what-the-guards-stop)
  - [Prompt Flags](#prompt-flags)
  - [The App Check and the Gate Files](#app-check-and-gate-files)
- [Shell Completion](#shell-completion)
- [Reference](#reference)

## Introduction {#introduction}

`lw` is the only command line of Launchwright. It creates projects, adds modules, checks the
layout and runs the apps. It also runs every task of a module, such as `lw db migrate`. A module adds its commands when you install it, and a project adds its own commands
in one folder. This page shows how `lw` finds a command, and adds the project command
`lw import-feed` to the `podcasts` project.

## Running Commands {#running-commands}

`lw --help` lists every command that the current folder has. Outside a project, it lists the
built-in commands only. Inside a project, it adds the commands of the installed modules and of
the project:

```bash
lw --help
lw db --help
lw env --help
```

### The Project Copy {#the-project-copy}

`lw` walks up from the current folder to the first `launchwright.config.ts`. That folder is the
project root. The walk stops at the top folder of the git checkout. So in a git worktree, `lw`
uses the config of the worktree, never the config of the main checkout.

Each project pins its own `@launchwrighthq/cli` in `devDependencies`. The global `lw` runs that
pinned copy from the `node_modules` of the project. So two projects on two framework versions
work on one machine. The global copy keeps `lw doctor`, `lw completion`, `lw module`, `lw help`
and `lw --version` for itself, because these commands run no project code. Set `LW_NO_LOCAL=1`
to run every command with the global copy.

In a framework checkout, such as its `playground/`, the pinned copy is a link into the pnpm
workspace. Then `lw` runs the source entry `src/bin.mts` of the CLI with the tsx loader, in place of
`dist/main.mjs`. So a `git pull` without a build never runs a stale CLI. A published install has no
`src/` folder, so it runs the build.

### Picking an Environment {#picking-an-environment}

A command that loads the project config applies the driver picks of one environment. The default
is `local`. Put `--env <name>` before the command word, or set `LW_ENV`:

```bash
lw --env production db pending
LW_ENV=production lw db pending
```

A project can name another variable with `env.selector` of the config, for example `APP_ENV`. Then
`lw` reads `--env`, then `APP_ENV`, then `LW_ENV`, then `local`.

`lw db`, `lw config`, `lw contract` and `lw secrets` also read the env file of the environment
(`dev.envFiles`).
When the `pg` section `db` has no `url`, they take `DATABASE_URL` from that file, so the shell needs
no `DATABASE_URL`.

Each module command and each project command evaluates `launchwright.config.ts` with the values of
that env file under the shell environment, so a shell value wins. A config that reads
`process.env` then sees the keys of the env file, and so does each project file that the config
imports. A missing file gives no values.

`lw` finds the name of the env file in the config, so it evaluates the config once with the shell
only. The config must load without the env file: write `process.env.APP_URL ?? ''`, not a call that
throws while the key is absent.

These commands keep a config that reads the shell only, so each machine gives one result: `lw verify`
with each `lw` step of the gate, `lw ci`, `lw test`, `lw contract` and `lw harness`. `lw deploy run <environment>` evaluates the config with
its own key set: `.env.ci` or `--env-file`, then `LW_CI_SECRETS`, then the shell. See
[Deployment](deployment.md#operator-keys). `lw deploy state status|restore` does the same.
`lw deploy plan`, `apply` and `rollback` keep the config of the env file, and read the Terraform
state keys of an `aws` target from the same key set. See
[Deployment](deployment.md#terraform-state).

[Configuration](configuration.md#drivers-per-environment) explains the driver picks.

### Running as a Tenant {#running-as-a-tenant}

`--tenant <slug>` runs a module command or a project command as one tenant. Its queries on tenant
tables then read and write the rows of that tenant only. Put the flag before the command word. It
stands beside `--env`, in any order:

```bash
lw --tenant acme import-feed https://feeds.example/pilot.xml
lw --env production --tenant acme db seed
```

A `--tenant` after the command word is an option of that command. For example,
`lw db seed --tenant <uuid>` takes a tenant id, not a slug.

| Case | Result |
|---|---|
| The project has no `tenancy` module | Exit 1. Run `lw add tenancy`. |
| No tenant has the slug | Exit 1 with `tenancy.tenant.unknown`. |
| A Python command, or a command of `lw` itself, such as `lw check` | Exit 2. |

Without the flag, a command has no tenant, and a query on a tenant table throws `db.tenant.missing`.
[Tenancy](../security/tenancy.md#work-outside-a-request) shows how a command runs for every tenant.

### Exit Codes {#exit-codes}

A command exits 0 on success. A failed check, such as a finding of `lw check` or a stopped
rollout of `lw deploy apply`, exits 1. A usage error, such as an unknown flag or a missing
argument, exits 2 and prints the usage of the command. The reference page of each module lists
the exit codes of its commands.

## Built-in Commands {#built-in-commands}

`lw` carries these commands in every project:

| Command | What it does |
|---|---|
| `lw new <name>` | Creates a project. See [Installation](installation.md#creating-a-project). |
| `lw add <module>`, `lw remove <module>` | Adds or removes a module with its config entry, package and stubs. `--app <name>` adds the module to one app of the `apps` section. |
| `lw add app <name> --runtime node\|python\|web` | Adds an app: its folder, its entry in the `apps` section and its workspace entry. See [Directory Structure](directory-structure.md#the-apps-section). |
| `lw add app <name> --template status` | Adds the status app from its template, with its config section, its `env.toml` in `env.files` and a deploy target. See [Status App](../operations/status-app.md#adding-the-status-app). |
| `lw install` | Runs the package install, then `uv sync --all-packages` when the project has a `pyproject.toml`, with `--locked` when `uv.lock` exists. Link mode and the restore after it sync without `--locked`. With `LW_FRAMEWORK_DIR`, it links a framework checkout. See [Linking a Framework Checkout](#linking-a-framework-checkout). |
| `lw check [--baseline]` | Checks the project layout, the domain module rules, the `apps` section and `contracts/apps.json`, the lanes of `queue.lanes`, the entries of `cli.commands` whose first word another command takes, and the version copies. It applies the two rules of [The SSR Rules](#ssr-rules) and the two of [The Image Rules](#image-rules). With the `tenancy` module, it reports a project table with no `tenant` option (`db.tenant.undeclared`) and raw SQL on a tenant table (`db.tenant.raw`). See [Tenancy](../security/tenancy.md#the-data-of-a-tenant). It warns about a listed module whose required modules the project does not list (`modules.requires`). `--baseline` writes `domains-baseline.json` with the current domain findings, so that `lw check` accepts them. See [Directory Structure](directory-structure.md#checking-the-layout) and [Project Structure](project-structure.md#adopting-modules). |
| `lw apps contract [--check]` | Writes `contracts/apps.json` from the `apps` section and, with a Python app and an `env.toml`, the module sections and the overlay of each environment of `environments`. The Python env loader reads the file. Each app gets the modules that its modules require, and the command prints one `added` line per such app. `--check` writes nothing and exits 1 with the first difference. See [Environment](environment.md#using-the-values-in-code). |
| `lw version [--env\|--json]` | Prints the stamp of the checkout: version, release id, commit and build time. See [Versioning and Releases](../operations/versioning.md). |
| `lw release [patch\|minor\|major\|<X.Y.Z>] [--push] [--dry-run]` | Moves `VERSION`, writes the copies and the changelog, commits and tags. |
| `lw make:domain <name> [--host <app or package>] [--no-table] [--tenant\|--shared]` | Writes a domain module: `domain.toml`, the entry file and `services/`. `--no-table` writes `tables = []` and no schema file, for an area that owns no table. `--tenant` and `--shared` set the option of the new table, as in `make:table`. See [Project Structure](project-structure.md#kinds-and-generators). |
| `lw make:endpoint`, `make:page`, `make:job`, `make:command`, `make:table`, `make:feature` | Writes one file in its folder. `--domain <name>` on `make:endpoint`, `make:job`, `make:command` and `make:feature` writes into that domain module. `make:table <area> --tenant` writes a table whose rows belong to tenants, and `--shared` a table that all tenants share. A project with the `tenancy` module needs one of the two. See [Directory Structure](directory-structure.md#making-files). |
| `lw make:test`, `lw make:contract`, `lw make:fixture` | Writes a test at its mirror path, a contract suite, or an empty recorded HTTP file. |
| `lw make:status-probe <name> [--app <name>]` | Writes a supplier probe of the status app (default app `status`), its contract test and a starter fixture. See [Status App](../operations/status-app.md#writing-a-probe-or-a-source). |
| `lw upgrade [--to vX.Y.Z]` | Bumps every `@launchwrighthq/*` package and runs the codemods and backfills. See the [Upgrade Guide](../prologue/upgrade-guide.md). |
| `lw doctor` | Prints the tool versions and checks the machine and the project. |
| `lw dev`, `lw dev stop\|reload\|restart\|ps\|status\|logs\|services\|tunnel` | The one entry of the dev loop, from the `dev` module, which `lw` carries. See [Dev Services](../operations/dev-services.md). |
| `lw completion install\|print <shell>` | Shell completion. See [Shell Completion](#shell-completion). |

`lw dev ps` also runs outside a project. It lists every `lw dev` run on the machine, with its
ports. The old names `lw ps`, `lw stop`, `lw services` and `lw tunnel` still run, but `lw --help`
and shell completion leave them out.

### The SSR Rules {#ssr-rules}

A server renders the pages of many readers in one process. `lw check` reads each file that a page
or `src/root.tsx` of a server-rendered web app imports, and applies two rules:

| Rule | It refuses |
|---|---|
| `ssr.module-state` | `createSignal`, `createStore`, `createRoot`, `createResource`, or a `Map` or `Set` at module scope that is not a constant lookup. |
| `ssr.browser-global` | `window`, `document`, `localStorage`, `sessionStorage`, `navigator`, `matchMedia` or `location` at module scope, or in a component body outside `onMount`, an effect, `useCallback`, `requestAnimationFrame` or an event handler. |

A constant lookup is a `const` that holds `new Map([...])` or `new Set([...])` with an array
literal, that the file does not export, and on which the file calls no `add`, `set`, `delete` or
`clear`. The rule accepts it. A read inside `setTimeout` or `setInterval` in a component body is
still a finding, because a timer that a render sets also runs on the server.

A name that the file binds itself, such as `location` of a router hook, hides the browser global
only in the scope that declares it. A `location` parameter of one function does not hide a read of
the global `location` in another function.

Keep state per reader in `requestState`
([Client Apps](../clients-ui/client-apps.md#state-per-request)), and read the browser after mount.
A line that must stay carries a comment on that line or the line above it:

```ts
// lw-allow ssr.module-state: a constant cache of the static episode genres
const genres = new Map<string, string>();
```

The reason is required. `lw check` prints each allowance. A web app with `ssr: false` and no
server-rendered Mini App is not checked.

### The Image Rules {#image-rules}

A Dockerfile that copies the source before it installs the dependencies installs them again on each
code change. `lw check` reads the Dockerfiles as text, needs no Docker, and applies two rules:

| Rule | It refuses |
|---|---|
| `image.layer-order` | The first dependency install after a `COPY` or `ADD` of source. |
| `image.stamp-order` | Each dependency install after an `ARG` of `LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` or `LW_BUILT_AT`. |

It reads `<app path>/Dockerfile` of each `node` and `python` app, and each Dockerfile that an
`images` step of `deploy/environments.toml` names in `build` or `extra`. A missing Dockerfile gives
no finding.

- An install is `npm ci`, `npm install`, `pnpm install`, `yarn install`, `uv sync`,
  `uv pip install`, `pip install` or a short form such as `npm i`. An install of a tool, such as
  `npm install -g pnpm`, does not count.
- Source is the whole context, or a folder outside the root folders `vendor/` and `patches/`. A named
  file and a `COPY --from` are no source.
- A glob is source when it matches such a folder or a code file, as `src/*.ts` does. `package*` is no
  source while it matches files such as `package.json` only. The check looks the glob up in the build
  context, without the paths of `.dockerignore` and of the root `.gitignore`. A folder that
  `.dockerignore` leaves out still counts when a later `!` line adds a path below it.
- `$LW_APP_PATH` in a path is the app folder, so `$LW_APP_PATH/.nvmrc` is a named file.
- `image.layer-order` counts only the first install of a package manager. A later one installs the
  project packages. An install of named packages, such as `pip install awscli`, is not the first one.
- `image.stamp-order` judges every dependency install.

The finding names both lines and the fix. This is the finding of a `podcasts` API that copies first:

```text
apps/api/Dockerfile image.layer-order npm ci on line 4 runs after the COPY of the whole context on line 3, so each source change installs the dependencies again: copy only the manifests, the lockfile, vendor/ and patches/ before the install, and the source after it
```

[The Image Layers](../operations/ci.md#the-image-layers) shows the right order. An install that must
stay carries a comment inside its `RUN`, or a comment line right above it:

```text
# lw-allow image.layer-order: the install script compiles packages/codec
RUN npm ci
```

As for the SSR rules, the reason is required and `lw check` prints each allowance.

## Module Commands {#module-commands}

An installed module adds its commands to `lw`. In the `podcasts` project of
[Installation](installation.md#creating-a-project), `lw --help` lists these module commands:

```text
  ci [args...]                        module ci: lw ci workflows|run|prune
  verify [args...]                    module ci: lw verify
  db [args...]                        module db: lw db
  env [args...]                       module env: lw env
  harness [args...]                   module harness: lw harness
  test [args...]                      module testing: lw test
```

The `http`, `queue`, `cache` and `tunnel` modules add no command. `lw add deploy` in
[Deployment](deployment.md#adding-the-module) adds `lw deploy`. The `build` module adds
`lw build [app]`, which builds the client and server bundles of the web apps
([Builds](../clients-ui/builds.md#lw-build)). The `qa` module adds `lw qa`, with `lw qa ssr` for the
parity check of server-rendered pages ([QA Runs](../testing/qa-runs.md)). Run a module command like a
built-in one:

```bash
lw db pending
lw env check
lw verify
```

`lw` finds the commands in four steps:

1. It reads `package.json` of the project. Each `@launchwrighthq/*` dependency with a
   `module.toml` is an installed module.
2. Each entry of `[contributes] commands` in `module.toml`, such as `"lw db migrate"`, registers
   its first word (`db`). Every later word and option goes to the module command as it is.
3. A run loads `launchwright.config.ts` and imports the command files of the module.
4. The command gets the project root, the output streams and the config sections, with the driver
   picks of the environment. It gets more only when its command spec declares it. `app: 'boot'`
   gives a booted app of the module, and `app: 'register'` an app that only registers, so it opens
   no database connection. `dependents: true` adds every installed module that requires the module
   of the command. `lw stats` uses it with `app: 'register'`, so it sees the rollups that those
   modules and the project providers register, and boots no module. `withModules` adds modules
   to that app, and `optionalModules` adds each
   one that the project has. `projectProviders: 'all'` adds every project provider with the
   modules it requires: `lw tg menu sync` uses it, so it writes the commands of the product
   features. `needs` names project data, such as `needs: ['schemaSources']`, and
   `subcommands` changes these fields for one subcommand. For example, `lw deploy static` boots
   `edge` too, and also `storage` when the project has it, so chunk retention
   ([Keeping Old Chunks](../operations/edge.md#keeping-old-chunks)) archives through the `storage`
   driver of the environment. An unknown need fails with a message that names it.
5. The provider names of `[contributes] providers` come from the package root or a default
   submodule. A module with an opt-in submodule, such as `@launchwrighthq/ops/status`, leaves out
   a name that neither exports, and the project adds that provider itself. Without an opt-in
   submodule, such a name fails the command.

A command of a module that the project does not have is unknown. Add the module with
`lw add <module>` to get its commands.

## Python Commands {#python-commands}

Three modules have their commands on the Python side. `lw` runs each one through `uv run` in the
project root:

| Command | Runs | Module |
|---|---|---|
| `lw gpu ...` | `uv run lw-gpu ...` | `gpu-image` |
| `lw gpu weights ...` | `uv run lw-weights ...` | `weights` |
| `lw fleet up\|rent\|release\|down\|status\|config\|groups\|hold\|stop\|resume\|shapes` | `uv run lw-fleet --config <file> ...` | `gpu` |

The script gets the values of the env file of `lw --env <name>` (`dev.envFiles`, default
`.env.local`) under the shell environment, so a shell value wins. The local file may be missing.
Another environment without its file fails the command. `lw fleet` writes the `gpu`, `queue`, `storage`, `db`, `config` and `stamp` sections
of the project config to a temporary file. Only you can read the file, and `lw fleet` deletes it after
the run. Without uv on `PATH`, the command fails and names the uv install page.

## Writing Project Commands {#writing-project-commands}

A project command is a file in `src/commands/` of the first `node` app of the `apps` section,
`apps/api/src/commands/` by default. The `commands/` folder of each domain module of that app, and
of each TS package (`packages/<pkg>/src/modules/<name>/commands/`), holds project commands too.
The `podcasts` project imports the
episodes of one feed with `lw import-feed <url>`. Make the file:

```bash
lw make:command import-feed
```

Then fill in `run`. It gets the arguments after the command word, and it returns the exit code:

```ts
/** `lw import-feed <url>`: imports the episodes of one podcast feed. */
export default {
  name: 'import-feed',
  summary: 'Import the episodes of one podcast feed',
  async run(args: string[], opts: { cwd: string; out: (line: string) => void; err: (line: string) => void; config: Record<string, unknown> }): Promise<number> {
    const [url] = args;
    if (url === undefined) {
      opts.err('usage: lw import-feed <url>');
      return 2;
    }
    opts.out(`importing ${url}`);
    return 0;
  },
};
```

`opts.cwd` is the project root, and `opts.config` holds the config sections of the project. Run
the command like any other:

```bash
lw import-feed https://example.com/feed.xml
lw import-feed
```

```text
importing https://example.com/feed.xml
usage: lw import-feed <url>
```

The first run exits 0 and the second exits 2. `lw --help` lists the command as
`project command (apps/api/src/commands/import-feed.command.mts)`.

A command with no `app`, `needs`, `withModules`, `optionalModules` or `subcommands` gets the
config only, as above. A command that declares one of them gets its needs as a
[module command](#module-commands) does. The CLI also boots an app with the project providers,
unless the command declares `app: 'none'`.

> [!WARNING]
> A project command never replaces a built-in command: `lw` ignores a project file with the word
> of a built-in command. Two project commands with one word, or a project command with the word
> of a module command, fail every `lw` call with `command.name.clash`. The message names both
> files.

### Commands of an App {#commands-of-an-app}

`cli.commands` of the config maps command words to a command of one app. The `podcasts` project
runs a maintenance script of its Python app `ai`:

```ts
cli: { commands: { 'podcasts reindex': { app: 'ai', command: 'podcasts-reindex', summary: 'Rebuild the search index' } } },
```

`lw podcasts reindex --full` runs `uv run podcasts-reindex --full` in the folder of the `python` app,
with the env file of `lw --env <name>` under the shell environment. For a `node` app, it runs
`npm exec --no -- <command>`. A `web` app runs no command. A name is lower case words with one
space between them, and no name starts another. `lw` loads the config again when it changed, so a
new entry runs at once. `lw` leaves out an entry whose first word another command takes, and
`lw check` reports it as `cli.commands`.

An entry has three more options:

| Option | Meaning |
|---|---|
| `command` as a list | One word per item, so a word can hold a space: `['podcasts-reindex', '--title', 'My Show']`. |
| `cwd` | `app` (the default) runs in the app folder, and `root` in the project root with the program of the app (`uv run --project`, `npm exec --prefix`). |
| `keys` | `app` (the default) gives the env file. `operator` gives the operator key set in place of it: `.env.ci`, then `LW_CI_SECRETS`, then the shell. See [Deployment](deployment.md#operator-keys). |

## Linking a Framework Checkout {#linking-a-framework-checkout}

Link mode lets a project in development use the packages of a framework checkout before a release.
Install and build the checkout first, then link it:

```bash
LW_FRAMEWORK_DIR=../framework lw install
```

`lw install` saves the current uv sources in `.lw/link.json`, points each `launchwright-*` source
at the checkout as an editable path, and links each `node_modules/@launchwrighthq/<name>` to its
checkout folder. `lw install` with no `LW_FRAMEWORK_DIR` writes the saved sources back, installs
the pinned versions and deletes the file.

`lw check` prints a line when the project is linked, and fails with `link.release-branch` when the
linked project is on its release branch, `release.base` of the config (default `main`).

## The Agent Harness {#the-agent-harness}

The `harness` module installs the hooks, skills and rules of the agent harness into a project.
Coding agents, such as Claude Code and Codex, read them. The `lw harness` commands keep the
installed files in line with the config and the installed modules:

| Command | What it does |
|---|---|
| `lw harness sync` | Writes `.agents/harness.toml` from the config, then installs the harness content of each installed module. A second run with no change changes nothing. |
| `lw harness check` | Exits 1 when `.agents/harness.toml` differs from what sync writes, or when an installed file differs from its lockfile hash. |
| `lw harness lint <path ...>` | Finds the banned words, the fillers and the em dashes in Markdown, in code comments and in Python docstrings. |
| `lw harness lint --changed` | Runs every lint rule on the lines that are new since the base branch. It also finds spec references in comments: row and decision IDs, spec sections, dates and "ported from". A comment `lw-gap <ID>: <removal condition>` passes. |
| `lw harness lint --refs <path ...>` | Lists the spec references in the comments of the named files, on every line. |
| `lw harness selftest` | Runs each hook fixture for Claude Code and through the Codex adapter. |
| `lw harness comments [path ...]` | Prints one line per comment budget finding. Exits 1 on a finding. |

`lw new` runs `lw harness sync` when you pick `harness`. Run it again after `lw add`, `lw remove`
or a change of the `harness` section. The commands need `python3` 3.11 or newer. One call of the
harness engine throws `harness.engine.timeout` after `harness.engineTimeoutMs` (default 600000,
10 minutes).

### What the Guards Stop {#what-the-guards-stop}

The guards are hooks that read each command of a coding agent before it runs. They work in every
permission mode, bypass permissions included. They stop accidents and are no sandbox: a script
file can get past them.

A git command that only reads passes in any shell form, such as a pipe, a loop or
`xargs`. A git change must be a plain step with literal arguments. The guard refuses a change inside
a loop, a substitution or `xargs`, and asks for that step in a call of its own. Other steps, such as
`npm run lint && git add src/a.ts`, do not matter.

The guard looks at what a command would drop before it decides:

| Command | Refused when |
|---|---|
| `git reset --hard`, `git checkout -f`, `git switch --discard-changes` | A tracked file has a change that no commit holds. |
| `git worktree remove --force` | A tracked file of that worktree has such a change, or its detached HEAD holds a commit that no ref holds. |
| `git branch -D` | The branch holds a commit that no other branch, tag or remote branch holds. |
| `git stash`, `git add -A`, `git checkout -- .`, `git restore .`, a move of a ref alone | Always. |

The refusal names the files or the commits. A staged new file counts as tracked. An untracked file
never blocks a command, so a worktree with scratch files is easy to remove. `git add <file>`
protects a new file. To drop a change on purpose, name the file: `git restore src/a.ts`.

A session cannot remove the worktree of another live session, with `git worktree remove` or with
`ah worktree remove`. An untracked file in that worktree can be work in progress.

The guard sorts each name that a shell reader takes:

| Name | Verdict |
|---|---|
| A credential name, such as `.env.local` or `id_ed25519` | Refused. The files of `harness.plainEnvFiles` pass. |
| A pattern of a credential family, such as `.env*`, `*.pem` or `id_*` | Refused, also when no file matches. |
| Any other pattern, such as `src/**` | Refused only when it matches a credential file on disk. The refusal names that file. |

So `find . -name '*.ts' | xargs cat` passes. `find . -type f | xargs cat` is refused in a folder
that holds `.env.local`. The guard reads 20,000 folder entries at most. Past that limit, it refuses
a listing that feeds a reader and asks for a narrower path.

Shell text in a heredoc for a shell counts as a command. The guards judge each line of
`bash <<'EOF'` as a command of its own. The body of a heredoc for another program, such as `cat` or
`python3`, is text. There, the guards refuse only a credential name or a pattern of a credential
family.

`gh repo delete` shows the permission dialog and waits for you. A run with
nobody to answer, such as `claude -p`, and a run in Codex refuse it. Other outside actions pass
with no question from the guards. Examples are a force push, `gh release delete`, `gh pr merge`,
`npm unpublish` and `terraform destroy`.

### Prompt Flags {#prompt-flags}

A flag in a prompt adds a text to it. The key `harness.directives` holds the flags:

| Flag | What the default text asks for |
|---|---|
| `-u` | The most reasoning and a thorough answer. |
| `-e` | A careful analysis with a short answer. |
| `-d` | A simple and short answer. |

`-u` does not raise the effort level of the model. To raise it, type the word `ultrathink` in your
prompt. When the prompt does not hold that word, the agent tells you so in one line.

### The App Check and the Gate Files {#app-check-and-gate-files}

Two keys of the `harness` section tell the workflow skills about your project:

```ts
// launchwright.config.ts
harness: {
  verifySkill: 'check-app',
  land: { gateFiles: ['.github/workflows/**', '.agents/harness.toml', 'ci/**'] },
},
```

`verifySkill` names the skill that checks the running app. The `lw-goal-spec` skill runs it when a
requirement describes something that a user sees. The `lw-spec-audit` skill marks such a
requirement as partly built when no evidence from the running app exists. In a project with the `qa` module,
`lw harness sync` sets `lw-qa-pass` when the config names no skill. See
[QA runs](../testing/qa-runs.md).

`land.gateFiles` lists the files that decide what passes. A landing prints
`land: gate file changed: <path>` for each one that the branch changes, and goes on. The default is
`.github/workflows/**` and `.agents/harness.toml`. Your list replaces the default.

## Shell Completion {#shell-completion}

`lw` completes commands, module subcommands, surfaces and environment names in bash, zsh and fish.
Install the script once per shell:

```bash
lw completion install bash
```

| Shell | Install path | Next step |
|---|---|---|
| bash | `~/.local/share/bash-completion/completions/lw` | bash-completion 2 loads it in a new shell. |
| zsh | `~/.zfunc/_lw` | Add `fpath=(~/.zfunc $fpath); autoload -Uz compinit; compinit` to `~/.zshrc` before other completion setup. |
| fish | `~/.config/fish/completions/lw.fish` | fish loads it in a new shell. |

`lw completion print <shell>` prints the script instead. A Tab press never runs project code. It
reads the module manifests and `env.toml` as data. The surface names come from
`.lw/complete.json`, which `lw` writes each time it loads the project config. So `lw dev <Tab>`
lists the surfaces after the first `lw` command that loads the config.

## Reference {#reference}

- [CLI commands](../reference/cli.md): every command of `lw`, grouped by module.
- [Module harness](../reference/modules/harness.md): the `harness` section and its commands.
- [Module dev](../reference/modules/dev.md): `lw dev` and its subcommands.
