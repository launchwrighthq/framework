# kernel

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/kernel` is the base of every Launchwright module. Spec sections 2.3, 2.5 and 2.7
describe it. The Python side (`launchwright-kernel`) gives the same concepts on dishka.

## What the kernel gives

| Part | Exports |
|---|---|
| Container | `token`, `createContainer`, `Container` with `singleton`, `scoped`, `transient`, `instance`, `get`, `has`, `createScope`, `bindings`, `dispose` |
| Providers and app | `provider`, `createApp`, `App` with `boot`, `stop`, `shutdown`, `config`, `events`, `log`, `health`, `lifecycle`; tokens `APP`, `CONFIG`, `LOGGER`, `EVENTS`, `CLOCK` |
| Clock | `Clock` (`now`, `date`, `sleep`), `CLOCK`, `systemClock`: module code reads time and waits only through the `CLOCK` token. `createApp` binds `systemClock`, and a test binds a fake first. Python: `Clock` (`now`, `timestamp`, `sleep`), `SystemClock`, provided at APP scope |
| Lifecycle | `Lifecycle` with `state` (`starting`, `running`, `draining`, `stopped`), `ready`, `whenReady()`, `hold(name)`, `holds`, `draining` and `onDrain(name, hook)`; `stopOnSignals(app)`; config section `kernel`. Python: `Lifecycle` (`when_ready()`, `on_drain`, `drain`), `DrainContext`, `stop_container(container)`, `SyncContainer.stop()`, `run_until_signal(container)`, `SyncContainer.run_until_signal()`, `KernelLifecycleSettings` |
| Process role | `app.role` (`all`, `web`, `worker`), `app.remoteDb`, `app.runs(part)`, `PROCESS_ROLES`, `ProcessRole`, `ProcessPart` |
| Boot rules | `app.bootRule(name, check)`, `BootRuleCheck`, `BootRuleFinding`; `app.deployed`, `app.allowsDriver(kind, driver)`. Python: `Provider.register(app)`, `BootContext` with `boot_rule`, `deployed`, `allows_driver`, `has`; `RuleFinding`, `current_boot()`, `environment_of(env_file)` |
| Drivers | `Driver`, `BaseDriver`, `Manager` with `driver`, `build`, `extend`, `checkDrivers`, `factoryName` (Python `factory_name`). `build(name, overrides)` (Python `build(name, **overrides)`) gives a new driver from the settings of `name` with `overrides` on top. The manager does not cache or close it. See "Driver build" and "Two drivers of one kind" below. `@launchwrighthq/kernel/driver` gives `Driver` and `BaseDriver` alone, for a driver that loads no kernel root |
| IP addresses | `@launchwrighthq/kernel/ip`: `parseIp(text)` gives an `IpAddress` (`version` 4 or 6, `bytes`) or null, and takes brackets and a zone id. `unmapIp` gives the IPv4 address inside `::ffff:a.b.c.d`, and `formatIp` the dotted or compressed text form. No `node:net`, so it runs on edge runtimes. `http` re-exports them with its CIDR checks. TS only |
| Sync view | Python only. See "Sync code" below. `to_sync(obj, timeout=None)` gives a `Sync[T]` view of any async object, and `manager.sync()` returns `to_sync(manager)`. `make_sync_container(app, providers, settings, root=..., eager=...)` builds the container of one app for sync code; `SyncContainer` has `get`, `aget`, `resolve`, `close`, `stop` and `run_until_signal`. `Provider.eager`. `SyncRunner` (`run`, `arun`), `run_sync(awaitable)` |
| Apps | Section `apps` of `launchwright.config.ts`. `resolveApps(project, { hasPackage?, requires? })` gives `ResolvedApp[]` (`name`, `runtime`, `path`, `modules`, `processes`, `servedBy?`, `added?`) with the default path and process, and `DEFAULT_APPS` for a config with no section. `resolveApp`, `checkApps`, `appsContract` (the JSON of `contracts/apps.json`), `appsContractText` and `appsContractDifference(text, apps)` (the file text and its drift, see "The apps contract"), `appDir`, `appPath`, `sectionApps`, `storeApps`, `closeOverRequires`, `processModules`. `projectSections(config, env, stamp, { hasPackage })` puts the resolved apps in section `apps`. `createApp({ app, project })` starts only the modules of that app; see "Apps" below. A process takes `count` (an integer of 1 or more, default 1): `lw dev` starts that many surfaces, and `appsContract` writes it. A process takes `modules`, a part of the app's modules (see "Apps"). Python: `load_apps(root)` reads `contracts/apps.json` into `App` (with `modules_of(process)`) and `AppProcess` (`name`, `command`, `port`, `lanes`, `count`, `modules`), and `select_app(apps, "<app>[.<process>]")` picks one. The container provides `Target` (`app`, `process`, `host`, `name`, `instance`) at APP scope: the app and process of `make_container(app=)` or `make_sync_container`, and the host name. `name` is `<app>.<process>` and `instance` is `<name>@<host>`; both are None in a container without an app |
| Config | `ConfigStore.section<T>(name)`, validated with zod; `z` is the shared zod |
| Env markers | `envMarker(i)`, `holdsEnvMarker(text)`, `ENV_MARKER`: the placeholder of an env value while `lw apps contract` evaluates the config. Config code that parses an env value leaves out a value that holds one. TS only |
| Errors | `LaunchwrightError` (`code`, `context`, `cause`), `BootError`; `messageOf(err)` gives the message and `errorCode(err)` the code of any thrown value (the error name, else `error`), never a message |
| Events | `defineEvent`, `EventBus` with `on`, `emit`, `setTransport` |
| Logger | `jsonLogger`: one JSON line per entry. A key is redacted by the word rule of `secrets.redact`: the key holds the words of a term of `DEFAULT_REDACT` in a row, and the last word may take an `s`. The terms are `password`, `secret`, `token`, `authorization`, `api key`, `access key` and `private key`: `api_key`, `Authorization` and `inputTokens` are redacted, `monkey`, `tokenizer`, `key` and `cacheKey` are not. The logger leaves out the bare word `key` of `SECRET_WORDS`, because a log line names cache, storage and config keys. Option `redact` adds terms. Option `allow` (Python `json_logger(allow=...)`) keeps whole keys visible. The project lists of config `secrets.redact` (`words` add terms, `allow` keeps keys) apply too: the secrets provider calls `setRedactLists` (Python `set_redact_lists`) at register, and `redactMatcher` (Python `redact_matcher`) reads the lists at each call. `redactLists` gives the current lists. The lists are one value per process, set from config, so every replica holds the same lists. A word without a letter or a digit throws `kernel.redact.word`. `keyMatcher(terms, { allow })` (Python `key_matcher(terms, allow=...)`) never matches a key of `allow`. `keyWords`, `keyMatcher` and `SECRET_KEY_PATTERN` give the rule (Python: `key_words`, `key_matcher`); `fixtures/secret-keys.cases.json` holds the cases that both sides pass. Python `json_logger(redact=...)` replaces the terms. Option `bindings` goes on every line. The default logger of `createApp` binds `release` of the stamp. Python: `json_logger(..., bindings=...)`, and the container logger binds `release`. Python `hand_over(name='launchwright')` removes the JSON handler of the logger, turns propagation on and clears the level, so the root handlers get its records; `observe.setup` calls it |
| Stamp | Config section `stamp` (`Stamp`: `version`, `release`, `commit`, `builtAt`), `stampConfig`, `DEV_RELEASE`, `RELEASE_ID`, `SEMVER`, `devStamp`; the loader side `projectStamp`, `STAMP_VARS`, `readVersionFile`, `parseVersion`, `checkoutCommit`, `projectRoot`. Python: `Stamp` (provided at APP scope), `project_stamp`, `load_stamp`, `read_version_file`, `parse_version`, `checkout_commit`, `project_root`, `dev_stamp`, `log_app_start`. See "Stamp" below |
| Health | `HealthRegistry` with `register` and `run` |
| Trace | `TraceContext` (`traceId`, `spanId`, `flags`, `requestId`), `startTrace`, `runWithTrace`, `currentTrace`, `traceFields`, `parseTraceparent`, `formatTraceparent`, `REQUEST_ID`, and the row carrier `traceCarrier` and `traceFromCarrier` (`{ traceparent, request_id }`). A W3C `traceparent` and a request id for one unit of work, kept in `AsyncLocalStorage`. `jsonLogger` adds `requestId` and `traceId` to each line inside a trace. Python: `TraceContext`, `start_trace`, `use_trace`, `current_trace`, `trace_fields`, `trace_carrier`, `trace_from_carrier`, kept in a `ContextVar`; `JsonFormatter` adds the same fields. Guide: `docs/site/basics/tracing.md` |
| Crypto | `safeEqual`: a constant-time compare for signatures and tokens. `@launchwrighthq/kernel/crypto` adds `sigv4(creds, req)`, the AWS Signature Version 4 `authorization` value of an S3-compatible request, with `amzDate`, `signingKey` and `EMPTY_SHA256`. It also holds the one Telegram Mini App `initData` check of `auth` and `telegram`: `verifyInitData(raw, botToken, opts)` (the HMAC form) and `verifyInitDataSignature(raw, botId, { publicKey })` (the Ed25519 form, keys in `TELEGRAM_INIT_DATA_KEYS`). Each gives `auth_date` and the fields, or throws `kernel.initdata.<reason>` |
| Redaction | `@launchwrighthq/kernel/redact`, which a browser bundle can import: `keyWords`, `keyMatcher(terms, { allow, plural })` (the word rule of a secret key) and `redactValue(value, isSecret)`, a deep copy with `[redacted]` for each secret key. `SECRET_PARAMS` lists the URL parameters that hold a secret although no secret word is in the name, such as `code`, and `secretParam(name)` tests a whole name (Python: `SECRET_PARAMS` and `secret_param` of `launchwright.kernel.key_words`). `fixtures/secret-params.cases.json` holds the list that both sides pass |
| Commands | `@launchwrighthq/kernel/args`: `parseCommandArgs`, `UsageError`, and `runCommand(run, { err, lines, prefix, format })`, which maps a `UsageError` to exit code 2 with the usage lines and another `LaunchwrightError` to exit code 1 |
| Child output | `@launchwrighthq/kernel/args`: `childLines(child, on)` calls `on(line, stream)` for each line of the stdout and the stderr of a child process |
| Generated types | `@launchwrighthq/kernel/text`: `tsType(schema, indent?)` gives the TS type of a JSON Schema |
| Intervals | `wilson(reached, exposed, z?)` gives the 95 % Wilson score interval of a share, and `[0, 0]` when nobody was exposed. `newcombe(a, b, z?)` gives `rate(b) - rate(a)` with the hybrid score interval of Newcombe (1998, method 10), or null when a group has nobody. `Interval`, `Share`, `Z_95`. `fixtures/golden/intervals/intervals.json` holds the published values that the tests check. `abtests` and `lab` use them. TS only |
| Postgres URL | Python only. `libpq_url(url)` turns a SQLAlchemy URL such as `postgresql+psycopg://` into the `postgresql://` URL that psycopg and libpq read. Another URL stays as it is. |
| Env profiles | `envProfiles(env, prefix, opts)`, `EnvProfiles`, `EnvProfilesOptions`: named driver profiles and task chains from the `<PREFIX>_` env keys. Python: `env_profiles`, `EnvProfiles`. See "Env profiles" below |
| Actor | `Actor` (`userId`, `tenantId`, `via?`, `impersonatorId?`, `scopes?`), `ActorVia`, `ACTOR_VIAS`: who acts, one shape for every module. Python: `Actor`, `Via`, `VIAS` |
| Accounts | token `ACCOUNTS` (`AccountStatusReader`: `status(tenantId, userId)` gives `active`, `blocked` or `deleted`), `AccountStatus`. The `auth` provider binds it; `api` reads it when bound, so the key or token of a blocked or deleted user stops working. TS only |
| Manifests | `readManifest(dir)` reads `module.toml`; `orderModules` sorts by `requires` |
| Project config | `defineConfig` (typed identity for `launchwright.config.ts`), `projectConfigSchema`, `parseProjectConfig` (throws `kernel.project.invalid` with every bad key, and `kernel.config.stamp` for a `stamp` key), `projectSections` (the config sections for `createApp`, section `stamp` included), `StampOptions` |
| Testing | `@launchwrighthq/kernel/testing`: `defineContract`, `runContract` for driver contract suites. Option `casesFile` (Python `cases_file`) names a `<kind>.cases.json` file: each code case names a file case, and a file case with `input` and `expect` runs through the `data` function. Python: `define_contract`, `contract_tests` |
| Module fixtures | `moduleFixture(import.meta.url, '<path>')` gives the URL of `fixtures/<path>` of the module that holds the calling file. Python: `module_fixture('launchwright.<module>', '<path>')` gives the `Path`. An installed package reads its own copy: the npm package carries each path of `launchwright.fixtures` in its `ts/package.json`, and the wheel carries each `../fixtures/` entry of the hatch `force-include` table. A framework checkout reads `modules/<module>/fixtures/`. A source file outside a package throws `kernel.fixture.package`. `tools/tests/guards/repo/module-fixtures.test.mts` fails when a module reads a fixture that its packages do not carry |
| Import resolution | `resolveImport('<package>[/<subpath>]', root)` gives the real path of the file that an `import` in the project folder `root` loads: the `exports` entry under the ESM conditions `import`, `node`, `module-sync` and `default`, or `main` without `exports`. A tool that loads a project package with `import()` uses it, so a package with `import` and `require` builds loads once. A package or entry that is missing throws `kernel.resolve.failed`. TS only |
| Dockerfiles | `dockerInstructions(text)` gives each instruction with its line, `dockerCopies(text)` the sources of each `COPY` and `ADD`, and `dockerLayerFindings(text, { matches, appPath })` each dependency install in the wrong place. `isManifestFile(path)` is true for a dependency manifest or a lockfile, and `withAppPath(source, appPath)` replaces the build arg `LW_APP_PATH` in a source. `copyPattern(glob)` gives the regular expression of a `COPY` glob as Docker matches it, or undefined for a wrong glob. See "Dockerfile layers" below. TS only |
| Source import | `@launchwrighthq/kernel/fs`: `importSource(source, cwd, { code, what })` imports a file path relative to `cwd` or a package that resolves from it, and throws `code` when it does not load |
| Secret file names | `@launchwrighthq/kernel/fs`: `looksSecret(path)` is true for an env file (not a `.env*.example` template), a private key, a certificate store, a login file such as `.netrc` or `.git-credentials`, `credentials.json` and `.git/config`. `assets` refuses to upload one, and `edge` names each one that a static site leaves out. TS only |

