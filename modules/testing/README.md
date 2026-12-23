# testing

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `testing` module gives the test presets, the isolation guards and the test helpers of
Launchwright. A module or a project config file only calls a preset. The presets own the timeouts,
the workers and the order.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/testing` | `import { fakeClock, recordedFetch } from '@launchwrighthq/testing'` |
| TS, `lw test` runner and test targets | `@launchwrighthq/testing/commands` | `import { pickTarget, testCommand } from '@launchwrighthq/testing/commands'` |
| TS, Vitest preset | `@launchwrighthq/testing/vitest` | `import { lwVitest } from '@launchwrighthq/testing/vitest'` |
| TS, Playwright preset | `@launchwrighthq/testing/playwright` | `import { lwPlaywright } from '@launchwrighthq/testing/playwright'` |
| TS, lint rules | `@launchwrighthq/testing/eslint` | `import lwTest from '@launchwrighthq/testing/eslint'` |
| Python | `launchwright-testing` | `from launchwright.testing import FakeClock, recorded_http`; the pytest plugin loads by itself |

The root `@launchwrighthq/testing` holds the test helpers, the config and the provider. A test file
that imports the root loads all of its graph, so the runner and the targets stay in `/commands`.
The guard `tests/guards/root-entry.test.mts` fails when the root reaches them again.

`eslint` and `@vitest/eslint-plugin` are optional peers. The lint rules and `lw test lint` need
both: `pnpm add -D eslint @vitest/eslint-plugin`. Without them, the `eslint` subpath fails with
`testing.eslint` and that command.

The peer range of `eslint` is `^9.0.0 || ^10.14.0`. The lint rules run on ESLint 9 and on
ESLint 10, and `tests/unit/eslint/index.test.mts` lints one file under each major.

## Tiers

The folder after `tests/` decides the tier of a test file. A test never declares its tier.

| Tier | Folder | What it may use |
|---|---|---|
| `unit` | `tests/unit/` | the code under test, fakes, `fakeClock`, `tmpDir`, loopback servers on port 0 |
| `contract` | `tests/contract/` | the same as `unit`, plus recorded HTTP |
| `integration` | `tests/integration/` | real test services, loopback, the binaries that `module.toml [testing] binaries` lists, or `testing.binaries` outside every module |
| `guards` | `tests/guards/` | source files, manifests and lockfiles |
| `e2e` | `tests/e2e/` | Playwright against a running app |
| `live` | `tests/live/` | one real provider, only with `lw test --live <provider>` |

A TS test file is `<tier>/<mirror of the source path>.test.mts`, or `.dom.test.tsx` for jsdom.
A Python test file is `<tier>/<mirror>/test_<module>.py`.

## Vitest preset

The root `vitest.config.mts` of a workspace is `export default lwVitest()`. No package has its own
Vitest config. The preset reads the packages from `pnpm-workspace.yaml` and makes two projects for
each package with test files in tier folders:

| Project | Files | Pool | Environment |
|---|---|---|---|
| `<package>:node` | `tests/<tier>/**/*.test.mts` | `forks`, `--max-old-space-size=1024` | `node` |
| `<package>:dom` | `tests/<tier>/**/*.dom.test.tsx` | `threads` | `jsdom`, `css: true` |

Settings of every project: `isolate: true`, `retry: 0`, `testTimeout: 60000`, `hookTimeout: 120000`,
`sequence.shuffle.tests: true` with the run seed, `unstubGlobals`, `unstubEnvs`, `clearMocks`, and
`restoreMocks: false`. The run sets `allowOnly: false` and `passWithNoTests: false`. The `live`
tier joins the include list only when `LW_TEST_LIVE` names a provider.

A package that needs a Vite plugin exports it from `tests/vitest.plugins.mts`:
`export default { plugins: [...] }`, or a function of `'node' | 'dom'` that returns that object.
The file may set `plugins` and `oxc` only. Any other key, for example `pool`, throws `testing.layout`.
A test file in a tier folder with another suffix than `.test.mts` or `.dom.test.tsx` also throws
`testing.layout`.

A test file under `<package>/tests/` outside a tier folder, or under the old
`modules/<m>/tests/`, stops the run with `testing.layout`.

The Vitest main process loads the preset and the reporter, so no read trace of a test file names
them. The setup file reads their metadata in each test file. A change of the preset therefore runs
every Vitest test again on devbox.

Vite loads the package imports of a config file with Node's type stripping. So the
`./vitest` entry loads the preset through `tsx`.

## pytest plugin

The `pytest11` entry point loads the plugin into every pytest run of an environment with the wheel.
In every run, a test file under `tests/<tier>/` gets the tier marker, the timeout of 300 s, the
shuffle and the guards, and the fixtures `clock`, `seed` and `env` load.

The plugin is strict only in a run that `lw test` starts (`LW_TEST_RUN=1`), or with the ini option
`lw_strict = true`. A strict run adds these checks:

| Check | Code |
|---|---|
| A test file outside `tests/<tier>/` fails collection. | `testing.layout` |
| A hand-written tier marker, or a `live` marker outside `tests/live/`, fails collection. | `testing.layout` |
| A skip, a skip at import, or an xfail that is not strict or has no `SPEC-ID: text` reason fails. | `testing.skip` |
| With the ini option `lw_parametrize_rows = true`, a `parametrize` marker with more than 12 parameter sets fails collection, also for a table that code computes. The contract tier is exempt. | `testing.parametrize.rows` |
| `strict_markers`, `strict_config` and `xfail_strict` are on. | |

A plain `pytest` without `lw_strict` keeps a file outside the tier folders and a skip, so the wheel
does not break the other pytest runs of a project. A project that runs plain `pytest` and wants the
checks sets the option:

```toml
[tool.pytest.ini_options]
lw_strict = true
```

The framework repo sets it in its root `pyproject.toml`, because the devbox gate runs pytest
directly.

The row count is a separate option because a contract suite and a shared case file load their rows
from fixture files, and a fixture file is the place for a large table. The lint rule
`max-parametrize-rows` counts a table written in the test file in every run. A project that wants
computed tables counted too sets `lw_parametrize_rows = true`. The framework leaves it off.

## Host capabilities

A test that needs a feature of the test host declares it. The test never skips when the host
lacks it: the run fails at the start and names the tests.

```ts
import { needs } from '@launchwrighthq/testing';

