# env

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `env` module reads the `env.toml` files of a project and its modules. It writes the master
env template, checks env files against the layout rules L1 to L7, and gives each app only its own
keys. Its file subcommands run the env engine of the agent harness. No function of this module
prints or logs a value, and no command prints one except `lw env get --reveal`.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/env` | `import { loadEnvRegistry } from '@launchwrighthq/env'` |
| Python | `launchwright-env` | `from launchwright.env import load_env_registry` |

## The env.toml format

`contracts/env.schema.json` fixes the format. Each module declares the keys that it reads. The
project `env.toml` overrides single fields and adds its own keys and the values per environment.

```toml
[keys.DATABASE_URL]
type = "url"            # string, int, bool, url, enum, json, float, decimal or path
secret = true           # blank in a template, never printed
required = true         # default false
block = "Database"      # the block header in the template: 1 to 3 words
apps = ["api", "ai"]    # apps or <app>.<process> that get the key beside the apps of its modules
summary = "Postgres connection URL"
scope = "both"          # app (default), operator, both or tool

[environments.local]
DATABASE_URL = "postgres://lw:lw@127.0.0.1:5432/app"
```

`scope` says who reads a key. An `app` key goes into `.env.example`. An `operator` key goes into
`.env.ci.example` only: the deploy run and CI read it, and a release env refuses it with
`deploy.env.operator`. A `both` key goes into the two templates. A `tool` key goes into
`.env.example`, `.env.local.example` and `.env.ci.example`: the commands of a workstation and CI
read it, no app slice holds it, and a deploy refuses it with `deploy.env.tool`.

Two more fields control what the templates show:

```toml
[keys.SUPPORT_EMAIL]
type = "string"
secret = false
block = "App"
summary = "Address that support mail comes from"
example = "support@example.test"   # shown in the templates, never a value

[keys.WORKER_INDEX]
type = "int"
secret = false
block = "Worker"
summary = "Index of this worker process"
launcher = true                    # a launcher sets it; no env file holds it
```

| Field | Type | Loader, `lw dev` and release env | Templates | Layout check |
|---|---|---|---|---|
| `example` | The type of the key. The registry checks it like `default`. | Never read. A key with only an example stays unset. The loader and the release env report a required one as missing. | Shown when the key has no `default`. A key with both shows the `default`. A secret key stays blank. | No change. |
| `launcher` | Boolean, default false. The registry refuses it with `required = true`. | No change. | Left out of `.env.example`, `.env.<env>.example` and `.env.ci.example`. | A plain env file that holds the key fails L4, because the master does not hold it. |

Use `example` for a value that helps the reader fill the file. Use `default` only for a value that
production may run with: the loader, `lw dev` and the release env fall back to `default`. Use
`launcher` for a key that a process launcher exports, such as a worker index. A module env.toml
and a family take both fields, and a family member gets them from its family.

`environments` limits a key to some environments:

```toml
[keys.STRIPE_LIVE_KEY]
type = "string"
secret = true
required = true
block = "Payments"
summary = "Live API key of the payment provider"
environments = ["production"]   # absent: every environment
```

The list holds one name or more, each of `[a-z][a-z0-9_-]*`. A key with no list belongs to every
environment. A family takes the field too, and each member gets the list of its family.

| Where | A key whose list leaves out environment E |
|---|---|
| `.env.E.example` (`lw env template --env E`) | Left out. |
| `.env.example` and `.env.ci.example` | Listed, as every key. |
| `[environments.E]` of an env.toml | A value of the key there is a registry problem (`env.registry.invalid`): `<path>: environment 'E': key <KEY>: its 'environments' list leaves out this environment`. The message holds no value. |
| The release env of `deploy` for E | Left out: not required and no value, also when the store holds one. |

`keyInEnvironment(key, env)` (TS) and `key_in_environment(key, environment)` (Python) give the
answer: true when the list names the environment or the key has no list.

A key family declares every key whose name fills one `<PART>` placeholder, for example one bot
token per tenant:

```toml
[families."BOT_TOKEN_<SLUG>"]
type = "string"
secret = true
block = "Bots"
summary = "Bot API token of one tenant"
members = ["NORTH"]     # optional: the known parts

