# Consumer gaps round 8

## An empty optional env key leaves its setting unset (Python)

What changed: the Python env loader resolves an `EnvRef` to a key that is not `required` and whose
value is empty (`KEY=` in the env file) to "not set". The field is left out and the default of the
section model applies. Before, the setting got the empty string. A `required` key with an empty
value still raises `env.settings.missing`. The TS loader does not change. Module: `env`.

These framework settings read an optional key in a project that wires them with `EnvRef`:

| Module | Settings |
|---|---|
| `gpu` | `WeightUrlSettings.signing_key` (`signingKey`) |
| `llm` | `base_url`, `key_ref`, `default_model`, `tenant`, `dir` |
| `secrets` | `key`, `indexKey`, `current`, `deriveKey` |
| `db` | `tables`, `migrations` |
| `ratelimit` | `store` |
| `lora` | `driver`, `template` |
| `weights`, `gpu-image` | `driver` |
| `proxy` | `fallback` |

Codemod: none.

Manual steps:

1. Find each `EnvRef` of your sections whose env key is not `required` in an `env.toml`.
2. For a key that must hold a value, set `required = true` on the key. An empty value then fails
   the boot with `env.settings.missing`, which names the key.
3. For a setting that relied on the empty string, give the key that value in the section default
   of your own model, or give the env key a value.

Check: start each Python process with the env file of each environment. A broker with an empty
`signingKey` env key now boots with unsigned weight URLs, where it stopped before.

## An error toast goes after 10 seconds, and toasts move away from an open overlay

What changed: an `error` toast with no `timeoutMs` and no `persistent` goes after 10 000 ms
(`ERROR_TOAST_MS`). Before, it stayed until the user dismissed it. The preset `failed` and a
`rateLimited` toast with no wait follow the same timer. While an overlay is open (a `Dialog`, a
`Sheet`, a `Popover` or a dialog built on them), the region of `Toaster` gets the class
`lw-toast__region--clear` and sits at the top center of the viewport. When the last overlay closes,
the region returns to its `placement`. Module: `ui`.

Codemod: none.

Manual steps:

1. To keep every error toast until dismissed, pass `errorTimeoutMs: 0` to `createToastStore`.
2. To keep one toast, pass `timeoutMs: 0` on its push.
3. A test that expects an error toast to stay past 10 s sets `errorTimeoutMs: 0` on its store.

Check: open a confirm dialog, make its action fail, and read the toast at the top center. It goes
after 10 s.

## Changes for code that implements or compares a framework type

What changed: three types gained members. Modules: `gpu-image`, `console`, `proxy`.

| Type | Change | Who must act |
|---|---|---|
| `BuildRequest` of `launchwright.gpu_image` | New fields `cache_from` and `cache_to`, tuples of BuildKit cache references. | A Docker driver of another package must pass each one to its build, and must leave the image in the local store, because the guard reads it there. `cache_refs(request)` of the docker contract checks them and raises `gpu-image.build.invalid`. The contract suite `DOCKER_CONTRACT` covers both fields. |
| `Write` of `@launchwrighthq/console/react` | New members `busyKeys` and `isBusy(key)`. | A hand-written `Write` object, for example in a test or a story, needs both: `busyKeys: new Set()` and `isBusy: () => false`. |
| `ProbeResult` of `proxy` | New optional fields `token` and `status`. | A TS test that compares a whole probe result with `toEqual` now sees `status` on a status fault, and `token` (with `status` for a body token) on a token fault. A Python `ProbeResult` compares the two new fields too. |

Codemod: none.

Manual steps: update each such driver, object and assertion.

Check: `lw check` and the type check of the project exit 0.

## New keys and exports

What changed: these keys and exports are new. Each one keeps the behavior of 0.17 when you do not
set it. Modules: `db`, `gpu`, `weights`, `gpu-image`, `ai-media`, `proxy`, `observe`, `http`,
`client`, `ui`, `console`.

### db

| Key or export | Values | Effect |
|---|---|---|
| `col.json<T>({ type })` | `'jsonb'` (default) or `'json'` | The SQL type of the column. `col.json<T>({ type: 'json', nullAs: 'sql' }).nullable()` is a `json` column that writes an SQL NULL for a Python `None`. |
| `unixSeconds` (TS), `unix_seconds` (Python) | a function | `$defaultFn(unixSeconds)` inserts the seconds since the Unix epoch, with a fraction. The snapshot names it as `runtimeDefault` `unixSeconds`, and `tables.py` gets `default=unix_seconds`. |
| `RuntimeDefault` | adds `'unixSeconds'` | The type of `runtimeDefault` in the snapshot. |

