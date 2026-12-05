# llm

Role: `shared`.

`@launchwrighthq/llm` gives LLM chat calls to a Launchwright project: chat drivers, profiles from
config, task routing with fallback chains, retry and failover rules, a usage ledger, a price table
in the database, prompt files with a content hash, a concurrency cap per profile, and a probe. The
Python side (`launchwright-llm`) has the same chat drivers, the same routing syntax and writes the
same ledger table. One chat contract suite, with the case list
`fixtures/contract/chat.cases.json`, runs in both languages.

Image, speech-to-text and text-to-speech are in [ai-media](../ai-media/README.md), in Python. A TS
caller that needs an image, a transcript or speech dispatches an ai-media job and reads its
result event. ai-media writes its calls to the same `llm_calls` table, so the console shows them.

| Side | Package | Import |
|---|---|---|
| TS, call path | `@launchwrighthq/llm` | `import { LLM, LlmManager, llmEnvConfig } from '@launchwrighthq/llm'` |
| TS, store | `@launchwrighthq/llm/store` | `import { llmProvider } from '@launchwrighthq/llm/store'` |
| TS, the anthropic driver class | `@launchwrighthq/llm/anthropic` | `import { AnthropicChatDriver } from '@launchwrighthq/llm/anthropic'` |
| Python | `launchwright-llm` | `from launchwright.llm import LlmManager, LlmProvider` |

## Root and store

The TS package has two parts. The root export is the call path: the manager, the drivers, routing,
failover, limits, prices from config, the prompt library, the probe and `MemoryLedger`. It loads
`@launchwrighthq/kernel` and third-party packages only, so a bot without a database calls a model
with it. `tests/guards/root-imports.test.mts` fails when a file that the root reaches imports
`@launchwrighthq/db`, `@launchwrighthq/cache`, `@launchwrighthq/secrets` or `drizzle-orm`.

The subpath `@launchwrighthq/llm/store` is the submodule `store` (`default = true`). It holds the
tables, `DbLedger`, `PriceBook`, `PromptOverrides`, `CallLog`, `llmProvider` and `lw llm`. Its
framework packages and `drizzle-orm` are optional peers: a project that imports `/store` lists them.
`module.toml` requires `kernel`. The submodule `store` requires `db`, `cache` and `secrets`, so
`lw add llm` adds them, and an app that lists `llm` keeps its database wiring. The submodule
`console` requires `store`.

```ts
import { envKeys, LlmManager, llmEnvConfig, MemoryLedger } from '@launchwrighthq/llm';

const llm = new LlmManager(llmEnvConfig(process.env), { keys: envKeys(process.env), ledger: new MemoryLedger() });
llm.checkDrivers();
const answer = await llm.chat('summary', { messages: [{ role: 'user', content: text }] });
```

The release packs `@launchwrighthq/llm` and `@launchwrighthq/kernel` with `dist/`: ESM, CommonJS
and type declarations of `.` and `./store` (kernel: `.` and `./errors`). Plain `node`, a CommonJS
build and `tsc` load them. The other subpaths ship `.mts` source for `tsx`.

## What it gives

| Part | TS | Python |
|---|---|---|
| Service | `LlmManager`, token `LLM`, `llmManagerOf`, `checkLlm`: `chat`, `stream`, `prompt`, `run`, `extend`, `checkDrivers` | `LlmManager`: the same methods, `check_drivers` |
| Driver kind | `ChatDriver` (spec version `2`) | the same |
| Policies | tokens `LLM_FAILOVER`, `LLM_ANSWER_CHECK`, `LLM_CHAIN_WALK` with the defaults `defaultFailover`, `defaultAnswerCheck`, `defaultChainWalk`; `LlmDeps.policies` | |
| Routing | `parseChain`, `formatChain`, `resolveChain`, `checkRouting`, `normalizeChain`, `FLAG_ALIASES` | `parse_chain`, `format_chain`, `resolve_chain`, `check_routing` |
| Env grammar | `llmEnvConfig`, `envKeys`, `LLM_PRESETS` | |
| Ledger | `MemoryLedger`, token `LLM_LEDGER`; `DbLedger` from `/store`, whose `record` and `purge` take `{ tx }` | `PostgresLedger` (`connect=`, and `record(row, conn=)` joins the transaction of the caller), `MemoryLedger`, `build_ledger` |
| Prices | `costOf`, `staticPrices`, `knownRates`; `PriceBook` and token `LLM_PRICES` from `/store` | `PostgresPrices`, `cost_of` |
| Prompts | `PromptLibrary`, `PromptCall`; `PromptOverrides` and token `LLM_PROMPT_OVERRIDES` from `/store` | `Library`, `Call`, `PostgresPromptOverrides` |
| Cap | `ConcurrencyCap` | `ConcurrencyCap` |
| Provider | `llmProvider` from `/store` | `LlmProvider` |
| Jobs | `llm.ledger.purge` from `/store`, daily at 03:29 when the app has the `queue` module: the `llm_calls` rows older than `ledger.retentionDays` | |
| Events | `promptPublished`, `priceSet` from `/store` (`contracts/events/llm.json`): `PromptOverrides.put` and `PriceBook.set` emit them after the change | |
| Tables | `llmCalls`, `llmPrices`, `llmPrompts` from `/store` (also `@launchwrighthq/llm/schema`) | written and read with psycopg |
| Command | `llmCommand` from `/store`: `lw llm prices`, `lw llm probe`, `lw llm prompts` | |
| Testing | `@launchwrighthq/llm/testing`: `chatContract`, `replay`, `loadExchanges`, `promptFileTests`, `MemoryLedger`, `FakeChatDriver`. `@launchwrighthq/llm/store/testing`: `createLlmTables`, `createLlmTestDb` | `launchwright.llm.testing`: `CHAT_CONTRACT`, `replay`, `prompt_file_tests` |

