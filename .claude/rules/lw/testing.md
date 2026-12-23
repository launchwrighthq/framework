---
paths:
  - "**/tests/**"
  - "**/testing/**"
---
# Tests

`lw harness sync` writes this file from the `testing` module and its presets.
`pnpm lw-test rules` prints it. Do not edit the copy in `.claude/rules/lw/`.

## Run tests

In this project, `lw test` runs as `pnpm lw-test`.

- Run tests with `pnpm lw-test`. It runs `devbox verify`, which selects the tests that
  a change can reach. Each run writes a run record.
- `pnpm lw-test <paths | modules | apps>` runs a selection of that gate. A named test
  file runs alone. `--local` runs the same gate on this machine, and `--devbox` on a devbox host.
- `--direct` starts the test runners with no selection by devbox. A step of a gate uses it.
- `pnpm lw-test plan` shows what runs and why. `pnpm lw-test --failed`
  runs only the failed files and steps of the last run.
- `node_modules/.bin/devbox verify --step <name>` runs one step of the gate.
- Run the gate (`harness.gateCommand`) once, to prove the task done. Land with the land command
  (`harness.landCommand`) once the gate is green. Landing is the last step, never a test runner:
  never land to see whether a test passes, or to rerun a failed file.
- Never run `vitest`, `pytest`, `npx vitest`, `uv run pytest` or `python -m pytest`. The
  `test-runner-guard` hook refuses them and names the `lw test` command for the same paths.
- After an edit under `tests/`, the `test-lint` hook runs `pnpm lw-test lint <file>`
  and sends each finding back. Fix each finding at once. The message names the fix.

## Write a test

1. Run `lw make:test <source file> [--tier <tier>]`. It writes the test at its mirror path with
   one failing `it` per export.
2. For a new driver kind, run `lw make:contract <module>.<kind>`. Then fill the cases in
   `fixtures/contract/<kind>.cases.json`.
3. For recorded HTTP, run `lw make:fixture http <driver> <case>`. Then record with
   `pnpm lw-test --live <provider> --record`.
4. See the test fail for the right reason. Then write the code.

The `lw-testing` skill holds a skeleton for each tier and a table that says where a test goes.

## Tiers

The folder decides the tier. A test never declares its tier.

| Tier | Folder | What it holds and may use | Runs in the gate |
| --- | --- | --- | --- |
| `unit` | `tests/unit/` | The code under test with fakes, fakeClock, tmpDir and PGlite; no child process, no real service, no socket beyond loopback. | yes |
| `contract` | `tests/contract/` | One file per driver kind runs the contract suite on every driver of the kind, fake included; a real driver runs on recorded HTTP. | yes |
| `integration` | `tests/integration/` | Real Postgres, Redis, RabbitMQ or MinIO from lw test services, loopback servers, and the binaries that module.toml [testing] binaries lists. | yes |
| `guards` | `tests/guards/` | A rule about the source text, a manifest or a lockfile, such as a layout, a boundary or a shape; the only tier that reads source files. | yes, always; impact never leaves it out |
| `e2e` | `tests/e2e/` | One user flow in Playwright against a running app on the port of the worker; no database that another worker shares. | in the project gate; the framework runs it in the playground |
| `live` | `tests/live/` | One real provider sandbox, named per test; it runs only with lw test --live <provider>, and --record writes the recorded HTTP. | never; `lw test --live <provider>` |

## Names

| Item | Rule | Example |
| --- | --- | --- |
| TS test file | the mirror of the source path under the tier folder, `.test.mts` | `src/services/ports.mts` gives `tests/unit/services/ports.test.mts` |
| TS DOM test file | the same, `.dom.test.tsx` | `tests/unit/pages/home.dom.test.tsx` |
| Python test file | the mirror of the package path, `test_<module>.py` | `launchwright/gpu/services/placement.py` gives `tests/unit/services/test_placement.py` |
| Contract test file | the driver kind, every driver of the kind in one file | `tests/contract/transport.test.mts`, `tests/contract/test_transport.py` |
| e2e file | the user flow | `tests/e2e/checkout.e2e.mts` |
| `describe` | the subject: the exported name or the endpoint | `describe('PortRegistry')`, `describe('POST /v1/orders')` |
| `it` | one behaviour as a sentence in the present tense that starts with a verb, 4 words or more | `it('refuses a port that another checkout holds')` |
| Python test | `test_<verb>_<behaviour>` | `test_refuses_a_port_that_another_checkout_holds` |
| Helper file | the subject of the helper, in `support/` | `support/git-repo.mts`, `support/smtp_server.py` |
| Fixture file | `<subject>/<case>.<ext>` in `fixtures/`, kebab case | `fixtures/http/stripe/refund-partial.json` |
| Factory | `make<Entity>(overrides)` gives a plain object; `insert<Entity>(db, overrides)` writes a row | `makeOrder({ total: 500 })`, `insert_order(db, total=500)` |

