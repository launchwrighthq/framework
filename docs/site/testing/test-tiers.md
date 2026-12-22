---
title: Test Tiers
sources:
  - modules/testing/README.md
  - modules/testing/module.toml
  - modules/testing/assets/rules/testing.md
  - modules/testing/ts/src/services/tiers.mts
  - modules/testing/ts/src/services/anatomy.mts
  - modules/testing/ts/src/services/test-services.mts
  - modules/testing/ts/src/services/templates/unit.mts
  - modules/testing/ts/src/services/templates/contract.mts
  - modules/testing/ts/src/services/templates/integration.mts
  - modules/testing/ts/src/services/templates/guards.mts
  - modules/testing/ts/src/services/templates/e2e.mts
  - modules/testing/ts/src/services/templates/live.mts
  - modules/testing/ts/src/vitest/services/guards.mts
  - modules/testing/py/src/launchwright/testing/services/guards.py
  - modules/testing/py/src/launchwright/testing/services/shell_script.py
  - modules/testing/ts/src/playwright/index.mts
  - modules/testing/ts/src/playwright/services/fixtures.mts
  - modules/testing/ts/src/vitest/services/setup-dom.mts
  - modules/testing/ts/src/vitest/services/reporter.mts
  - modules/testing/ts/src/eslint/services/xfail-reason.mts
  - modules/db/ts/src/testing/test-db.mts
  - modules/db/ts/src/testing/committed.mts
synced:
  commit: 29ff05ad0
  hash: sha256:5fafce2f40992ed4b77f8d42c7e641956cfa5b64a0e4dc49fd04be8bbddae0e4
---

# Test Tiers

