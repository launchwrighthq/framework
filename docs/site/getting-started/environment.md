---
title: Environment
sources:
  - modules/env/README.md
  - modules/env/ts/src/config.mts
  - modules/env/ts/src/tokens.mts
  - modules/env/ts/src/provider.mts
  - modules/env/ts/src/commands/env.command.mts
  - modules/env/ts/src/services/registry.mts
  - modules/env/ts/src/services/template.mts
  - modules/env/ts/src/services/layout.mts
  - modules/env/ts/src/services/slice.mts
  - modules/env/ts/src/services/store-sync.mts
  - modules/env/ts/src/services/ci-template.mts
  - modules/env/ts/src/services/run-keys.mts
  - modules/deploy/env.toml
  - modules/env/py/src/launchwright/env/services/registry.py
  - modules/env/py/src/launchwright/env/services/overlay.py
  - modules/env/py/src/launchwright/env/services/loader.py
  - modules/db/env.toml
  - modules/queue/env.toml
  - modules/cache/env.toml
  - modules/tunnel/env.toml
  - modules/http/module.toml
  - cli/src/scaffold.mts
  - contracts/env.schema.json
synced:
  commit: 51aab2e1f
  hash: sha256:579aae27c332caff0acdeab10993f6332da23b6c0badea77cb1b1c9df26ae6e1
---

# Environment

