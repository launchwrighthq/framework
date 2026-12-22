# contracts

This folder holds the schemas that the TS side and the Python side both read. Each file is a JSON
Schema (draft 2020-12). Code in both languages comes from these files or is tested against them.
A change here is a change for both languages. Spec section 2.6 lists the contracts.

The `$id` of each schema starts with `https://launchwright.dev/contracts/`. Keywords that start with
`x-` are annotations for code generators and for people. A validator ignores them.
`modules/env/ts/tests/guards/contracts.test.mts` compiles every schema in strict mode and validates each
example.

## env.schema.json

The format of one `env.toml` file. A module declares the env keys that it reads. A key has a type,
a secret flag, a required flag, an optional default, the apps that get it, a one-line summary and
a block title. The project file overrides fields and holds the values per environment. The loader
merges the files in order, and the later file wins. The `env` module reads this format.

## jobs/table.json

The columns of the job table, as a JSON Schema of one row. `x-sql` gives the Postgres type,
nullability and default of each column. `x-indexes` gives the indexes. The default table name is
`queue_jobs`, and a project can rename it in the table map (spec 2.10). A TS producer and a Python worker
use the same rows with no adapter.

- `priority`: a higher number runs first.
- `attempts`: a claim adds 1.
- `tenant_id`: null for a system job.
- `dedupe_key`: at most one live job per kind and key. A live job is in a state that is not
  terminal, `paused` included. The key of a tenant job is stored as `tenant:<id>:<key>`, so two
  tenants can use one key.
- `lease_losses`: a sweep of an expired lease adds 1.
- `cancel_requested_at`: an operator asked to cancel the running job.
- `paused_from`: the state that resume returns a paused job to.
- `result`: the return value of the handler, at most 64 KB of JSON.
- `generation`: each move to `queued` or `failed` adds 1. A worker drops a wake message with a
  lower generation.

## jobs/states.json

The job states: `queued`, `running`, `succeeded`, `failed`, `dead`, `cancelled`, `waiting` and
`paused`. `x-transitions` lists every allowed change, who makes it, and the columns it sets. The
queue module refuses any other change.

- `succeeded`, `dead` and `cancelled` are terminal. Only an operator moves a `dead` job back to
  `queued`.
- `failed` means that a retry is due at `run_at`.
- `dead` is the dead-letter set.
- `waiting` gives up the lease until a resume event. The event `effect.settled:<effect id>` waits
  for an effect, and `job.held:<job id>` holds a job after a lease loss.
- `paused`: an operator paused a `queued`, `failed` or `waiting` job. Resume returns it to
  `paused_from`.
- A lease loss spends no attempt. The sweeper gives the attempt back, adds 1 to `lease_losses`,
  and acts on `onLeaseLoss`: `retry` queues the job, `hold` waits on `job.held:<job id>`, and
  `fail` moves it to `dead`. An effect in `submitted` wins: the job waits for reconcile. At
  `maxLeaseLosses` (default 3) the job goes to `dead`.
- Cancel of a running job sets `cancel_requested_at` only. The worker moves the job to
  `cancelled` when the handler stops.
- `x-rules` gives the lease (30 s, heartbeat each 10 s), the lease loss limit, the retry backoff
  (exponential from 5 s, cap 1 h, with jitter), and the cancel, pause, result, generation and
  dedupe rules.

## jobs/effects.json

The states of one row of the effect ledger (table key `queue.effects`): `reserved`, `submitted`,
`confirmed`, `failed` and `uncertain`. `ctx.effect` in TS and Python reads the same contract.
`x-transitions` lists every allowed change. A `from` of null means that no row exists yet.

- `confirmed` is terminal. `ctx.effect` returns the saved result with no call.
- The move to `submitted` is one statement that checks the job lease (fencing). It commits before
  the call.
- `uncertain` goes to reconcile (policy `reconcile`), a call with the same key (policy
  `idempotent`) or an operator (policy `manual`). A worker never writes `failed` from `uncertain`.
- `x-rules` gives the unique pair (`name`, `key`), the action at the start of `ctx.effect` for
  each row state, the default error classes, the result limit (64 KB), reconcile (every 30 s, at
  most 10 checks, then `queue.effect.escalated`), the quota rule and retention (30 days, never an
  `uncertain` effect).

The payload schema of each job kind goes in `jobs/kinds/<kind>.schema.json`.

## lab/

The files of one experiment of the `lab` module. `pnpm lab-contracts` writes them from the zod
schemas of `modules/lab/ts/src/services/`, and `modules/lab/ts/tests/guards/contracts.test.mts`
fails when a file differs. Python checks the same shapes with the pydantic models of
`launchwright.lab`, and both runtimes pass the golden cases of `modules/lab/fixtures/golden/`.

- `lab/meta.schema.json`: the `meta.json` of one experiment. The rules across fields, such as
  the fields that each status needs, are in the schemas of the code and not in the file.
