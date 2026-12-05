---
name: lw-testing
description: Use when you write, move or fix a test, or when you ask where a test goes, which tier it belongs to, or how to run it. Gives the tier of a test from a decision table, the skeleton of each tier from the lw make:test templates, and the lw test commands.
---

# Write a test

Read `.claude/rules/lw/testing.md` first. It holds the tiers, the names and the rules for test
content. This skill says where a test goes and what it looks like. In this project, `lw test`
runs as `pnpm lw-test`.

1. Find the tier with the decision table below. Take the first row that matches.
2. Run `lw make:test <source file> --tier <tier>`. It writes the test at its mirror path with the
   imports, one `describe` and one failing `it` per export. For a contract, run
   `lw make:contract <module>.<kind>`. For recorded HTTP, run `lw make:fixture http <driver> <case>`.
3. Replace each placeholder assertion with one exact behaviour. Run
   `pnpm lw-test <test file>` and see it fail for the right reason.
4. Write the code. Run `pnpm lw-test <test file>` until it passes, then
   `pnpm lw-test` for the changed packages.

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

| Tier | TS test file | Python test file |
| --- | --- | --- |
| `unit` | `tests/unit/<mirror><suffix>` | `tests/unit/<mirrorDir>test_<stem>.py` |
| `contract` | `tests/contract/<kind>.test.mts` | `tests/contract/test_<kind>.py` |
| `integration` | `tests/integration/<mirror><suffix>` | `tests/integration/<mirrorDir>test_<stem>.py` |
| `guards` | `tests/guards/<stem>.test.mts` | `tests/guards/test_<stem>.py` |
| `e2e` | `tests/e2e/<stem>.e2e.mts` | none |
| `live` | `tests/live/<mirror><suffix>` | `tests/live/<mirrorDir>test_<stem>.py` |

## Skeletons

The skeletons come from the templates of `lw make:test`, for the export `keyFor` of
`src/services/keys.mts` in the `cache` module. `lw make:test` also adds the import of each export.

### unit

The code under test with fakes, fakeClock, tmpDir and PGlite; no child process, no real service, no socket beyond loopback.

`tests/unit/services/keys.test.mts`:

```ts
import { describe, expect, it } from 'vitest';

describe('keyFor', () => {
  it('states one behaviour of keyFor', () => {
    expect({ keyFor }).toEqual({ result: 'replace with one behaviour of keyFor' });
  });
});
```

`tests/unit/services/test_keys.py`:

```python
"""Tests of launchwright.cache.services.keys."""

def test_states_one_behaviour_of_key_for() -> None:
    assert {"key_for": key_for} == {"result": "replace with one behaviour of key_for"}
```

### contract

One file per driver kind runs the contract suite on every driver of the kind, fake included; a real driver runs on recorded HTTP.

`tests/contract/transport.test.mts`:

```ts
import { runContract } from '@launchwrighthq/kernel/testing';

runContract(transportContract, () => new FakeTransport());
```

`tests/contract/test_transport.py`:

```python
"""The transport contract on each driver of the kind.

Drivers: FakeTransport.
"""

from launchwright.kernel.testing import contract_tests

test_transport = contract_tests(TRANSPORT_CONTRACT, FakeTransport)
```

### integration

Real Postgres, Redis, RabbitMQ or MinIO from lw test services, loopback servers, and the binaries that module.toml [testing] binaries lists.

`tests/integration/services/keys.test.mts`:

```ts
import { describe, expect, it } from 'vitest';

describe('keyFor', () => {
  it('states one behaviour of keyFor', () => {
    expect({ keyFor }).toEqual({ result: 'replace with one behaviour of keyFor' });
  });
});
```

`tests/integration/services/test_keys.py`:

```python
"""Integration tests of launchwright.cache.services.keys."""

def test_states_one_behaviour_of_key_for() -> None:
    assert {"key_for": key_for} == {"result": "replace with one behaviour of key_for"}
```

### guards

A rule about the source text, a manifest or a lockfile, such as a layout, a boundary or a shape; the only tier that reads source files.

`tests/guards/keys.test.mts`:

```ts
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SOURCE = new URL('../../src/services/keys.mts', import.meta.url);

describe('keys source', () => {
  it('holds the text that this guard checks', () => {
    expect(readFileSync(SOURCE, 'utf8')).toContain('replace with the text that the source must hold');
  });
});
```

`tests/guards/test_keys.py`:

```python
"""Guards of the source text of keys."""

from pathlib import Path

SOURCE = Path(__file__).resolve().parents[2] / "src/launchwright/cache/services/keys.py"

def test_holds_the_text_that_this_guard_checks() -> None:
    assert "replace with the text that the source must hold" in SOURCE.read_text("utf-8")
```

### e2e

One user flow in Playwright against a running app on the port of the worker; no database that another worker shares.

`tests/e2e/keys.e2e.mts`:

```ts
import { expect, test } from '@launchwrighthq/testing/playwright/test';

test('completes the keys flow in the browser', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('replace with the title at the end of the keys flow');
});
```

### live

One real provider sandbox, named per test; it runs only with lw test --live <provider>, and --record writes the recorded HTTP.

`tests/live/services/keys.test.mts`:

```ts
import { live } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';

live('stripe')('keyFor', () => {
  it('reaches the stripe sandbox with keyFor', () => {
    expect({ keyFor }).toEqual({ result: 'replace with one answer of the stripe sandbox' });
  });
});
```

`tests/live/services/test_keys.py`:

```python
"""Live tests of launchwright.cache.services.keys against the stripe sandbox."""

from launchwright.testing import live

@live("stripe")
def test_reaches_the_stripe_sandbox_with_key_for() -> None:
    assert {"key_for": key_for} == {"result": "replace with one answer of the stripe sandbox"}
```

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

- `pnpm lw-test <test file | module | app>` runs a selection.
  `pnpm lw-test plan` shows what runs and why.
- `pnpm lw-test --failed` runs the failed files of the last run first.
- `pnpm lw-test <file> --repeat 20 --stress` proves the fix of a flake.
- `pnpm lw-test lint <file>` checks a test file. The `test-lint` hook runs it after
  each edit under `tests/`.