## Drivers

| Driver | Languages | Notes |
|---|---|---|
| `anthropic` | TS, Python | The Messages API through the official SDK (`@anthropic-ai/sdk`, Python `anthropic`). |
| `openai` | TS, Python | Chat Completions. `providerOptions.openai.api = 'responses'` selects the Responses API. |
| `openai-compatible` | TS, Python | Any `/chat/completions` host: deepseek, groq, openrouter, LiteLLM, ollama, vLLM. Needs `baseUrl`. |
| `gemini` | TS, Python | `generateContent`. |
| `llama-cpp` | Python only | A GGUF file in process. Optional extra: `launchwright-llm[llama-cpp]`. |
| `fake` | TS, Python | Tests. It reads the contract markers (`[case:status-429]`, `[case:blank]`). |

Chat capabilities: `tools`, `vision`, `schema`, `stream`, `thinking`, `cache` (breakpoints reach the
provider; only `anthropic`), `models` (`listModels`). A project adds a driver with
`llm.extend('<name>', { chat })`. In Python, pass the product drivers to the
provider, `LlmProvider(drivers={'<name>': DriverFactories(chat=...)})`. The provider calls
`extend` before the boot check, so a profile that names a product driver boots.

Driver rules that hold in both languages:

- Usage has one meaning: `inputTokens` leaves out the cached tokens, `outputTokens` includes the
  thinking tokens, and `thinkingTokens` is the thinking part. An absent count is absent, never 0.
- `anthropic` sends no `temperature`: the SDK sends API version `2026-10-21`, which refuses sampling
  parameters. `thinking: 'on'` is adaptive thinking; `off` is disabled thinking, except on a profile
  with `alwaysThinks`. A required tool choice is `auto` on such a profile. At most 4 cache breakpoints.
- `openai` sends `max_completion_tokens`; `openai-compatible` sends `max_tokens`. Thinking on a
  compatible host: deepseek gets `thinking`, openrouter gets `reasoning`, any other host gets
  `reasoning_effort` for an effort. Use `providerOptions['openai-compatible']` for another switch.
- `gemini` sends the key in `x-goog-api-key`, never in the URL. A 400 with `API_KEY_INVALID` is `auth`.
- `providerOptions: { <driver>: {...} }` (profile first, then the call) is merged into the body last.
  `profileOptions: { <profile>: {...} }` of a chat request comes after them and reaches only that
  profile. The value `OMIT` (TS `Symbol.for('launchwright.llm.omit')`) removes its key from the
  body, at any depth, in every modality. Provider-only data comes back in `providerMetadata`.
- A tool result (`role: 'tool'`, Python `ToolMessage`) holds a string or a list of text and image
  parts, and `isError` (Python `is_error`) marks a refused call. `anthropic` sends both in the
  `tool_result` block. `openai` and `openai-compatible` send the text parts, joined by a blank
  line, as the tool output, and the images in one user message after the run of tool results.
  `gemini` does the same and sends an error result as `{"error": <text>}`. A driver without
  `vision`, such as `llama-cpp`, fails a tool result with an image as `unsupported`, which goes to
  the next link.
- `anthropic` returns its `thinking` and `redacted_thinking` blocks in `ChatResult.thinking`, from
  `chat` and from `stream`, with the signature. `assistantMessage(result)` (Python
  `assistant_message`) builds the next assistant turn with the text, the tool calls and the
  blocks. A driver sends only the blocks whose `driver` is its own name, so after a failover the
  blocks go nowhere. The ledger keeps no thinking text and no signature.