[environments.local]
BOT_TOKEN_SOUTH = ""    # a member of the family, so it is declared
```

A family takes the fields of a key and `members`. The known members are the `members` parts and
the family keys of each `[environments.*]` table. The registry lists each known member as a key
(`family` names the family) after the last key of the family's block, sorted by name, so the
templates and the layout check see it. `declaredKey(reg, name)` also accepts a member that no
file lists yet, so `lw env set BOT_TOKEN_EAST` works; add the part to `members` before
`lw env check`, since the master template lists only the known members. `sliceEnv` and
`slice_env` keep such a member for the apps of its family, after the registry keys, sorted by
name, so the app and the release env get it.

The loader merges the files in order: module files first, the project file last. A later file wins
for each field and each value. After the merge, every key must have `type`, `secret`, `summary` and
`block`. A default, an example and an environment value must match the type. An empty value matches every
type. A problem names the file, the key and the field, never the value.

| Type | Accepts | Field type of a product model |
|---|---|---|
| `string` | Any text. | `str` |
| `int` | An integer, with an optional `-`. | `int` |
| `bool` | `true` or `false`. | `bool` |
| `url` | A scheme, `://` and no space. | `str` |
| `enum` | One entry of the `enum` list. | `str` or a `Literal` |
| `json` | One JSON document. | a model or `dict` |
| `float` | A decimal number with an optional exponent, such as `-1.5e3`. Not `inf` or `nan`. | `float` |
| `decimal` | A decimal number with no exponent, such as `10.25`. The TS side keeps the text. | `decimal.Decimal` |
| `path` | Any text. A relative path stays relative to the working folder. | `pathlib.Path` |

The registry checks the text of each value. The fields of the product model convert it.

`LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` and `LW_BUILT_AT` are build keys (`BUILD_KEYS`, from
`STAMP_VARS` of the kernel). CI sets them, and the project loader turns them into config section
`stamp`. An env.toml that declares one is a problem, so no template, env file or env check asks
for them.

## Operator keys and `.env.ci`

`scope` takes `app` (the default), `operator`, `both` or `tool`. A family takes `scope` too, and
its members get it. The project env.toml wins over a module file for the scope of a key, as for
every field. A value outside the four fails the registry, in TS and in Python.

| Scope | `.env.example` | `.env.local.example` | `.env.ci.example` | A release env of `deploy` |
|---|---|---|---|---|
| `app` | yes | yes | no | allowed |
| `operator` | no | no | yes | refused with `deploy.env.operator`, which names the key |
| `both` | yes | yes | yes | allowed |
| `tool` | yes | yes | yes | refused with `deploy.env.tool`, which names the key |

A `tool` key is for the commands of a workstation and CI, such as the credentials of an asset
store. `renderEnvTemplate` lists it for the environment `local` only. `sliceEnv` (TS) and
`slice_env`, `slice_process` and `load_settings` (Python) leave it out of every app and process
slice, also when an `apps` list or a module of the app names it. The deploy module refuses it in
a release env and an extra service (`deploy.env.tool`) and in the `keys` list of a `host-env` step
(`deploy.step.host-env.tool`).

The deploy module gives `DEPLOY_SSH_KEY`, `DEPLOY_HOST_KEYS`, `GHCR_USER`, `GHCR_TOKEN`,
`GHCR_READ_TOKEN` and `TAILSCALE_AUTHKEY` scope `operator`. `DIGITALOCEAN_TOKEN` and the `AWS_*`
keys are `both`, because the autoscaler of the `api` app reads them too.

`.env.ci` holds the values of the operator keys for `lw deploy run`. `lw env template --write`
writes `.env.ci.example` beside `.env.example` when a key has scope `operator`, `both` or `tool`,
or when the file exists. It keeps the blocks and the order of the declarations, and writes the summary of
each key as a `# <summary>` line above the key line, as in the master. A key with an empty summary
gets no comment line. `.env.ci.example` is the example of the `.env.ci` pair, so the layout check
accepts one comment line directly above a key line there. The plain `.env.ci` holds header and key
lines only, and a comment line in it fails L3.

A hand-written `.env.ci.example` keeps each extra key line in its block, with the comment line
directly above it. `lw env check` reports the first line that differs from the template as
`env.ci.drift`, and each extra key as `env.ci.extra`. An older `.env.ci.example` without the
summary lines reports `env.ci.drift` until you run `lw env template --write`.