## Rules for test content

| Rule | Enforcement |
| --- | --- |
| A test checks one behaviour. Its `it` title states the behaviour as a sentence. | lint `lw-test/title`: 4 words or more, no "should", no "works" |
| A test docstring or the leading comment of an `it` body says what the name cannot: a reason, a unit or a source. It never repeats the name. | lint `lw-test/no-restated-name` |
| Write the failing test first. Prove a guard test red once: put the defect back. | review; the commit body states the red run |
| An assertion is exact. An expected value comes from config, a fixture or the factory input, never from a copied number. | review |
| Never weaken an assertion, raise a limit or delete a test to make a run pass. | review; `lw test` flags a changed `expect` line in a commit that changes no source line |
| Replace a dependency through the container (`app.instance`, `app.singleton`) or an option. No `vi.mock` of Launchwright code. | lint `lw-test/no-vi-mock`: an error in modules, a warning in projects |
| Use the fake driver of the module. Extend the fake when it lacks a behaviour; do not patch it in one test. | review |
| No test asserts that a removed name stays absent. | review |
| No test reads source text, except in `guards/`. | runtime: an `fs` read of a `src/` path fails outside `guards/` |
| No test of a test helper or of dead code. Delete the tests of a tool with the tool. | review |
| A table of cases has 12 rows at most in `it.each` or `parametrize`. A larger table uses `sweep(cases, fn)`. | lint `lw-test/max-each-rows` |
| No real sleep, no bare fake timers, no direct time in source. Use `fakeClock()` and `clock.advance(ms)`. | lint `lw-test/no-real-sleep`, `lw-test/no-bare-fake-timers`, `lw/no-direct-time` |
| No fixed port. A server listens on port 0; an app gets a registry port. | lint `lw-test/no-fixed-port` |
| No `Math.random` and no stub of the global `fetch`. Use `seededRandom()` and an injected `recordedFetch()`. | lint `lw-test/no-math-random`, `lw-test/no-global-fetch-stub` |
| No temp folder outside `tmpDir()` or `tmp_path`. | runtime guard |
| No test reads the host: load average, CPU count, cgroup, other checkouts. | runtime: `os.loadavg`, `os.cpus`, `/proc` and `/sys/fs/cgroup` throw in tests |
| Clean up in `afterEach` or in fixture teardown, never at the end of the test body. | lint `lw-test/no-cleanup-in-body` |
| A DOM test loads its lazy chunks in `beforeAll`. | review; the `waitFor` timeout message names it |
| No `.only`, no skip, no retry, no timeout. An expected failure is a strict xfail with a `SPEC-ID: text` reason. | lint `vitest/no-focused-tests`, `lw-test/no-skip`, `lw-test/no-retry`, `lw-test/no-timeout`, `lw-test/xfail-reason`; ruff `PT` and `TID251` |
| No `test(`: use `it(`. No `expect` outside `it`. | lint `vitest/consistent-test-it`, `vitest/no-standalone-expect` |
| Fix a flake at its cause. Prove the fix with `lw test <file> --repeat 20 --stress`. | review; the commit body states the proof |

## Runner

- Vitest stops a hung test after 60 s and a hung hook after 120 s.
- pytest stops a hung test after 300 s with the `signal` method.
- Playwright stops a hung test after 60 s and a hung expect after 10 s.
- These values find a hang. They never fail a slow test, and no test, file or project sets a
  timeout.
- Workers: `max(1, min(cpus - 1, floor((min(MemAvailable, cgroup headroom) - 4 GiB) / 1.5 GiB), 16, LW_TEST_WORKERS, DEVBOX_TOKENS))`. `LW_TEST_WORKERS=0` runs the tests one at a time.
  The cgroup headroom is the lowest `min(memory.high, memory.max) - (memory.current - inactive_file)`
  of the process cgroup and its parents.
- Each run shuffles the tests of a file with a seed. `pnpm lw-test --seed <n>` repeats an order.