## Example

```ts
import { BaseDriver, CONFIG, createApp, Manager, type ManagerConfig, provider, token, z } from '@launchwrighthq/kernel';

// A manager with replaceable drivers.
class MailManager extends Manager<MailTransport> {
  protected kind = 'mail';
  protected requiredCapabilities = ['templates'];
  protected drivers = {
    mailgun: (cfg: Record<string, unknown>) => new MailgunTransport(cfg),
    log: (cfg: Record<string, unknown>) => new LogTransport(cfg),
  };
}

// A typed token. No decorators, no reflect-metadata.
export const MAIL = token<MailManager>('mail');

// A module's service provider.
export const mailProvider = provider({
  name: 'mail',
  requires: ['kernel'],
  config: { section: 'mail', schema: z.object({ default: z.string(), drivers: z.record(z.string(), z.record(z.string(), z.unknown())) }) },
  register(app) {
    app.singleton(MAIL, (c) => new MailManager(c.get(CONFIG).section<ManagerConfig>('mail'), c));
  },
  boot(app) {
    app.get(MAIL).checkDrivers(); // fails fast on a missing key or capability
  },
});

const app = createApp({ providers: [mailProvider], config: projectConfig, env: 'production' });
await app.boot();

await app.get(MAIL).driver().send(message);          // the default driver from config
await app.get(MAIL).driver('mailgun').send(message); // a named driver
const own = app.get(MAIL).build('mailgun', { domain: 'b.example' }); // uncached, the caller owns it

// A project adds a driver without a change to the framework.
app.get(MAIL).extend('postmark', (cfg) => new PostmarkTransport(cfg));

// A project replaces a binding. The later binding wins.
app.singleton(MAIL, (c) => new MyMailManager(c.get(CONFIG).section<ManagerConfig>('mail'), c));
```