`lw deploy run` builds its key set with `runKeySet`. The env file comes first (`.env.ci`, or the
file of `--env-file`), then `LW_CI_SECRETS`, the JSON object that a CI job passes, then the shell.
A later source wins. Then each `<KEY>_<ENVIRONMENT>` of the run's environment replaces `<KEY>`. The
environment part is the environment name in upper case, with each `-` as `_`, so
`DATABASE_URL_STAGING` replaces `DATABASE_URL` for `staging` and for no other environment.

`lw env check` accepts a key `<KEY>_<ENVIRONMENT>` in `.env.ci.example` when `<KEY>` is declared
and the environment is in `deploy/environments.toml`. `lw env push --env ci` sends every key of
`.env.ci`, plain keys and `<KEY>_<ENVIRONMENT>` keys included, because CI reads each key as its own
secret. For another environment, `lw env push` sends the declared secret keys, and `--all` adds the
plain keys.

## API

| TS | Python | What it does |
|---|---|---|
| `loadEnvRegistry(paths)` | `load_env_registry(paths)` | Merges the files. Throws `EnvRegistryError` (`.problems`) with every problem. It is a `LaunchwrightError` with code `env.registry.invalid`. |
| `renderTemplate(reg, { secretsBlank })` | | Writes the master `.env.example`: a generated top block, one block per `block`, the summary above each key. A key shows its `default`, else its `example`. It leaves out a key of scope `operator` and a `launcher` key, and lists a key of scope `tool`. |
| `renderCiTemplate(reg, extra)`, `ciTemplateText(reg, existing)` | | Writes `.env.ci.example`: the `operator` and `both` keys, the summary above each key, without a `launcher` key. `ciTemplateText` keeps the extra key lines of an existing file, each with the comment line directly above it, except the line of a `launcher` key. |
| `appOperatorKeys(root, app, find, scope?)` | | The key and family names that the module env.toml files of an app give scope `operator`, or `scope` (`tool`). The deploy module refuses them in a release env. |
| `scopeOf(key)`, `operatorKey(key)` | | The scope of a key, `app` when it sets none, and whether `.env.ci.example` lists it: scope `operator`, `both` or `tool`. |
| `runKeySet({ file, shell, environment })` | | The key set of a deploy run: `values`, the `sources` of each key, `shellReplaced`, `environmentReplaced` and `operatorKeys`, the keys whose values a run masks. It never prints a value. |
| `parseCiSecrets(text)`, `CI_SECRETS_KEY`, `environmentSuffix(environment)` | | The values of `LW_CI_SECRETS`, which throws `env.ci-secrets.invalid` with no cause, and the suffix of the keys of an environment. |
| `isEnvironmentKey(reg, name, environments)`, `deployEnvironments(root)` | | Whether `name` is `<KEY>_<ENVIRONMENT>` of a declared key, and the environment names of `deploy/environments.toml` (none for a missing file). |
| `checkLayout(text, master?, { plain, pairExample, public })` | | Checks one file against L1 to L7. With `master`, the text is a plain file and L4 applies. `pairExample: true` checks the example of a pair, such as `.env.ci.example`: one comment line directly above a key line passes, and a comment line anywhere else fails L6. |
| `keyInEnvironment(key, env)` | `key_in_environment(key, environment)` | True when the `environments` list of the key names the environment, or the key has no list. |
| `checkDir(dir)`, `runLayoutCheck(dirs, io)` | | Checks every `.env*` file in a directory against the layout rules L1 to L7. |
| `sliceEnv(reg, app, values, { process, moduleKeys })` | `slice_env(reg, app, values)` | Returns only the values of the app's keys, in registry order. With `process` or `moduleKeys` (the result of `moduleKeys(registries)`), it is the slice of one process: a key with no `apps` list that no module of the app declares is absent. Without both, such a key reaches every app. |
| `readValue(file, key)` | | Reads one value from an env file. It writes nothing to stdout or a log. A read error throws `EnvFileError`, a `LaunchwrightError` with code `env.file.read`. |
| `parseEnvText(text)`, `renderEnvFile(reg, values)` | | Reads the `KEY=value` lines of an env file. Writes a plain env file in the layout of the master. |
| `pushValues`, `pullValues`, `diffValues` | | Move values between an env file and an `EnvSecretStore`. They return key names, never a value. |
| `declaredKey(reg, name)` | `declared_key(reg, name)` | The key or the family member `name`, or undefined. |
| `findModuleEnv(root, module, appDir)`, `findModuleFile(root, module, appDir, name)` | | The `env.toml` (or the file `name`) of the package `@launchwrighthq/<module>` that Node finds from `appDir` up to `root`. A release package carries it, and a framework checkout has it beside the `ts/` folder. Null when no folder holds the package or the package has no such file. A read error other than a missing file throws `env.module.read`. |
| `appModuleKeys(root, app, find, process?)` | | The key and family names that the env.toml files of `app.modules` declare, for `sliceEnv(..., { moduleKeys })`. With `process`, the modules of that process when it lists them (`apps.<app>.processes.<p>.modules`). `find` is a `ModuleEnvFinder`, such as `findModuleEnv` with the project root. `lw dev`, `lw python` and `lw deploy` use it, so they give one slice. |
| `BUILD_KEYS` | `BUILD_KEYS` | The four stamp variables that no env.toml may declare. |
| `renderEnvTemplate(reg, env)` | | The template of one environment (`.env.<env>.example`), without a `launcher` key. |
| `envSelector(config)` | | The variable that names the environment: `env.selector` of a project config or its sections, over `modules.env.selector`, default `LW_ENV`. A name that is not UPPER_SNAKE_CASE throws `env.config.invalid`. `lw` and `lw dev` use it. |
| `diffFiles(a, b)`, `statusTable(reg, files)`, `projectEnvFiles(dir)` | | The questions of `lw env diff`, `status` and `where`. They return key names and states, never a value. |
| | `load_settings(app_or_process, *, sections, environments, product, root, environ, module_files)` | The settings of one process. See "Settings loader (Python)". |
| | `contract_sections(root)` | The module sections of `contracts/apps.json` (key `sections`), with each `{"$env": KEY}` as `EnvRef(KEY)`. |
| | `contract_environments(root)` | The partial sections of each environment of `contracts/apps.json` (key `environments`), with each `{"$env": KEY}` as `EnvRef(KEY)`. A value that is not an object of section objects raises `env.apps.invalid`. |
| | `slice_process(reg, target, values, owned)` | The values of one process: its app's modules and its `apps` lists. |
| | `parse_env_text(text)`, `read_env_file(path, *, required=False)` | The `KEY=value` lines of an env file, with the rules of `parseEnvText`. A missing file gives no values, or raises `env.file.missing` when `required` is true. |

