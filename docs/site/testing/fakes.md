---
title: Fakes
sources:
  - modules/testing/README.md
  - modules/testing/ts/src/index.mts
  - modules/testing/ts/src/services/fake-clock.mts
  - modules/testing/ts/src/services/fake-timers.mts
  - modules/testing/ts/src/services/seeded-random.mts
  - modules/testing/ts/src/services/tmp-dir.mts
  - modules/testing/ts/src/services/with-env.mts
  - modules/testing/ts/src/services/sweep.mts
  - modules/testing/ts/src/services/golden.mts
  - modules/kernel/ts/src/testing/fake-clock.mts
  - modules/kernel/ts/src/testing/sweep.mts
  - modules/kernel/ts/src/testing/tmp-dir.mts
  - modules/testing/py/src/launchwright/testing/services/clock.py
  - modules/testing/py/src/launchwright/testing/services/plugin.py
  - modules/testing/assets/rules/testing.md
  - modules/cache/ts/src/drivers/cache/fake.mts
  - modules/cache/ts/src/services/manager.mts
  - modules/cache/ts/src/testing/index.mts
synced:
  commit: 6b0cffb8e
  hash: sha256:17428e695106fd19aeae6b0b5aa396b171972124a3b921ba728004172263abb2
---

# Fakes