- `CHAT_SPEC_VERSION` is `2`. A custom chat driver reads `result` as a string or a list of parts.
  The root exports the helpers of the built-in drivers: `toolText`, `toolImages`, `splitToolImages`
  and `refuseToolImages` (Python `tool_text`, `tool_images`, `split_tool_images`,
  `refuse_tool_images`), with the types `ThinkingBlock`, `ToolMessage` and `AssistantMessage`.
- A driver never retries. The SDK runs with `maxRetries: 0`.

## Config keys

Section `llm`. Python takes the same keys in camel case or snake case.

| Key | Default | Meaning |
|---|---|---|
| `profiles.<name>` | `{}` | One provider profile, by name (keys below). |
| `profiles.<name>.driver` | required | A driver name from the table above, or one that `extend` adds. |
| `profiles.<name>.baseUrl` | per driver | Required for `openai-compatible`, except profiles named `deepseek`, `groq`, `openrouter`. |
| `profiles.<name>.keyRef` | none | The name of the API key in the secrets store. Without `SECRETS` (or without `/store`), the env key of that name (`envKeys`). The service reads the key per call and keeps no copy. |
| `profiles.<name>.defaultModel` | none | The chat model when a link names none. |
| `profiles.<name>.timeoutMs` | 60000 | The timeout of one HTTP request. |
| `profiles.<name>.maxTokens` | none | The default `maxTokens` and the upper limit of a request value. Without both: 4096. |
| `profiles.<name>.bindsSchema` | true for anthropic, openai, gemini, fake | False: the driver asks for JSON in the system prompt and sets JSON mode. |
| `profiles.<name>.alwaysThinks` | false | The model refuses disabled thinking and a forced tool choice. |
| `profiles.<name>.noTemperature` | false | The driver drops `temperature`. |
| `profiles.<name>.maxInflight` | none | The most calls of the profile at once across all processes. Needs `cache`. |
| `profiles.<name>.providerOptions` | none | Provider options of every call of the profile. |
| `tasks.<task>` | `{}` | The chain of a task (contract syntax, below). |
| `overrides` | `[]` | `{ when: { tenant?, locale? }, tasks }`: chains for one tenant or locale. |
| `fallback` | none | The chain of a task that has no chain. |
| `limits.<task>` | none | The limits of one task (see Task limits). An entry holds at least one of the four keys below. |
| `limits.<task>.timeoutMs` | none | The longest time of one attempt of the task. The shorter of it and the profile `timeoutMs` applies. |
| `limits.<task>.attempts` | `retry.attempts` | The retries after the first attempt on one link, for the task. |
| `limits.<task>.budgetMs` | none | The longest time of one call of the task, across every link, retry and wait. |
| `limits.<task>.onInvalid` | `stop` | `next` sends a 400 or 422 of a link to the next link, with no retry. |
| `retry.attempts`, `retry.baseMs`, `retry.maxMs` | 2, 500, 30000 | Retries on one link, the backoff base and the longest wait. |
| `concurrency.waitMs`, `concurrency.pollMs` | 30000, 100 | How long a call waits for a free slot of a capped profile. |
| `hold` | `[]` | The tasks that end with `llm.capacity.held` on a full profile and try no next link (see Hold mode). |
| `ledger.enabled` | true | One `llm_calls` row per attempt. |
| `ledger.retentionDays` | 90 | The daily job `llm.ledger.purge` deletes the rows older than this. |
| `prices.cacheMs` | 60000 | How long a price of the table stays in memory. |
| `prices.rates` | `[]` | `{ driver, model, inputPerMTok, outputPerMTok }`: token rates in USD for a model without a row in `llm_prices`. A model id takes the rate of its longest listed prefix; model `*` is every model of the driver. |
| `prompts.dir` | none | The prompt folder. |
| `prompts.overrides` | false | Read `llm_prompts` rows over the files. |
| `prompts.cacheMs` | 30000 | How long the overrides stay in memory. |

Boot checks every profile, chain and prompt file. Each fault fails `app.boot()` with `BootError`
that names the key and the env file, for example `llm.profiles.local.baseUrl`, `llm.tasks.summarize`
(a chain names a profile that is not configured, or an unknown flag), `llm.profiles.a.maxInflight`
(no `CACHE` binding), `llm.prompts.dir` or `llm.hold` (a name that no task, override or prompt file
routes). `llmProvider` of `/store` requires `db`; `secrets` and `cache` are optional.

The integer fields `timeoutMs`, `maxTokens` and `maxInflight` also take a string of digits, and the
flags `bindsSchema`, `alwaysThinks` and `noTemperature` also take exactly `"true"` or `"false"`.
Any other string fails boot. Env values arrive as strings, so these rules let a profile come from env.