The layout check gives the same findings, with the same messages, as the reference script
`fixtures/env-layout/check_env_layout.py`. `fixtures/layout/cases.json` holds the cases and the
output of the reference script.
`ts/tests/integration/services/layout.test.mts` runs it and compares the output.

## Settings loader (Python)

`load_settings(app_or_process)` gives a Python process its settings.
`app_or_process` is `<app>` or `<app>.<process>` of `contracts/apps.json`, which
`lw apps contract` writes (and `lw contract` of module `api`). A bare app name uses the process
named after the app. Without the file, the loader raises `env.apps.missing`.

```python
from launchwright.env import EnvRef, load_settings

loaded = load_settings(
    "reports.worker",
    sections={
        "env": {"selector": "APP_ENV"},
        "db": {"url": EnvRef("DATABASE_URL")},
        "queue": {"default": "rabbitmq", "drivers": {"rabbitmq": {"url": EnvRef("RABBITMQ_URL")}}},
    },
    product=ProductSettings,
)
container = make_container(providers, loaded.settings, env_file=loaded.env_file)
```

Without `sections`, the loader reads key `sections` of `contracts/apps.json`. A value
`{"$env": "KEY"}` there is `EnvRef("KEY")`. A file without the key gives no sections.
`appsContract(apps, sections)` of the kernel writes the key.

The loader then merges the overlay of its environment over the sections, before it fills them.
Without `sections`, the overlays come from key `environments` of the contract.
A caller that passes `sections=` gets an overlay only from `environments=`, such as
`{"production": {"observe": {...}}}`. `merge_overlay` merges an object key by key, and any other
value, a list or an `EnvRef` included, replaces. It gives the result of `mergeOverlay` of the TS
kernel. A contract without `environments` loads as before.

1. The environment is the value of the variable that `env.selector` names (default `LW_ENV`),
   else `local`. The TS `envConfig` has the same key, so `lw` and `lw dev` use the same name.
2. Each module of the app needs its Python package `launchwright.<module>`. A missing package
   raises `env.module.missing`, which names the module.