`ts/tests/unit/index.test.mts` runs this example.

## Driver build

`driver(name)` builds one driver per name from the config and caches it. `build(name, overrides)`
builds a new driver on each call, for a driver per account or per binding.

- The settings are the configured settings of `name`, with each top-level key of `overrides` on
  top. The driver factory validates them with its config schema.
- The manager does not cache the driver and does not close it. The caller owns it.
- `driver(name)` keeps its cached driver. A build does not change it.
- A name without a factory fails with `kernel.driver.unknown`, as in `driver`. A factory that
  refuses the settings fails with `kernel.driver.build` in TS and `kernel.driver.config`
  (`BootError` with the key) in Python, as in `driver`.

```python
store = storage.build("s3", bucket="b2")  # the s3 settings, bucket b2
```

## Two drivers of one kind

A driver entry with the key `driver` uses the factory of that driver. So two stores of
one driver boot under two names, in TS and Python:

```ts
storage: { default: 'media', drivers: { media: { driver: 's3', bucket: 'media' }, archive: { driver: 's3', bucket: 'archive' } } }
```

- The factory gets the entry without the key `driver`.
- An entry without the key uses the factory of its own name, as before.
- `checkDrivers()` checks each entry. An unknown `driver` value fails with `kernel.driver.unknown`
  and the key `<kind>.drivers.<name>`. The local-driver rule reads the factory name, so
  `{ driver: 'fake' }` is a local driver.