### Profiles from env

`envProfiles` of `@launchwrighthq/kernel` builds profiles and tasks from an env map. The llm
module reads no environment itself, so the project passes the result in its config.

```
LLM_DEEPSEEK_DRIVER=openai-compatible
LLM_DEEPSEEK_BASE_URL=https://api.deepseek.com
LLM_DEEPSEEK_API_KEY=...
LLM_DEEPSEEK_DEFAULT_MODEL=deepseek-v4-flash
LLM_DEEPSEEK_MAX_INFLIGHT=4
LLM_TASK_CHAT_REPLY=anthropic|deepseek::nothink
```

```ts
import { envProfiles } from '@launchwrighthq/kernel';

const llmEnv = envProfiles(process.env, 'LLM', { tasks: ['chat.reply'], refs: { API_KEY: 'keyRef' } });
// llm: { ...llmEnv, hold: ['chat.reply'] }
```

- `LLM_<NAME>_DRIVER` declares profile `<name>` (lower case). The other `LLM_<NAME>_*` keys set
  its scalar fields: `BASE_URL`, `DEFAULT_MODEL`, `TIMEOUT_MS`, `MAX_TOKENS`, `MAX_INFLIGHT`.
- `LLM_<NAME>_API_KEY` becomes `keyRef: 'LLM_<NAME>_API_KEY'`. The key value stays out of config.
- `LLM_TASK_<TASK>` is the chain of a task: `chat.reply` reads `LLM_TASK_CHAT_REPLY`.
- The list and object fields, such as `providerOptions`, stay in `launchwright.config.ts`.