- [Introduction](#introduction)
- [Declaring Keys](#declaring-keys)
  - [Key Fields](#key-fields)
  - [Examples and Launcher Keys](#examples-and-launcher-keys)
  - [Removing Unused Keys](#removing-unused-keys)
  - [Key Families](#key-families)
  - [Key Scope](#key-scope)
  - [Values per Environment](#values-per-environment)
- [The Env Files](#the-env-files)
  - [The Template](#the-template)
  - [The Operator Template](#the-operator-template)
  - [The Layout Rules](#the-layout-rules)
  - [Misplaced Env Files](#misplaced-env-files)
- [Reading and Setting Values](#reading-and-setting-values)
- [Env Slices per App](#env-slices)
- [The Secret Store](#the-secret-store)
- [Using the Values in Code](#using-the-values-in-code)
- [Reference](#reference)

## Introduction {#introduction}

The `env` module manages the environment variables of a project. `env.toml` declares each key:
its type, whether it is a secret, and which apps get it. The env files, such as `.env.local`,
hold the values and stay out of git. `lw env` reads and writes the env files and never prints a
value unless you ask for one key. This page trims the env keys of the `podcasts` project, adds a
key of the product, and sets the local values.

## Declaring Keys {#declaring-keys}

Each module declares the keys that it reads in its own `env.toml`. `lw new` and `lw add` merge
these keys and the key families into the project `env.toml`. The `db` module declares `DATABASE_URL`:

```toml
[keys.DATABASE_URL]
type = "url"
secret = true
required = true
block = "Database"
apps = [ "api", "ai" ]
summary = "Postgres connection URL of the pg driver (db.url)"
```

Add the keys of the product to the same file. The `podcasts` API calls a podcast directory with
an API key:

```toml
[keys.PODCAST_INDEX_KEY]
type = "string"
secret = true
required = true
block = "Podcast index"
apps = ["api"]
summary = "API key of the podcast directory"
```

`lw env` loads the files of the config key `env.files`, by default only the project `env.toml`.
When it loads several files, the later file wins for each field. So a project file can change
one field of a module key, such as `required`, and keep the other fields.

An app can declare the keys that only it reads in a file of its own. `lw add app status --template
status` writes `apps/status/env.toml` and sets `env.files` to
`['apps/status/env.toml', 'env.toml']`, so the project file stays last. The values of those keys
stay in the env files of the project root, as every other value. An env file under `apps/` fails
the check of [Misplaced Env Files](#misplaced-env-files). `lw env template` with no file and
`lw env check` read every file of `env.files` that exists, so `.env.example` also lists the keys of
an app file. `lw add app --template` writes `.env.example` again from those files.

### Key Fields {#key-fields}

After the merge, every key must have `type`, `secret`, `summary` and `block`.

| Field | What it does |
|---|---|
| `type` | `string`, `int`, `bool`, `url`, `enum`, `json`, `float`, `decimal` or `path`. A `url` has a scheme and `://`. A `bool` is `true` or `false`. A `float` is a decimal number with an optional exponent, such as `-1.5e3`. A `decimal` has no exponent, such as `10.25`, and the TS side keeps its text. A `path` is any text. |
| `secret` | `true` for a credential. A secret is blank in a template, and no command prints it. |
| `required` | `true` when the app cannot boot without a value. The default is `false`. |
| `default` | The value when the env file has none. It must match the type. |
| `example` | A value that the templates show when the key has no `default`. It must match the type. Nothing reads it as a value. See [Examples and Launcher Keys](#examples-and-launcher-keys). |
| `enum` | The allowed values of an `enum` key. |
| `apps` | The apps, or the processes as `<app>.<process>`, that get the key in their slice beside the apps of its modules. |
| `summary` | One line. The template writes it as the comment above the key line. |
| `block` | The header of the block in the template: one to three words, no trailing colon. |
| `scope` | `app` (the default), `operator`, `both` or `tool`: who reads the key. See [Key Scope](#key-scope). |
| `launcher` | `true` when a launcher sets the key. No template and no env file holds it. The default is `false`. The registry refuses `launcher` with `required = true`. |
| `environments` | The environments that hold the key, such as `["production"]`. The default is every environment. See [Values per Environment](#values-per-environment). |

A problem names the file, the key and the field, never the value. Each `lw env` command that
loads the registry, and the boot of the `env` provider, report every problem at once.

`LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` and `LW_BUILT_AT` are build keys (`BUILD_KEYS`). The CI run
sets them, so no env file holds them, and a declaration of one is a registry problem. See
[Versioning and Releases](../operations/versioning.md#reading-the-stamp).

### Examples and Launcher Keys {#examples-and-launcher-keys}

A `default` is a real value: the Python loader and the release env of `lw deploy` fall back to it.
To help the reader fill a file without such a fallback, give the key an `example`:

```toml
[keys.PODCAST_INDEX_URL]
type = "url"
secret = false
required = true
block = "Podcast index"
apps = ["api"]
summary = "Base URL of the podcast directory"
example = "https://api.podcastindex.example/v1"
```

`.env.example` and `.env.staging.example` show the example as the value of the key. A key with
both fields shows its `default`, and a secret key stays blank. The loader, `lw dev` and the release
env never read `example`. So `PODCAST_INDEX_URL` stays unset until an env file sets it, and the
release env refuses the release with `deploy.env.missing`.

Some keys come from the program that starts a process, such as a worker index that a process
manager exports. Mark such a key `launcher = true`. Every template leaves it out, and a plain env
file that holds it fails layout rule L4, because the master does not hold it. A module `env.toml`
and a key family take both fields.

### Removing Unused Keys {#removing-unused-keys}

A module declares the keys of all its drivers. After `lw new`, the `podcasts` registry holds 9
keys, and most of them belong to drivers that the project does not use:

```bash
lw env keys
```

```text
DATABASE_URL url secret required apps=api,ai
REDIS_URL url secret optional apps=api,ai
RABBITMQ_URL url secret optional apps=api,ai
SQS_QUEUE_URL url plain optional apps=api
SQS_DEAD_LETTER_QUEUE_URL url plain optional apps=api
AWS_REGION string plain optional apps=api,status
AWS_ACCESS_KEY_ID string secret optional apps=api,status
AWS_SECRET_ACCESS_KEY string secret optional apps=api,status
NGROK_AUTHTOKEN string secret optional apps=
```

The `podcasts` project runs jobs on Postgres and uses Redis for the cache in production. So delete
the `[keys.*]` tables of the RabbitMQ, SQS and AWS keys from `env.toml`. Keep `DATABASE_URL`, `REDIS_URL` and `NGROK_AUTHTOKEN`, and add
`PODCAST_INDEX_KEY`. Then write the template again:

```bash
lw env template > .env.example
```

The `.env.local` of [Installation](installation.md#setting-the-env-values) still holds the 9 old
keys, so it no longer follows the master. `lw env check` names each old key and exits 1. These
are the first lines:

```text
/home/you/podcasts/.env.local:7 L4 the header on line 7 is not in the master
/home/you/podcasts/.env.local:8 L4 key RABBITMQ_URL is not in the master
/home/you/podcasts/.env.local:10 L4 the header on line 10 is not in the master
```

`lw env set` refuses such a file too, because it holds keys that no `env.toml` declares. The
local file holds only one value, so create it again from the new master and set that value:

```bash
rm .env.local
lw env init .env.local
echo postgres://lw:lw@127.0.0.1:5432/podcasts | lw env set DATABASE_URL -
lw env check
lw env keys
```

```text
created .env.local from .env.example: 4 keys, empty
set DATABASE_URL in .env.local (replaced)
DATABASE_URL url secret required apps=api,ai
REDIS_URL url secret optional apps=api,ai
NGROK_AUTHTOKEN string secret optional apps=
PODCAST_INDEX_KEY string secret required apps=api
```

`lw env check` prints nothing when every env file follows the layout. `lw add` merges only the
keys of the modules that it adds, so the deleted keys stay deleted. A module that it adds can
declare one of them again, as `deploy` does with `AWS_REGION`.

### Key Families {#key-families}

A family declares every key whose name fills one `<PART>` placeholder. Use it for one key per
tenant or per region:

```toml
[families."BOT_TOKEN_<SLUG>"]
type = "string"
secret = true
block = "Bots"
summary = "Bot API token of one tenant"
members = ["NORTH"]
```

`members` lists the known parts, and each key of an `[environments.*]` table adds one. The
templates list each known member in the block of the family. `lw env set BOT_TOKEN_EAST` accepts
a member that no list names yet. Add the part to `members` before `lw env check`.

### Key Scope {#key-scope}

`scope` says who reads a key. An `app` key reaches the apps. An `operator` key is for the deploy
run and CI only, such as the SSH key of the servers. A `both` key reaches the two. A `tool` key is
for the commands of a workstation and CI only, such as the credentials of an asset store:

```toml
[keys.DEPLOY_SSH_KEY]
type = "string"
secret = true
scope = "operator"
block = "Deploy"
summary = "SSH private key of the compose-ssh target; lw deploy reads it, no app gets it"
```

| Scope | `.env.example` | `.env.local.example` | `.env.ci.example` | A release env |
|---|---|---|---|---|
| `app` | yes | yes | no | allowed |
| `operator` | no | no | yes | refused with `deploy.env.operator`, which names the key |
| `both` | yes | yes | yes | allowed |
| `tool` | yes | yes | yes | refused with `deploy.env.tool`, which names the key |

The `deploy` module gives `DEPLOY_SSH_KEY`, `DEPLOY_HOST_KEYS`, `GHCR_USER`, `GHCR_TOKEN`,
`GHCR_READ_TOKEN` and `TAILSCALE_AUTHKEY` scope `operator`. `DIGITALOCEAN_TOKEN` and the `AWS_*`
keys are `both`. `TFSTATE_SEAL_KEY`, the seal key of the Terraform state mirrors, is a `tool` key.
The `scope` of the project `env.toml` wins over the scope of a module file.

A `tool` key has three rules:

- The templates list it in `.env.example`, `.env.local.example` and `.env.ci.example`, and in no
  other environment template. So a developer sets it in `.env.local`, and CI in `.env.ci`.
- No env slice of an app or a process holds it, in TS and in Python. An `apps` list and a module
  of the app do not change that. A settings field that reads a required `tool` key fails with
  `env.settings.not_in_slice`.
- A deploy refuses it. A release env or an extra service that would hold a value of it fails with
  `deploy.env.tool`. A `host-env` step that lists it fails with `deploy.step.host-env.tool`, and
  `keys = "all"` leaves it out. Each error names the key and never a value.

### Values per Environment {#values-per-environment}

An `[environments.<env>]` table of `env.toml` holds the values of plain keys that are the same
for each developer:

```toml
[environments.staging]
AWS_REGION = "eu-central-1"
```

`lw env template --env <env>` writes these values into the template of the environment, and a
deploy puts them into the release env. Every key of `podcasts` is a secret, so its `env.toml` has
no such table.

> [!WARNING]
> `env.toml` is in git. A credential goes into an env file and the secret store, never into an
> `[environments.*]` table.

Some keys belong to some environments only, such as the live key of a payment provider. Give
such a key an `environments` list:

```toml
[keys.STRIPE_LIVE_KEY]
type = "string"
secret = true
required = true
block = "Payments"
summary = "Live API key of the payment provider"
environments = ["production"]
```

The list holds one environment name or more. A key with no list belongs to every environment, and
a family member takes the list of its family. For an environment that the list leaves out:

- `lw env template --env <env>` leaves the key out of `.env.<env>.example`.
- A deploy of that environment neither requires the key nor carries its value, also when the
  store holds one. See [The Release Env](deployment.md#the-release-env).
- A Python app that loads its settings in that environment does not require the key and gives it
  no default.
- A value of the key in `[environments.<env>]` fails the registry with `env.registry.invalid`.
  The message names the file, the environment and the key, never the value.

The master `.env.example` and `.env.ci.example` still list every key. In code,
`keyInEnvironment(key, env)` (TS) and `key_in_environment(key, environment)` (Python) tell whether
an environment holds a key.

## The Env Files {#the-env-files}

The env file of an environment is `.env.<env>` in the project root: `.env.local`,
`.env.staging`, `.env.production`. Git ignores every `.env*` file except the examples. `lw env`
picks the file of `local` by default:

| Option | Picks |
|---|---|
| none | `.env.local` |
| `--env NAME` after the subcommand, or `lw --env NAME env ...` | `.env.NAME` |
| `--file .env.NAME` | That file. It must be a `.env` or `.env.NAME` file inside the project root. |

`lw env` refuses a `*.example` file and a symbolic link as an env file. It writes each env file
with mode 0600.

### The Template {#the-template}

`.env.example` is the master template. `lw new` and `lw add` write it from `env.toml`. After the
trim above, the `podcasts` template is:

```dotenv
# Generated by `lw env template` from the env.toml files. Edit those files, never this one.
#
# Every other env file uses these headers, in this order, with header and key lines only.

# Database
# Postgres connection URL of the pg driver (db.url)
DATABASE_URL=

# Redis
# Redis URL of the redis and bullmq drivers, for example redis://127.0.0.1:6379
REDIS_URL=

# Tunnel
# ngrok authtoken of the ngrok tunnel driver; lw dev reads it, no app gets it
NGROK_AUTHTOKEN=

# Podcast index
# API key of the podcast directory
PODCAST_INDEX_KEY=
```

Edit `env.toml`, never the template. `lw env template` prints the master, with every secret
blank, and `lw env template --write` writes it to `.env.example`. `lw env template --env staging
--write` writes `.env.staging.example`. That file holds every key that `staging` holds, in the
layout of the master. A key whose [`environments` list](#values-per-environment) leaves out
`staging` is not in it. A secret stays blank, and every other key gets its `[environments.staging]` value, else its default,
else its example.

`lw env check` compares `.env.example` with the template of the `env.toml` files, line by line. The first
line that differs is the finding `env.master.drift`. It names a key, never a value:

```text
/srv/podcasts/.env.example:12 env.master.drift the value of REDIS_URL differs from lw env template; run lw env template --write
```

The master leaves out every `operator` key, so no app env file asks for one. No template holds a
`launcher` key.

### The Operator Template {#the-operator-template}

`.env.ci` holds the keys of `lw deploy run`: the `operator` and `both` keys. It also holds the
`tool` keys of the commands that CI runs. Git ignores it. Its
template is `.env.ci.example`. `lw env template --write` writes it beside the master when a key has
scope `operator`, `both` or `tool`, or when the file exists. `lw env template --ci --write` writes only that
file. As in the master, the summary of each key is the comment line above its key line:

```dotenv
# Deploy
# SSH private key of the compose-ssh target; lw deploy reads it, no app gets it
DEPLOY_SSH_KEY=
```

A key with an empty summary gets no comment line. `.env.ci.example` is the example of the
`.env.ci` pair, so the layout check accepts one comment line directly above a key line there.
`.env.ci` itself is a plain file: header and key lines only, and a comment line fails L3.

A key can differ per deploy environment. `lw deploy run staging` reads `<KEY>_STAGING` before
`<KEY>`, for example `DATABASE_URL_STAGING`. The environment name is upper case, with each `-` as
`_`. Such a key belongs to no `env.toml`. `lw env check` accepts it in `.env.ci.example` when the
base key is declared and the environment is in `deploy/environments.toml`.

`lw env check` reports the first line of `.env.ci.example` that differs from the template as
`env.ci.drift`. A hand-written `.env.ci.example` keeps its extra key lines, each with the comment
line directly above it, and the check lists each one as `env.ci.extra`. An extra line alone does
not fail the check. A `.env.ci.example` that an older version wrote has no summary lines, so it
reports `env.ci.drift` until you run `lw env template --write`.
[Deployment](deployment.md#operator-keys) fills `.env.ci` for the `podcasts` deploy.

### The Layout Rules {#the-layout-rules}

Every env file follows the layout of the master. `lw env check` checks each `.env*` file of a
folder and prints one line per finding, `path:line Ln message`:

| Rule | The file must |
|---|---|
| L1 | Open each block with one `# Title` header of one to three words, with no rule characters and no colon. |
| L2 | Have one empty line between two blocks and nowhere else, and end in one newline. |
| L3 | Hold only header, comment and key lines. A plain file holds header and key lines only. The example of a pair, such as `.env.ci.example`, may also hold key comments. |
| L4 | Use the headers and keys of the master, in its order, and add none. This rule applies to a plain file. |
| L5 | Open with a generated `#` block and one empty line. This rule applies to the master. |
| L6 | Put a key comment directly above its key line. |
| L7 | Carry no comment on a key line. |

`lw env layout --fix` reorders each env file to the order of its master.

### Misplaced Env Files {#misplaced-env-files}

An env file in a subfolder escapes the layout check, and a tracked one can put a credential into
git. So `lw env check` also asks git for the file names of the project, with
`git ls-files --cached --others --exclude-standard`. It fails each env file in a folder that is
none of its DIR arguments. The default DIR is the current directory. An env file is a file whose
name starts with `.env`, an example and `.envrc` included.

| File outside the DIRs | Result |
|---|---|
| Tracked by git | Fails, also when `.gitignore` names it. |
| Untracked and not ignored | Fails. |
| Ignored by git | Passes. |

```text
apps/api/.env.local env.file.misplaced the file is outside the folders that lw env check covers (.); move it into one of them, delete it, or name its folder in lw env check DIR
```

Move the file into a covered folder, delete it, or name its folder in `lw env check DIR`. The
check reads file names only, never the text of a file. Outside a git repository, it prints one
note and does not fail. Without git on `PATH`, it fails with `env.git.missing`. Another git
failure gives `env.git.list`.

## Reading and Setting Values {#reading-and-setting-values}

[Removing Unused Keys](#removing-unused-keys) created `.env.local` again and set
`DATABASE_URL`. Set the new product key the same way. `lw env set` with `-` reads the value from
standard input, so the value stays out of the shell history:

```bash
lw env set PODCAST_INDEX_KEY -
```

Type the value, then press Ctrl-D. `lw env set` checks the key, its type and the file against
`env.toml`. It writes the key into its block of the master, and refuses a file that holds a key
that no `env.toml` declares:

```text
set PODCAST_INDEX_KEY in .env.local (replaced)
```

`lw env get` tells whether a key is set, without the value. `lw env status` compares each env file
with the master:

```bash
lw env get PODCAST_INDEX_KEY
lw env status
```

```text
PODCAST_INDEX_KEY in .env.local: set, 32 chars, sha256:8ad60f79
.env.example: 4 keys (the master)
.env.local: 4 keys, 2 empty, 0 missing against the master, 0 not in the master
  empty: REDIS_URL NGROK_AUTHTOKEN
```

| Command | What it does |
|---|---|
| `lw env get KEY --reveal` | Prints the value itself. Use it only for a value that you must see. |
| `lw env keys FILE` | Prints the keys of an env file. |
| `lw env where KEY` | Each env file that sets KEY, the `env.toml` that declares it, and each workflow or infra line that names it. |
| `lw env diff A B` | Keys only in A, only in B, and keys whose values differ, with a digest each. Exit 1 on a difference. |
| `lw env copy KEY FROM TO [--as NEW]`, `lw env move KEY FROM TO` | Copy or move one key between env files. |
| `lw env rename OLD NEW [FILE ...]` | Renames a key in each env file and in `.env.example`. |
| `lw env unset KEY FILE` | Removes a key. |
| `lw env merge FROM TO` | Adds the keys of FROM that TO lacks. |

The file subcommands run the env engine of the agent harness, so they need `python3` 3.11 or
newer. In a project without the `harness` module, they ask you to run `lw harness sync`. An engine
run that takes longer than `env.engineTimeoutMs` (default 60000, 60 seconds) stops with
`env.engine.timeout`. A wrong command line prints
the usage and exits 2. A refused request, such as a missing env file, exits 1.

## Env Slices per App {#env-slices}

Each app gets only the keys that list it in `apps`, and the keys with no `apps` field. A key of
[scope](#key-scope) `tool` reaches no app. In `podcasts`, the API gets `DATABASE_URL`, `REDIS_URL` and `PODCAST_INDEX_KEY`. The AI app gets
`DATABASE_URL` and `REDIS_URL`. `--app` filters the registry by app. `--app ai.worker` lists the
keys whose `apps` names `ai` or `ai.worker`, as the Python loader slices that process:

```bash
lw env keys --app ai
```

```text
DATABASE_URL url secret required apps=api,ai
REDIS_URL url secret optional apps=api,ai
```

`lw env slice APP` prints the names of the keys that the app gets. `--out .env.NAME` writes the
slice, with the values of the environment, to that file:

```bash
lw env slice api
```

```text
DATABASE_URL
REDIS_URL
PODCAST_INDEX_KEY
```

The `api` surface of `lw dev` has `envSlice: 'api'`, so the API gets these three keys and no other
key of the env file.

A process of an app of the `apps` section gets a narrower slice. A key reaches the process when a
module of the process declares the key, or when the `apps` list of the key names the app or
`<app>.<process>`. The modules of a process are its `apps.<app>.processes.<p>.modules` list, else
the modules of its app. Every other key is absent, a key with no `apps` list that no module of the
process declares too. So list each product key under the apps that need it.

`LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` and `LW_BUILT_AT` are build keys. CI sets them, and the
loader turns them into the config section `stamp`. An `env.toml` that declares one fails the
registry check.

## The Secret Store {#the-secret-store}

A secret store keeps the secrets of a deployed environment, so no team member keeps them only on
a laptop. The store is a driver of the `secrets` module. `lw add deploy` adds that module to
`podcasts` in [Deployment](deployment.md#the-release-env). In another project, run
`lw add secrets`.

Move the secrets of an env file to the store and back:

```bash
lw env push --env production --dry-run
lw env push --env production
lw env diff --env production
lw env pull --env production
```

| Command | What it does |
|---|---|
| `lw env push` | Sends the secret keys of the env file to the store. It skips a key whose stored value is equal. `--dry-run` sends nothing. |
| `lw env pull` | Writes the secret keys of the store into the env file, and keeps the other keys of the file. |
| `lw env diff` | Prints `KEY: only in the file`, `KEY: only in the store` or `KEY: differs` for each secret key. Exit 1 on a difference. |

`--all` takes every declared key, not only the secrets. `--store NAME` picks a driver of the
`secrets` module by name, and the default is `secrets.default`. A store without the capability
`write` refuses `push` with `env.store.readonly`.

`push` and `pull` write `.env.<env>.pushed-secrets`, the sha256 of the file bytes. The `env-drift`
hook of the agent harness compares it with the live file. At session start, it names each env
file that holds edits that the store has not received. `lw env check` does not read this file.

## Using the Values in Code {#using-the-values-in-code}

A module never reads `process.env`. The config file reads it and passes each value to its key, as
[Configuration](configuration.md#reading-env-values) shows:

```ts
db: { url: process.env['DATABASE_URL'] },
```

The `env` provider loads the registry at boot and binds it to the token `ENV_REGISTRY`. An invalid
registry fails the boot with `BootError` code `env.registry`. Use the registry to slice a set of
values for one app:

::: code-group

```ts [TypeScript]
import { ENV_REGISTRY, sliceEnv } from '@launchwrighthq/env';

const registry = app.get(ENV_REGISTRY);
const aiValues = sliceEnv(registry, 'ai', values);
```

```python [Python]
from launchwright.env import load_env_registry, slice_env

registry = load_env_registry(["env.toml"])
ai_values = slice_env(registry, "ai", values)
```

:::

`appModuleKeys(root, app, find, process?)` gives the key names that the `env.toml` files of the
modules of an app declare, for the `moduleKeys` option of `sliceEnv`. With `process`, it reads the
modules of that process when the process lists them. `findModuleEnv(root, module, appDir)`
finds the `env.toml` of `@launchwrighthq/<module>` from the app folder up to the project root.
`lw dev`, `lw python` and `lw deploy` use both, so the three give one slice.

The config section `env` has two keys for the slice. `files` lists the `env.toml` files to merge, in
order, and the project file comes last. The default is `['env.toml']`. `selector` names the
variable that holds the environment name. The default is `LW_ENV`. A project that already uses
another name sets it once:

```ts
env: { selector: 'APP_ENV' },
```

Three more keys go to the agent harness. `lw harness sync` writes them to the `[env]` section of
`.agents/harness.toml`. `publicKeys` lists the key name patterns that hold no secret. `store` names
the secret store of `lw env push` and `lw env pull`, and `stores` lists several named stores. A
store has a `kind` and the keys of that kind. The kind `command` runs two commands of your project:

```ts
env: {
  store: {
    kind: 'command',
    push: ['node', 'scripts/env-store.mjs', 'push', '{env}'],
    pull: ['node', 'scripts/env-store.mjs', 'pull', '{env}'],
  },
},
```

The push command gets the values as one JSON object on standard input. The pull command prints one
JSON object of keys and values, and exit code 3 means that the store holds nothing.

`lw` takes the environment from `lw --env <name>`, then the selector variable, then `LW_ENV`, then
`local`. `lw dev` gives each surface `LW_ENV` and the selector variable, both with the name of the
run. The Python loader reads the same variable. `envSelector(config)` returns the name for TS code,
and it throws `env.config.invalid` for a name that is not UPPER_SNAKE_CASE.

A Python process loads its settings with `load_settings`. It takes `<app>` or `<app>.<process>` of
`contracts/apps.json`, reads the env files of the environment, and keeps the slice of that
process. `lw apps contract` writes `contracts/apps.json` from the `apps` section of the config, in
every project, with or without the `api` module. `lw apps contract --check` exits 1 and names the
first difference, and `lw check` reports `apps.contract.stale` until you run it:

```python
from launchwright.env import EnvRef, load_settings

loaded = load_settings(
    "ai.worker",
    sections={"db": {"url": EnvRef("DATABASE_URL")}, "cache": {"drivers": {"redis": {"url": EnvRef("REDIS_URL")}}}},
)
container = make_container(providers, loaded.settings, env_file=loaded.env_file)
```

Without `sections`, `load_settings` reads the key `sections` of `contracts/apps.json`. With a
Python app and an `env.toml`, `lw apps contract` writes there the sections `kernel`, `env` and
each module of a Python app. A value that reads one declared env key whole becomes
`{ "$env": "<KEY>" }`, which Python reads as `EnvRef("<KEY>")`. The command reads a key that no
`env.toml` declares as unset, so the file never holds a value of the process environment. For
each such key that the config reads and the shell sets, the command prints one line that names
the key. Declare each key that Python needs. The command leaves out a value that holds a key
inside other text, and prints one `sections.<path>` line for it.

When the config has the key `environments`
([Sections per Environment](configuration.md#sections-per-environment)), the command also writes
the key `environments` of the file. It holds the same Python sections of each overlay, with the same
`$env` rule, and a left-out value prints one `environments.<env>.<path>` line. `load_settings`
merges the overlay of its environment over the sections before it fills them, key by key into each
object. A list or any other value replaces the value below it. With `APP_ENV=production`, a process
gets `observe.logs.drivers.victorialogs.url` from `VICTORIALOGS_URL` of `.env.production`.

A caller that passes `sections=` gets no overlay of the file. It passes `environments=` too, such
as `{"production": {"observe": {...}}}`, to get one. `lw apps contract --check` compares the
overlays as well.

The environment is the value of the selector variable, else `local`. The values come from
`env.toml`, then `.env.<env>`, then the process environment, and a later source wins. A required
key with no value raises `env.settings.missing`. An `EnvRef` to a key that is not `required` and
whose value is empty (`KEY=` in the env file) leaves the field out, so the section default applies
and the setting never gets the empty string. Mark the key `required` to fail on an empty value.
An `EnvRef` to a key outside the slice reads as
no value when an `env.toml` declares the key and it is not `required`: the field is left out and
the section default applies. An `EnvRef` to a required key or to an undeclared key outside the
slice raises `env.settings.not_in_slice`. Neither error shows a value.

A container image holds no env file. Set `LW_ENV_FILE=none` in the container, and the loader reads
no `.env.<env>` and raises no `env.file.missing`. The values then come from `env.toml` and the
process environment. Only the exact value `none` skips the file. Each other value changes nothing in the loader.

An optional secret thus reaches only the processes that use it. For example, declare
`LW_HTTP_FORWARD_KEY` without `required` and with `apps = ["api", "admin"]`. A worker of another
app then loads its `http` section with no forward key, and only a verify of a forwarded actor
raises `http.forward.key`.

The loader refuses four setups that would start a process on the wrong values:

| Error code | Cause | Fix |
|---|---|---|
| `env.apps.missing` | `contracts/apps.json` does not exist. | Run `lw apps contract`. |
| `env.file.missing` | The environment is not `local`, and its `.env.<env>` does not exist. The message names the path. | Add the env file, or run the process in another environment. A container that gets its values from its runtime environment sets `LW_ENV_FILE=none`. |
| `env.module.missing` | The app lists a module whose Python package `launchwright.<module>` is not installed. | Add `launchwright-<module>` to the dependencies of the app, or remove the module from `apps.<app>.modules`. |
| `env.product.sources` | The `product` model is a pydantic-settings `BaseSettings` that reads more than its init values, such as the process environment. | Return `(init_settings,)` from `settings_customise_sources`, or subclass pydantic `BaseModel`. |

The registry type of a key checks the text of its value. The field type of the `product` model
converts it, for example `float`, `decimal.Decimal` or `pathlib.Path`.

## Reference {#reference}

- [Module env](../reference/modules/env.md): the config key and every `lw env` command.
- [Module secrets](../reference/modules/secrets.md): the secret store drivers.
- [Driver kind secrets store](../reference/drivers/secrets-store.md): the contract of a secret store.