3. The values come from `[environments.<env>]` of the env.toml files, then the file `.env.<env>`
   at the project root, then the process environment. A later source wins. A missing
   `.env.local` gives no values. A missing file of another environment raises
   `env.file.missing` with the path, so a production process never starts on defaults. With
   `LW_ENV_FILE=none` in the process environment, the loader reads no env file and raises no
   `env.file.missing`: a container gets its values from its runtime environment. Each other
   value of `LW_ENV_FILE` changes nothing here. A key that no env.toml declares is dropped.
4. The slice keeps a key when its `apps` list names the app or `<app>.<process>`, or when a
   module of the process declares it. The modules of a process are its `modules` list, else the
   modules of its app. A bare app name gives the modules of the app, as
   `make_sync_container` does. A process module that its app does not list raises
   `env.apps.invalid`. Every other key is absent, a key with no `apps` list that no
   module declares too. A product key names its apps in its `apps` list.
5. A key in the slice with no value takes its default, never its example. A required key with
   no value and no default raises `env.settings.missing`, which names the keys and never a value.
6. Each `EnvRef(KEY)` in `sections` becomes the value of KEY. A key with no value leaves the
   field out, so the section default applies. A key that is not `required` and whose value is
   empty (`KEY=` in the env file) reads the same way: the setting stays unset and never gets the
   empty string. To fail on an empty value, mark the key `required`. A key outside the slice that
   an env.toml declares and that is not `required` also leaves the field out. A required or undeclared key outside the slice
   raises `env.settings.not_in_slice`. A section of a project module that the app does not start
   is left out.
7. Each field of `product` reads the key of its alias, else its name in upper case. An invalid
   field raises `env.settings.invalid` with the field and no value.
8. The slice is the only input of `product`. A pydantic-settings `BaseSettings` model reads the
   process environment and dotenv files by default, so the loader refuses it with
   `env.product.sources`. Return `(init_settings,)` from `settings_customise_sources`, or
   subclass pydantic `BaseModel`:

```python
class ProductSettings(BaseSettings):
    @classmethod
    def settings_customise_sources(cls, settings_cls, init_settings, env_settings, dotenv_settings, file_secret_settings):
        return (init_settings,)
```

`LoadedSettings` holds `app`, `process`, `environment`, `env_file`, `settings` (the kernel
`Settings`), `product` and `values` (the slice). Its `repr` shows no value.

A module declares a key when its own `env.toml` holds it. `module_env_file(module)` finds that
file next to the module package (a wheel), else at `modules/<module>/env.toml` (a checkout or a
link install). `module_files` replaces the search, for example in a test. The wheel of each
module package carries the file: its `pyproject.toml` has
`[tool.hatch.build.targets.wheel.force-include]` with `"../env.toml" = "launchwright/<pkg>/env.toml"`,
and `ts/tests/guards/wheel-env.test.mts` fails when a module with an env.toml lacks the line.

An `apps` list of env.toml may name a process as `<app>.<process>`. The TS registry and
`contracts/env.schema.json` accept the same entries (`APP_TARGET`).

## Commands