`env.toml` declares these families, and keeps `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and
`GEMINI_API_KEY` for a profile whose `keyRef` names one of them.

### The flat env grammar

`llmEnvConfig(env, { prefix: 'LLM' })` of the root gives a whole `LlmConfig` from flat env keys,
so a project can keep all of its LLM settings in its env file.

```
LLM_ANTHROPIC_API_KEY=...
LLM_ANTHROPIC_MODEL=claude-sonnet-5
LLM_DEEPSEEK_API_KEY=...
LLM_DEEPSEEK_MODEL=deepseek-v4-flash
LLM_TASK_SUMMARY=deepseek:deepseek-v4-flash:thinking-disabled | anthropic
LLM_TASK_FALLBACK=anthropic|deepseek
```

- `LLM_<NAME>_API_KEY`, `_BASE_URL`, `_MODEL` (or `_DEFAULT_MODEL`, not both), `_DRIVER` and
  `_MAX_TOKENS` declare profile `<name>`. No `_DRIVER` key is needed. `_TIMEOUT_MS` sets the
  timeout of a declared profile and declares none, so `LLM_REQUEST_TIMEOUT_MS` alone is no profile.
- `_DRIVER` is an API dialect, `anthropic` or `openai`. The `openai` dialect is
  the `openai` driver for the name `openai` and `openai-compatible` for every other name. Without
  `_DRIVER`, or with another value, `LLM_PRESETS` gives the driver of the names `anthropic`,
  `openai`, `deepseek`, `groq`, `openrouter` and `local`, and another name is `openai-compatible`.
  `_BASE_URL` sets the base URL, else the preset of the name does, whatever the dialect.
  `LLM_GROQ_DRIVER=openai` calls the groq host. A driver such as `gemini` needs the config file or
  `envProfiles`.
- `LLM_TASK_<TASK>` routes task `<task>` in lower case (`LLM_TASK_I18N_TRANSLATE` routes
  `i18n_translate`). `LLM_TASK_FALLBACK` routes every other task. Without it, the fallback is the
  profile `default`, else `anthropic`, else the first profile, when that profile has an API key.
- Each chain goes through `normalizeChain`: spaces around `|` go, the profile is lower case, and the
  flag aliases `thinking-disabled`, `no-thinking` and `nothink` become `nothink`. A part after the
  model that is not a flag stays in the model id. A plain model id with a colon, such as
  `openrouter:deepseek/deepseek-r1:free`, throws `llm.env.invalid` with the key of the chain. Write
  it in brackets, `openrouter:[deepseek/deepseek-r1:free]`: the bracket model keeps its colon, and
  the flag aliases after it still become flags.
- Each profile has the key reference `LLM_<NAME>_API_KEY`. A link of a profile without an API key
  leaves its chain. When no link of a chain has a key, the task is not configured: a call fails
  with an `LlmError` of kind `config` before any request.
- Other keys of the prefix are not read. A bad value throws `llm.env.invalid` with `context.key`.

Pass `envKeys(process.env)` as `keys` (the default of `LlmManager` without `keys`), so each
`keyRef` reads its env key per call.

## Task routing

A chain is 1 to 8 links separated by `|`, with no spaces: `profile[:model][:flags]`, for example
`anthropic:claude-opus-4-8|openai::json` (`contracts/llm-routing.schema.json`). The flags are
`nothink` (thinking off), `think` (thinking on), `json` (JSON in the prompt, not a bound schema),
`nocache` (no cache breakpoints) and `notemp` (no temperature). The contract has no alias:
`normalizeChain` turns a chain of the flat env grammar into this form first.

A plain model holds only `[A-Za-z0-9._/@+-]`. A model with any other character, such as an Ollama
tag, goes in square brackets: `local:[llama3.1:8b]:nothink`. The brackets hold any character except
`]`, `|` and white space, and `RouteLink.model` holds the model without them. A bracket with no
close, an empty pair, or text between `]` and the next `:` or `|` throws `llm.route.invalid`.
`formatChain` writes the brackets only for a model outside the plain set, so a parse of its output
gives the same links.

The chain of a call is, in this order: `CallOptions.chain`, the first override with a matching
tenant (and locale, when it has one), the first override with only a matching locale (`hi` matches
`hi-IN`), `tasks.<task>`, then `fallback`. No chain gives `llm.task.unrouted`. A bad request chain
is a caller error (`llm.request.invalid`). `fixtures/routing-cases.json` holds the cases that
both languages run.

## Retry and failover

| Failure | What the service does |
|---|---|
| HTTP 429, 5xx, 408, a timeout, a network error | Retries the same link after `retry-after` (or `retry-after-ms`, or a Gemini `RetryInfo`), else after `min(maxMs, baseMs * 2^(n-1)) * random(0.5, 1)`. After `retry.attempts` retries, the next link. A `retry-after` above `retry.maxMs` goes to the next link at once. |
| HTTP 400 or 422 | Stops. The error is `LlmError` with code `llm.request.invalid`: a caller error. A 400 body with a billing marker (`credit balance`, `quota`) is `billing` and goes to the next link. With `onInvalid: 'next'`, the next link, with no retry. |
| HTTP 401, 403, 402, 404, a billing error | The next link. A refused key on one provider says nothing about the next one. |
| A blank answer, a refusal, a schema answer that is not JSON | The next link. |
| An answer that `ChatRequest.accept` rejects (kind `rejected`, code `llm.answer.rejected`) | The next link, with no retry. |
| No key in the store, no model, no chat driver, the cap stays full | The next link. A task in `hold` stops on a full cap (see Hold mode). |
| The caller aborts | Stops. |

When every link fails, the error is `llm.chain.failed`. Its message names each link with its error,
its kind is the kind of the last one, and its cause is the last error. A stream fails over only until
the first text or tool-call event; after it, a failure ends the stream.

Decision: auth errors (401, 403) fail over, as the contract says ("a refused credential"). They are
not treated as config errors, because a dead key of one vendor must not stop a chain that has a
working second vendor. Boot catches the config errors that it can see (a missing `CACHE` for a cap).

`ChatRequest.accept(result, json)` checks each answer after the built-in checks. `json` is the
parsed answer of a schema request, else `undefined` (Python `None`). `undefined` (`None`) takes
the answer. A string rejects it: the attempt fails with kind `rejected` and the reason cut to 200
characters ("rejected by the answer check" for an empty string), and the next link runs. An error
that `accept` throws ends the call unchanged, and the ledger row of that attempt has kind `other`.
`stream` throws `llm.request.invalid` for a request with `accept`, because a stream sends text
before the check.

### Task limits

`limits.<task>` (`contracts/llm-routing.schema.json`) applies to every chain of the task: its own
chain, an override, the fallback chain and a request chain. An entry holds at least one limit. TS
and Python refuse `limits: { task: {} }` at boot, as the contract does (`minProperties: 1`).

| Limit | What the service does |
|---|---|
| `timeoutMs` | Ends an attempt that runs longer, also when the driver ignores the abort signal. The attempt fails with kind `timeout` and follows the retry rules. In a stream, the timeout covers the whole stream of one attempt. |
| `attempts` | Replaces `retry.attempts` for the task. `0` goes to the next link after the first failure. |
| `budgetMs` | Starts when the call starts. Each attempt, each retry wait and each wait for a slot of a capped profile gets at most the time that is left. When the budget is spent, or a retry wait reaches its end, the call stops with `llm.budget.spent` (kind `timeout`). No other link runs. The message names each failed attempt, and the cause is the last error. Less than 1 ms left counts as spent. |
| `onInvalid` | `stop` (the default) ends the call at a 400 or 422. `next` sends the `invalid_request` error of a link to the next link, with no retry on the same link. An error that the manager raises before any link, such as an unknown profile in a request chain, still stops. |

`CallOptions.limits` (TS `TaskLimits`, Python `TaskLimits` with `timeout_ms`, `attempts`,
`budget_ms` and `on_invalid`) replaces the task limits for one call. Each field that it sets
replaces the field of `limits.<task>`, and an unset field keeps the task value. A bad value
(`timeoutMs` or `budgetMs` below 1, `attempts` below 0, a number that is not an integer, or an
`onInvalid` other than `stop` and `next`) throws `llm.request.invalid` before the first link, with
no ledger row. `maxTokens` stays a field of the request; `retry.baseMs` and `retry.maxMs` stay boot
config.

The clock of the limits is `CLOCK` in TS and `LlmManager(clock=...)` in Python, so a test moves it
with a fake clock.

```ts
llm: {
  tasks: { classify: 'anthropic:claude-sonnet-5-5|deepseek' },
  limits: { classify: { timeoutMs: 20_000, attempts: 1, budgetMs: 60_000 } },
}
```

## The ledger

Each attempt writes one row to `llm_calls`, failures included. A chat row has `modality`
`chat`. ai-media writes its stt, tts and image calls to the same table with its kind as the
modality. A row has `task`, `modality`, `profile`,
`driver`, `model`, `chain_position`, `attempt`, `status` (`ok` or `error`), the input, output, cache
read, cache write and thinking tokens, `images`, `request_chars`, `response_chars`, `audio_ms`,
`latency_ms`, `cost_usd`, `prompt_name`, `prompt_hash`, `tenant_id`, `actor`, `job_id`,
`http_status`, `error_kind` and `error` (code and message, at most 500 characters, never a key).
`request_chars` counts the system prompt and the message text, and only the text parts of a tool
result. A failed ledger write is logged at level error and the answer stands. Python writes the same table
with psycopg; `py/tests/integration/test_cross_language.py` has Python write rows that TS reads.

A failure after an answer (`refusal`, `blank`, `malformed`, `rejected`) keeps the tokens and the
cost of that answer in its row, from the same price source as an answer that passes.

The Python `PostgresLedger`, `PostgresPrices` and `PostgresPromptOverrides` pass their `url`
through `libpq_url` of `launchwright.kernel`. They take the libpq form `postgresql://` and the
SQLAlchemy form `postgresql+psycopg://` that the `db` engine writes.