### gpu

| Key or export | Values | Effect |
|---|---|---|
| `versions` of a `[[services]]` entry with `services` (`ServiceSpec.versions`) | a table from a service of the entry to its version | The beat reports `versions[<service>]` for a service with a key, and `version` for each other one. A key outside `services`, a `versions` table on an entry with `name`, or a value outside the version pattern fails the file with `gpu.host.config`. |
| `ServiceSpec.version_of(name)` | a method | The version that the beat reports for one service of the entry. |
| `plan_with_images(plan, images, *, targets=None)` of `launchwright.gpu.placement` | a function | A copy of the fleet plan whose pools take `image`, `base` and `code` from their `gpu-image` target. A target with variants sets `image` from `trusted` and replaces the `untrusted` table with `{ image }`. A target with one variant sets only the field of that variant. A pool with no target stays as it is. |

### weights

| Key or export | Values | Effect |
|---|---|---|
| `strip_meta(lock)` | a function | The lock with an empty `meta` on each set. |
| `with_meta(lock, source)` | a function | The lock with the `meta` of the set of the same name in `source`. It raises `weights.lock.meta_mismatch` when `source` holds a set that the lock lacks, or a set with another digest. |

### gpu-image

| Key or export | Values | Effect |
|---|---|---|
| `[target.<name>] weightsLock` | `true` | The `deps` stage bakes the lock of `gpu-image.weightsLock`, without `meta`, at `/opt/lw/weights.lock`. `B` covers the digests of the sets, so a `meta` edit moves no `B`. A root `.dockerignore` that excludes the out folder needs the line `!<out>/<target>.weights.lock`, else the build fails with `gpu-image.recipe.invalid`. |
| `[target.<name>.variants]` | `trusted = "<repository>"`, `untrusted = "<repository>"` | One target builds one image per variant, with one `B` and one `C`. `variants` beside `repository` or `trusted` on the same target, `trusted = false` included, fails with `gpu-image.recipe.invalid`. |
| `[target.<name>] check` | one line of Python | The `image` stage runs it with `python -B -c` in the interpreter of each family, after the code copy. A failed check fails the build. A target with `check` and no family fails with `gpu-image.recipe.invalid`. |
| `[gpu-image.broker] url` | the URL text, or `{ env = "<KEY>" }` | The env form reads the broker URL from the process env. A key that is not set, is empty or holds no `http` or `https` URL fails with `gpu-image.broker.url` and exit code 2. |
| `[gpu-image.broker] use` | `without-storage` (default) or `always` | `always`: `lw-gpu update --host` takes the overlay through the broker also when the config holds a `[storage]` table. |
| `lw-gpu build --variant <name>` | `trusted` or `untrusted` | Builds one variant of each named target. A target without that variant fails with `gpu-image.target.variant`. |
| `lw-gpu build --release <id>` | `dev` or `<build>-<sha7>` | The release id of `image.json`. Without the option, `lw-gpu build` reads `LW_RELEASE`, then takes `dev`. Another value fails with `gpu-image.release.invalid` and exit code 2. |
| `lw-gpu build --cache-from <ref>`, `--cache-to <ref>` | a BuildKit cache reference, each option may repeat | The `cli` driver passes each one to `docker build`, and adds `--load` when the request holds one. |
| `lw-gpu pull <target> --variant <name>` | `trusted` or `untrusted` | Pulls the image of one variant. |
| `GpuImages.variants(target)`, `GpuImages.tags(target, variant=)` | methods | The variant names of a target, and the tags of one variant. `tags` with no `variant` on a target with variants raises `gpu-image.target.variant`. |
| `GpuImages.build(variant=, cache_from=, cache_to=)`, `GpuImages.pull(variant=)` | arguments | The API form of the command options. |
| `ImageTags.variant`, `BuildResult.variant` | a variant name or `None` | The variant of the tags and of a build result. |
| `image_tags(..., weights=)`, `base_manifest(..., weights=)` | the weights lock | Required for a target with `weightsLock`, else `gpu-image.target.weights`. |
| `HostBrokerSettings.broker_url(env)` | a method | The broker URL, from the text or the env key. |

### ai-media