- `factoryName(name)` (Python `factory_name`) gives the factory name of an entry.

## Env profiles

`envProfiles(env, prefix, { tasks, refs })` builds `{ profiles, tasks, fallback }` from the
`<PREFIX>_` keys of a plain string map. The caller passes `process.env`, and
the function reads nothing else. `proxy` and `llm` use it. Python:
`env_profiles(env, prefix, *, tasks, refs=None)`.

```ts
const llmEnv = envProfiles(process.env, 'LLM', { tasks: ['chat.reply'], refs: { API_KEY: 'keyRef' } });
// LLM_DEEPSEEK_DRIVER=openai-compatible, LLM_DEEPSEEK_API_KEY=sk-..., LLM_TASK_CHAT_REPLY=DeepSeek::nothink
// gives { profiles: { deepseek: { driver: 'openai-compatible', keyRef: 'LLM_DEEPSEEK_API_KEY' } },
//         tasks: { 'chat.reply': 'deepseek::nothink' } }
```

| Key | Effect |
|---|---|
| `<PREFIX>_<NAME>_DRIVER` | Declares profile `<name>` (lower case) with field `driver`. `<NAME>` is upper-case letters, digits and single `_`. |
| `<PREFIX>_<NAME>_<FIELD>` | Field `<field>` in camel case (`API_KEY` gives `apiKey`) of the longest declared name that prefixes the key. |
| A `<FIELD>` in `refs` | Sets `refs[<FIELD>]` to the env key name, never to the value. |
| `<PREFIX>_TASK_<TASK>` | The chain of a code task. The key is the task name in upper case, each character outside `A-Z0-9` turned into `_`. |
| `<PREFIX>_TASK_FALLBACK` | `fallback`. |

- An empty value sets nothing. Every value stays a string.
- In a task chain, the profile name of each link (the part before the first `:`) becomes lower case.
- These fail with `kernel.env.profiles` and `context.key`: an unknown task key, a key of no
  declared profile, the reserved names `TASK` and `DIRECT`, two tasks on one key, a task on the
  fallback key and a field set twice. The message never holds a value.
- `modules/kernel/fixtures/env-profiles.cases.json` holds the cases that both languages run.

## Lifecycle: drain and lame duck

`app.stop()` ends a running app in three steps:

1. The lame-duck window. `app.lifecycle.state` is `draining` at once, so the health route of
   `http` answers 503. The app still serves, and the load balancer moves traffic away.
2. The drain. After `kernel.lifecycle.lameDuckMs`, every drain hook runs. A hook gets the deadline
   and a signal that aborts at `kernel.lifecycle.drainMs`. A hook still open then gets one log line.
3. `shutdown()`: `shutdown()` of each provider in reverse boot order, then the singletons.

| Key | Default | Meaning |
|---|---|---|
| `kernel.lifecycle.lameDuckMs` | `5000` | The time in which the health check fails before the drain |
| `kernel.lifecycle.drainMs` | `20000` | The longest time for the drain hooks |

The two defaults fit inside the 30 seconds that Kubernetes and ECS give between SIGTERM and
SIGKILL. `stopOnSignals(app)` runs `app.stop()` on the first SIGTERM or SIGINT and exits 0, or 1
after an error. A second signal exits 1 at once. `entries.node` of `http` adds a drain hook.

```ts
app.lifecycle.onDrain('worker', async ({ signal }) => {
  await queueWorker.finishCurrentJob({ signal }); // stops at the deadline
});
stopOnSignals(app);
```

Python has the same lifecycle. `make_container` provides a `Lifecycle` at APP scope and
marks it booted after the last `boot`. A provider adds a drain hook in `register`.
`stop_container(container)` runs the lame-duck window and the drain hooks with the same keys, then
closes the container. `SyncContainer.stop()` does the same for sync code. A hook still open at the
deadline is cancelled, and a failed hook gives `kernel.drain` after the other hooks end.

```python
class WorkerProvider(Provider):
    name = "worker"

    def register(self, app: BootContext) -> None:
        app.lifecycle.on_drain("worker", finish_current_job)  # async (ctx: DrainContext) -> None

await stop_container(container)
```

`run_until_signal(container)` waits for SIGTERM or SIGINT on the running loop.
`run_until_signal`, `STOP_SIGNALS` and `EXIT_AGAIN` import from `launchwright.kernel`. The first
signal runs `stop_container` and exits 0, or 1 after a failed drain. A second signal cancels the
drain and exits 130 (`EXIT_AGAIN`). Where the loop has no signal handlers (Windows), it uses
`signal.signal`. The old handlers come back before the exit.
`SyncContainer.run_until_signal()` does the same for a sync process. Call both in the main
thread, else `kernel.signal.thread`. The log lines are `kernel.signal.wait`, `kernel.signal`,
`kernel.signal.again` and `kernel.stop.failed`.