| Command | What it does |
|---|---|
| `lw env check [DIR ...]` | Prints one line per finding, `path:line Ln message`. When DIR holds `env.toml` and `.env.example`, it also renders `lw env template` and reports the first line that differs as `env.master.drift`, with no value. When DIR holds `.env.ci.example`, it reports its first differing line as `env.ci.drift`, and lists each kept key that is no operator or both key as `env.ci.extra`. A `<KEY>_<ENVIRONMENT>` key of a declared key and an environment of `deploy/environments.toml` is no extra. Then it reports `env.file.misplaced` for each file outside the DIRs whose name starts with `.env` (see "Misplaced env files"). Exit 1 on a finding, 0 on none, 2 for a DIR that does not exist. An `env.ci.extra` line alone does not fail. |
| `lw env template [FILE ...] [--write]` | Prints the master template from the env.toml files (default `./env.toml`). Secrets are always blank. `--write` writes it to `.env.example`, and writes `.env.ci.example` when a key has scope `operator`, `both` or `tool` or the file exists. The master leaves out the `operator` keys and the `launcher` keys, lists the `tool` keys, and shows the `example` of a key with no `default`. |
| `lw env template --ci [FILE ...] [--write]` | Prints the operator template: the `operator`, `both` and `tool` keys in the blocks and order of the declarations, a `# <summary>` line above each key, a secret blank. The key lines of a hand-written `.env.ci.example` that the registry does not give stay in their blocks, each with the comment line directly above it. `--write` writes `.env.ci.example` only. |
| `lw env keys [--app APP]` | Prints one line per registry key: name, type, `secret` or `plain`, `required` or `optional`, and the apps. `--app reports.worker` lists the keys whose `apps` names `reports` or `reports.worker`, as the Python loader slices them. |
| `lw env diff [--all]` | Prints `KEY: only in the file`, `KEY: only in the store` or `KEY: differs` for each secret key. Exit 1 on a difference. |
| `lw env push [--all] [--dry-run] [--marker NAME]` | Sends the secret keys of the env file to the secret store, or every key with `--env ci`. It skips a key whose stored value is equal. |
| `lw env pull [--all] [--marker NAME]` | Writes the secret keys of the store into the env file. It keeps the other keys of the file. |
| `lw env template --env NAME [--write]` | Prints the template of one environment: every `app` and `both` key that NAME holds (see `environments`) in the layout of the master, a secret blank, another key with its `[environments.NAME]` value, else its default, else its example. It leaves out the `launcher` keys. `--write` writes `.env.NAME.example`. |

### Misplaced env files

After the layout and drift checks, `lw env check` asks git for the file names of the project:
`git ls-files -z --cached --others --exclude-standard`, run in the current directory. It fails each
env file in a folder that is none of the DIRs. The default DIR is the current directory. An env
file is a file whose name starts with `.env`: `.env`, `.env.NAME`, an example, and also `.envrc`
or `.env-prod`. `env.toml` and `app.env` are not env files to this check.

| File | Result |
|---|---|
| Tracked by git, outside the DIRs | Fails, also when `.gitignore` names it. |
| Untracked and not ignored, outside the DIRs | Fails. |
| Ignored by git | Passes. |
| In a DIR | Passes. |

Each finding is one line, with the path from the current directory and no value:

```text
apps/api/.env env.file.misplaced the file is outside the folders that lw env check covers (.); move it into one of them, delete it, or name its folder in lw env check DIR
```

The check reads file names only, never the text of a file. Outside a git repository it prints
`lw env check: <dir> is in no git repository, so the check for misplaced env files did not run`
and adds no finding. Without git on `PATH` it throws `env.git.missing`. Another git failure throws
`env.git.list`, and so does a git run longer than 60 seconds.

### The env engine

Every subcommand that reads or writes an env file runs the env engine of the agent harness,
`ah env`. `check`, `template` without `--examples`, `keys` without a file and the store
subcommands read the registry or the store, and stay in this module. `lw env` runs `python3 <launcher> env --root <project root>
--declarations <env.toml> ... <subcommand>`. The launcher is `.claude/agent-harness/bin/ah` of the
project, else, in the framework repo, `bin/ah` of the pinned dev dependency `agent-harness`. The engine needs Python 3.11 or newer.

| Command | What it does |
|---|---|
| `lw env keys FILE` | Prints the keys of an env file. |
| `lw env get KEY` | Prints `KEY in FILE: set, <n> chars, sha256:<8 hex>`, or `empty`, never the value. Exit 1 when the file does not hold KEY. |
| `lw env get KEY --reveal` | Prints the value itself. Use it only for a value the user asked to see. |
| `lw env set KEY [VALUE\|-]` | Sets one declared key in the env file, in its master block. No VALUE, or `-`, reads the value from standard input. |
| `lw env slice APP [--out .env.NAME]` | Prints the names of the keys that APP gets, with the env.toml values of the environment. With `--out`, it writes the slice to that file. |
| `lw env status [FILE ...]` | Per file: key count, empty keys, keys missing against `.env.example` and keys it lacks. |
| `lw env where KEY` | Each env file that sets KEY, the env.toml that declares it, and each workflow or infra line that names it. |
| `lw env unset KEY FILE` | Removes KEY. |
| `lw env copy KEY FROM TO [--as NEW]` | Copies one key between env files. |
| `lw env move KEY FROM TO` | Copies one key, then removes it from FROM. |
| `lw env rename OLD NEW [FILE ...]` | Renames a key in each env file and in `.env.example`. |
| `lw env diff A B` | Keys only in A, only in B, and keys whose values differ, with a digest each. Exit 1 on a difference. |
| `lw env merge FROM TO` | Adds the keys of FROM that TO lacks. |
| `lw env layout [--fix]` | Checks L1 to L7. `--fix` reorders each live file to its master. |
| `lw env template --examples [FILE ...]` | Writes `FILE.example` for each live env file from its master: the blocks and keys of the master, every value empty. |
| `lw env init FILE` | Creates FILE from the master, every value empty. It refuses a FILE that exists. |