## Prices

`llm_prices` holds one rate per driver, model and `effective_from`: USD per million input, output,
cache-read and cache-write tokens, per image, per 1,000 characters (text-to-speech) and per minute
(speech-to-text). The newest row at or before a call prices it; model `*` prices every model of the
driver without its own row. Cache tokens without a cache rate bill at the input rate.

The manager takes the price of a row from the first source that has a rate:

1. The table `llm_prices`, when `/store` binds `LLM_PRICES`.
2. `llm.prices.rates` of the config.
3. `knownRates`, the token rates of Anthropic and DeepSeek models, dated `KNOWN_RATES_DATE`
   (2026-07-12).

A model without a price in any of them gives `cost_usd` null, never 0. `staticPrices(rates)` gives
the price source of a fixed list, for a project that passes its own `prices` dependency.

```bash
lw llm prices set anthropic claude-opus-5-5 --input 4 --output 20 --cache-read 0.4 --source "pricing page"
lw llm prices list --at 2026-11-11T00:00:00Z
```

## Prompt files

The prompts of a project are files in one folder (`llm.prompts.dir`), in one prompt format.
Python renders them with Jinja2, TS with nunjucks, and the subset that both engines
render the same way is the format.

| File | Is |
|---|---|
| `chat/reply.prompt` | a call, named `chat/reply` |
| `chat/_rules.prompt` | a fragment that a call includes |
| `chat/tone.yaml` | a table of wording, read with `table("chat/tone")` |
| `summary/outline.json` | an output schema, named by a call's `schema` |

A call file is YAML frontmatter, then one block per role:

```
---
description: The summary of one article.
task: summarize
schema: news/summary
variables:
  title: the article title
  points: the points to keep
---
{% block system %}
You summarize news. {% include "news/_tone.prompt" %}
{% endblock %}
{% block user %}
{{ title }}
{% for p in points %}
- {{ p }}
{% endfor %}
{% endblock %}
```

- Frontmatter keys: `description` (one line), `service` or `task` (the routing task; `task` wins),
  `schema`, `reads` (fragments and tables that code renders into a variable), `variables` (each name
  with a one-line meaning). A fragment takes only `description` and `variables`.