```python
asyncio.run(run_until_signal(container))  # the process exits with the code of the stop
make_sync_container("reports.worker", providers).run_until_signal()
```

## Readiness

An app is `starting` from `createApp` until `boot()` ends and every readiness hold is released.
Then it is `running`. The health route of `http` answers 503 while the state is not `running`. The
`queue` scheduler, the queue gauges and the interval runner of `queue` do nothing until then.

A provider opens a hold for work that boot does not wait for, such as a first load that retries
while the database is down. `hold(name)` returns the release function. A hold opens only while
the app is `starting`, and each name opens once. `whenReady()` resolves true at `running`, and
false when the app drains or stops first.

```ts
boot(app) {
  const release = app.lifecycle.hold('config.first-load');
  void loadWithRetry().then(release);
}
```

## Process role and remote database

| Key | Default | Meaning |
|---|---|---|
| `kernel.role` | `all` | `web` serves HTTP only. `worker` runs queue workers and scheduled jobs only. `all` runs both. |
| `kernel.remoteDb` | `false` | The process uses a database that a deployed environment shares, such as a laptop on staging. It then runs no scheduled job and takes no leader lock of a scheduled job. |

`app.runs('web')`, `app.runs('worker')` and `app.runs('jobs')` answer for the process. `jobs` is
`worker` without `remoteDb`. The `queue` worker claims no job when the process does not run
`worker`, and the scheduler and the interval runner start nothing when it does not run `jobs`.
The `http` entries `entries.node` and `serveNode` throw `http.serve.role` when it does not run `web`.

## Boot rules and deployed environments

`app.bootRule(name, check)` adds a check across config keys or modules. Every rule runs after all
`register()` calls and before the first `boot()`. A check returns nothing when the config passes,
or a reason, or `{ key, reason }`. A finding fails boot with `BootError('kernel.boot.rule')`, and
the message names the module that added the rule, the rule, the key and the env file. A check
that throws fails boot the same way, with the error as the cause.

```ts
register(app) {
  app.bootRule('mail.webhook-needs-db', (a) =>
    a.config.section<MailConfig>('mail').webhooks && !a.has(DB) ? { key: 'mail.webhooks', reason: 'needs the db module' } : undefined,
  );
}
```

| Key | Default | Meaning |
|---|---|---|
| `kernel.deployedEnvs` | `[]` | The environment names that count as deployed (`app.deployed`). |
| `kernel.localDrivers` | `['fake', 'log', 'memory']` | The driver names that a deployed environment refuses. A driver with `allowsReplicaLocal` passes. |
| `kernel.allowLocalDrivers` | `[]` | `<kind>.<driver>` entries that a deployed environment accepts all the same, such as `mail.log`. |

In a deployed environment, `Manager.checkDrivers()` refuses a local driver with
`BootError('kernel.driver.local')`, which names the key. The default `deployedEnvs` is empty, so a
project of v0.1.0 boots as before. A project sets `deployedEnvs: ['staging', 'production']`.

### Boot rules in Python

`make_container` runs `Provider.register(app)` of every provider first, then the boot rules, then
each `boot(settings)`. `app` is a `BootContext`: `settings`, `kernel`, `lifecycle`,
`env`, `deployed`, `allows_driver(kind, driver)`, `has(type)`, `target` and
`boot_rule(name, check)`. `target` is the app and process that `make_container` runs, or None. A
check returns None, a reason, or `RuleFinding(key, reason)`. A finding, or a check that raises, fails
the boot with `BootError('kernel.boot.rule')` that names the module, the key and the env file. A
second rule of one name fails with `kernel.boot.rule.duplicate`.

The environment is the one that the env file names: `.env.production` gives `production`. While
the boots run, `Manager.check_drivers()` reads the `BootContext` of `current_boot()` and refuses a
local driver of a deployed environment with `kernel.driver.local`, as in TS. Python reads the same
`kernel` keys in camel case (`lifecycle.lameDuckMs`, `deployedEnvs`, `localDrivers`,
`allowLocalDrivers`). Breaking: a Python process of an environment in `kernel.deployedEnvs` that
runs a `fake` or `log` driver no longer boots. Choose a real driver, or add `<kind>.<driver>` to
`kernel.allowLocalDrivers`.

## Stamp

Config section `stamp` names the running code. No project file sets it:
`parseProjectConfig` refuses a `stamp` key and a `modules.stamp` key with `kernel.config.stamp`.

| Field | Value |
|---|---|
| `version` | `VERSION` of the build: semver, no build metadata. |
| `release` | The release id `<build>-<sha7>` (`RELEASE_ID`), or `dev` (`DEV_RELEASE`). |
| `commit` | The 40-hex commit, or null with no git checkout. |
| `builtAt` | ISO time of the build. |

The loaders fill it. `projectSections` (TS, which `lw` and the playground call) and
`make_container` (Python) take each field from its build variable: `LW_VERSION`, `LW_RELEASE`,
`LW_COMMIT` and `LW_BUILT_AT` (`STAMP_VARS`). An unset or empty variable falls back to `VERSION` at
the project root (`0.0.0` when the file is missing), release `dev`, the HEAD commit of the
checkout, and the load time. The project root is the nearest folder with `launchwright.config.ts`
above the current folder. The commit comes from the files of `.git`, a worktree included, with no
git process. A bad variable throws `kernel.stamp.invalid` that names it. A bad `VERSION` throws
`release.version.file`.

`createApp` validates section `stamp` with `stampConfig` and gives an app with no section
`devStamp()`. A module reads it like any section:

```ts
const stamp = app.config.section<Stamp>('stamp');
```

```python
stamp = await container.get(Stamp)          # or: settings.section("stamp", Stamp)
```

`make_container` writes one line `app.start` with `version` and `release` to stderr after the boot.
A CLI command passes `announce=False`, so it writes no line. The ASGI server logs the port.