| Key or export | Values | Effect |
|---|---|---|
| `withholdEnv` of `ComfyServerSettings` | a list of names; a prefix ends in `*` | The server gets the env of the process without each listed name and each name under a listed prefix. |
| `env` | a table | Variables for the server, added after `withholdEnv`. |
| `cwd` | a folder path | The server starts there. A missing folder raises `ai-media.comfyui.spawn`. |
| `logFile` | a file path | The output of the server is appended to the file. |
| `restart` (`RestartSettings`) | `maxRestarts` (`0`), `backoffSeconds` (`5`), `backoffMaxSeconds` (`300`), `stableSeconds` (`600`) | `check()` restarts a server that went down, up to `maxRestarts` times. `0` restarts nothing. |
| `watchSeconds` | seconds, default `0` | Above 0, a daemon thread runs `check()` at this interval. |
| `ComfyServer.state`, `check()`, `require()`, type `ServerState` | `stopped`, `starting`, `ready`, `down` or `failed` | `check()` is one supervision pass and returns the state. `require()` raises `ai-media.comfyui.unavailable` with `retryable: true` in the context unless the state is `ready`. |
| `spawn_process(..., env=, cwd=, log=)` | arguments | The process options of the shared spawn function. |

### proxy

| Key or export | Values | Effect |
|---|---|---|
| `ProbeResult.token` | a fault token | The token that set the fault. |
| `ProbeResult.status` | an HTTP status | The status that set the fault, or the status of the answer whose body held the token. A token in the text of a proxy error gives no status. |
| `faultTokens.TRANSIENT`, scope `TRANSIENT` of `FaultTokens` | a list of tokens | A token of this list sets a `TRANSIENT` fault. The scopes are checked in the order `PROVIDER`, `SESSION`, `TRANSIENT`, and the first match wins. |
| `TokenScope` | a type | `'PROVIDER' \| 'SESSION' \| 'TRANSIENT'`, exported in TS and Python. |

### observe

| Key or export | Values | Effect |
|---|---|---|
| `optional` of the `victorialogs` and the `victoriametrics` driver | `true` | An entry with no `url` (absent or empty) is not built. When `default` names it, `stdout` serves for logs and `none` for metrics. The provider writes one `info` line `observe.driver.unconfigured` with the field `driver` per name. |
| `LogManager.unconfigured`, `MetricsManager.unconfigured` | the names left out | What the manager dropped. |
| `reportUnconfigured()` (TS), `report_unconfigured()` (Python) | a method of both managers | Writes the lines once. The provider calls it at boot. |

### http and client

| Key or export | Values | Effect |
|---|---|---|
| `WEB_DOCUMENT_HEADERS` of `@launchwrighthq/http` | a token of type `DocumentHeaders`, `(html) => Record<string, string>` | A node app binds it, and the document of its mounted web build carries the headers. The binding is read on each request. `Content-Type`, `Content-Length` and `Cache-Control: no-store` of the answer win over the binding. A file answer gets none of the headers. |
| `fallback.headers` of `staticFiles` | a `DocumentHeaders` function | The same headers for a mount of your own. |
| `documentCsp(html, { img, media, connect })` | a function | A `Content-Security-Policy` with one `sha256` source per inline script of the document. Each extra source is an `http` or `https` origin with no path, else `http.csp.invalid`. |

### ui

| Key or export | Values | Effect |
|---|---|---|
| `errorTimeoutMs` of `createToastStore` | milliseconds, default `ERROR_TOAST_MS` | The time of an `error` toast with no `timeoutMs`. `0` keeps it until dismissed. |
| `ERROR_TOAST_MS` | `10_000` | The default above. |
| Class `lw-toast__region--clear` | set by `Toaster` | The region at the top center while an overlay is open. |

### console

| Key or export | Values | Effect |
|---|---|---|
| `className`, `actionsClassName` of `Form` | class names | Added to `lw-console-form` and to `lw-console-actions`. |
| `actions` of `Form` | a node | Content of the actions row, before the submit button. |
| `submitWhenClean` of `Form` | `true` (default) or `false` | `false` keeps the submit button off while `form.dirty` is false. |
| `key` of `useWrite` (`WriteOptions.key`) | `(...args) => string` | Calls with different keys run at the same time. A call whose key runs resolves `undefined` at once. |
| `busyKeys`, `isBusy(key)` of `Write` | a set and a function | The keys that run, and the state of one key. |

Codemod: none.

Manual steps: none. A project that regenerates `tables.py` for a table with the `unixSeconds`
runtime default needs `launchwright-db` of this release in its Python app.

Check: `lw check` exits 0.
