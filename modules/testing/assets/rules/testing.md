---
paths:
  - "**/tests/**"
  - "**/testing/**"
---
# Tests

`lw harness sync` writes this file from the `testing` module and its presets.
`{{lw:harness.testCommand}} rules` prints it. Do not edit the copy in `.claude/rules/lw/`.

## Run tests

In this project, `lw test` runs as `{{lw:harness.testCommand}}`.

- Run tests with `{{lw:harness.testCommand}}`. It runs `devbox verify`, which selects the tests that
  a change can reach. Each run writes a run record.
- `{{lw:harness.testCommand}} <paths | modules | apps>` runs a selection of that gate. A named test
  file runs alone. `--local` runs the same gate on this machine, and `--devbox` on a devbox host.
- `--direct` starts the test runners with no selection by devbox. A step of a gate uses it.
- `{{lw:harness.testCommand}} plan` shows what runs and why. `{{lw:harness.testCommand}} --failed`
  runs only the failed files and steps of the last run.
- `node_modules/.bin/devbox verify --step <name>` runs one step of the gate.
- Run the gate (`harness.gateCommand`) once, to prove the task done. Land with the land command
  (`harness.landCommand`) once the gate is green. Landing is the last step, never a test runner:
  never land to see whether a test passes, or to rerun a failed file.
- Never run `vitest`, `pytest`, `npx vitest`, `uv run pytest` or `python -m pytest`. The
  `test-runner-guard` hook refuses them and names the `lw test` command for the same paths.
- After an edit under `tests/`, the `test-lint` hook runs `{{lw:harness.testCommand}} lint <file>`
  and sends each finding back. Fix each finding at once. The message names the fix.

## Write a test

1. Run `lw make:test <source file> [--tier <tier>]`. It writes the test at its mirror path with
   one failing `it` per export.
2. For a new driver kind, run `lw make:contract <module>.<kind>`. Then fill the cases in
   `fixtures/contract/<kind>.cases.json`.
3. For recorded HTTP, run `lw make:fixture http <driver> <case>`. Then record with
   `{{lw:harness.testCommand}} --live <provider> --record`.
4. See the test fail for the right reason. Then write the code.

The `lw-testing` skill holds a skeleton for each tier and a table that says where a test goes.

## Tiers

The folder decides the tier. A test never declares its tier.

{{lw:testing.tiers}}

## Names

{{lw:testing.names}}

## Rules for test content

{{lw:testing.rules}}

## Runner

- Vitest stops a hung test after {{lw:testing.timeouts.vitest.test}} s and a hung hook after {{lw:testing.timeouts.vitest.hook}} s.
- pytest stops a hung test after {{lw:testing.timeouts.pytest.test}} s with the `signal` method.
- Playwright stops a hung test after {{lw:testing.timeouts.playwright.test}} s and a hung expect after {{lw:testing.timeouts.playwright.expect}} s.
- These values find a hang. They never fail a slow test, and no test, file or project sets a
  timeout.
- Workers: `{{lw:testing.workerFormula}}`. `LW_TEST_WORKERS=0` runs the tests one at a time.
  The cgroup headroom is the lowest `min(memory.high, memory.max) - (memory.current - inactive_file)`
  of the process cgroup and its parents.
- Each run shuffles the tests of a file with a seed. `{{lw:harness.testCommand}} --seed <n>` repeats an order.