## Config keys

Config section `kernel`. The sections below explain each key.

Every section is a strict object. `createConfigStore` fails the boot with `config.key.unknown`
for a key that a section does not declare, and names the closest known key. `openObjects(schema)`
lists the objects of a schema that keep or drop an unknown key, and the `extra` key of a section
passes through as it is. In Python, a `SectionModel` refuses an unknown key the same way, and
`ts_keys` names the TS keys that a Python model does not read.

| Key | Default | Meaning |
|---|---|---|
| `kernel.lifecycle.lameDuckMs` | `5000` | The time in which the health check fails before the drain. |
| `kernel.lifecycle.drainMs` | `20000` | The longest time for the drain hooks. |
| `kernel.role` | `all` | `web` serves HTTP only. `worker` runs queue workers and scheduled jobs only. `all` runs both. |
| `kernel.dev` | `false` | True in a `lw dev` process. The project config sets it from `LW_DEV=1`. |
| `kernel.remoteDb` | `false` | The process uses a database that a deployed environment shares. It runs no scheduled job. |
| `kernel.deployedEnvs` | `[]` | The environment names that count as deployed (`app.deployed`). |
| `kernel.localDrivers` | `['fake', 'log', 'memory']` | The driver names that a deployed environment refuses. A driver with `allowsReplicaLocal` passes. |
| `kernel.allowLocalDrivers` | `[]` | `<kind>.<driver>` entries that a deployed environment accepts all the same, such as `mail.log`. |
| `kernel.logLevel` | `info` | Python only: the level of the Python logger. |
| `kernel.sync.timeoutSeconds` | none | The longest time of one blocking call through `to_sync`, in seconds. Only Python reads it, and both kernels check it. A value of 0 or less fails the boot: `kernel.config.invalid` for a TS app, `kernel.settings.invalid` for Python. |

## Sync code

Python only. Product code that has no event loop calls an async module through a
blocking view.

```python
from launchwright.kernel import make_sync_container, to_sync

container = make_sync_container("reports.worker", providers, settings)
reply = container.get(LlmManager).complete(route="text_classify", prompt=prompt)

for item in to_sync(feed).items(topic):
    ...
with to_sync(storage).upload_stream(key) as sink:
    sink.write(chunk)
container.close()
```

| Rule | Behavior |
|---|---|
| Methods | A coroutine method blocks until it ends on the runner loop. A method that returns an awaitable does the same. A plain method passes through. |
| Return values | An async iterator becomes an iterator. An async context manager becomes a context manager. The value that `with` gives is a view when it has async methods. Other values return as they are. |
| Attributes | A non-callable attribute returns as it is. Wrap a nested object with its own `to_sync` call. |
| Same object | `to_sync(to_sync(x))` returns the first view. `to_sync(x).target` is `x`. `to_sync(view, timeout=s)` gives a new view of the same target. The view adds no public method, so a coroutine method `run` of the target blocks like any other. A driver call goes through its own view: `to_sync(manager.driver()).list(prefix)`. |
| Loop | One `SyncRunner` per process runs one event loop on a daemon thread. `SyncContainer.close()` closes the container, and `stop()` drains it first. A container built without `runner` runs on `default_runner` and never stops it, so the other containers of the process keep their loop. A container built with `runner` owns that runner: `close()` and `stop()` stop its loop. |
| In a loop | A call from inside a running event loop raises `kernel.sync.in_loop`. Await the call instead. `await container.aget(T)` resolves a type from async code: the container resolves on the loop of its runner, and `aget` returns the instance itself, not a sync view. |
| Fork | The runner records its process id. After `os.fork`, the child starts a new loop on its first call. |
| Timeout | `to_sync(x, timeout=seconds)` limits each call, and each step of an iterator. The `SyncContainer` gives `kernel.sync.timeoutSeconds` to each of its calls and to each view that `get(T)` returns. The key has no default, so without it a call has no limit. The container never changes the default of the runner, so the shared runner of the process keeps its own. A timeout raises `kernel.sync.timeout` and cancels the coroutine. |
| Errors | The error of the coroutine reaches the caller unchanged. |

`make_sync_container(app, providers=(), settings=None, *, root=None, runner=None, eager=())` reads
`<root>/contracts/apps.json` (`load_apps`). `app` is `<app>` or `<app>.<process>`. The root
defaults to the project root of the current folder. The container wires the providers of the
modules that the process lists (`processes.<p>.modules`), else those of the app, and every
provider without a module name. A module that a wired provider requires joins when its provider
is passed, for the list of a process too. `get(T)` returns `to_sync` of the instance when its class has async methods, else the
instance. `resolve(T)` returns the instance with no view. `get(T)` of a type that only an
unlisted module provides, or that no wired provider gives, raises `kernel.module.not_in_app`. The
message names the type and the key `apps.<app>.modules`. A requirement with no passed provider
fails the build with `kernel.provider.missing`.

Each module that the process starts needs a passed provider. Else the build fails with
`BootError('kernel.module.not_in_app')`, which names the module and the key `apps.<app>.modules`.
Breaking: before, the first `get` of a type of that module failed. Pass the provider
of each listed module, or remove the module from `apps.<app>.modules`.

At start the container resolves each type of `eager` and of `Provider.eager` of each wired
provider. A provider lists the types whose factory reads its config, such as a
settings model or an engine. A failure raises its own error at start and closes the container.
Breaking: a bad config of such a type now fails at start, not at the first `get`. Fix the config
the error names.

```python
class DbProvider(Provider):
    name = "db"
    eager = (DbSettings, AsyncEngine)

container = make_sync_container("reports.worker", providers, settings, eager=[LlmManager])
```

