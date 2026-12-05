---
name: lw-testing
description: Use when you write, move or fix a test, or when you ask where a test goes, which tier it belongs to, or how to run it. Gives the tier of a test from a decision table, the skeleton of each tier from the lw make:test templates, and the lw test commands.
---

# Write a test

Read `.claude/rules/lw/testing.md` first. It holds the tiers, the names and the rules for test
content. This skill says where a test goes and what it looks like. In this project, `lw test`
runs as `{{lw:harness.testCommand}}`.

1. Find the tier with the decision table below. Take the first row that matches.
2. Run `lw make:test <source file> --tier <tier>`. It writes the test at its mirror path with the
   imports, one `describe` and one failing `it` per export. For a contract, run
   `lw make:contract <module>.<kind>`. For recorded HTTP, run `lw make:fixture http <driver> <case>`.
3. Replace each placeholder assertion with one exact behaviour. Run
   `{{lw:harness.testCommand}} <test file>` and see it fail for the right reason.
4. Write the code. Run `{{lw:harness.testCommand}} <test file>` until it passes, then
   `{{lw:harness.testCommand}}` for the changed packages.

Never run `vitest` or `pytest` yourself. `lw test` sets the tier, the guards and the worker count.

## Where does this test go

| The test | Tier |
|---|---|
| reads source text, a manifest or a lockfile and runs no product code | `guards` |
| runs the suite of a driver kind on each driver of the kind | `contract` |
| calls a real provider sandbox | `live` |
| drives the app in a browser | `e2e` |
| starts a child process, or uses real Postgres, Redis, RabbitMQ or MinIO | `integration` |
| needs two database connections, concurrent transactions, `SKIP LOCKED`, an advisory lock or `LISTEN` | `integration` |
| is a Python test that uses the database | `integration` |
| calls the code with fakes, `fakeClock()`, `tmpDir()`, PGlite or a loopback server in the test process | `unit` |

## Test files of each tier

The paths are relative to the package folder: `ts/`, `py/` or the app folder.

{{lw:testing.placement}}

## Skeletons

The skeletons come from the templates of `lw make:test`, for the export `keyFor` of
`src/services/keys.mts` in the `cache` module. `lw make:test` also adds the import of each export.

{{lw:testing.skeletons}}

## Helpers

| Need | TS | Python |
|---|---|---|
| Time | `fakeClock()`, bind it to `CLOCK`; `await clock.advance(ms)` | the `clock` fixture; `await clock.advance(seconds)` |
| A temp folder | `await tmpDir()` | `tmp_path` |
| Env variables | `withEnv(vars, fn)` | the `env` fixture |
| Random values | `seededRandom()` | `seeded_random()` |
| External HTTP | `recordedFetch(file)`, injected | `recorded_http(path)` |
| A table of more than 12 cases | `sweep(cases, fn)` | `sweep(cases, fn)` |
| A large expected value | `expectGolden(name, value)` | `assert_golden(name, value)` |
| A real provider | `live(provider)` | `@live(provider)` |

## Run

- `{{lw:harness.testCommand}} <test file | module | app>` runs a selection.
  `{{lw:harness.testCommand}} plan` shows what runs and why.
- `{{lw:harness.testCommand}} --failed` runs the failed files of the last run first.
- `{{lw:harness.testCommand}} <file> --repeat 20 --stress` proves the fix of a flake.
- `{{lw:harness.testCommand}} lint <file>` checks a test file. The `test-lint` hook runs it after
  each edit under `tests/`.