- A template holds variables, `if`, `for`, `include` of one named `_fragment.prompt`, and
  `table("<feature>/<name>")`, and nothing else: no `set`, no macro, no filter, no test.
- The loader refuses an unknown name, a fragment loaded as a call, a bad file, an undeclared
  variable and a missing one. A variable value is never read as template syntax.
- `prompt_hash` is the first 12 hex characters of SHA-256 over `<path>\0<sha256 of the file>\n` of
  each file that a render may read (the call, its fragments, its tables, its schema, its `reads`),
  sorted by path. The ledger stores the call name and the hash, never the text or a value.
- Pass integers and strings for the same text in both languages: a float, a boolean or a list
  prints differently in Jinja2 and nunjucks.
- `llm_prompts` is an optional override layer (`prompts.overrides: true`): the newest row of a path
  replaces the file, and the hash covers the override text. `PromptOverrides.put` checks the new text
  against the format first, and emits `llm.prompt_published` after the insert. Python reads the
  overrides and does not write them.
- `fixtures/prompts` and `fixtures/prompt-golden.json` hold both languages to one render
  and one list of faults. `promptFileTests(dir)` (TS) and `prompt_file_tests(dir)` (Python) give a
  project the format test of its own folder; `lw llm prompts check` runs the same check.

```ts
const summary = await app.get(LLM).run('news/summarize', { title, points }, {}, { tenant, actor: `user:${id}` });
summary.json; // the parsed answer of the schema
```

## Console

`@launchwrighthq/llm/console` (submodule `console`, which requires `console`, `api` and `rbac`)
gives `llmConsole` for `consoleRoutes(app, { extensions: [llmConsole] })`. The console module has
the pages `/llm/calls`, `/llm/prices` and `/llm/prompts` (platform scope, module `llm`). Every
route is under `/v1/console`.

| Id | Route | Leaf | Does |
|---|---|---|---|
| `console.llm.calls.list` | `GET /llm/calls` | `llm.calls.read` | A page of `llm_calls`, newest first, with the totals of the filter (calls, errors, tokens, USD). Filters: `task`, `profile`, `driver`, `model`, `status`, `promptName`, `promptHash`, `tenantId` (`none`: rows without a tenant), `from`, `to`. |
| `console.llm.prices.list` | `GET /llm/prices` | `llm.prices.read` | The rates, newest first per driver and model. `inForce` marks the rate that prices a call now. `current=true` keeps those rows only. |
| `console.llm.prices.set` | `POST /llm/prices` | `llm.prices.write` | Adds a rate. `reason` is required. The audit row has the rate in force before, the new rate and the reason. |
| `console.llm.prompts.list` | `GET /llm/prompts` | `llm.prompts.read` | Each file of the prompt folder: kind, version in force (0 is the file on disk), the prompt hash of a call, and the calls that read the file. |
| `console.llm.prompts.versions` | `GET /llm/prompts/versions?path=` | `llm.prompts.read` | The versions of one file with the hash that each version gives to each call that reads it. |
| `console.llm.prompts.put` | `POST /llm/prompts/versions` | `llm.prompts.write` | Adds an override version (`path`, `body`, `reason`). The text must pass the format. The audit row has the version and the hashes before and after, and the reason. |

`llm_calls` holds the rows of every tenant. A leaf from a global role (or a system actor) reads
every row; a leaf from a tenant role reads the rows of that tenant only. `llm_prices` and
`llm_prompts` have no tenant, so a read and a write of them need the leaf from a global role (or a
system actor), else 403 `llm.prices.global` or `llm.prompts.global`. A prompt write answers 409 `llm.prompts.inactive`
when config `llm.prompts.overrides` is off, 400 `llm.prompts.invalid` with the faults of a bad text,
and 404 `llm.prompts.missing` when `llm.prompts.dir` is not set. `LLM_CALLS` (`CallLog`) is the
reader of the ledger behind the calls page.

## Concurrency cap

`maxInflight` caps the calls of one profile across processes. Slot `i` is the cache key
`llm:inflight:<profile>:<i>`; a call owns a slot when `cache.incr` gives 1, and frees it with
`del`. The key TTL is the longest time a call can take, so a crashed process frees its slot. A call
waits up to `concurrency.waitMs`, then fails over with `capacity`. A task with `budgetMs` waits at
most the budget that is left: the last poll sleeps only to the end of the budget, and a spent budget
ends the call with `llm.budget.spent`. When the cache keeps no values
(`none` driver, an outage), the cap is not enforced and one warning per profile is logged. TS and
Python use the same keys.

### Hold mode