- [Introduction](#introduction)
- [Fake Drivers](#fake-drivers)
  - [Selecting the Fake](#selecting-the-fake)
  - [Reading Calls and Forcing Failures](#reading-calls-and-forcing-failures)
  - [Extending a Fake](#extending-a-fake)
- [The Fake Clock](#the-fake-clock)
  - [Moving Time](#moving-time)
  - [Timers of Other Libraries](#timers-of-other-libraries)
- [Repeatable Random Values](#repeatable-random-values)
- [Temp Folders and Env](#temp-folders-and-env)
- [Tables of Cases](#tables-of-cases)
- [Golden Files](#golden-files)
- [Python Helpers](#python-helpers)
- [Reference](#reference)

## Introduction {#introduction}

A fake replaces a slow or outside part of the product with a part that a test controls. Launchwright
gives two kinds. Each module with a driver kind has a `fake` driver that runs in memory. The
`testing` module gives helpers for time, random values, folders and env. This page tests the
episode cache of the `podcasts` project with both. The rule is to use the fake of the module and not
to stub a global such as `fetch` or `Date`.

## Fake Drivers {#fake-drivers}

Every driver kind has a `fake` driver, and the contract suite of the kind runs on it. The fake
follows the same contract as the real drivers, so a test that passes on the fake tests real
behavior. The `fake` driver of the `cache` module keeps values in memory.

### Selecting the Fake {#selecting-the-fake}

Name the fake in the config section of the module. The cache manager then builds it:

```ts
import { CACHE, cacheProvider, type FakeCacheDriver, type GuardedCacheDriver } from '@launchwrighthq/cache';
import { createApp, jsonLogger } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';

const app = createApp({
  providers: [cacheProvider],
  config: { cache: { default: 'fake' } },
  logger: jsonLogger({ write: () => undefined }),
});

afterEach(async () => {
  await app.shutdown();
});
```

The manager gives a guarded driver, and `inner` is the fake behind it. The next two sections use
this app.

### Reading Calls and Forcing Failures {#reading-calls-and-forcing-failures}

`FakeCacheDriver` records each call in `calls`. A call is `{ op, key }`. While `down` is `true`,
every call throws `cache.unavailable`, as a cache outage does:

```ts
describe('episode cache', () => {
  it('reads then writes the key on a miss', async () => {
    await app.boot();
    const cache = app.get(CACHE);
    const fake = (cache.driver() as GuardedCacheDriver).inner as FakeCacheDriver;

    await cache.wrap('show:7:episodes', 60_000, async () => ['ep-1']);

    expect(fake.calls).toEqual([
      { op: 'get', key: 'show:7:episodes' },
      { op: 'set', key: 'show:7:episodes' },
    ]);
  });

  it('runs the loader when the cache is down', async () => {
    await app.boot();
    const cache = app.get(CACHE);
    const fake = (cache.driver() as GuardedCacheDriver).inner as FakeCacheDriver;
    fake.down = true;

    expect(await cache.wrap('show:7:episodes', 60_000, async () => ['ep-1'])).toEqual(['ep-1']);
  });
});
```

### Extending a Fake {#extending-a-fake}

A fake that lacks a behavior needs the behavior in its driver, not a patch in one test. A patch hides
the gap from every other test. Other fakes follow the same shape. The mail `FakeTransport` keeps each
message in `sent` and fails the next send on `failNext(error)`. [Drivers and Contracts](../architecture/drivers-contracts.md)
explains how a driver is built.

## The Fake Clock {#the-fake-clock}

`fakeClock(start?)` returns a `Clock` that moves only when the test moves it. The default start is
`2026-01-01T00:00:00Z`. Bind it with `app.instance(CLOCK, clock)`. Code under test reads time
through the `CLOCK` token and never through `Date.now()`. The lint rule `lw/no-direct-time`
refuses direct time in source.

Module source reads time only through `CLOCK` too. So a bound fake clock also moves the outbox
retry time, the lease deadlines, the domain timestamps and the `timeout()` middleware of `http`. A
test that waited in real time for one of them advances the fake clock instead.

`fakeClock`, `FakeClock`, `liveClocks`, `tmpDir` and `sweep` live in
`@launchwrighthq/kernel/testing`, so the tests of `kernel`, `env` and `dev` can use them.
`@launchwrighthq/testing` exports the same names. A project imports them from
`@launchwrighthq/testing`.

### Moving Time {#moving-time}

| Method | What it does |
|---|---|
| `advance(ms)` | Moves the clock forward and resolves each sleep whose deadline it passes, in deadline order. A negative value fails with `testing.clock`. |
| `set(iso)` | Sets the time. It resolves no sleep. An invalid date fails with `testing.clock`. |
| `runDue()` | Resolves each sleep whose deadline is not after the current time. |

A sleep that you abort with an `AbortSignal` rejects with the reason of the signal. In a DOM test,
Testing Library `waitFor` moves every `fakeClock` by one frame (16 ms) per step.

A DOM test of the `unit` tier runs on `fakeTimers()` with no call of its own. A `waitFor` or a
`findBy` then ends after 1 s of fake time, so a slow host makes the test longer and not red. Each
step lets a running `import()` finish first, so a lazy page needs no preload. Load a heavy chunk in
`beforeAll`, so its load does not count against the test timeout. Other real I/O does not land in
fake time, and the error of a failed wait says so. Tests of the other tiers keep real timers.
On the fake timers, a 0 ms timer that a timer callback sets is due 1 ms later. A library flush
that runs that way, such as the `gridReady` event of ag-grid, fires only after the test moves the
clock by 1 ms or more. Call `await vi.advanceTimersByTimeAsync(1)`, or wait with `waitFor`.
`vi.advanceTimersByTime(0)` does not fire it.

A unit DOM test that runs third-party timers outside a wait, such as a server render that streams,
calls `vi.useRealTimers()` in `beforeEach`.

### Timers of Other Libraries {#timers-of-other-libraries}

A third-party library with its own timers needs `fakeTimers()`. It fakes `setTimeout`,
`clearTimeout`, `setInterval`, `clearInterval` and `Date`. It keeps `setImmediate` and `nextTick`
real. The preset restores the real timers after each test. Never call `vi.useFakeTimers()` yourself:
the rule `lw-test/no-bare-fake-timers` refuses it.

The `podcasts` client uses a retry library that calls `setTimeout` itself. The test fakes the timers,
runs the code, and moves the timers with Vitest:

```ts
import { fakeTimers } from '@launchwrighthq/testing';
import { expect, it, vi } from 'vitest';
import { retryPublish } from '../../src/services/retry.mts';

it('retries the publish after one second', async () => {
  fakeTimers();
  const publish = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce('ok');

  const result = retryPublish(publish, { delayMs: 1_000 });
  await vi.advanceTimersByTimeAsync(1_000);

  expect(await result).toBe('ok');
});
```

## Repeatable Random Values {#repeatable-random-values}

`seededRandom(seed?)` returns a function that gives numbers in `[0, 1)`. The default seed is the run
seed. `lw test --seed <n>` repeats the values of a run, and `LW_TEST_SEED` fixes the seed:

```ts
import { seededRandom } from '@launchwrighthq/testing';

const random = seededRandom(42);
const first = random();
```

Never use `Math.random` in a test. The rule `lw-test/no-math-random` refuses it.

In Python, `lw test lint` flags each call of a `random` module function, `random.Random()` with no
seed, `random.SystemRandom` and each `numpy.random` function but `default_rng(<seed>)`. Use
`seeded_random(seed)`, or pass the seed: `random.Random(seed)` with the `seed` fixture passes.

## Temp Folders and Env {#temp-folders-and-env}

`tmpDir()` makes an empty folder under the worker temp root and removes it after the test.
`withEnv(vars, fn)` sets env variables for one call and restores them, also when the call throws.
A value of `undefined` removes the variable for the call:

```ts
import { tmpDir, withEnv } from '@launchwrighthq/testing';
import { it } from 'vitest';

it('writes the feed file under the output folder', async () => {
  const out = await tmpDir();
  await withEnv({ FEED_OUT: out }, async () => {
    // run the code that reads FEED_OUT
  });
});
```

A write outside the worker temp root fails with `testing.fs` in the `unit` and `contract` tiers.

## Tables of Cases {#tables-of-cases}

`it.each` and `pytest.mark.parametrize` take 12 rows at most. The lint counts a literal table. In a
run of `lw test`, the pytest plugin also counts a table that code computes, and fails the file with
`testing.parametrize.rows`. A larger table uses `sweep(cases, fn)`. It runs every row and reports
every failing row in one `testing.sweep` error:

```ts
import { sweep } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';
import { isEpisodeSlug } from '../../src/services/slugs.mts';

it('rejects every malformed episode slug', async () => {
  await sweep(['', 'Ep 1', 'ep_1', '-ep'], (slug) => {
    expect(isEpisodeSlug(slug)).toBe(false);
  });
});
```

## Golden Files {#golden-files}

`expectGolden(name, value)` compares a value with the file `fixtures/golden/<name>` at the project
root. A mismatch prints a line diff and the command `lw test <file> --update-golden`. A missing file
fails with the same command. The update is refused when `CI=true`, so a golden file always comes
from a machine of yours. Review the diff, then commit the file:

```bash
lw test apps/api/tests/unit/feed.test.mts --update-golden
```

## Python Helpers {#python-helpers}

The Python side of the module has the same helpers. Import them from `launchwright.testing`:

| TypeScript | Python |
|---|---|
| `fakeClock(start?)` | `FakeClock`, fixture `clock` |
| `recordedFetch(file)` | `recorded_http(path)` |
| `tmpDir()` | `tmp_path`, the pytest built-in fixture |
| `withEnv(vars, fn)` | fixture `env` |
| `seededRandom(seed?)` | `seeded_random(seed)`, fixture `seed` |
| `sweep(cases, fn)` | `sweep(cases, fn)` |
| `expectGolden(name, value)` | `assert_golden(name, value)` |
| `live(provider)` | `@live(provider)` |

The pytest plugin loads by itself, so the fixtures need no import.

The Python version of the clock test takes the `clock` fixture. `FakeClock` counts in seconds, not
milliseconds. The test file is `apps/api/tests/unit/services/test_episodes.py`:

```python
import asyncio

from launchwright.testing import FakeClock

from podcasts_api.services.episodes import publish_after_delay


async def test_publishes_the_episode_after_the_delay(clock: FakeClock) -> None:
    published: list[str] = []

    async def publish() -> None:
        published.append("ep-1")

    task = asyncio.create_task(publish_after_delay(clock, 60, publish))
    await clock.advance(59)
    assert published == []

    await clock.advance(1)
    await task
    assert published == ["ep-1"]
```

Sync code moves the clock with `clock.step(seconds)`. It moves `now()` and wakes no sleep: a due
sleep wakes on the next `advance` or `run_due`. A negative step fails with `testing.clock`:

```python
def test_expires_the_token_after_an_hour(clock: FakeClock) -> None:
    token = issue_token(clock, ttl_seconds=3600)
    clock.step(3600)
    assert token.expired(clock)
```

## Reference {#reference}

- [Module testing](../reference/modules/testing.md): the exports and config keys.
- [Module cache](../reference/modules/cache.md): the fake cache driver.
- [Cache](../digging-deeper/cache.md): the `wrap` method and the guarded driver.
- [Test Tiers](test-tiers.md): what each tier may use.
- [Contract Suites](contract-suites.md): the suite that every fake passes.
- [Recorded HTTP](recorded-http.md): the fake of an outside HTTP call.
