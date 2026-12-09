---
title: Recorded HTTP
sources:
  - modules/testing/README.md
  - modules/testing/ts/src/services/recorded-fetch.mts
  - modules/testing/ts/src/services/http-record.mts
  - modules/testing/ts/src/services/live.mts
  - modules/testing/ts/src/services/live-record.mts
  - modules/testing/ts/src/services/make-fixture.mts
  - modules/testing/ts/src/services/current-test.mts
  - modules/testing/ts/src/commands/make-test.command.mts
  - modules/testing/ts/src/vitest/services/guards.mts
  - modules/testing/py/src/launchwright/testing/services/http.py
  - modules/testing/py/src/launchwright/testing/services/live.py
  - modules/testing/assets/rules/testing.md
synced:
  commit: 3918d7d8d
  hash: sha256:56b5cea906f571825104c5a9a5a828cc98ee8a1863f5623198d1a56f46850dcf
---

# Recorded HTTP

- [Introduction](#introduction)
- [The Recorded File](#the-recorded-file)
- [Testing Code That Calls a Provider](#testing-code-that-calls-a-provider)
  - [Injecting fetch](#injecting-fetch)
  - [Replaying a Recording](#replaying-a-recording)
  - [Matching Rules](#matching-rules)
- [Recording a Live Run](#recording-a-live-run)
  - [Creating the File](#creating-the-file)
  - [Writing the Live Test](#writing-the-live-test)
  - [Running and Saving](#running-and-saving)
- [Secrets in Recordings](#secrets-in-recordings)
- [Python](#python)
- [Reference](#reference)

## Introduction {#introduction}

A test never calls a real provider. The network guard refuses every host except loopback, so a call
fails with `testing.network`. A test that needs the answer of a provider replays a recorded file
instead. You record the file once, in a live run, and commit it. This page tests a client of the
`podcasts` project that asks a transcript service whether the transcript of an episode is ready.

## The Recorded File {#the-recorded-file}

One JSON file holds one case, at `fixtures/http/<driver>/<case>.json`. TypeScript and Python read the
same file. The `<driver>` is the provider name. Here it is `transcripts`, and the case is
`episode-ready`:

```json
{
  "format": 1,
  "driver": "transcripts",
  "recorded": "2026-11-14",
  "exchanges": [
    {
      "request": {
        "method": "GET",
        "url": "https://api.transcripts.example/v1/episodes/ep-1/transcript",
        "headers": {}
      },
      "response": {
        "status": 200,
        "headers": { "content-type": "application/json" },
        "body": { "id": "ep-1", "status": "ready", "words": 5210 }
      }
    }
  ]
}
```

A recording keeps only the headers `content-type`, `idempotency-key` and the ones that end in
`-version`. A body is a string or JSON. A malformed file fails with `testing.http` and names the
field.

## Testing Code That Calls a Provider {#testing-code-that-calls-a-provider}

### Injecting fetch {#injecting-fetch}

The code under test takes `fetch` as an argument. A test then passes the replay and no test stubs the
global. The file is `apps/api/src/services/transcripts.mts`:

```ts
export async function transcriptStatus(fetch: typeof globalThis.fetch, episodeId: string): Promise<string> {
  const response = await fetch(`https://api.transcripts.example/v1/episodes/${episodeId}/transcript`);
  const body = (await response.json()) as { status: string };
  return body.status;
}
```

### Replaying a Recording {#replaying-a-recording}

`recordedFetch(file)` returns a `fetch` that answers from the file. The method `remaining()` counts
the exchanges that the test did not use. A relative path starts at the project root, where
`pnpm-workspace.yaml` sits. The test is `apps/api/tests/unit/services/transcripts.test.mts`, the mirror of the service:

```ts
import { recordedFetch } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { transcriptStatus } from '../../../src/services/transcripts.mts';

describe('transcriptStatus', () => {
  it('reads the status of a ready transcript', async () => {
    const fetch = recordedFetch('fixtures/http/transcripts/episode-ready.json');

    expect(await transcriptStatus(fetch, 'ep-1')).toBe('ready');
    expect(fetch.remaining()).toBe(0);
  });
});
```

This is a plain service, so the test belongs in the `unit` tier. Put a recorded test in the `contract`
tier only when it runs the contract suite on a driver that calls a provider. Both tiers allow recorded
HTTP.

### Matching Rules {#matching-rules}

Each request takes the first unused exchange with the same method, URL and body. Two equal requests
get their answers in file order. A recorded JSON body matches a request body that parses to the same
value. A request with no match rejects with `testing.http`. The message names the method, the URL and
the closest recorded request:

```text
No recorded exchange in <path> matches GET https://api.transcripts.example/v1/episodes/ep-2/transcript. Closest recorded request: GET https://api.transcripts.example/v1/episodes/ep-1/transcript.
```

## Recording a Live Run {#recording-a-live-run}

A `live` test calls the real provider with your key, and `--record` saves the exchanges. Only a
person with a key runs this step. The `live` tier never runs in the gate.

### Creating the File {#creating-the-file}

`lw make:fixture http <driver> <case>` writes an empty recording at `fixtures/http/<driver>/<case>.json`.
It stops when the file exists:

```bash
lw make:fixture http transcripts episode-ready
```

```text
wrote fixtures/http/transcripts/episode-ready.json
```

> [!NOTE]
> A live test reaches only the hosts of its provider. A project has no `module.toml`, so the hosts come
> from the files under `fixtures/http/<provider>/`. The empty file lists none. Add one exchange with the
> request URL of the live call, so its host is allowed. The recording replaces the file on save.

### Writing the Live Test {#writing-the-live-test}

`live(provider)` is `describe` for one real provider. Without `--live <provider>` it registers
nothing, so the test never shows as a skip. `liveEnv(required, optional?)` reads the provider keys. A
worker holds no key, so they come from the git-ignored file `.env.live`. Its path is `LW_TEST_LIVE_ENV`,
or the first `.env.live` in the working folder or a folder above it. A missing file or key fails with
`testing.live-env` and names the keys, never a value. `liveRecorder(provider, case, { root, keys })`
gives the `fetch` and a `save()` method. The file is `tests/live/transcripts.test.mts`:

```ts
import { fileURLToPath } from 'node:url';
import { liveEnv, live, liveRecorder } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';
import { transcriptStatus } from '../../apps/api/src/services/transcripts.mts';

live('transcripts')('transcripts service', () => {
  it('reports a ready transcript for an episode', async () => {
    liveEnv(['TRANSCRIPTS_API_KEY']);
    const recorder = liveRecorder('transcripts', 'episode-ready', {
      root: fileURLToPath(new URL('../..', import.meta.url)),
      keys: ['TRANSCRIPTS_API_KEY'],
    });

    expect(await transcriptStatus(recorder.fetch, 'ep-1')).toBe('ready');
    await recorder.save();
  });
});
```

A live test waits for a real provider, so the rules `no-real-sleep` and `no-timeout` do not apply in
`tests/live/`.

### Running and Saving {#running-and-saving}

```bash
lw test --live transcripts
lw test --live transcripts --record
```

The first command runs the live test with `LW_TEST_LIVE=transcripts`, and `save()` writes nothing. The
second adds `LW_TEST_RECORD_HTTP=1`, and `save()` writes
`fixtures/http/transcripts/episode-ready.json` and returns its path. Review the file, then commit it.

## Secrets in Recordings {#secrets-in-recordings}

A recording never holds a secret. `save()` replaces each secret value with `<redacted:KEY>`. It finds
the raw value, its URL, form and JSON encodings, its base64 form, and a base64 run that decodes to
`user:<secret>`. The secrets are the value of each key in `keys`, and each key that `env.toml` marks
`secret`. The writer then refuses a file that still holds any of these forms.

> [!WARNING]
> When the live env file is missing, or has no value for a key in `keys`, nothing can be redacted.
> `save()` fails with `testing.http` and writes nothing. List every key that the live test reads in
> `keys`.

## Python {#python}

`recorded_http(path)` loads the same file and returns an `httpx` transport with `remaining()`. A
relative path starts at the module root of the running test. The decorator `@live(provider)` marks a
test of the real provider, and it runs only with `--live <provider>`. An unmatched request fails with
`testing.http`, the request and the closest recorded one. The same host rules apply to a live test:

::: code-group

```python [Recorded]
import httpx
from launchwright.testing import recorded_http


def test_reads_the_status_of_a_ready_transcript() -> None:
    transport = recorded_http("fixtures/http/transcripts/episode-ready.json")
    with httpx.Client(transport=transport) as client:
        response = client.get("https://api.transcripts.example/v1/episodes/ep-1/transcript")
    assert response.json()["status"] == "ready"
    assert transport.remaining() == 0
```

```python [Live]
import httpx
from launchwright.testing import live


@live("transcripts")
def test_reports_a_ready_transcript_for_an_episode() -> None:
    response = httpx.get("https://api.transcripts.example/v1/episodes/ep-1/transcript")
    assert response.json()["status"] == "ready"
```

:::

## Reference {#reference}

- [Module testing](../reference/modules/testing.md): the helpers and the env variables of live runs.
- [Test Tiers](test-tiers.md): the `live` tier and the network guard.
- [Contract Suites](contract-suites.md): run a driver that calls a provider through its suite.
- [Fakes](fakes.md): the other helpers of the `unit` tier.
- [Secrets](../security/secrets.md): how a project keeps its provider keys.