- [Introduction](#introduction)
- [The Tier Folders](#the-tier-folders)
  - [Where Tests Live](#where-tests-live)
  - [File Names](#file-names)
- [Choosing a Tier](#choosing-a-tier)
- [A Test in Each Tier](#a-test-in-each-tier)
  - [DOM Tests](#dom-tests)
  - [An Integration Test](#an-integration-test)
  - [A Guards Test](#a-guards-test)
  - [Expected Failures](#expected-failures)
- [Isolation Guards](#isolation-guards)
  - [Guard Codes](#guard-codes)
  - [The Worker Environment](#the-worker-environment)
  - [Limits of the Python Guards](#limits-of-the-python-guards)
  - [The pytest Plugin Outside lw test](#the-pytest-plugin-outside-lw-test)
- [Integration Services](#integration-services)
- [End-to-End Tests](#end-to-end-tests)
- [Running One Tier](#running-one-tier)
- [Checking the Layout](#checking-the-layout)
- [Reference](#reference)

## Introduction {#introduction}

Launchwright sorts every test into one of six tiers. The folder after `tests/` sets the tier, and a
test never declares it. The tier decides what the test may touch, which guards apply and when the
test runs. This page puts one test of the `podcasts` project in each tier, from an episode service
to a recorded call to a transcript provider.

## The Tier Folders {#the-tier-folders}

| Tier | Folder | What it may use |
|---|---|---|
| `unit` | `tests/unit/` | The code under test, fakes, `fakeClock`, `tmpDir`, loopback servers on port 0. |
| `contract` | `tests/contract/` | The same as `unit`, plus recorded HTTP. |
| `integration` | `tests/integration/` | Real test services, loopback, and the binaries that the config lists. |
| `guards` | `tests/guards/` | Source files, manifests and lockfiles. |
| `e2e` | `tests/e2e/` | Playwright against a running app. |
| `live` | `tests/live/` | One real provider, only with `lw test --live <provider>`. |

### Where Tests Live {#where-tests-live}

In a project, the tests of a package sit in its own folder. The tests of the whole project, such as
a round trip across modules, sit at the project root:

```text
apps/api/tests/unit/services/episodes.test.mts
apps/api/tests/contract/cache.test.mts
packages/feeds/tests/integration/repository.test.mts
tests/e2e/play-episode.e2e.mts
tests/live/transcripts.test.mts
fixtures/http/transcripts/episode-ready.json
```

A test file outside a tier folder stops the run with `testing.layout`. A helper goes in `support/`
and data goes in `fixtures/`.

### File Names {#file-names}

| Item | Rule | Example |
|---|---|---|
| TS test file | The mirror of the source path, `.test.mts`. | `src/services/episodes.mts` gives `tests/unit/services/episodes.test.mts` |
| TS DOM test file | The same, `.dom.test.tsx`. | `tests/unit/pages/home.dom.test.tsx` |
| Python test file | The mirror of the package path, `test_<module>.py`. | `tests/unit/services/test_episodes.py` |
| Contract test file | The driver kind. One file holds every driver of the kind. | `tests/contract/cache.test.mts` |
| e2e file | The user flow. | `tests/e2e/play-episode.e2e.mts` |

An `it` title is one behavior as a sentence in the present tense. It starts with a verb and has four
words or more. A `describe` names the subject, such as `describe('publishAfterDelay')`.

## Choosing a Tier {#choosing-a-tier}

Ask what the test needs. Pick the first row that fits:

| The test needs | Tier | Example in `podcasts` |
|---|---|---|
| Only the code, fakes and the fake clock | `unit` | `publishAfterDelay` publishes after the delay. |
| A driver that must follow a kind contract | `contract` | `MyCache` passes the cache suite. |
| Postgres, Redis, RabbitMQ or MinIO | `integration` | The feed repository writes a row. |
| A rule about source text or a manifest | `guards` | No route file imports a repository. |
| A browser and a running app | `e2e` | A listener plays an episode. |
| A real provider | `live` | The transcript API answers a real call. |

`lw make:test <source> --tier <tier>` writes the skeleton of the tier. The `lw-testing` skill holds
the same table and a skeleton of each tier. [Contract Suites](contract-suites.md) explains the
`contract` tier, and [Recorded HTTP](recorded-http.md) explains the `live` tier.

## A Test in Each Tier {#a-test-in-each-tier}

[Getting Started](getting-started.md#filling-it-in) shows a `unit` test, [Contract Suites](contract-suites.md)
a `contract` test and [Recorded HTTP](recorded-http.md) a `live` test. This section shows the rest.

### DOM Tests {#dom-tests}

A file named `.dom.test.tsx` runs in the `<package>:dom` project: the `threads` pool and `jsdom`. Add
`@testing-library/react` or `@solidjs/testing-library` as a dev dependency. The setup file cleans up
each render after the test, and a DOM node that a test leaves in `document.body` fails the test with
`testing.teardown`. A DOM test of the `unit` tier runs on fake timers, so a `waitFor` or a `findBy`
ends after a count of 16 ms frames and not after wall time. [Fakes](fakes.md) explains the rule
and the opt-out.

On the fake timers, a 0 ms timer that a timer callback sets is due 1 ms later. So a library flush
that runs that way, such as the `gridReady` event of ag-grid, fires only after the test moves the
clock by 1 ms or more. Call `await vi.advanceTimersByTimeAsync(1)`, or wait with `waitFor`, which
moves the clock 16 ms per step. `vi.advanceTimersByTime(0)` does not fire it.

The file is `apps/client/tests/unit/pages/episode-title.dom.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EpisodeTitle } from '../../../src/pages/episode-title.tsx';

describe('EpisodeTitle', () => {
  it('shows the title of the episode', () => {
    render(<EpisodeTitle title="Pilot" />);

    expect(screen.getByText('Pilot')).toBeTruthy();
  });
});
```

### An Integration Test {#an-integration-test}

An integration test uses the real services of `lw test`. `testDb` from `@launchwrighthq/db/testing`
with `driver: 'pg'` opens the worker database of the test Postgres, and rolls back each test. Call it
at the top of the file. The file is `packages/feeds/tests/integration/episodes.test.mts`:

```ts
import { asTenant } from '@launchwrighthq/db';
import { testDb } from '@launchwrighthq/db/testing';
import { describe, expect, it } from 'vitest';
import { EpisodeRepository } from '../../src/episodes.mts';

const A = '0190f0f0-0000-7000-8000-00000000000a';
const database = await testDb({ migrations: 'packages/db/migrations', driver: 'pg' });

describe('EpisodeRepository on Postgres', () => {
  it('reads back a created episode', async () => {
    const repository = new EpisodeRepository(database.db);
    const created = await asTenant(A, () => repository.create({ title: 'Pilot' }));

    expect(await asTenant(A, () => repository.find(created!.id))).toMatchObject({ title: 'Pilot' });
  });
});
```

Without `LW_TEST_DATABASE_URL`, the test fails with `testing.services`. A test never skips for a
missing service. [Models and Repositories](../database/models-repositories.md#testing) shows PGlite for
the `unit` tier and `committedDb` for code that opens its own connection.

A `unit` test that boots a whole app can start it on a PGlite snapshot. `snapshotDb(source)` from
`@launchwrighthq/db/testing` gives a `Db` that starts from the schema snapshot, and builds the
snapshot on the first call per schema. `snapshotDbProvider(db)` binds that `Db` as `DB`. Put it
after `dbProvider` in the providers, in place of `createTables` after boot.

### A Guards Test {#a-guards-test}

The `guards` tier is the only tier that reads source files. It checks a rule about text, a manifest or
a lockfile, and it runs no product code. In another tier, product code may read a source file, and a
`@launchwrighthq` package in `node_modules` counts as product code. So `lw qa check` reads the world
files in an integration test. This guard keeps the route file of `podcasts` free of
repositories. The file is `apps/api/tests/guards/routes.test.mts`:

```ts
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const ROUTES = new URL('../../src/routes.mts', import.meta.url);

describe('routes source', () => {
  it('imports no repository', () => {
    expect(readFileSync(ROUTES, 'utf8')).not.toMatch(/Repository/);
  });
});
```

The `guards` tier of every package always runs, so a rule here holds on every change.

### Expected Failures {#expected-failures}

A test never skips and never retries. A known bug is an expected failure: `it.fails` with a reason in
the form `SPEC-ID: text`. A test that starts to pass then fails the run, so the marker cannot rot.
Without `meta.reason`, the lint rule `lw-test/xfail-reason` and the guard `testing.skip` fire:

```ts
it.fails('keeps the order of equal timestamps', { meta: { reason: 'FEED-12: the sort is not stable' } }, () => {
  expect(sortEpisodes(equalTimestamps).map((e) => e.id)).toEqual(['ep-1', 'ep-2']);
});
```

The report ends with the line `skip 0   xfail 1 (FEED-12: the sort is not stable)`.

## Isolation Guards {#isolation-guards}

The preset installs the guards before the first test. A guard throws a `LaunchwrightError` whose
message names the fix. The guards keep a test from reaching the network, the host or another test.

### Guard Codes {#guard-codes}

| Guard | Tiers | Code |
|---|---|---|
| A socket, `tls.connect` or `dns.lookup` to a host other than loopback | All but `live` | `testing.network` |
| A host that the provider of `live(provider)` does not allow | `live` | `testing.network` |
| `child_process` `spawn`, `exec*` and `fork` | `unit`, `contract` | `testing.process` |
| A binary that the config does not list | `integration` | `testing.process` |
| An `fs` write outside the worker temp root | `unit`, `contract` | `testing.fs` |
| An `fs` read of a `src/` path from test code | All but `guards` | `testing.fs` |
| A connection to a test service port | `unit`, `contract` | `testing.network` |
| `os.cpus()`, `os.totalmem()`, `os.loadavg()` and a read of `/proc` or `/sys/fs/cgroup` | All | `testing.host` |
| A timer, a `process` listener or a DOM node that a test leaves open; only a handle that the test, its `beforeEach` or its `afterEach` opens counts, and a loop that a `beforeAll` started does not | All | `testing.teardown` |
| A skipped or todo test, and `it.fails` without a `SPEC-ID: text` reason | All | `testing.skip` |
| A `beforeAll` hook that throws or times out | All | `testing.hook` |

> [!WARNING]
> A test never skips for a missing service, and `lw test` never retries a test. A skip fails the run
> with `testing.skip`. Write an expected failure as `it.fails` with `meta.reason` set to
> `SPEC-ID: text`.

The `integration` tier may start the binaries of `testing.binaries` in the config. The default is
an empty list. A project that runs `git` in an integration test lists it:

```ts
testing: {
  binaries: ['git'],
},
```

### The Worker Environment {#the-worker-environment}

The environment of a worker holds only `PATH`, `HOME` and `TMPDIR`, `TZ=UTC`, `LANG=C.UTF-8`, `CI`,
`LW_TEST_*`, `DEVBOX_TOKENS` and the worker ID variables. `PATH` starts with a shim folder. The commands `claude`,
`codex`, `sudo`, `systemctl`, `docker`, `ssh`, `npm`, `gh` and `devbox` exit 127 with a message
unless the config lists the binary. A worker holds no provider key. Use `withEnv` for a test that
needs a variable ([Fakes](fakes.md#temp-folders-and-env)).

A test that needs a tool path from the shell, such as `JAVA_HOME`, names it in `testing.passEnv`.
The worker keeps each listed name that is set. A name with a `SECRET`, `TOKEN`, `PASSWORD` or `KEY`
part fails the config check, because a test reads a fake value, never a developer secret:

```ts
testing: { passEnv: ['JAVA_HOME', 'GOROOT'] }
```

### Limits of the Python Guards {#limits-of-the-python-guards}

A shell script starts no listed binary by the shell alone. For `sh -c <script>`, `shell=True` and
`os.system`, the guard splits the script into simple commands at a newline, `;`, `&&`, `||`, `|`,
`&`, `(` and `)`. It skips shell keywords, builtins such as `set`, `cd` and `echo`, and leading
`NAME=value` words. It also skips the functions that the script defines and the body of each
heredoc. After `exec`, `command` and `trap`, it reads the command that they run. It checks the first word of each other command against the binary list. So
`sh -c 'set -e; curl x'` fails on `curl`. A command word with `$` or a backquote fails too, because
the guard cannot tell which binary it names.

The `open` audit event of Python carries no `dir_fd`. So `os.open(name, dir_fd=fd)` resolves `name`
against the working folder, and the write guard checks that path. Use an absolute path, or
`monkeypatch.chdir` into the folder first.

The plugin rebuilds `os.environ` for each test from the env that it saved before the setup of that
test. A value that a fixture of `module`, `class` or `session` scope sets in `os.environ` is gone
from the second test of that scope on, and the shuffle moves that failure from run to run. Set an
env value in a fixture of `function` scope, with the `env` fixture or with `monkeypatch.setenv`:

```python
@pytest.fixture
def storage_env(env):
    env({"S3_BUCKET": "episodes"})
```

### The pytest Plugin Outside lw test {#the-pytest-plugin-outside-lw-test}

The pytest plugin loads in every pytest run of an environment with `launchwright-testing`. The tier
markers, the guards and the fixtures apply in every run. The layout check, the skip refusal and
the strict options apply only in a run that `lw test` starts. The parametrize row count at
collection applies in such a run only with `lw_parametrize_rows = true`, and never in the contract
tier. So a plain
`pytest` keeps a file outside `tests/<tier>/`, and `lw test` fails the same file with
`testing.layout`. A project that runs plain `pytest` and wants the checks sets `lw_strict = true`
in `[tool.pytest.ini_options]`.

## Integration Services {#integration-services}

`lw test` starts the test services when its plan has the `integration` tier. It starts them through
the `dev` module, in the Compose project `lw-test`, and passes the URLs to the runners as
`LW_TEST_DATABASE_URL`, `LW_TEST_REDIS_URL`, `LW_TEST_RABBITMQ_URL` and `LW_TEST_S3_URL`. Never set
these in the shell. The fixtures of each module read them: `@launchwrighthq/db/testing`,
`@launchwrighthq/cache/testing` and `@launchwrighthq/queue/testing`.

`LW_TEST_S3_URL` is the S3 endpoint of a MinIO, with the access key and the secret key in the user
part. It names no bucket. A test makes its own bucket, for example from `LW_TEST_RUN_ID`. With
`LW_TEST_S3_URL`, `lw test` also sets `LW_TEST_S3_CREDENTIALS=static`, on the Compose MinIO and on
the devbox MinIO. Map it to `storage.drivers.<name>.credentials`, so a test uses the keys of the
URL and never the AWS credential chain (see
[File Storage](../digging-deeper/file-storage.md#choosing-a-driver)). A module
asks for MinIO with `minio` in `[testing] services`. A project asks for a service that no installed
module lists with `testing.services`, such as `['minio']`. `lw test` then starts it for a plan with
integration tests, and `lw test targets sync` names it in `DEVBOX_SERVICES`.

Code that reads a fixed bucket name needs that bucket before the first test. `testing.buckets`
lists such buckets. When the run has MinIO, `lw test` creates each one on it, on the Compose MinIO
or on the devbox MinIO. A bucket that exists stays:

```ts
testing: { services: ['minio'], buckets: ['podcasts-audio'] },
```

A service that is not a known kind (`postgres`, `redis`, `rabbitmq` or `minio`) names its image, as
a `dev.services` entry does. `ports` maps a name to a container port, and each gets a host port from
the port registry. `env` gives the runners their keys, with `{port.<name>}` as that host port:

```ts
testing: {
  services: [
    'redis',
    { name: 'mailpit', image: 'axllent/mailpit:v1.21', ports: { smtp: 1025 }, env: { LW_TEST_SMTP_URL: 'smtp://127.0.0.1:{port.smtp}' }, health: { cmd: 'wget -qO- http://127.0.0.1:8025/livez' } },
  ],
},
```

`lw test` starts such a service for a plan with integration tests, in the Compose project
`lw-test-<checkout>` of the checkout. `containerEnv` holds plain values, and `health` is a shell
command in the container. A devbox workspace starts only the known kinds, so a plan that needs an
image service there fails with `testing.services`.

In a devbox workspace, `lw test` starts nothing. devbox gives the Postgres, Redis and RabbitMQ of
the workspace, and starts one MinIO for each run. When devbox gives no MinIO, a plan that needs it
fails with `testing.services`.

```bash
lw test services up postgres redis
lw test services status
lw test services down
```

`up` starts the services (default: all) and prints their `LW_TEST_*` lines. `down` removes every
`lw-test` container of the machine. `lw test gc` drops the test databases of removed checkouts.
It also drops each template, worker database and fresh clone of `fresh_database` of this checkout
whose schema no `migrations` folder of the checkout gives now.
When Docker is missing or a service does not answer in `testing.servicesWaitSeconds` (default
30), the run fails with `testing.services` and the command that fixes it. Two checkouts that start
the services at the same time take turns on one lock. A checkout waits
`testing.servicesLockWaitMs` (default 120000) for it, then fails with `dev.lock.timeout`.

## End-to-End Tests {#end-to-end-tests}

An `e2e` test drives the running app in Playwright. It needs the peer `@playwright/test`. The file
`playwright.config.mts` at the project root calls `lwPlaywright({ server })`. It starts one app server
per worker, each on its own port. With `migrations`, each server also gets its own database, cloned
from the template:

```ts
import { lwPlaywright } from '@launchwrighthq/testing/playwright';

export default lwPlaywright({ server: { command: 'pnpm --dir apps/api start', migrations: 'packages/db/migrations' } });
```

The command gets `PORT` and `DATABASE_URL`, and `{port}` in the command becomes the port. The test
imports `test` and `expect` from `@launchwrighthq/testing/playwright/test`. Its `baseURL` is the server
of the worker, so a test uses relative paths. The file is `tests/e2e/play-episode.e2e.mts`:

```ts
import { expect, test } from '@launchwrighthq/testing/playwright/test';

test('plays an episode from the episode page', async ({ page }) => {
  await page.goto('/episodes/ep-1');
  await page.getByRole('button', { name: 'Play' }).click();

  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
});
```

Playwright runs at most 4 workers, never retries, and stops a hung test after 60 seconds and a hung
`expect` after 10 seconds.

The default tiers leave `e2e` out. `lw test --tier e2e` plans the `*.e2e.mts` files and runs
`npx playwright test <files>` in the package of each file, after Vitest and pytest. The run record
holds a result for each e2e file. A package with e2e files and no `playwright.config.mts` fails the
run with `testing.e2e.config`:

```bash
lw test web --tier unit,e2e
```

## Running One Tier {#running-one-tier}

`--tier` takes a list. The guards tier of every package still runs, as
[Getting Started](getting-started.md#choosing-what-runs) explains:

```bash
lw test api --tier unit,contract
lw test --live transcripts
```

`--live <provider>` runs the `live` tests that name the provider. Without it, a `live` file registers
no test, so it never shows as a skip. The `live` tier never runs in the gate.

## Checking the Layout {#checking-the-layout}

`lw check` runs the test checks of a project. Each finding names the expected path:

| Rule | Finding |
|---|---|
| `tests.misplaced` | A test file outside a tier folder, also in `support/`. |
| `tests.suffix` | A TS test file without `.test.mts` or `.dom.test.tsx`. |
| `tests.beside-source` | A test file under `src/`. |
| `tests.helper-folder`, `tests.helper`, `tests.data` | A helper outside `support/`, or data outside `fixtures/`. |
| `tests.fixtures-code` | A `conftest.py` in `fixtures/`. |

A warning keeps exit code 0. The checks skip each folder and file of config key `check.ignore`,
such as a third-party app that keeps its tests beside its source. See
[Directory Structure](../getting-started/directory-structure.md#checking-the-layout).

The packages of the check are `apps/*`, `packages/*`, the npm or pnpm workspace packages and the uv
workspace members of the root `pyproject.toml`. A package may sit at any depth, such as
`apps/admin/ui`. The nearest package that holds a test file owns it, and its tests go in
`<package>/tests/<tier>/`.

In a git checkout, the check reads only the files that git tracks or does not ignore, so a test file
in a git-ignored `venv/` gives no finding. Outside git, the check walks the folders and skips
`venv`, `.venv`, `node_modules`, `dist` and dot folders.

A Playwright file such as `checkout.spec.ts` that imports `@playwright/test` gets the path
`tests/e2e/checkout.e2e.mts`.

## Reference {#reference}

- [Module testing](../reference/modules/testing.md): the config keys of the `testing` section.
- [Getting Started](getting-started.md): `lw test` and its options.
- [Fakes](fakes.md): the helpers that the `unit` tier uses.
- [Contract Suites](contract-suites.md): the `contract` tier.
- [Recorded HTTP](recorded-http.md): the `live` tier and the recorded files.
- [Queues](../digging-deeper/queues.md): a module with an integration fixture.
- [Database tests](../database/models-repositories.md): snapshots per test file.