needs('nft', 'ip');
```

```python
@pytest.mark.needs("nft", "ip", "cgroup2-delegated")
def test_routes_the_namespace(): ...
```

| Capability | The probe passes when |
|---|---|
| `nft` | an executable `nft` is on `PATH` |
| `ip` | an executable `ip` is on `PATH` |
| `cgroup2-delegated` | `/sys/fs/cgroup` is cgroup v2, and the cgroup of the process and its `cgroup.subtree_control` are writable |

`lw test` reads each `needs(...)` call and `mark.needs(...)` marker with plain string arguments
from the text of the planned files. Before the test services start, it runs each probe once on the
target. A missing capability fails the run with `testing.capability.missing` and exit code 2. The
message names the capability, the reason and each test file. A name with no probe fails with
`testing.capability.unknown`. `lw test` gives the runners the present names in
`LW_TEST_CAPABILITIES`.

A runner that `lw test` did not start, such as a devbox step, checks at collection. The pytest
plugin collects the `needs` markers and probes each name once that `LW_TEST_CAPABILITIES` does not
list. A missing one stops the run with a usage error (pytest exit 4) that names each test node.
The Vitest `needs(...)` probes the same way and throws, so the file fails. This check runs in a
strict and in a plain run. Strict mode still refuses every skip.

The registry is `CAPABILITY_PROBES` (TS) and `capabilities.PROBES` (Python), with the same names.
A probe gives null (`None`) when the host has the capability, else the reason. `fakeProbe(reason?)`
and `fake_probe(reason=None)` give a probe for tests, and `checkCapabilities(declared, probes,
known)` and `check_capabilities(...)` run the check. `RunOptions.capabilities` replaces the
registry of a `runPlan` call. The Vitest probe reads `/proc/self/cgroup` with `rawFs().readFileSync`,
which passes the host guard.

## Worker count

```
workers = max(1, min(cpus - 1, floor((min(MemAvailable, cgroup headroom) - 4 GiB) / 1.5 GiB), 16, LW_TEST_WORKERS, DEVBOX_TOKENS))
```

`cpus` is the affinity CPU count (`Cpus_allowed_list` in TS, `os.sched_getaffinity(0)` in Python),
capped by the lowest `cpu.max` quota of the process cgroup and its parents. `LW_TEST_WORKERS=0`
means one worker. A fractional quota rounds down, with a floor of 1.

The cgroup headroom is the lowest value of `min(memory.high, memory.max) - used` over the process
cgroup and its parents, with a floor of 0. `used` is `memory.current` minus `inactive_file` of
`memory.stat`, with a floor of 0, as `docker stats` counts it. The kernel reclaims inactive page
cache before it throttles. A level where both limits are `max` sets no headroom. With no limit,
the memory term uses `MemAvailable` alone. `cgroupHeadroom(lines)` and `cgroup_headroom(lines)`
parse the files, one `<memory.high> <memory.max> <memory.current> <inactive_file>` line per level.

`workerCount(inputs)` returns the count and its inputs, the same fields in both languages: `cpus`
after the quota, `memory` in bytes after the cgroup headroom, `cap`, `env` and `devbox`. The report
prints them:
`workers 5 (cpus 16, memory 12.0 GiB, cap 16, LW_TEST_WORKERS -, DEVBOX_TOKENS -)`.

`testing.workerCaps` gives a pytest marker a lower cap, for a test that starts a JVM or a browser:

```ts
testing: { workerCaps: { jvm: 2 } }
```

`lw test` then runs one pytest pass per capped marker with `-m <marker>` and
`-n min(cap, workers)`, then the other tests with `-m "not (<m1> or <m2>)"`. A cap of 1 runs the
pass in the pytest process (`-n 0`). Each pass is one entry of `runners` in the run record, with its
`marker` and `workers`. A pass that selects no test (pytest exit 5) stays green.

## Isolation guards

The setup file of each migrated project installs the guards before the first test. Each guard
throws `LaunchwrightError` with a code and a message that names the fix.

| Guard | Tiers | Code |
|---|---|---|
| A socket, `tls.connect` or `dns.lookup` to a host other than loopback | all but `live` | `testing.network` |
| A host that the provider of `live(provider)` does not allow | `live` | `testing.network` |
| `child_process` `spawn`, `exec*`, `fork` | `unit`, `contract` | `testing.process` |
| A binary that `module.toml [testing] binaries` does not list, or `testing.binaries` for a test outside every module (`node`, `python`, a stub under the `fixtures/` of the module, a stub that the test wrote in its temp folder and a binary under `node_modules` pass) | `integration` | `testing.process` |
| An `fs` write outside the worker temp root | `unit`, `contract` | `testing.fs` |
| An `fs` read of a `src/` path from test code (product code may read its own data files) | all but `guards` | `testing.fs` |
| A loopback connection to a test service port (`LW_TEST_*_URL`, and `LW_TEST_S3_ENDPOINT` of the devbox MinIO) | `unit`, `contract` | `testing.network` |
| `os.cpus()`, `os.availableParallelism()`, `os.totalmem()`, `os.freemem()`, `os.loadavg()`; in Python `os.getloadavg()`, and `os.cpu_count()`, `os.process_cpu_count()` or `os.sched_getaffinity()` from test code; a read of `/proc` (not `/proc/<pid>/stat` or `/proc/<pid>/cmdline`) or `/sys/fs/cgroup` | all | `testing.host` |
| A timer, a `process` listener or a DOM node in `document.body` that a test leaves open | all | `testing.teardown` |
| `it.fails` without `meta.reason` of the form `SPEC-ID: text` | all | `testing.skip` |
| A skipped or todo test, also `ctx.skip()` at run time | all | `testing.skip` |
| A `beforeAll` hook that throws or times out, so Vitest skips the tests of its suite (the report gives the hook error) | all | `testing.hook` |

A handle belongs to a test when code in the async context of the test opens it: its `beforeEach`
hooks, its body or its `afterEach` hooks. A loop that a `beforeAll` hook started keeps the context
of that hook. So when an app that a file boots in `beforeAll` sets the next timer of its config
refresh while a test runs, that timer does not fail the test.

The env of a worker holds only `PATH`, `HOME` and `TMPDIR` (one worker temp root), `TZ=UTC`,
`LANG=C.UTF-8`, `CI`, `LW_TEST_*`, `DEVBOX_TOKENS` and the worker ID variables (`VITEST_POOL_ID`,
`VITEST_WORKER_ID`, `PYTEST_XDIST_WORKER`, `PYTEST_XDIST_WORKER_COUNT`), and each set name of
`testing.passEnv`, such as `JAVA_HOME`. `lw test` gives that list to both runners in
`LW_TEST_PASS_ENV`. A name with a `SECRET`, `TOKEN`, `PASSWORD` or `KEY` part between underscores
fails the config check: a test reads a fake value, never a developer secret. `PATH` starts with a shim
folder: `claude`, `codex`, `sudo`, `systemctl`, `docker`, `ssh`, `npm`, `gh` and `devbox` exit 127
with a message, unless the module lists the binary. An unhandled rejection fails the run, and the
report names the last test that ran.

The Python guards have these limits:

- `<shell> -c <script>`, `shell=True` and `os.system` start no listed binary by the shell alone.
  The guard splits the script into simple commands at a newline, `;`, `&&`, `||`, `|`, `&`, `(`
  and `)`. It skips shell keywords, builtins such as `set`, `cd`, `echo` and `[`, and leading
  `NAME=value` words. It checks the first word of each other command against the binary list.
  A command word with `$` or a backquote names no binary that the guard can check, so the guard
  refuses it and names the script. A quoted operator, such as `';'`, counts as an operator.
- The `open` audit event carries no `dir_fd`. So `os.open(name, dir_fd=fd)` resolves `name`
  against the working folder, and the write guard checks that path. Use an absolute path, or
  `monkeypatch.chdir` into the folder.
- `guarded()` rebuilds `os.environ` for each test from the env that it saved before the setup of
  that test. A value that a fixture of `module`, `class` or `session` scope sets in `os.environ`
  is gone from the second test of that scope on. The shuffle moves that failure from run to run.
  Set an env value in a fixture of `function` scope, with the `env` fixture or with
  `monkeypatch.setenv` in each test.

A live test reaches the hosts of its provider only. `live(provider)` records the provider for the
file. The hosts come from `module.toml`, else from the recorded files of the provider:

```toml
[testing.live]
stripe = ["api.stripe.com", "files.stripe.com"]
```

Without `[testing.live] <provider>` and without `fixtures/http/<provider>/*.json`, every host that is
not loopback is refused.

The worker env holds no provider key. A live test reads its keys with `liveEnv(required, optional)`
from the git-ignored file `.env.live`: the path in `LW_TEST_LIVE_ENV`, else the first `.env.live`
in the working folder or a folder above it. A worktree under `.claude/worktrees/` so finds the
file of its main checkout. A missing file or key throws `testing.live-env` with the key names.
A live test waits for a real provider, so the lint rules `no-real-sleep` and `no-timeout` do not
apply in `tests/live/`.

## Helpers

| TS | Python | What it does |
|---|---|---|
| `fakeClock(start?)` | `FakeClock`, fixture `clock` | A `Clock` that moves only on `advance(ms)`, `set(iso)` and `runDue()`. Bind it with `app.instance(CLOCK, clock)`. The default start is `2026-01-01T00:00:00Z`. The Python `step(seconds)` moves `now` from sync code and wakes no sleep: a due sleep wakes on the next `advance` or `run_due`. A negative step fails with `testing.clock`. |
| `fakeTimers()` | | Fakes `setTimeout`, `setInterval` and `Date` for third-party timers. `setImmediate` and `nextTick` stay real. |
| `recordedFetch(file)` | `recorded_http(path)` | Answers from a recorded HTTP file. An unmatched request fails with the method, the URL and the closest recorded request. `remaining()` counts unused exchanges. |
| `tmpDir()` | `tmp_path` | An empty folder under the worker temp root, removed after the test. |
| `withEnv(vars, fn)` | fixture `env` | Sets env variables for one call and restores them. |
| `seededRandom(seed?)` | `seeded_random(seed)`, fixture `seed` | Repeatable random values. The default seed is the run seed. |
| `sweep(cases, fn)` | `sweep(cases, fn)` | Runs every row and reports every failing row in one test. |
| `expectGolden(name, value)` | `assert_golden(name, value)` | Compares with `fixtures/golden/<name>`. A mismatch prints the diff and `lw test <file> --update-golden`. The update is refused when `CI=true`. |
| `live(provider)` | `@live(provider)` | `describe` for one real provider. Without `--live <provider>` nothing is collected. |
| `liveEnv(required, optional?)` | | The provider keys of a live test from `.env.live` (see Isolation guards). |
| `workerCount(inputs?)` | `worker_count(**inputs)` | The worker formula above. |

In a DOM test, Testing Library `waitFor` moves the fake timers and every `fakeClock` by one frame
(16 ms) per step.

A DOM test of the `unit` tier runs on `fakeTimers()` with no call of its own, so a `waitFor` or a
`findBy` ends after 1 s of fake time and not of wall time. Each step lets
a running `import()` finish first, so a lazy page needs no preload. Load a heavy chunk in
`beforeAll`, so its load does not count against the test timeout. Other real I/O does not land in
fake time, and the error of a failed wait says so.

On the fake timers, a 0 ms timer that a timer callback sets is due 1 ms later
(`@sinonjs/fake-timers`). So a library flush that runs that way, such as the `gridReady` event of
ag-grid, fires only after the test moves the clock by 1 ms or more. Call
`await vi.advanceTimersByTimeAsync(1)`, or wait with `waitFor`, which moves the clock 16 ms per
step. `vi.advanceTimersByTime(0)` does not fire it.
A unit DOM test that runs third-party timers outside a wait, such as a server render that streams,
calls `vi.useRealTimers()` in `beforeEach`.

## Recorded HTTP

One JSON file per case, at `fixtures/http/<driver>/<case>.json`, read by both languages:
`{ "format": 1, "driver", "recorded", "exchanges": [{ "request", "response" }] }`.
`recordExchanges(driver, fetch, clock)` keeps the exchanges of a live run with only the
`content-type`, `idempotency-key` and `*-version` headers. `redactRecording(rec, secrets)` replaces
each secret value from `env.toml` (`secretsFromEnvToml`) with `<redacted:KEY>` in the URLs, the kept
headers and the bodies. It finds the raw value, its URL, form and JSON encodings, its base64 form,
and a base64 run that decodes to `user:<secret>`. `writeRecording` refuses a file that still holds
any of these forms. `liveRecorder(provider, case, { root, keys })` redacts the value of each live
key in `keys` from the live env file that `liveEnv` reads, whether or not `env.toml` marks it
secret. It also redacts the `env.toml` secrets from that file or the env. When the live env file is
missing or has no value for a live key, it refuses to write the file.

## Run records

`services/record.mts` holds the types of a `lw test` run record: `RunRecord`, `Plan`,
`PlannedPackage` and `FileResult`. With `LW_TEST_RECORD_DIR` set, the Vitest reporter writes three
files into that folder: `vitest-junit.xml`, `vitest-files.json` (a `FileResult[]`; a file outside the tier
folders has the tier `null`) and `vitest-summary.json`
(`{ "skips": n, "xfails": [{ "test", "reason" }], "seed": n, "workers": WorkerReport }`, the same shape
as `pytest-summary.json`). The reporter prints the run seed at the start and at the end, and the line
`skip 0   xfail 1 (QUEUE-7: lease lost on failover)`.

The Playwright runner writes `playwright-files.json` and `playwright-summary.json` of the same
shapes. The `runners` list of a record holds one entry per runner pass. A pytest pass of
`testing.workerCaps` adds its `marker` and `workers`.

## The `lw test` command

```
lw test [paths | modules | apps ...] [--all] [--failed] [--base <ref>] [--local | --devbox | --target <name>]
lw test plan [same selection]
lw test --direct [paths | modules | apps ...] [--tier <list>] [--repeat <n>] [--stress] [--seed <n>]
        [--shard <i>/<n>] [--list [--count]] [--live <provider> [--record]] [--update-golden] [--coverage] [--args-from-env]
lw test lint | services | gc | targets | rules
```

`lw test` runs `devbox verify`, and devbox owns the selection. It carries a step whose inputs did not
change, and gives a test step only the test files that read a changed file. `--local` runs
`devbox verify --local` on this machine, and `--devbox` runs `devbox verify` on a devbox host, so both
select the same files. Without a flag, `targets.default` picks the place. The words become arguments
(`services/devbox-selection.mts`):

| Words of `lw test` | Arguments of `devbox verify` |
|---|---|
| none, `--all`, `--gate`, `--base` or the project root | none: every step runs or is carried |
| a test file | `--file <path>` |
| a module, an app, a package, a folder or a source file | `--step <name>` for each test step of the folder, else of its package |
| `--failed` | `--failed` |
| `lw test plan` with any of these | the same, with `--plan` |

`lw test` starts the runners itself in these cases:

| Case | Reason |
|---|---|
| `--direct` | A step of a gate uses it, so no gate starts a second gate. |
| `DEVBOX_WORKERS` is set | The run is inside a devbox step, which devbox already selected. |
| `CI=true` with no place flag | CI has no devbox trace, so a shard job runs its tests in full. |
| `--list`, `--args-from-env` | The caller asks for the plan, or runs this command on a target. |
| `--tier`, `--repeat`, `--stress`, `--seed`, `--shard`, `--live`, `--record`, `--update-golden` or `--coverage` | `devbox verify` has no such option. With `--devbox`, the run goes through `devbox run`. |
| no `.devbox/steps` or no installed devbox client | `lw test` prints a line that names `lw test targets sync`. With `--local`, this is a usage error. |

A run that starts the runners itself plans its files by package:

| Selection | Plan |
|---|---|
| A test file, a folder, or a source file | Those test files, or the tests that mirror the source path: `ts/src/<rel>.mts` gives `ts/tests/<tier>/<rel>.test.mts`. |
| A module, an app, a package, or `.` in a package folder | Every test of the package, both language sides, and the `guards` tier of every package. |
| Nothing, `--all`, `CI=true` | Every test. |

A selection of paths adds no guard. A selection without a test exits 2 and names the selection.

The run starts the test services for the `integration` tier, runs Vitest with the plan files, then
pytest with `-p launchwright`, `LW_TEST_RUN=1` and the plan files, then Playwright for the e2e
files. Before the services start, it probes the host capabilities that the planned files declare
(see "Host capabilities"). It writes the record `.lw/test-runs/<id>.json` (the last 20 stay) and
prints the report.

While a runner runs, it appends one file result line to a progress file in its record folder as
each test file ends: the Vitest reporter to `vitest-progress.jsonl`, the pytest plugin to
`pytest-progress.jsonl`. On SIGTERM, `lw test` sends SIGTERM to the runner, and SIGKILL 5 s later
when the runner still runs. No other runner starts. The record then keeps the files of the progress
files, and every other file of the run gets the status `unfinished`. The run is `stopped` and exits
143. Playwright writes no progress file, so its files of a stopped run are `unfinished`.

A `*.e2e.mts` file in `tests/e2e/` maps to the runner `playwright`. The default tiers leave `e2e`
out, so `--tier e2e` (or a list that holds it) plans these files. For each package that holds
planned e2e files, `lw test` runs `npx playwright test <files> --reporter=list,json` in the package
folder. It reads the JSON report into the file results of the record. A package without
`playwright.config.mts` (or another `playwright.config.*`) fails the run with `testing.e2e.config`
before any package runs. Exit codes: 0 green, 1 a test failed, 2 a guard, plan or
service error, 3 a runner or a worker crashed, 143 SIGTERM stopped the run.

A run that does not exit 0 prints the result record as its last stdout line. A green run prints
none.

```
verify: failures {"test": {"code": 1, "attributable": true, "failedFiles": ["modules/cache/ts/tests/unit/keys.test.mts"]}}
```

| Field | Value |
|---|---|
| `code` | The exit code of `lw test`. |
| `attributable` | `true` for exit code 1 with one failed file or more. `true` for exit code 3 when the record names the file of each crash: a file crashed, and each runner that exited with a code other than 0 has a failed or crashed file. A run of those files alone then repeats each failure. Exit code 2, a crash that names no file, and exit code 143 give `false`. |
| `failedFiles` | The failed and crashed test files, as sorted paths from the project root. Empty when `attributable` is `false`, except for a stopped run. |
| `unfinishedFiles` | Only for a stopped run (exit code 143): the files that did not end, sorted. A reader that does not know the key ignores it. |

The land command of agent-harness reads the last record of its gate log (`ah land-results`). With
`harness.land.probeCommand` set to the test command, it runs the failed files on the merged base.
On a remote target, `lw test` drops a record line that the target prints, and prints its own
record of the step `test`. When the target record holds a failed step that is not attributable,
such as a lint step, the `test` entry is not attributable either. A run with `--args-from-env` prints no result record: its caller
prints it. `services/gate-result.mts` holds the format (`gateResultLine`, `parseGateResultLine`).

| Option | What it does |
|---|---|
| `--failed` | Runs `devbox verify --failed`: the failed and unfinished test files of the newest gate of this branch, and its failed plain steps. It takes no path. With nothing to run it exits 0. With `--direct`, it runs the failed, crashed and unfinished files of the newest record in `.lw/test-runs/`, and the plan when that record has none. |
| `--repeat <n>` | Runs the files `n` times, each time with a new seed, and stops at the first red seed. |
| `--stress` | Runs one busy loop per CPU at the lowest priority during the run. |
| `--shard <i>/<n>` | Runs shard `i` of `n`. The split goes by file size, so every machine makes the same split. |
| `--list [--count]` | Prints the plan files, or their count, and runs nothing. |
| `--live <provider>` | Runs only the `live` tests that name the provider, with `LW_TEST_LIVE`. `--record` sets `LW_TEST_RECORD_HTTP=1`: `liveRecorder(provider, case, { root, keys })` then writes `fixtures/http/<provider>/<case>.json`. |
| `--update-golden` | Sets `LW_TEST_UPDATE_GOLDEN=1`. It is refused when `CI=true`. |
| `--coverage` | Passes `--coverage` to Vitest and `--cov` to pytest. |
| `--args-from-env` | Adds the arguments of `LW_TEST_ARGS`, a JSON list, to the other words, and prints the record line `::lw-test-record::<base64 of the record JSON>` last on every exit. An exit before the run (a usage or plan error, `nothing to test`, `--list`) prints a record with no file. It also writes the record JSON to `.lw/test-runs/remote/record.json`, a fixed path that a workflow uploads as an artifact. A remote target uses it. |
| `--local`, `--devbox` | Runs the gate on this machine, or on a devbox host. `--target local` and `--target devbox-ssh` are refused with the flag to write. |
| `--target <name>` | Runs the tests on another test target: `devbox-runpod`, `actions`, `fake` or a target that a project registers. |

The report warns about a commit since the base that removes or changes an `expect` or `assert` line
in a test and changes no source line (spec 2.14). A commit that only adds tests gets no warning.

The framework repo has no `launchwright.config.ts`. There, `pnpm lw-test` runs
`tools/repo/test.mts` with the config of `tools/repo/framework-config.mts`, and the `test` script
of a migrated package runs that file with `.`.

## Generators

`lw` carries these commands, so they run in the framework repo and in a project. Each one stops
before the first write when a file exists or a name is wrong, and exits 2.

| Command | What it writes |
|---|---|
| `lw make:test <source> [--tier <tier>]` | The test at the mirror path: `ts/src/services/keys.mts` gives `ts/tests/unit/services/keys.test.mts`, `py/src/launchwright/gpu/services/placement.py` gives `py/tests/unit/services/test_placement.py`. One `describe` and one failing `it` per export, the test app with the module providers and `fakeClock`, and the factories of the package in a comment. With `--tier contract`, the driver joins `tests/contract/<kind>.test.mts`. In a project, `apps/api/src/routes.mts` gives `apps/api/tests/unit/routes.test.mts`, and a TS file outside every `src/` folder gets its test in `tests/<tier>/` at the project root: `scripts/seed.mts` gives `tests/unit/scripts/seed.test.mts`. |
| `lw make:contract <module>.<kind>` | `fixtures/contract/<kind>.cases.json`, the suite in `ts/src/testing/contract.mts` and `testing/contract.py`, and `tests/contract/<kind>.test.mts` and `test_<kind>.py` on the fake driver. A second kind joins the existing suite files. |
| `lw make:fixture http <driver> <case>` | An empty recorded file `fixtures/http/<driver>/<case>.json` in the module that has the driver, or in the project. |

`lw make:module` writes the provider test through `make:test`. `lw make:driver` runs
`make:contract` for a new kind and adds the driver to the contract test. The tier templates are
data in `ts/src/services/templates/`, one file per tier, exported as `TEMPLATES`.

## Anatomy checks

`checkTestAnatomy(root, 'module' | 'project', { ignore? })` holds the test checks of
`lw module check` and `lw check`. In the project scope, `ignore` lists folders and files from the
root that the check leaves out (config `check.ignore`). `outsideFolders(paths)` gives the path test
that `testing.exclude` and `check.ignore` share. `compareContractNames(moduleDir)` holds the contract name check of spec 2.12.
In a project, the tests of each package sit in `<package>/tests/<tier>/`. The packages are
`apps/*`, `packages/*`, the folders of the npm `workspaces` or `pnpm-workspace.yaml` globs that hold
a `package.json`, and the `[tool.uv.workspace] members` of the root `pyproject.toml`. A package may
sit at any depth, such as `apps/admin/ui`. The nearest package that holds a test file owns it.
The tests of the whole project, such as a round trip across modules, sit in `tests/<tier>/` at the project root.

In a git checkout, the project check reads the files that
`git ls-files --cached --others --exclude-standard` lists, so a git-ignored file gives no finding.
Outside git, or without git on the path, the check walks the folders and also skips `venv`. Any
other git failure stops the check with a `testing.anatomy` error. Both lists leave out
`node_modules`, `dist`, `.venv`, `vendor`, `__pycache__` and dot folders.

| Rule | Finding |
|---|---|
| `tests.root` | `tests/` at the module root. |
| `tests.misplaced` | A test file outside a tier folder, also in `support/`, where `lw test` never runs it. The message names the expected path. |
| `tests.suffix` | A TS test file in a tier folder without `.test.mts` or `.dom.test.tsx`, or a Python test named `<module>_test.py`. A Playwright file `<name>.spec.ts` or `<name>.spec.mts` that imports `@playwright/test` gets the path `tests/e2e/<name>.e2e.mts`. |
| `tests.helper-folder`, `tests.helper`, `tests.data` | A helper outside `support/`, or data outside `fixtures/`. |
| `tests.beside-source` | A test file under `src/`. |
| `tests.fixtures-code` | A `conftest.py` in `fixtures/`. |
| `tests.network-client` | A Python dependency on a C network client, such as `psycopg2` or `grpcio`, without a wrapper in `module.toml [testing] wrappers = { "<dist>" = "<path>" }`. `psycopg` needs none: the plugin wraps it. |
| `contract.cases-file`, `contract.missing`, `contract.extra` | A suite without a cases file, a behaviour case that a language suite misses, or a suite case that the file does not list. A case with `input` and `expect` needs no code. |
| `contract.computed` | The suite builds case names in code (a template, a spread, a comprehension), so the check cannot find a missing name. Spell each name as a plain string. A TS suite may spread a helper of the same file that returns a list of plain names: `...stateCases(...)`. |

A test file is any `*.test.*`, `*.spec.*`, `*.e2e.mts`, `test_*.py` or `*_test.py` of the tree,
outside `fixtures/`. A warning keeps exit code 0.

## Agent rule, skill and hooks

`harness.toml` gives `lw harness sync` these items (spec 2.15):

| Item | What it does |
|---|---|
| Rule `testing` | `assets/rules/testing.md`, written to `.claude/rules/lw/testing.md` for `**/tests/**` and `**/testing/**`. It shows the tiers, the names, the rules for test content, the timeouts and the worker formula through `{{lw:testing.<key>}}`. `lw test rules` prints the same text. |
| Skill `lw-testing` | The decision table "where does this test go", the test path of each tier and the skeleton of each tier from the `lw make:test` templates. |
| Hook `test-runner-guard` | PreToolUse on Bash, on by default, for Claude Code and Codex. It denies `vitest`, `npx vitest`, `pnpm vitest`, `pytest`, `uv run pytest` and `python -m pytest`, and names the `lw test` command for the same paths: `uv run pytest modules/queue` gives `lw test queue`. |
| Hook `test-lint` | PostToolUse on Write and Edit (Codex: `apply_patch`). After an edit of a TS or Python file under `tests/`, it runs `<testCommand> lint <file>` and sends each finding back as a block. A lint run that cannot finish is a hook error. |

The hooks read `testCommand` of the `harness` config (default `lw test`). The framework sets
`pnpm lw-test`, and the deny then names both commands. The rule and the skill write each command
with `{{lw:harness.testCommand}}`. The guard skips the body of a heredoc, so a commit message that
names `pytest` passes.

`lw test lint` runs in the folder of `tests-baseline.json`, else of `launchwright.config.ts`, else
the git root. Without a baseline, `directTime` is empty. With no file argument, it gives ESLint and
the Python check every test file that the plan of `lw test --all` finds: the tier folders of each
workspace package and of the project root, without the folders of `testing.exclude`. The
`--all` option of `python -m launchwright.testing.services.lint` keeps its glob of `modules/*/py` for the
framework gate.

The Python check holds the rules that ruff cannot express. `lw-test/no-random` flags a call of any
function of the `random` module, `random.Random()` with no seed, `random.SystemRandom`, and any
`numpy.random` function but `default_rng(<seed>)`. `random.Random(seed)` passes.
`lw-test/max-parametrize-rows` counts a literal table, and the pytest plugin counts a computed one
at collection (see "pytest plugin").

`lw-test/no-restated-name` flags a test docstring (Python) or the leading comments of an `it` body
(ESLint) that only repeat the test name. Both sides are lowercased and split on each character that
is not a letter or a digit. The words `test`, `tests`, `it`, `should`, `a`, `an` and `the` are
dropped. The text restates the name when each of its remaining words is a word of the name. The
fix is to delete the docstring or the comment, or to say what the name cannot: a reason, a unit or
a source.

In the framework repo, two guards tests keep `directTime` shrinking (spec 2.9.4).
`ts/tests/guards/tests-baseline.test.mts` fails on a path outside its fixed ceiling and on a listed
TS file that no longer reads time directly. `py/tests/guards/test_tests_baseline.py` fails on such a
Python file. `lw test lint --baseline-write` removes the clean files.

The parsed `testing` section holds the preset values as fixed keys. A project leaves them out; a
value that differs from the preset fails the config check.

| Key | Value |
|---|---|
| `timeouts` | `vitest.test` 60, `vitest.hook` 120, `pytest.test` 300, `playwright.test` 60, `playwright.expect` 10, in seconds. The presets read them from `TIMEOUTS`. |
| `workerFormula` | The worker formula as text, from the numbers of `workerCount`. |
| `tiers`, `names`, `rules`, `placement` | Markdown tables: the tiers with the sentence of each template, the names of spec 2.6, the content rules of spec 2.14 with the lint rule of each, and the test path of each tier. |
| `skeletons` | Markdown: the test file of each tier from the templates, for an example source. |

## Test targets

A test target is the place where `lw test` runs (spec 2.17). Driver kind `testing.target`
(`TestTarget`, spec version `1`): `run(args, { cwd, onLine })` gives a `TargetResult`, either
`{ kind: 'ran', code, record }` or `{ kind: 'infra', code, message }`. An infra result is never a
test result.

| Target | Where the tests run | Capabilities |
|---|---|---|
| `local` | this machine, through `devbox verify --local` | `services`, `reports` |
| `devbox-ssh` | a deployed devbox server of `DEVBOX_TARGETS`, through `devbox verify` | `services`, `reports`, `isolated` |
| `devbox-runpod` | a rented RunPod CPU pod, through `devbox verify --target runpod` | `services`, `reports`, `isolated`, `rented` |
| `actions` | the `gate` workflow on GitHub Actions, through `gh` | `reports`, `isolated`, `rented` |
| `fake` | nowhere; it prints `output` and `record` and exits with `code`, or gives the result `infra` | all |

The target of a run is the one of `--local`, `--devbox` or `--target`, else `local` with `CI=true`,
else `targets.full` for `--gate`, else `targets.default`. `--list` always runs here. `lw test plan`
asks devbox for its plan. A remote record goes to `.lw/test-runs/`. An infra result exits 2, runs
nothing here, and names the command `lw test ... --local`.

A target from `targets.default` or `targets.full` that finds no devbox falls back to this machine.
The infra codes are `no-client`, `local-fallback` or `devbox-64`, `unreachable`, and
`no-target` or `devbox-72`.
`lw test` prints `target <name> found no devbox, so the tests run on this machine`, runs the tests
here, and keeps the reason in the warnings of the record. A target that a flag names never
falls back, and every other infra code still exits 2.

The devbox targets run the devbox client that the package manager installs: the devDependency
`"@launchwrighthq/devbox-client": "github:launchwrighthq/devbox-client#v<version>"` puts it at
`node_modules/.bin/devbox`. A linked git worktree without that file uses the one of its main
checkout. The default pin is 4.15.0, the first release that reads the `.devbox/steps` of `lw test targets sync` and selects by the stored passes of each test file. From 2.0.0 on, the protocol of a release is its major, so 4.x
speaks protocol 4. No client gives `infra no-client`. Before each run the targets read
`devbox version`. The client must be the pin or a later release of its major, on the protocol of
the pin. Any other client gives `infra client-version`: an older release, a 2.x client (protocol 2), a 1.x client
(protocol 8), a 6.x client (protocol 7), the next major, and a pre-release such as `3.0.0-rc1`. Each `devbox verify` and `devbox run` call gets `DEVBOX_STRICT=1`.
`devbox-ssh` adds `--target <target>` when its config names a target,
and an empty `DEVBOX_RENT`, so it never rents a machine. `devbox-runpod` adds `--target runpod` and
the RunPod settings (`DEVBOX_RUNPOD_CPUS`, `_MAX_HOURLY`, `_IDLE_SECONDS`, `_REGIONS`).

`lw verify` passes `--gate` with `--base`: devbox carries the steps whose inputs did not change, so
the target drops `--base`.

`lw test exec [--local | --devbox | --target <name>] <command>` runs one `bash -c` command on the test
target and exits with its code. A devbox target runs it through `devbox run -- bash -c`, and `local`
runs it here. A devbox code (64 to 79) is an infra result, and `lw test exec` exits 2. A `ci.gate`
step with `on: 'target'` runs through it.

A runner option runs `lw test` in the devbox workspace through `devbox run`. The
script first runs `uv sync --all-packages --frozen` when the project has `uv.lock`. Then it runs
`<targets.devbox.command> --direct --args-from-env` with the words in `LW_TEST_ARGS`. The
result comes from the record line that this run prints last. A devbox
code (64 to 79) without a record line is an infra result.

The result of a gate comes
from the exit code of `devbox verify` and from `devbox result --json`. Strict mode moves the codes
that devbox chose itself to 64 to 79, so any other code is the code of the first failed step:

| Exit code of `devbox verify` | Result |
|---|---|
| 0 | a green record |
| 143, SIGTERM stopped the gate | a stopped record: code 143, with the failed files and, when `devbox result --json` lists them in `unfinished_files` (each with `step` and `path`), the unfinished files |
| a failed step with code 1 | a red record: code 1 |
| another code of 128 or more, with no step failed with code 1 | a crash record: code 3 |
| any other code | an error record: code 2 |
| not 64 to 79, `devbox result --json` gives no record, and the gate printed its `devbox: red (...)` verdict line | the record of the verdict line: each failed step it names, with the exit code of `devbox verify`, and a `devbox infra` warning that names the missing record. The failed files and logs are only in the output of `devbox verify`. |
| not 64 to 79, and `devbox result --json` gives no record and the gate printed no red verdict line, or the record is from before the gate | `infra no-record` |
| 64 to 79 | `infra <name>` of the last `::devbox-infra::<name>` line, such as `cancelled` for 79, a cancel by a newer gate of the checkout; else `unreachable` for 67; else `devbox-<code>` |

The record holds the failed test files of every failed step, one warning per failed step with the
command that prints its log (`devbox result --log <step>`), and the last `devbox: green` or
`devbox: red` line of the client as the plan reason. Each `::devbox-infra::<name>` line adds a
warning, which makes the code 3 except for a red or a stopped run. `devbox result` gives no plan,
seed, worker count or passed file, so the record of a devbox run holds none.

A SIGTERM to `lw test` during a devbox run goes on to `devbox verify` or `devbox run`, and SIGKILL
follows 60 s later when the client still runs. The client cancels its gate, writes the record of
the stop and exits 143. `lw test` then saves the stopped record, prints its `verify: failures`
line and exits 143. A run through `devbox run` that the stop ends before its record line is
`infra no-record`. A run with `--failed` and a runner option reads the local record and names its
failed and unfinished files, because `devbox run` has no `--failed`.

The `local` target without devbox and the `fake` target read the record line that the run prints
last, and the `actions`
target reads the record file of the workflow artifact. No record line is `infra no-record`, and a
code that differs from the code of the record is `infra exit-mismatch`. A record comes from
another process or machine, so `lw test` checks it before it writes or prints it: the id is a
file name of letters, digits, `.`, `_` and `-` (at most 128 characters, no `..`), names are at
most 256 characters with no control character, texts at most 65,536 characters, and the line at
most 64 MiB. A record that fails a check gives `infra bad-record`, and nothing is written.

The `actions` target refuses a dirty tree (`infra dirty-tree`) and a branch that is not pushed
(`infra not-pushed`). It runs `gh workflow run <workflow> --ref <ref> -f lw_test_args=<json> -f lw_dispatch_id=<id>`
with a new id per run, and follows the run whose name holds `lw test <id>`. It
prints the `gh run watch` progress and the log of `gh run view --log`. The Actions runner consumes
each log line that starts with `::`, so the record line never reaches that log. The target reads
the record from the workflow artifact `lw-test-record` instead:
`gh run download <id> -n lw-test-record -D .lw/test-runs/actions/<id>`. The workflow job uploads
the file `.lw/test-runs/remote/record.json` that `--args-from-env` writes. The artifact holds
`record.json` at its root, or one folder per shard job with its `record.json` and `count.txt` at
the root. The shard plans must add up to the number in `count.txt`, else `infra shard-count`. The
target merges the shard records into one. A run with no artifact, or an artifact with no
`record.json`, gives `infra no-record`, and `lw test` says that the record is missing.

`lw test targets list` prints each target, its capabilities, its role (`default`, `full`) and its
settings. `lw test targets sync` writes `.devbox/config.env`:

| Key | Value |
|---|---|
| `DEVBOX_PROJECT` | the name in `package.json`, else in `pyproject.toml` |
| `DEVBOX_WANT_TOKENS`, `DEVBOX_MIN_TOKENS` | `wantTokens` and `minTokens` of `targets.devbox`; no key when unset, and the devbox client then asks each host for what it can grant |
| `DEVBOX_SETUP` | `targets.devbox.prepare`, then `devbox_install_locks`, then `targets.devbox.setup`, then `playwright install chromium` when `DEVBOX_REQUIRES` holds `playwright-deps` (in the framework repo through the `qa` package), joined with `&&`; no key when only `devbox_install_locks` is left. `devbox_install_locks` is the default install of devbox: `pnpm install --frozen-lockfile`, `npm ci`, `yarn install` or `uv sync --locked --all-packages` for each lockfile |
| `DEVBOX_SETUP_INPUTS` | the lockfiles at the project root, then `targets.devbox.setupInputs`: devbox installs only the lockfiles, and skips the setup while each input is unchanged since the last setup |
| `DEVBOX_SETUP_OUTPUTS` | `~/.cache/ms-playwright` when the setup installs the browsers, then `targets.devbox.setupOutputs`; no key when empty. The CI workflow caches these paths with the `node_modules` and `.venv` that devbox installs (beside each lockfile and in each pnpm workspace member), and devbox skips the setup only when each one exists |
| `DEVBOX_REQUIRES` | the `[testing] binaries` of every module and `testing.binaries`. `name=version` is an exact pin, else `name`. A Playwright browser binary (`chrome-headless-shell`, `ffmpeg-linux`) gives `playwright-deps`: devbox checks the system libraries, and `DEVBOX_SETUP` installs the browsers |
| `DEVBOX_SERVICES` | the `[testing] services` of every module and `testing.services`, in the order `postgres redis rabbitmq minio`; no key when none lists one |
| `DEVBOX_SERVICE_ENV` | the variable of each service: `postgres=LW_TEST_DATABASE_URL`, `redis=LW_TEST_REDIS_URL`, `rabbitmq=LW_TEST_RABBITMQ_URL`; MinIO gives three: `minio=LW_TEST_S3_ENDPOINT`, `minio-access-key=LW_TEST_S3_ACCESS_KEY`, `minio-secret-key=LW_TEST_S3_SECRET_KEY` |
| `DEVBOX_ENVIRONMENT` | the shell line that the gate runs before the first step: `LW_TEST_RUN_ID`, a run id with a random part; with `postgres`, `LW_TEST_DATABASE_URL` as `postgresql://`, because the host gives `postgresql+psycopg://`; with `rabbitmq`, `LW_TEST_RABBITMQ_API_URL`, the management API of the host's broker; with `minio`, `LW_TEST_S3_URL`, the endpoint with the two keys in the user part; with `testing.binaries`, `LW_TEST_BINARIES`; with `testing.passEnv`, `LW_TEST_PASS_ENV`; then each `NAME=value` word of `targets.devbox.environment` |
| `DEVBOX_VITEST_MAIN_FILES` | the files that the Vitest main process loads: each `vitest.config.*` and `vitest.workspace.*` of the project root and of a workspace package, the local files that they import, the files of their `setupFiles` and `globalSetup`, then the pattern `**/tests/vitest.plugins.mts`, which the `lwVitest` preset loads. After a lockfile edit, devbox runs a Vitest step in full only when one of them imports a changed package. Sync reads the text of the configs and runs none, so it does not see a path that a config computes |
| `DEVBOX_FORWARD_ENV` | `targets.devbox.forwardEnv`, separated by spaces: the names that the devbox client passes from your shell to the workspace; no key when empty |
| `DEVBOX_GIT_OBJECTS` | `targets.devbox.gitObjects`, `none` or `head`, when set: from devbox 4.16.0 the workspace gets no git object, and `head` sends the current commit for a test that reads it, such as `git rev-parse HEAD:<dir>`; an older client refuses the key |
| `DEVBOX_RUNPOD_IMAGE` | the `image` of the `devbox-runpod` target, when set |
| `DEVBOX_PROVISION` | the `provision` of the `devbox-runpod` target, when set: a command that the pod runs as root before `DEVBOX_SETUP` |

`lw test targets sync` also writes `.devbox/steps`, the steps that `devbox verify` runs:

| Step | One per | Command |
|---|---|---|
| the name of the `ci.gate` step | step of `ci.gate` | its `cmd`, with `node_modules/.bin` on `PATH`. `when` becomes `inputs=`, and `after` stays. Without `when`, devbox traces the files that the step reads |
| `ts:<package>` | package with Vitest tests | `vitest run --config <root config> --project '<package>:*'` in the package folder |
| `py:<package>` | package with pytest tests | `uv run --no-sync pytest` in the package folder |

A test step has `retry=1`: devbox runs its failed test files once more in the same gate, and
reports a file that passes then as flaky. The steps of the modules whose `[testing] services` name
`redis` or `rabbitmq` run one after another, because worker `<n>` of each step owns the same Redis
database and the same RabbitMQ vhost. devbox appends the ledger plug-in, the worker option and the
test files to a test step, so no Vitest config names a worker count or the ledger.

`targets.devbox.steps` adds attributes to a generated step, by its name or by a prefix that ends
in `*`. A later entry wins, and the `after` lists add up:

```ts
steps: {
  'ts:*': { memory: '2G' },
  'ts:web': { after: ['build'], workers: 4, prepare: 'node build.mjs', services: [] },
}
```

`memory` is the peak of a step, and the peak of one worker of a test step. `workers` is the fewest
workers that the step starts with. `prepare` runs before the test runner, in the package folder.
`services` replaces the test services of the step. A key that matches no step fails the sync.

The project owns the lines from `# devbox:custom` on, and sync keeps them as they are. Write a step
there that comes from no test folder and no `ci.gate` step. The format is in the README of
`@launchwrighthq/devbox-client`, "The steps of a gate". A `.devbox/steps` with no such line and no
generated header is the project's own file: sync leaves it, and says so.

In a project with a `package.json`, `lw test targets sync` also puts
`"@launchwrighthq/devbox-client": "github:launchwrighthq/devbox-client#v<version>"` in the
devDependencies of `package.json`, in name order. A change of `version` moves the tag. Then it
reads the `VERSION` file of `node_modules/@launchwrighthq/devbox-client`, or of the main checkout
for a worktree. When that is not `version`, sync exits 1 and names the install command of the
lockfile (`pnpm install`, `npm install` or `yarn install`). A project without `package.json` gets
a `testing.targets` error when the config has `targets.devbox`: the devbox targets need the npm package.

`lw test targets sync` also writes `.devbox/exclude` when it is missing: the rsync patterns of
files that must not reach the workspace, `/.lw/` at first. devbox 6.0.0 and later refuse to sync without
it. Sync never replaces it, so commit it and edit it as the project needs.

The file `.devbox/reach.json` is the reach budget of devbox: for each hub file, the number of test
files that a change to it reruns. `devbox reach --hubs --save` writes it from the newest reading, and
`devbox reach --hubs --check` compares the two. With the file, `devbox verify` runs the check itself
and reports the step `reach-budget`. Commit the file, and save a wider reading only when a person
accepts it. CI has no reading, so it skips the check. Sync neither writes the file nor checks it.

`lw test targets sync --check` writes nothing and exits 1 when `.devbox/config.env` or the
generated part of `.devbox/steps` differs, when `.devbox/exclude` is missing, when `package.json` pins another tag, or when the installed
`VERSION` is not `version`. `--no-client` leaves the pin and the installed client out. Your
credentials and your host choice stay in your `.devbox.env`. Launchwright never reads that file.

The contract suite is `targetSuite({ arrange, cwd })` from `@launchwrighthq/testing/testing`, with
the case names of `fixtures/contract/target.cases.json`.

## Test services

`lw test` starts the test services when its plan has the `integration` tier or an integration test
file. `ensureServices(plan, root)` reads `[testing] services` of each planned module and of the
module of each integration file, starts those services through the `dev` module (Compose project
`lw-test`), and gives the env of both runners. A package outside a module gets the services of
every module. A plan with integration tests also starts each service of `testing.services`, for a
project that needs MinIO or RabbitMQ before it installs a module that lists them.
`lw test targets sync` adds the same list to `DEVBOX_SERVICES`.

```toml
[testing]
services = ["postgres", "redis"]   # postgres, redis, rabbitmq, minio
```

When Docker is missing or a service does not answer in 30 s, the run fails with
`testing.services` and the command that fixes it. A test never skips for a missing service.

In a devbox workspace (`DEVBOX_TOKENS` is set and devbox gives `LW_TEST_DATABASE_URL`), nothing
starts. Postgres is the devbox database of `LW_TEST_DATABASE_URL` (a `postgresql+psycopg://` URL
becomes `postgresql://`), Redis is the workspace Redis at `redis://127.0.0.1:6379`, and RabbitMQ is
the shared devbox broker at `amqp://guest:guest@127.0.0.1:5672` with its API on port 15672. The run
id gets 6 random digits after the pid, so the vhosts of two workspaces on one broker never meet.
MinIO is the server that devbox starts for the run: `LW_TEST_S3_URL` joins `LW_TEST_S3_ENDPOINT`,
`LW_TEST_S3_ACCESS_KEY` and `LW_TEST_S3_SECRET_KEY`. Without them, a plan that needs MinIO fails
with `testing.services`. On the Compose MinIO and on the devbox MinIO, `lw test` also sets
`LW_TEST_S3_CREDENTIALS=static`.

`LW_TEST_S3_URL` is `http://<access key>:<secret key>@127.0.0.1:<port>`. The keys are the root keys
of the MinIO. The URL names no bucket: a test makes its own bucket, for example from
`LW_TEST_RUN_ID`, so two runs never share one.

`testing.buckets` lists the S3 buckets that a test expects to exist, for a project whose code
reads a fixed bucket name. When the run has MinIO, `lw test` creates each bucket on it before the
first test, on the Compose MinIO or on the devbox MinIO. A bucket that exists stays. The run calls
`createBuckets` of the `dev` module. A run without MinIO creates no bucket. A bucket name has 3 to
63 lower-case letters, digits, dots and dashes.

```ts
testing: { services: ['minio'], buckets: ['media', 'exports'] }
```

A module can name the oldest Postgres its tests need:

```toml
[testing]
postgres = "16"   # a major version; absent means no minimum
```

When the plan needs Postgres and a module names a minimum, `lw test` reads `server_version_num` of
the test Postgres before any test runs. A server older than the highest minimum fails with
`testing.services`, and the message names the module and both versions.

| Command | What it does |
|---|---|
| `lw test services up [postgres\|redis\|rabbitmq\|minio ...]` | Starts the services (default all) and prints their `LW_TEST_*` lines. |
| `lw test services down` | Removes every `lw-test` container of the machine. Ports and the Postgres volume stay. |
| `lw test services status` | `docker compose ps` of the `lw-test` project. |
| `lw test gc` | Drops every test database of a removed checkout, and each template, worker database and fresh clone (`_f<8 hex>` of `fresh_database`) of this checkout whose schema no `migrations` folder of the checkout gives now. The folder of `db.migrations` counts whatever its name is, with and without the history of `db.adopt`. A fresh clone has no comment, so it takes the owner of its template. Deletes the vhosts of ended runs and removes the Redis of removed checkouts. Starts Postgres, and RabbitMQ only when an installed module lists it. |

The database, Redis and RabbitMQ fixtures live in their modules: `@launchwrighthq/db/testing`,
`@launchwrighthq/cache/testing` and `@launchwrighthq/queue/testing`.

## e2e app servers

`lwPlaywright({ server })` adds a `globalSetup` that starts one app server per worker. Each server
gets a port from the dev port registry and, with `migrations`, its own database cloned from the
template (`_w17` and up, after the 16 runner workers). The servers stop after the run.

```ts
export default lwPlaywright({ server: { command: 'pnpm --dir apps/api start', migrations: 'packages/db/migrations' } });
```

The command gets `PORT` and `DATABASE_URL`, and `{port}` in the command becomes the port. A test
imports `test` from `@launchwrighthq/testing/playwright/test`: its `baseURL` is the server of the
worker (`testInfo.parallelIndex`).

## Environment variables

| Variable | Read by | What it does |
|---|---|---|
| `LW_TEST_SEED` | presets, `seededRandom` | The run seed. A new random seed when it is unset. |
| `LW_TEST_WORKERS` | worker formula | A worker cap. `0` means one worker. |
| `LW_TEST_RECORD_DIR` | Vitest reporter | The folder for the JUnit file and the file results. |
| `LW_TEST_LIVE` | `live`, the preset | A comma list of providers for the `live` tier. |
| `LW_TEST_LIVE_ENV` | `liveEnv` | The path of the provider key file. Default: the first `.env.live` at or above the working folder. |
| `LW_TEST_UPDATE_GOLDEN` | `expectGolden` | `1` writes the golden files. |
| `LW_TEST_RECORD_HTTP` | `liveRecorder` | `1` records the exchanges of a live run. |
| `LW_TEST_ARGS` | `lw test --args-from-env` | The arguments, as a JSON list of strings. |
| `LW_TEST_RUN` | pytest plugin | `lw test` sets `1` for pytest: the plugin checks the layout, refuses skips and sets the strict options. |
| `LW_TEST_CAPABILITIES` | pytest plugin, `needs` | The host capabilities that `lw test` found present, separated by commas. A runner does not probe them again. |
| `LW_TEST_PASS_ENV` | env guards | The names of `testing.passEnv`, separated by commas. The worker env keeps each one that is set. |
| `DEVBOX_TOKENS` | worker formula | The devbox token grant, a worker cap. |
| `LW_TEST_DATABASE_URL`, `LW_TEST_REDIS_URL`, `LW_TEST_RABBITMQ_URL`, `LW_TEST_RABBITMQ_API_URL`, `LW_TEST_S3_URL` | service fixtures, network guard | The test services. `lw test` sets them; never the shell. The network guard also reads the port of `LW_TEST_S3_ENDPOINT`. |
| `LW_TEST_S3_CREDENTIALS` | storage config | `static` whenever `LW_TEST_S3_URL` is set; map it to `storage.drivers.<name>.credentials`. |
| `LW_TEST_CHECKOUT` | db fixtures | The checkout path, for the names of the test databases. |
| `LW_TEST_RUN_ID` | queue fixtures | `p<pid>` of `lw test`, for the RabbitMQ vhost names. |
| `LW_TEST_LANE` | db fixtures | The lane of the run, from 0, for the names of the test databases. `lw test` takes the lowest free lane of the checkout with the lock `.lw/lanes/<n>.lock`, which holds its pid, and gives it back when the run ends. A Vitest or pytest run without it, such as a devbox step, takes a lane the same way. A lock of a process that ended is taken over. A value that is not a number from 0 fails with `testing.lane`. |
| `LW_E2E_BASE_URLS` | `test` of `./playwright/test` | The worker base URLs from the e2e `globalSetup`. |

## Config keys

Config section `testing`:

| Key | Default | What it does |
|---|---|---|
| `targets.default` | `local` | The test target of `lw test`. |
| `targets.full` | `local` | The test target of `lw verify`, `lw test --gate` and `lw test exec`. |
| `targets.devbox` | none | `version` (the tag of `@launchwrighthq/devbox-client`, default 4.15.0), `command` (the shell command of `lw test` in the devbox workspace for a run with a runner option, default `npx lw test`), `wantTokens` and `minTokens` of the devbox targets, `setupOutputs`, the paths for `DEVBOX_SETUP_OUTPUTS` that the install writes beyond the dependency folders and the Playwright browsers, `prepare`, a command of `DEVBOX_SETUP` before the lockfile install (devbox never syncs `vendor/`, so a project restores vendored packages here), `setup`, a command of `DEVBOX_SETUP` after the lockfile install, `environment`, `NAME=value` words that `DEVBOX_ENVIRONMENT` exports (a credential-shaped name fails), `setupInputs`, files for `DEVBOX_SETUP_INPUTS`, `forwardEnv`, the env names of `DEVBOX_FORWARD_ENV`, `gitObjects`, `none` or `head` for `DEVBOX_GIT_OBJECTS`, and `steps`, the attributes `after`, `memory`, `workers`, `prepare` and `services` of a generated step of `.devbox/steps`. Another key fails the config. |
| `targets['devbox-ssh']` | none | `target`: a deployed target of your `DEVBOX_TARGETS`. Without it, devbox picks one. |
| `targets['devbox-runpod']` | none | `cpus` (4, 8, 16, 32), `maxHourly` (USD, at most 5), `idleSeconds`, `regions`, `image`, `provision`. |
| `targets.actions` | none | `workflow` (default `gate.yml`), `ref`. |
| `targets.fake.code` | none | The exit code of the `fake` target. |
| `targets.fake.output` | none | The output lines of the `fake` target. |
| `targets.fake.record` | none | The run record that the `fake` target returns. |
| `targets.fake.infra.code` | none | The infra code that every run of the `fake` target gives. It wins over `code` and `record`. |
| `targets.fake.infra.message` | none | The message of that infra result. |
| `seed` | none | A fixed run seed. |
| `workers` | none | A worker cap, as `LW_TEST_WORKERS`. |
| `exclude` | `[]` | Folders from the project root that `lw test` does not plan: their packages, test files and changed files. With a folder here, each runner gets the file list of the plan, also for `--all`. |
| `binaries` | `[]` | The binaries that an integration test of a test root without `module.toml` may start, such as `git` or `uv>=0.5`. `lw test` passes them to the runners in `LW_TEST_BINARIES`. The process guards allow them in a test file outside every module; a module test keeps the list of its `module.toml`. `DEVBOX_REQUIRES` lists them. A project that exports database dumps and PDF files lists `["psql", "pg_dump", "pdftotext", "ffmpeg"]`, and a test pins that case. |
| `services` | `[]` | Test services beyond the `[testing] services` of the modules: `postgres`, `redis`, `rabbitmq`, `minio`. A local run with integration tests starts them, and `DEVBOX_SERVICES` lists them. |
| `buckets` | `[]` | S3 buckets that a run creates on its MinIO before the first test, on the Compose MinIO or the devbox MinIO (see "Test services"). A bucket that exists stays. A name has 3 to 63 lower-case letters, digits, dots and dashes. |
| `servicesWaitSeconds` | `30` | The seconds that a local start of the test services (`lw test`, `lw test services up`, `lw test gc`) waits for their health checks. It is also the health check retry count at 1 s. A start past it fails with `testing.services`. |
| `servicesLockWaitMs` | `120000` | The time a second checkout waits for the compose lock of the test services. Keep it longer than one start with its health checks. Past it, the start fails with `dev.lock.timeout`. |
| `workerCaps` | `{}` | A pytest marker and its worker cap, a whole number of 1 or more. Each marker runs in a pytest pass of its own (see "Worker count"). |
| `passEnv` | `[]` | Env names that the worker env keeps, such as `JAVA_HOME`. A name with a `SECRET`, `TOKEN`, `PASSWORD` or `KEY` part fails the config check. |
| `timeouts` | the preset | Fixed. The test timeouts of each runner, in seconds. |
| `workerFormula` | the preset | Fixed. The worker formula as text. |
| `tiers` | the preset | Fixed. The tiers with the sentence of each template. |
| `names` | the preset | Fixed. The test name rules of spec 2.6. |
| `rules` | the preset | Fixed. The test content rules of spec 2.14 with the lint rule of each. |
| `placement` | the preset | Fixed. The test path of each tier. |
| `skeletons` | the preset | Fixed. The test file of each tier, from the templates. |

A project leaves the fixed keys out. A value that differs from the preset fails the config check.
See "Agent rule, skill and hooks" above.

`testingProvider` validates the section and binds it as `TESTING_CONFIG`. `boot()` loads the test
targets, binds them as `TESTING_TARGET` and builds every target, so a bad target key fails at boot.

## Example

```ts
import { CLOCK, type Clock, createApp } from '@launchwrighthq/kernel';
import { fakeClock, recordedFetch } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';

// The code under test takes `fetch` and the clock by injection.
async function readAfterDelay(fetch: typeof globalThis.fetch, clock: Clock): Promise<unknown> {
  await clock.sleep(30_000);
  return (await fetch('https://api.example.com/v1/refunds/re_1')).json();
}

describe('readAfterDelay', () => {
  it('reads the refund after the delay', async () => {
    const app = createApp({ providers: [], config: {} });
    app.instance(CLOCK, fakeClock());
    const clock = app.get(CLOCK) as ReturnType<typeof fakeClock>;
    const fetch = recordedFetch('fixtures/http/example/refund-partial.json');
    const pending = readAfterDelay(fetch, clock);
    await clock.advance(30_000);
    expect(await pending).toEqual({ id: 're_1', status: 'succeeded', amount: 500 });
    expect(fetch.remaining()).toBe(1);
  });
});
```

## Links

- Reference: [testing](../../docs/site/reference/modules/testing.md).
- Guide: [Test Tiers](../../docs/site/testing/test-tiers.md).