- `lab/answer.schema.json`: one stored answer, `answers/<person>/<item>.json`. The value type
  follows the kind.
- `lab/run.schema.json`: the `run.json` of one run of a `data` or `model` experiment.

## llm-routing.schema.json

The task-to-profile chains of the `llm` module. A chain is 1 to 8 links, separated by `|`. A link
is `profile[:model][:flags]`.

- `profile`: the lower case name of a configured profile.
- `model`: a model id. Empty or absent means the default model of the profile.
- `flags`: lower case words, separated by commas.

Examples: `anthropic`, `anthropic:claude-opus-4-8|openai::json`. An override replaces the chain
of a task for one locale or one tenant.

`limits.<task>` sets the limits of one task. They apply to every chain of the task: its own chain,
an override, the fallback chain and a request chain. An entry holds at least one of the keys below
(`minProperties: 1`), and the TS and Python `llm` modules refuse an empty entry at boot.

- `timeoutMs`: the longest time of one attempt on a link. The shorter of it and the profile
  timeout applies.
- `attempts`: the retries after the first attempt on one link. It replaces `retry.attempts` for
  the task.
- `budgetMs`: the longest time of the whole call. It covers every link, attempt, retry wait and
  wait for a slot of a capped profile. A spent budget ends the chain with `llm.budget.spent`.
- `onInvalid`: `stop` (the default) ends the call at a malformed request (HTTP 400 or 422).
  `next` tries the next link with no retry.
- `onTruncated`: `fail` (the default) fails an answer that stopped at the `max_tokens` limit with
  kind `truncated`, and the next link runs with no retry. `accept` keeps the answer.

A task with no entry has no budget, and uses the timeout of each profile and `retry.attempts`.

`effort.<task>` is the effort that a call of the task sends to every link when the request sets
none: `low`, `medium`, `high`, `xhigh` or `max`. A request `effort` wins. A task with no entry
sends no effort.

## storage-keys.schema.json

The object key templates and the presign rules of the `storage` module. A template is segments
separated by `/`. A segment is literal text or one of `{tenant}`, `{module}` and `{id}`. A
generation-keyed template adds `.g<N>` before the extension, for example
`t1/media/42/poster.g3.jpg`. N starts at 1. A new version of the object adds 1, so the CDN needs
no purge. A presign rule gives the longest URL life and, for an upload, the largest body and the
content types.

## config.schema.json

The document that the `config` module exports from the zod config sections. Each entry has a key
`<module>.<name>`, a scope (`global` or `tenant`), the JSON Schema of the value, a default and a
summary. An operator edits these values at run time. Env keys are not in this document.

## events/envelope.schema.json

The outbox row of one event: `id`, `name`, `version`, `occurred_at`, `tenant_id`, `actor` and
`payload`. The producer writes the row in the same transaction as the state change. A listener
uses `id` to drop a second delivery. `events/<name>.schema.json` holds the payload schema of each
event. An event written inside a trace also has `trace`: the W3C `traceparent` of the writer and
its `request_id`. The relay runs each listener inside a child span of that trace.

## operations/

`operations/<module>.json` lists the public operations of each shared module, and of each module
with a `[surface]` in `module.toml`. A public operation is a value that the TS `.` entry exports,
or a name of the Python `__all__`. An entry pairs the TS name and the Python name. An entry with
one runtime has a `reason`: text, or an id of `operations/reasons.json`.

`tools/tests/guards/repo/operations.test.mts` fails on an export that no entry lists, on an entry
that names no export, and on a one-runtime entry with no reason. For a module with a surface, it
checks the exports of the surface runtime. `node --import tsx tools/repo/operations.mts --write`
adds a stub entry for each unlisted export, paired by name. Fill the reason of each one-runtime
stub.

## drift/

Shared vectors for behavior that both runtimes have. A test in each runtime reads the same file
and must give the result that the file holds.

| File | TS test | Python test |
|---|---|---|
| `drift/standard-webhooks.json`: signed timestamps and `whsec_` secrets | `modules/webhooks/ts/tests/unit/services/inbound.test.mts` | `modules/webhooks/py/tests/unit/services/test_inbound.py` |
| `drift/api-keys.json`: the key formats of config `api.keys` | `modules/api/ts/tests/unit/services/keys.test.mts` | `modules/auth/py/tests/unit/services/test_api_keys.py` |
| `drift/safe-fetch.json`: the deadline, the body cap, the ports and `http.fetch.timeout` | `modules/http/ts/tests/unit/services/safe-fetch.test.mts` | `modules/http/py/tests/unit/services/test_safe_fetch.py` |
| `drift/queue-config.json`: `queue.effects.reconcileSeconds` is a positive integer | `modules/queue/ts/tests/unit/config.test.mts` | `modules/queue/py/tests/unit/test_settings.py` |

The `ops` module runs in TS only (`role = "ts"`), so its config keys have no Python reader and no
vector. `lw module check` refuses a `py/` folder in it.
