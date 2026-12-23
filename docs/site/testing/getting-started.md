---
title: Getting Started
sources:
  - modules/testing/README.md
  - modules/testing/module.toml
  - modules/testing/harness.toml
  - modules/testing/ts/src/config.mts
  - modules/testing/ts/src/vitest/index.mts
  - modules/testing/ts/src/commands/make-test.command.mts
  - modules/testing/ts/src/services/make-test.mts
  - modules/testing/ts/src/services/generated.mts
  - modules/testing/ts/src/services/report.mts
  - modules/testing/ts/src/services/fake-clock.mts
  - modules/kernel/ts/src/testing/fake-clock.mts
  - modules/testing/ts/src/services/templates/unit.mts
  - modules/testing/assets/rules/testing.md
synced:
  commit: 6b0cffb8e
  hash: sha256:446e850859a4415b5bd5ecc84c7c3dd13fc0c3e82a1be14a8b12cc9b832a94c4
---

# Getting Started

- [Introduction](#introduction)
- [Setting Up](#setting-up)
  - [The Vitest Config](#the-vitest-config)
- [Writing the First Test](#writing-the-first-test)
  - [Generating the File](#generating-the-file)
  - [Filling It In](#filling-it-in)
- [Running Tests](#running-tests)
  - [Choosing What Runs](#choosing-what-runs)
  - [Exit Codes](#exit-codes)
  - [Failed Files and Seeds](#failed-files-and-seeds)
  - [Other Options](#other-options)
- [Lint and Agent Hooks](#lint-and-agent-hooks)
- [Test Targets](#test-targets)
- [Reference](#reference)

## Introduction {#introduction}

The `testing` module owns how a Launchwright project runs tests. It gives the Vitest and pytest
presets, the isolation guards, the fake clock and the `lw test` command. You never write a Vitest
config of your own, and you never run `vitest` or `pytest` by hand. The `test-runner-guard` hook
refuses both. This page adds a first test to the `podcasts` project of
[Installation](../getting-started/installation.md). Later pages of this section use the same
project.

## Setting Up {#setting-up}

`lw new` lists `testing: {}` under `modules` in `launchwright.config.ts`, as
[Configuration](../getting-started/configuration.md#the-config-file) shows. The module needs no
other setting. The TypeScript package is `@launchwrighthq/testing`. The Python distribution is
`launchwright-testing`, and its pytest plugin loads by itself.

A test file imports the helpers from the root `@launchwrighthq/testing`. The `lw test` runner and
the test targets, such as `testCommand` and `pickTarget`, are in the subpath
`@launchwrighthq/testing/commands`. So a test file does not load the runner.

`lw test lint` needs two optional peers:

```bash
pnpm add -D eslint @vitest/eslint-plugin
```

Without them, the command fails with the code `testing.eslint`. The lint rules run on ESLint 9 and on
ESLint 10: the peer range of `eslint` is `^9.0.0 || ^10.14.0`.

The pytest plugin is strict in a run that `lw test` starts. A strict run fails a test file outside
`tests/<tier>/` with `testing.layout`, and it fails a skip with `testing.skip`. A plain `pytest`
run keeps both, so the wheel does not break other pytest runs. To get the checks there, set
`lw_strict = true` under `[tool.pytest.ini_options]`.

Three more keys of `testing` shape a run. `services` lists test services beyond those of the
modules: a known kind by name (`postgres`, `redis`, `rabbitmq`, `minio`), or a service of any image
([Integration Services](test-tiers.md#integration-services)). `servicesWaitSeconds` and
`servicesLockWaitMs` set how long the start of those services may take. `passEnv` lists env names that the
worker env keeps, such as `JAVA_HOME`. A name with a `SECRET`, `TOKEN`, `PASSWORD` or `KEY` part fails the
config check.

### The Vitest Config {#the-vitest-config}

The root `vitest.config.mts` of the project calls the preset. No package has a config of its own:

```ts
import { lwVitest } from '@launchwrighthq/testing/vitest';

export default lwVitest();
```

The preset reads the packages from `pnpm-workspace.yaml`. For each package with test files in a tier
folder, it makes a `<package>:node` project and a `<package>:dom` project. The preset sets the
timeouts, the worker count and the test order. A project, a package or a test never sets a timeout.

## Writing the First Test {#writing-the-first-test}

The `podcasts` API publishes an episode after a delay. The code takes the clock as an argument, so a
test controls time. The file is `apps/api/src/services/episodes.mts`:

```ts
import type { Clock } from '@launchwrighthq/kernel';

export async function publishAfterDelay(clock: Clock, delayMs: number, publish: () => Promise<void>): Promise<void> {
  await clock.sleep(delayMs);
  await publish();
}
```

### Generating the File {#generating-the-file}

`lw make:test` writes the test file at its mirror path. It refuses to overwrite a file, and it exits
2 when the name or the path is wrong:

```bash
lw make:test apps/api/src/services/episodes.mts
```

```text
wrote apps/api/tests/unit/services/episodes.test.mts
```

The file has one `describe` for each export and one failing `it`. Add `--tier <tier>` to pick
another tier. [Test Tiers](test-tiers.md) lists them. The folder after `tests/` sets the tier, and a
test never declares it.

### Filling It In {#filling-it-in}

Replace the failing `it` with one behavior. The title is a sentence in the present tense. It starts
with a verb and has four words or more. Bind the fake clock through the container, and move it with
`advance`:

```ts
import { CLOCK, createApp } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { publishAfterDelay } from '../../../src/services/episodes.mts';

let app: ReturnType<typeof createApp>;

beforeEach(() => {
  app = createApp({ providers: [], config: {} });
  app.instance(CLOCK, fakeClock());
});

afterEach(async () => {
  await app.shutdown();
});

describe('publishAfterDelay', () => {
  it('publishes the episode after the delay', async () => {
    const clock = app.get(CLOCK) as FakeClock;
    const published: string[] = [];

    const pending = publishAfterDelay(clock, 60_000, async () => {
      published.push('ep-1');
    });
    await clock.advance(59_999);
    expect(published).toEqual([]);

    await clock.advance(1);
    await pending;
    expect(published).toEqual(['ep-1']);
  });
});
```

Clean up in `afterEach`, never at the end of the test body. The lint rule `lw-test/no-cleanup-in-body`
enforces it. The test never sleeps for real. `fakeClock()` starts at `2026-01-01T00:00:00Z` and moves
only on `advance(ms)`, `set(iso)` and `runDue()`. [Fakes](fakes.md) covers the clock in full.

## Running Tests {#running-tests}

`lw test` plans the tests, starts the services that the plan needs, runs Vitest, pytest and, for
the `e2e` tier, Playwright, and prints a report. It writes a run record to `.lw/test-runs/<id>.json` and keeps the last 20.

### Choosing What Runs {#choosing-what-runs}

| Command | Runs |
|---|---|
| `lw test apps/api/tests/unit/services/episodes.test.mts` | That test file. |
| `lw test apps/api/src/services/episodes.mts` | The tests that mirror that source file. |
| `lw test api` | Every test of the `api` app, on both language sides. |
| `lw test` | The tests that a change can reach. devbox selects them. |
| `lw test --failed` | The failed and unfinished files and the failed steps of the last gate. |
| `lw test --direct --all` | Every test, with no selection by devbox. |
| `lw test plan` | Nothing. It prints what would run and why. |
| `lw test --list [--count]` | Nothing. It prints the plan files, or their count. |

`lw test` runs `devbox verify`, and devbox selects by what each test read in its last run. A package
or a source path names the test steps of its package. A test file runs alone. A selection without a
test exits 2 and names the selection.

`--direct` starts the test runners without devbox. Then a run with no selection runs every test, and
a source file runs the tests that mirror it. A full run and a run of a package add the `guards` tier
of every package.

### Exit Codes {#exit-codes}

| Code | Meaning |
|---|---|
| 0 | Every test is green. |
| 1 | A test failed. |
| 2 | A guard, the plan or a service failed. |
| 3 | A runner or a worker crashed. |
| 143 | SIGTERM stopped the run. |

The last line of the report is `lw test: <status> in <time>`. After a red, a crashed or a stopped
run, it adds `re-run: lw test --failed`.

As each test file ends, its runner appends the file result to a progress file of the run. On
SIGTERM, `lw test` stops the runner and starts no other one. The record keeps the files that ended,
and marks every other file of the run `unfinished`. The run then exits 143.

A run that does not exit 0 then prints the result record as its last line:

```bash
verify: failures {"test": {"code": 1, "attributable": true, "failedFiles": ["apps/api/tests/unit/services/episodes.test.mts"]}}
```

`attributable` is `true` for exit code 1 with one failed file or more. It is also `true` for
exit code 3 when the record names the file of each crash. `failedFiles` holds the failed and the
crashed test files as sorted paths from the project root. The land command of the agent harness
reads this line, and its probe runs these files again on the base branch.

A stopped run (exit code 143) is not attributable. Its line lists the failed files in
`failedFiles` and the files that did not end in `unfinishedFiles`:

```bash
verify: failures {"test": {"code": 143, "attributable": false, "failedFiles": ["apps/api/tests/unit/services/episodes.test.mts"], "unfinishedFiles": ["apps/api/tests/unit/services/feed.test.mts"]}}
```

### Failed Files and Seeds {#failed-files-and-seeds}

Each run shuffles the tests of a file with a seed, and the report prints it. These options repeat or
stress a run:

```bash
lw test --failed
lw test apps/api --seed 1234
lw test apps/api/tests/unit/services/episodes.test.mts --repeat 20 --stress
```

`--failed` runs only the failed, crashed and unfinished files of the newest record, also when the
run stopped. The rest of the plan does not run. `--seed` repeats an order. `--repeat 20`
runs the files 20 times with a new seed each time, and stops at the first red seed. `--stress` adds
one busy loop per CPU at the lowest priority. Fix a flaky test at its cause, then prove the fix with
the last command.

### Other Options {#other-options}

| Option | What it does |
|---|---|
| `--tier <list>` | Runs only the tiers in the comma list, such as `--tier unit,contract`. |
| `--base <ref>` | Sets the ref for the check of changed `expect` lines. The default is `ci.base`. |
| `--shard <i>/<n>` | Runs shard `i` of `n`. The split goes by file size, so every machine makes the same split. |
| `--coverage` | Passes `--coverage` to Vitest and `--cov` to pytest. |
| `--args-from-env` | Reads more arguments from `LW_TEST_ARGS`, a JSON list, and prints the record line `::lw-test-record::<base64>` last. The `actions` target uses it. |
| `--live <provider> [--record]` | Runs the `live` tests of one provider. [Recorded HTTP](recorded-http.md) shows `--record`. |
| `--update-golden` | Writes the golden files. It is refused when `CI=true`. |
| `--local` | Runs `devbox verify --local`: the same selection, on this machine. |
| `--devbox` | Runs `devbox verify` on a devbox host. |
| `--direct` | Starts the test runners on this machine, with no selection by devbox. |
| `--target <name>` | Runs the tests on another test target, such as `actions`. |

A file `*.e2e.mts` in `tests/e2e/` runs with Playwright. The default tiers leave `e2e` out, so add
`--tier e2e`. `lw test` runs `npx playwright test` in each package with e2e files. A package with
no `playwright.config.*` file fails the run with `testing.e2e.config`.

A pytest test that starts a JVM or a browser gets a marker and a lower worker cap.
`testing: { workerCaps: { jvm: 2 } }` runs the tests marked `jvm` in a pytest pass of their own
with 2 workers at most, then the other tests with the full worker count. The run record holds each
pass.

A test that needs a feature of the test host declares it, and never skips when the host lacks it:

::: code-group

```ts [TypeScript]
import { needs } from '@launchwrighthq/testing';

needs('nft', 'ip');
```

```python [Python]
@pytest.mark.needs("cgroup2-delegated")
def test_caps_the_child_memory(): ...
```

:::

The capabilities are `nft`, `ip` and `cgroup2-delegated`. Before the test services start,
`lw test` probes each declared capability once on the target. A missing one fails the run with
`testing.capability.missing` and exit code 2, and the message names each test file. A name with no
probe fails with `testing.capability.unknown`. A runner that `lw test` did not start, such as a
devbox step, probes at collection and fails the same tests.

A CI job splits a run over three machines like this:

```bash
lw test --all --shard 1/3 --coverage
lw test --base origin/main --tier unit,contract
```

## Lint and Agent Hooks {#lint-and-agent-hooks}

`lw test lint <file>` checks a test file against the content rules. With no file, `lw test lint`
checks every test file that `lw test --all` plans, in each package and at the project root, so a
gate step `lw test lint` covers the project. The rule `lw-test/no-restated-name` flags a test
docstring or a leading comment of an `it` body whose words, without `test`, `it`, `should` and the
articles, all appear in the test name: delete it, or say what the name cannot. `lw test rules` prints the rule
text of the project. `lw harness sync` installs the same rule into `.claude/rules/lw/testing.md`,
and these hooks:

| Hook | What it does |
|---|---|
| `test-runner-guard` | Denies `vitest`, `npx vitest`, `pnpm vitest`, `pytest`, `uv run pytest` and `python -m pytest`. The message names the `lw test` command for the same paths. |
| `test-lint` | After an edit of a test file, runs `lw test lint <file>` and sends each finding back. |

The `lw-testing` skill holds a skeleton of each tier and a table that says where a test goes.

## Test Targets {#test-targets}

A test target is the place where `lw test` runs. The default is `local`, this machine. Both
defaults are `local`, so a new project needs no other machine:

```ts
testing: {
  targets: { default: 'local', full: 'local' },
},
```

`targets.default` is the target of `lw test`. `targets.full` is the target of `lw verify` and
`lw test exec`. `--local` and `--devbox` pick one of the two for a run. `--target <name>` picks
another target, such as `devbox-runpod` or `actions`. The
[module page](../reference/modules/testing.md) lists their keys.

`--local` and `--devbox` select the same files: both run `devbox verify`, with the steps of the
project's `.devbox/steps`. devbox carries a step whose inputs did not change, and narrows a test step
to the files that a change can reach. The words of `lw test` name a part of that gate:

| Words | Arguments of `devbox verify` |
|---|---|
| none, or `--all` | none: every step runs or is carried |
| `lw test cache` | `--step ts:cache --step py:cache` |
| `lw test apps/api/tests/unit/services/episodes.test.mts` | `--file apps/api/tests/unit/services/episodes.test.mts` |
| `lw test --failed` | `--failed` |

A run with a runner option, such as `--tier`, `--repeat` or `--coverage`, starts the runners itself.
On this machine that is `--direct`. With `--devbox` it goes through `devbox run`, and
`targets.devbox.command` names the `lw test` command there, by default `npx lw test`.

A project with no `.devbox/steps` or no installed devbox client runs every selected test on this
machine, and `lw test` prints a line that says so. `lw test targets sync` adds both. A run with
`CI=true` or inside a devbox step also starts the runners itself.

On SIGTERM, `lw test` passes the signal to the devbox client and waits up to 60 s. The client
cancels the gate and records its failed and unfinished files. `lw test` then saves a stopped record
and exits 143. `lw test --failed` runs those files.

`lw test targets sync` writes `.devbox/config.env` and `.devbox/steps`, and `--check` fails when
one of them differs. `.devbox/steps` gets one step per package with tests and one step per step of
`ci.gate`. The `when` globs of a `ci.gate` step become its inputs, so devbox carries the step until
a matching file changes. Add your own steps below the line `# devbox:custom`, which sync keeps.
`targets.devbox.steps` adds attributes to a generated step:

```ts
steps: {
  'ts:*': { memory: '2G' },
  'ts:web': { after: ['build'], prepare: 'node build.mjs' },
},
```

Sync leaves a `.devbox/steps` that you wrote before without that line. To get the generated steps,
move the file away, run the sync, and add your own steps below the line.

Five keys of `targets.devbox` shape the workspace setup:

```ts
testing: {
  targets: {
    devbox: {
      prepare: 'node tools/prepare.mjs',
      setup: 'pnpm build',
      environment: ['WORKERS=2'],
      setupInputs: ['tools/build.mjs'],
      forwardEnv: ['REGISTRY_URL'],
    },
  },
},
```

`prepare` runs before the lockfile install, for a file that the install needs and that devbox does
not sync. `setup` runs after the lockfile install, and
before the Playwright browser install when the project needs one. `environment` adds `NAME=value`
words to the line that the gate exports before each step; a credential-shaped name fails. `setupInputs` joins the lockfiles: a change to one of these files runs the setup again.
`forwardEnv` names the variables that the devbox client passes from your shell to the workspace.

A project can hold a budget for its import graph. `devbox reach --hubs --save` writes
`.devbox/reach.json`: for each hub file, the number of test files that a change to it reruns. Commit
the file. `devbox verify` then reports the step `reach-budget`, which fails when a hub reaches more
test files than the budget. `devbox reach --hubs --check` runs the comparison alone. Save again only
when a person accepts the wider reading. CI has no reading, so it skips the check.

A devbox target from `targets.default` or `targets.full` falls back to this machine when it finds
no devbox. That is no client installed, no `.devbox.env`, an unreachable host or no free target.
`lw test` prints one line, runs the tests here and keeps the reason in the run record. A target
that a flag names never falls back. Any other infrastructure failure exits 2 and names the
command `lw test ... --local`.

## Reference {#reference}

- [Module testing](../reference/modules/testing.md): every config key and export.
- [Test Tiers](test-tiers.md): where each test goes and what it may use.
- [Fakes](fakes.md): the fake clock, the fake drivers and the other helpers.
- [Contract Suites](contract-suites.md): run your driver through the suite of its kind.
- [Recorded HTTP](recorded-http.md): tests of code that calls a provider.
- [The `lw` CLI](../getting-started/lw-cli.md): the other commands.