The engine reads the key families of the env.toml files too. `lw env set` accepts a family member
that no `members` list names, and `lw env slice` keeps it for the apps of its family.

The engine prints a value only for `get --reveal`. Every other output names keys, counts and
`sha256:<8 hex>` digests. `push`, `pull` and `diff` without files keep the drivers of the
`secrets` module, because the apps read the same store at run time.

### Files and the store

The env file is `.env.<env>` in the project root. `--env NAME` after the subcommand, or `lw --env
NAME`, picks the environment. The default is `local`. `--file .env.NAME` names another file. `--all`
takes every declared key, not only the secret keys. `--file` and `--out` accept only a `.env` or
`.env.NAME` file inside the project root, never a `*.example` file and never a symbolic link.
These are the names that the harness read guards refuse, so no agent reads a file that `lw env`
writes.

`set`, `slice --out` and `pull` write a file in the layout of the master: the registry blocks in
order, header and key lines only, mode 0600. They refuse a file that holds a key that no env.toml
declares. The engine checks the key, the type and the file against the env.toml files. `lw env`
gives it the value on standard input, never in an argument.

`diff`, `push` and `pull` go through a `SecretsDriver` of the `secrets` module. The CLI boots the
`secrets` providers with the driver picks of the environment. `--store NAME` picks a driver by
name. The default is `secrets.default`. A store without the capability `write` refuses `push`
with `env.store.readonly`. The values are compared in constant time with `safeEqual`.

`push` and `pull` write `.env.<env>.pushed-<marker>` (default marker `secrets`). It holds the
sha256 of the file bytes. The harness `env-drift` hook compares it with the live file.
`lw env check` skips this file, and each file whose name ends in `.bak` or `.pushed`.

No subcommand prints a value, except `get --reveal`. The harness `deny-env-reads` hook decides
which `lw env` forms an agent may run on a guarded file.

## Config keys

This module adds no env key. Its config section is `env` (`envConfig` in TS, `EnvSettings` in
Python):

| Key | Type | Default | What it does |
|---|---|---|---|
| `files` | string[] | `['env.toml']` | The env.toml files to merge, in order. The project file comes last. `lw env` resolves each path against the project root. |
| `selector` | string | `'LW_ENV'` | The variable that names the environment. `lw` reads `--env`, then this variable, then `LW_ENV`, then `local`. `lw dev` sets `LW_ENV` and this variable on each surface. The Python loader reads it. |
| `engineTimeoutMs` | number | `60000` | The limit of one run of the env engine of `lw env`. A longer run gets SIGKILL and fails with `env.engine.timeout`. TS only. |
| `publicKeys` | string[] | unset | Key name patterns of config that holds no secret, such as `OBJECT_STORE_URL` or `*_HOST`. `lw harness sync` writes them to `[env] publicKeys` of `.agents/harness.toml`, so `lw env get --reveal` of such a key asks nothing. A set list replaces the default patterns of the agent-harness engine, so list the defaults you keep. |
| `store` | table | unset | The secret store of the agent-harness engine: `kind` and the keys of that kind, such as `{ kind: 'command', push: ['node', 'scripts/env-store.mjs', 'push', '{env}'], whole: false }`. A value is a string, a boolean or a list of strings. `lw harness sync` writes the table to `[env.store]` of `.agents/harness.toml` with the same keys and values. The engine checks the kind and its keys. |
| `stores` | table[] | unset | A list of named stores. Each entry has `name`, `kind` and the keys of that kind. `lw harness sync` writes them to `[[env.stores]]` in the same order. |

## Tests

```bash
pnpm --filter @launchwrighthq/env test
pnpm --filter @launchwrighthq/env typecheck
pnpm lw-test env
```

## Links

- Reference: [env](../../docs/site/reference/modules/env.md).
- Guide: [Environment](../../docs/site/getting-started/environment.md).