A failover to the next link on a full cap is spill, the default. A task in `hold` does not spill.
When the profile of a link stays full for `concurrency.waitMs`, the call throws `LlmError` with
code `llm.capacity.held`, kind `capacity` and the profile in `context.profile`, and tries no next
link. Every other failure (a 429, a 5xx, a refused key, a blank answer) fails over as before.

```ts
llm: {
  tasks: { translate: 'local|openrouter', 'chat.reply': 'local|openrouter' },
  hold: ['translate'],
}
```

- The rule is the same for `chat` and `stream` (before the first event), and in Python.
- The ledger writes one `llm_calls` row for the held attempt, with `error_kind` `capacity`.
- A profile without `maxInflight` is never full.
- A caller in a queue job lets the error go up, and the queue retries the job later.

## Probe

`lw llm probe` lists the models of each profile, says whether the default model is listed, sends
one schema call per profile and reports whether the answer matched (`enforced`, `not-enforced`,
`error`), and reports each chain that does not parse or names a profile that is not configured.
`--no-schema` skips the call; `--profile <name>` limits it. The exit code is 1 when a chain is bad,
a schema call fails or a default model is not listed.

## Example

```ts
import { createApp } from '@launchwrighthq/kernel';
import { dbProvider } from '@launchwrighthq/db';
import { secretsProvider } from '@launchwrighthq/secrets';
import { cacheProvider } from '@launchwrighthq/cache';
import { LLM } from '@launchwrighthq/llm';
import { llmProvider } from '@launchwrighthq/llm/store';

const app = createApp({
  providers: [dbProvider, secretsProvider, cacheProvider, llmProvider],
  config: {
    llm: {
      profiles: {
        anthropic: { driver: 'anthropic', keyRef: 'ANTHROPIC_API_KEY', defaultModel: 'claude-opus-5-5', maxInflight: 8 },
        deepseek: { driver: 'openai-compatible', keyRef: 'DEEPSEEK_API_KEY', defaultModel: 'deepseek-v4-flash' },
        openai: { driver: 'openai', keyRef: 'OPENAI_API_KEY', defaultModel: 'gpt-5.5' },
      },
      tasks: { summarize: 'anthropic|deepseek::nothink', 'chat.reply': 'openai' },
      fallback: 'anthropic',
      prompts: { dir: 'apps/api/prompts' },
    },
  },
});
await app.boot();

const llm = app.get(LLM);
const r = await llm.chat('summarize', { system: 'Be brief.', messages: [{ role: 'user', content: text }] }, { tenant, jobId });
for await (const e of llm.stream('summarize', { messages })) if (e.type === 'text') process.stdout.write(e.delta);
```

```python
from launchwright.llm import ChatRequest, LlmManager, MemoryLedger, UserMessage

llm = LlmManager({"profiles": {"local": {"driver": "llama-cpp", "defaultModel": "/models/qwen.gguf"}},
                  "tasks": {"summarize": "local"}}, ledger=MemoryLedger())
result = await llm.chat("summarize", ChatRequest(messages=[UserMessage(text)]))
```

`LlmProvider(keys=..., cache=..., drivers=...)` builds the service from the shared settings. Python
has no secrets store driver, so the app passes `keys`, an async function from a key reference to the
key. `drivers` holds the product drivers by name. The provider takes the ledger, price and override
tables from `db.url` and `db.tables.llm`; with `ledger.enabled` and no `db.url`, boot fails with key
`llm.ledger.enabled`.

Sync Python code calls the service through `launchwright.kernel.to_sync`. Every call
of `LlmManager` is a coroutine method, and `stream` is an async generator, so `to_sync(llm).chat(...)`
blocks and `to_sync(llm).stream(...)` gives an iterator. The llm module has no sync facade of its own.

## Tests

```bash
pnpm --filter @launchwrighthq/llm test        # contract suites on recorded fixtures, routing, prompts, service, provider (PGlite)
pnpm lw-test llm                              # both sides; the cross-language test runs on the Postgres of lw test
```

- `fixtures/http/*.json` are recorded HTTP exchanges in one format. The TS replay intercepts
  `fetch` (and the `fetch` of the Anthropic SDK); the Python replay gives an httpx transport and an
  httpx2 transport (the Anthropic SDK). No test calls a live service or needs a key.
- The llama-cpp test with a real model is a `live` test: `lw test --live llama-cpp`, with
  `llama-cpp-python` installed and `LW_TEST_GGUF` naming a model file.
- The Anthropic SDK reads `ANTHROPIC_LOG` and `ANTHROPIC_CUSTOM_HEADERS` from the environment. The
  driver passes the key and the base URL, so the SDK reads no key and no URL from it.

## Links

- Reference: [llm](../../docs/site/reference/modules/llm.md).
- Guide: [LLM Calls](../../docs/site/ai/llm-calls.md).