| Error code | Cause |
|---|---|
| `kernel.apps.missing` | `contracts/apps.json` does not exist. Run `lw apps contract`. |
| `kernel.apps.invalid` | The file is not JSON, or an entry has a bad shape. |
| `kernel.apps.unknown` | The app or the process is not in the file. |
| `kernel.apps.runtime` | The app does not have the runtime `python`. |

### The async container of one app

`make_container(providers, settings, *, app=None, root=None, ...)` with `app` builds the async
container of one app or process, for code that runs on an event loop, such as a broker app on
its server loop. It reads `<root>/contracts/apps.json` and keeps the providers that
`make_sync_container` keeps: the modules of the process when it lists `modules`, else those of
the app, every module that one of them requires, and every provider without a module name. It
raises `kernel.apps.unknown`, `kernel.apps.runtime` and `kernel.module.not_in_app` as
`make_sync_container` does. `make_sync_container` builds its container through the same
selection (`app_providers`).

```python
from launchwright.kernel import make_container

container = make_container(providers, settings, app="reports.broker")
```

The result is a plain dishka `AsyncContainer`, so `create_app` and `create_broker_app` take it. A
type of a module outside the app raises dishka's `NoFactoryError`, not the kernel message of
`SyncContainer.get`. The env slice of the process comes from `lw dev` or the deploy target, so the
container needs no slice of its own. Without `app`, `make_container` wires every passed provider,
as before.

## Apps

`createApp({ providers, config, app: 'reports', project })` runs one app of section `apps`.
`project` is the parsed config (`parseProjectConfig`). `app` may name a process,
`reports.worker`. The app wires the providers of the modules that the process lists
(`processes.<p>.modules`), else those of the app, and every provider that is not a project
module. When `config` holds section `apps` from `projectSections`, the app comes from there, else
from `project`.

A module that a started module requires joins the app: `createApp` closes the list
over the `requires` of the passed providers, and `resolveApps` closes it over its `requires`
option, the `requires` of each module manifest. A required module joins when the project
holds it and it has a package for the runtime of the app. `ResolvedApp.added` names the modules
that joined. Breaking: an app can get modules that it does not list. List them, or drop the
module that requires them.

Each started module needs a passed provider. Breaking: `createApp` refuses a started
module with no provider with `kernel.module.not_in_app`. Before, only `app.get` of its token
failed. Pass the provider, or remove the module from `apps.<app>.modules`.

A process `modules` list is a part of the modules of its app. `resolveApps` refuses a
module outside it with `kernel.apps.invalid` that names `apps.<app>.processes.<p>.modules`.
The list of a process closes over `requires` inside the modules of its app: a required module
that the app holds joins, and `AppProcess.added` names it. So a process that lists `audit` gets
`secrets` when its app holds `secrets`. `processModules(app, process)` gives the list of a process.
`appsContract` writes a process `modules` key, the closed list, only when the process sets it. Python `load_settings` and `appModuleKeys(root, app,
find, process)` of module `env` slice a process by it.

| Error code | Cause |
|---|---|
| `kernel.module.not_in_app` | A started module has no passed provider, or `app.get` of a token of a project module that the app does not start, or a provider that requires such a module. The message names the key `apps.<app>.modules`. |
| `kernel.apps.project` | `createApp` got `app` without `project`. |
| `kernel.apps.invalid` | Section `apps` has a bad shape, a module that `modules` does not hold, two apps with one path, or a bad `servedBy`. |
| `kernel.apps.unknown` | The project has no app of that name. |

### The apps contract

`contracts/apps.json` holds the resolved apps for the Python side (`load_apps`, `load_settings`).
`lw apps contract` writes `appsContractText` of section `apps`: two-space JSON with a final
newline. The kernel also builds for edge runtimes, so the file reads and writes live in the CLI. The command is a core command of the CLI, so a project without module `api` has
it. `lw contract` of module `api` writes the same text with `appsContractText`. `lw new` writes
the file too.

`appsContract(apps, sections)` and `appsContractText(apps, sections)` also write `sections`, the
module sections that Python `load_settings` reads when its caller passes none. A value
from an env key is `{ "$env": "<KEY>" }`, which Python reads as `EnvRef("<KEY>")`. Write no secret
value into the file: it is a committed contract. Without `sections`, the file is as before.

`lw apps contract` writes `sections` when the project has a Python app and an env.toml.
It holds sections `kernel`, `env` and each module of a Python app, each merged over
`modules.<name>`. To find the values from env keys, the command loads the config a second time:
each key that the env.toml files declare reads as a marker there, and every other key reads as
unset. So no value of the process environment reaches the file. The second load also evaluates
each project source file that the config imports again, but not a package or a CommonJS file. A
value that reads one declared key whole becomes `{ "$env": "<KEY>" }`. A value that holds a key
inside other text, such as `` `amqp://${process.env.X}` ``, or that JSON cannot hold, is left out,
and the command prints one `sections.<path>` line for it on stderr. For each undeclared key that
a project file of the config reads, set in the shell or not, the command prints one `warning:`
line per section path where its value goes. To find the paths, it loads the config once
more with the undeclared keys as markers. A key whose marker breaks the load, such as in
`JSON.parse`, gets one `warning: the config` line with no path. A read by Node or by a package
alone gets no line. Declare each key that Python needs. A function is left out.
A config that fails to load with the markers gets no sections, and the command prints the reason.

`lw apps contract` prints `apps.<app>: added <m>, <n> (required by its modules)` for each app
whose list closed over `requires`, and `apps.<app>.processes.<p>: added <m>` for each
process. The CLI reads `requires` from the module manifests.
Breaking: after an upgrade, `lw check` reports `apps.contract.stale` for such an app. Run
`lw apps contract` and commit the file.

`lw apps contract --check` writes nothing. It exits 1 and names the first JSON path that differs,
such as `apps.worker.modules`. `lw check` runs the same check (`appsContractDifference`) when the
config has section `apps`, and reports `apps.contract.stale` with the fix. `lw check` runs no
project code, so it compares the apps and keeps the `sections` and `environments` of the file.
Run `lw apps contract` after a change to `apps` or `modules`.

`appsContract(apps, sections, environments)` also writes `environments`: the Python sections of
each overlay of the config key `environments`, with the same `$env` rule. A left-out
value or an undeclared key of an overlay names the path `environments.<env>.<path>`.
`lw apps contract` writes the key only when the config has `environments`, so an older contract
stays current. `lw apps contract --check` compares it as well.

A module of `modules` joins the default list of an app when `hasPackage(module, runtime)` is true.
The default `hasPackage` is true for every module.

## Dockerfile layers

`dockerLayerFindings` reads each stage from top to bottom. A stage that starts `FROM` another stage
continues it, with its layers and its build args.

| Rule | Finding |
|---|---|
| `image.layer-order` | The first dependency install of a package manager runs after a `COPY` or `ADD` of source. |
| `image.stamp-order` | A dependency install, the first or a later one, runs after an `ARG` of `LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` or `LW_BUILT_AT`. |

- An install is `npm ci`, `npm install`, `pnpm install`, `yarn install`, `uv sync`, `uv pip install`,
  `uv pip sync` or `pip install`, or a short form such as `npm i`. uv and pip count as one package
  manager. An install of a tool does not count: `npm install -g pnpm` and `pip install uv`.
- An install of named packages only, such as `pip install awscli`, gives a finding in the wrong place.
  It does not count as the first install, so the install of the project after it is judged too.
- Source is the whole context, a folder outside `vendor/` and `patches/` of the context, or a glob
  that matches such a folder or a code file, such as `src/*.ts`. A code file is one with an extension
  of the fixed list `CODE_FILE` in `services/dockerfile.mts`.
- A file with its full name, a glob of manifests and a `COPY --from` are no source. A path or a glob
  that matches nothing is no source.
- `$LW_APP_PATH` in a path is the option `appPath`, so `$LW_APP_PATH/.nvmrc` is a named file. A path
  with another build arg is source, unless its last part has a file extension. A glob of code files
  is source there too.
- A later install of the same package manager after the source gives no `image.layer-order`: it
  installs the project packages. After a stamp build arg it still gives `image.stamp-order`.
- `# lw-allow image.layer-order: <reason>` in the `RUN` or on a comment line right above it sets `allowed` to the
  reason. A comment with no reason does nothing.

`line` is the start of the `RUN`, and `causeLine` is the line of the copy or the `ARG`. `matches`
takes a source, a plain path or a glob relative to the build context, and gives each file and folder
that it names as `{ path, folder }`. It gets no whole context, no URL and no path with
another build arg. Without `appPath`, `$LW_APP_PATH` counts as another build arg.

## Rules

- `createApp` orders providers by `requires`. It adds a `kernel` provider when the list has none.
- `createApp` validates each provider's config section. A section that is absent is parsed as `{}`.
- `boot()` runs `register()` of every provider first, then `boot()`, both in `requires` order.
  A provider that registers later wins a token. `app.bindings()` shows which provider bound it.
- A missing provider, a provider cycle, a bad config key or a failed `boot()` throws `BootError`.
  The message names the module, the key and the env file (`.env.<env>`, or `.env`).
- A driver reports a bad config key with a zod error, or with a `LaunchwrightError` that has
  `context.key`. `checkDrivers()` turns it into `BootError` with the key `<kind>.drivers.<name>.<key>`.
- The root container is also a scope, so `get` of a scoped token on the app gives one app-wide
  instance. Open a scope with `createScope()` per request or per job.
- `emit()` runs every handler in one new scope, then calls the transport when one is set.
- `defineConfig` checks nothing at import time. `parseProjectConfig` types `name`, `modules`,
  `drivers` (per environment), `tables`, `theme`, `locales`, `check`, `dev` and `harness`. Every other
  top-level key is the config section of a module. `projectSections` merges `modules.<m>` under
  the top-level section `<m>`, and gives `tables` to section `db` when `db.tables` is absent.
  `moduleSections(config)` is that merge step alone. It takes a raw or a parsed config, so a tool
  that reads a few sections, such as `lw dev`, merges them the same way.
- `environments.<env>` holds partial module sections. With `env`,
  `projectSections` merges that overlay over the sections in deep, after `moduleSections` and
  before the `drivers.<env>` picks. An object merges key by key, and any other value, a list
  included, replaces. A pick still applies only where `default` is unset. Without `env`, no
  overlay applies. An overlay cannot remove a key. The key is optional, so a parsed config
  without it is as before.
- Tests sit in `modules/<m>/ts/tests/<tier>/` and resolve the dependencies of their own package.
  A test imports its module by relative path (`../../src/index.mts`) and uses the `z` that the
  kernel exports.
- A file that a browser bundle loads imports no kernel root, because the root loads `node:`
  modules. It imports a subpath: `@launchwrighthq/kernel/errors` (`LaunchwrightError`, `messageOf`),
  `/clock` (`Clock`, `systemClock`), `/html` (`escapeHtml`), `/stamp` (`DEV_RELEASE`, `SEMVER`),
  `/tokens` (`token`, `CONFIG`), `/provider` (`provider`), `/driver` (`BaseDriver`), `/ip`
  (`parseIp`, `formatIp`, `unmapIp`), `/text`, `/fetch`, `/redact` and `/zod-mode`, which exports
  `z` with the mode of a page already set.

## Links

- Reference: [kernel](../../docs/site/reference/modules/kernel.md).
- Guide: [Kernel and Container](../../docs/site/architecture/kernel-container.md).
