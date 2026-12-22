# llm

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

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
  `cacheWriteTokens` holds every cache write. `cacheWrite1hTokens` (Python `cache_write_1h_tokens`)
  is the part with the 1-hour lifetime, which `anthropic` reads from `cache_creation`.
- `anthropic` sends no `temperature`: the SDK sends API version `2026-10-21`, which refuses sampling
  parameters. `thinking: 'on'` is adaptive thinking; `off` is disabled thinking. A required tool
  choice is `any`. At most 4 cache breakpoints.
- `anthropic` reads three model lists from `fixtures/models.json`, the one model file of TS and
  Python. The npm package and the wheel both ship it. A model id matches an entry when it contains
  it, so the Bedrock id `anthropic.claude-opus-5-5` matches `claude-opus-5-5`. A profile with
  `alwaysThinks` gets the changes of every list for every model.

  | List | Entries | Effect |
  |---|---|---|
  | `noDisabledThinking` | `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-fable-5`, `claude-mythos-5` | `thinking: 'off'` and the `nothink` flag send no `thinking` field. |
  | `noDisabledThinkingAboveHigh` | `claude-opus-5`, `claude-haiku-5-5` | The same, but only at effort `xhigh` or `max`. At `high` or below, `off` sends disabled thinking. |
  | `noForcedTool` | `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-fable-5-1`, `claude-fable-5-2`, `claude-mythos-5-1`, `claude-mythos-5-2` | `toolChoice: 'required'` sends `tool_choice: {type: 'auto'}`. The answer check then fails an answer with no tool call. |

  The profile flags `noDisabledThinking` and `noForcedTool` replace the lists for the models of
  their profile. `true` gives the change to every model, `false` gives it to none, and an absent
  flag leaves the lists to decide. `noDisabledThinking: false` also turns off the
  `noDisabledThinkingAboveHigh` list. A new model that refuses a setting gets the provider's 400
  until the file lists it, so set the flag on its profile until then.
  `fixtures/anthropic-request-cases.json` holds the request cases that both languages run.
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
  `chat` and from `stream`, with the signature. It also sets `ChatResult.native` to
  `{ driver: 'anthropic', content }` (Python `NativeContent`): every content block of the answer, in
  order, as the API sent it. Text stays untrimmed. A streamed text block holds its `citations`, and a
  streamed tool call or server tool block holds its parsed `input`. `ChatResult.text` stays the joined, trimmed text.
  `native.content` is a copy, so an edit of `ChatResult.toolCalls` does not change the turn that
  goes back.
- An assistant turn must go back to the model unchanged. The model checks that the earlier turns of
  a request match its own output. A rebuilt turn can fail that check, and it restarts the prompt
  cache. Build the turn with `assistantMessage(result)` (Python `assistant_message`). It copies the
  text, the tool calls, the thinking blocks and `native`.
- `anthropic` sends an assistant message whose `native.driver` is `anthropic` as
  `{role: 'assistant', content: native.content}`, and reads none of its other fields. It rebuilds
  any other assistant message from its fields: its own thinking blocks first, then the text, then
  the tool calls. Every other driver ignores `native` and rebuilds the turn, so a failover works as
  before. A driver sends only the thinking blocks whose `driver` is its own name. A turn built by
  hand without `native` gets the rebuild. The ledger keeps no thinking text, no signature and no
  native content.
- The beta setting `thinking.block_binding.prefix_mismatch_behavior` of the Messages API sets what
  the model does with a changed earlier turn. A profile sends it through `providerOptions`, for
  example `providerOptions: { anthropic: { thinking: { block_binding: { prefix_mismatch_behavior: 'error' } } } }`.
  The merge is at the top level of the body, so this `thinking` object replaces any `thinking`
  field that the driver writes. Add `type: 'adaptive'` to it when the calls need thinking on. The
  API refuses the field without the beta header `thinking-binding-controls-2026-08-01`, so the
  driver sends `anthropic-beta` with that value on each body that holds `thinking.block_binding`
  (`BLOCK_BINDING_BETA` in TS and Python).
- `pnpm lw-test --live anthropic --record` runs `tests/live/drivers/chat/anthropic.test.mts` on
  `claude-opus-5-5` with `LLM_ANTHROPIC_API_KEY` from the live key file. It records a required tool
  call with thinking off and a two-turn tool loop that replays its thinking blocks, in
  `fixtures/http/anthropic/`. Each run bills real tokens.
- `CHAT_SPEC_VERSION` is `2`. A custom chat driver reads `result` as a string or a list of parts.
  `native` is optional on a result and on a message, so a custom driver that ignores it works as
  before.
  The root exports the helpers of the built-in drivers: `toolText`, `toolImages`, `splitToolImages`
  and `refuseToolImages` (Python `tool_text`, `tool_images`, `split_tool_images`,
  `refuse_tool_images`), with the types `ThinkingBlock`, `NativeContent`, `ToolMessage` and
  `AssistantMessage`.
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
| `profiles.<name>.maxTokens` | none | The default `maxTokens` and the upper limit of a request value. Without both: `maxTokensDefault`. |
| `profiles.<name>.bindsSchema` | true for anthropic, openai, gemini, fake | False: the driver asks for JSON in the system prompt and sets JSON mode. |
| `profiles.<name>.alwaysThinks` | false | The model refuses disabled thinking and a forced tool choice. |
| `profiles.<name>.noTemperature` | false | The driver drops `temperature`. |
| `profiles.<name>.noForcedTool` | none | `anthropic`: true sends `tool_choice: auto` for a required tool on every model of the profile, false on none. Absent: the `noForcedTool` list of `fixtures/models.json`. |
| `profiles.<name>.noDisabledThinking` | none | `anthropic`: true sends no `thinking` field for `thinking: 'off'` on every model of the profile, false on none. Absent: the lists of `fixtures/models.json`. |
| `profiles.<name>.maxInflight` | none | The most calls of the profile at once across all processes. Needs `cache`. |
| `profiles.<name>.providerOptions` | none | Provider options of every call of the profile. |
| `tasks.<task>` | `{}` | The chain of a task (contract syntax, below). |
| `overrides` | `[]` | `{ when: { tenant?, locale? }, tasks }`: chains for one tenant or locale. |
| `fallback` | none | The chain of a task that has no chain. |
| `limits.<task>` | none | The limits of one task (see Task limits). An entry holds at least one of the five keys below. |
| `limits.<task>.timeoutMs` | none | The longest time of one attempt of the task. The shorter of it and the profile `timeoutMs` applies. |
| `limits.<task>.attempts` | `retry.attempts` | The retries after the first attempt on one link, for the task. |
| `limits.<task>.budgetMs` | none | The longest time of one call of the task, across every link, retry and wait. |
| `limits.<task>.onInvalid` | `stop` | `next` sends a 400 or 422 of a link to the next link, with no retry. |
| `limits.<task>.onTruncated` | `fail` | `fail` fails an answer that stopped at `max_tokens` with kind `truncated`. `accept` keeps it. |
| `maxTokensDefault` | 4096 | The `maxTokens` of a call when neither the request nor the profile sets one. On a model that thinks on every call, the manager logs one warning per task, because thinking tokens count toward the limit. |
| `effort.<task>` | none | The `effort` of a call of the task when the request sets none (see Default effort per task). |
| `retry.attempts`, `retry.baseMs`, `retry.maxMs` | 2, 500, 30000 | Retries on one link, the backoff base and the longest wait. |
| `concurrency.waitMs`, `concurrency.pollMs` | 30000, 100 | How long a call waits for a free slot of a capped profile. |
| `hold` | `[]` | The tasks that end with `llm.capacity.held` on a full profile and try no next link (see Hold mode). |
| `ledger.enabled` | true | One `llm_calls` row per attempt. |
| `ledger.retentionDays` | 90 | The daily job `llm.ledger.purge` deletes the rows older than this. |
| `ledger.countCap` | 10000 | The most rows that the total of a console ledger page counts. A larger total is an estimate. TS only. |
| `prices.cacheMs` | 60000 | How long a price of the table stays in memory. |
| `prices.pageMax` | 500 | The largest page of the console price table. A larger `pageSize` fails with `db.page.invalid`. TS only. |
| `prices.rates` | `[]` | `{ driver, model, inputPerMTok, outputPerMTok, cacheReadPerMTok?, cacheWritePerMTok?, cacheWrite1hPerMTok?, tiers? }`: token rates in USD for a model without a row in `llm_prices`. A model id takes the rate of the same id, else of the longest listed id that it contains; model `*` is every model of the driver. An absent cache rate bills the cache tokens at the input rate, and an absent `cacheWrite1hPerMTok` bills 1-hour writes at the 5-minute rate. `tiers` is a list of `{ abovePromptTokens, inputPerMTok, outputPerMTok, ... }` (see Prices). |
| `prompts.dir` | none | The prompt folder. A relative path starts at the project root: the folder of `launchwright.config.ts`, and in Python the folder that holds `contracts/apps.json`. |
| `prompts.dirs` | `{}` | The prompt folder of one app by app name, such as `{ bot: 'apps/bot/prompts' }`. An app without an entry reads `prompts.dir`. `lw llm prompts list` and `check` read `prompts.dir` and each entry. |
| `prompts.overrides` | false | Read `llm_prompts` rows over the files. |
| `prompts.cacheMs` | 30000 | How long the overrides stay in memory. |

Boot checks every profile, chain and prompt file. Each fault fails `app.boot()` with `BootError`
that names the key and the env file, for example `llm.profiles.local.baseUrl`, `llm.tasks.summarize`
(a chain names a profile that is not configured, or an unknown flag), `llm.profiles.a.maxInflight`
(no `CACHE` binding), `llm.prompts.dir`, `llm.prompts.dirs.<app>` or `llm.hold` (a name that no task, override or prompt file
routes). `llmProvider` of `/store` requires `db`; `secrets` and `cache` are optional.

The integer fields `timeoutMs`, `maxTokens` and `maxInflight` also take a string of digits, and the
flags `bindsSchema`, `alwaysThinks`, `noTemperature`, `noForcedTool` and `noDisabledThinking`
also take exactly `"true"` or `"false"`.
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
- Under `lw apps contract`, an env value is a marker. `llmEnvConfig` leaves out a chain or a number
  whose value holds one, and keeps the marker of a model or a base URL.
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
| An answer with `stopReason` `max_tokens` (kind `truncated`, code `llm.truncated`) | The next link, with no retry. With `onTruncated: 'accept'`, the answer goes to the answer check. |
| A text answer with no tool call to a request with `toolChoice: 'required'` (kind `rejected`, code `llm.rejected`) | The next link, with no retry. The rule is part of `defaultAnswerCheck` (Python `default_answer_check`) and runs for every driver. A project that binds its own `LLM_ANSWER_CHECK` replaces it too. |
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

An answer that stopped at `max_tokens` fails before the answer check, for every driver, in `chat`
and in `stream`. The error has the kind `truncated`, the code `llm.truncated` and the message "The
answer stopped at the max_tokens limit." An empty cut-off answer is `truncated`, not `blank`. A
stream runs the check at `finish`, so a stream that sent text ends with the error. A stream with
no text fails over.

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
| `onTruncated` | `fail` (the default) fails an answer that stopped at `max_tokens` with kind `truncated`, and the next link runs. `accept` sends the answer to the answer check, so the call returns it. An empty answer then fails as `blank`. |

`CallOptions.limits` (TS `TaskLimits`, Python `TaskLimits` with `timeout_ms`, `attempts`,
`budget_ms`, `on_invalid` and `on_truncated`) replaces the task limits for one call. Each field that
it sets replaces the field of `limits.<task>`, and an unset field keeps the task value. A bad value
(`timeoutMs` or `budgetMs` below 1, `attempts` below 0, a number that is not an integer, an
`onInvalid` other than `stop` and `next`, or an `onTruncated` other than `fail` and `accept`)
throws `llm.request.invalid` before the first link, with no ledger row. `maxTokens` stays a field
of the request; `retry.baseMs` and `retry.maxMs` stay boot config.

The clock of the limits is `CLOCK` in TS and `LlmManager(clock=...)` in Python, so a test moves it
with a fake clock.

```ts
llm: {
  tasks: { classify: 'anthropic:claude-sonnet-5-5|deepseek' },
  limits: { classify: { timeoutMs: 20_000, attempts: 1, budgetMs: 60_000 } },
}
```

### Default effort per task

`effort.<task>` (`contracts/llm-routing.schema.json`) gives a task its default `effort`: `low`,
`medium`, `high`, `xhigh` or `max`. The map is empty by default. A call of a task with an entry
sends that effort to every link when the request sets no `effort`. A request `effort` wins, and a
task with no entry sends no effort. A level outside the five fails config load and names
`llm.effort.<task>`. Python reads the same map as `LlmSettings.effort`.
On the `openai` driver an effort wins over `thinking: 'off'`, so a `nothink` link of a task with
an entry thinks at that level.

```ts
llm: {
  tasks: { summarize: 'anthropic:claude-opus-5-5|openai' },
  effort: { summarize: 'high' },
}
```

## The ledger

Each attempt writes one row to `llm_calls`, failures included. A chat row has `modality`
`chat`. ai-media writes its stt, tts and image calls to the same table with its kind as the
modality. A row has `task`, `modality`, `profile`,
`driver`, `model`, `chain_position`, `attempt`, `status` (`ok` or `error`), the input, output, cache
read, cache write and thinking tokens, `images`, `request_chars`, `response_chars`, `audio_ms`,
`latency_ms`, `cost_usd`, `prompt_name`, `prompt_hash`, `tenant_id`, `actor`, `job_id`,
`http_status`, `error_kind`, `error` (code and message, at most 500 characters, never a key) and
`stop_reason`.
`request_chars` counts the system prompt and the message text, and only the text parts of a tool
result. A failed ledger write is logged at level error and the answer stands. Python writes the same table
with psycopg; `py/tests/integration/test_cross_language.py` has Python write rows that TS reads.

A failure after an answer (`refusal`, `blank`, `malformed`, `rejected`, `truncated`) keeps the tokens and the
cost of that answer in its row, from the same price source as an answer that passes.

`stop_reason` is a nullable text column: `end`, `tool_use`, `max_tokens`, `refusal` or `other`, the
`stopReason` of the chat answer that the row records, failed checks included. It is null for an
attempt with no answer, such as an HTTP error or a timeout, and for the rows of other modalities.
TS `DbLedger` and Python `PostgresLedger` write it, `MemoryLedger` keeps it, and the console calls
page shows it. `lw db schema` gives the column from `@launchwrighthq/llm/schema`. A project adds it
with its normal migration step. The migration adds a nullable column and changes no row.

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
   (2026-12-05). The `anthropic` rows come from the Claude API model reference of that date. The
   other rows are dated 2026-07-12.

TS and Python take the same three sources. The known rates live in `fixtures/models.json`, beside
the model lists of the `anthropic` driver, and `fixtures/price-cases.json` holds the cost cases that
both languages run.

USD per million tokens. Every `anthropic` row has the three cache rates. A cache read costs 0.1
times the input rate, a 5-minute cache write 1.25 times and a 1-hour cache write 2 times, except
where the reference lists a cache-read price. A model id takes the row of the same id, else of the
longest listed id that it contains, so `claude-fable-5-1` has a row of its own and the Bedrock id
`us.anthropic.claude-opus-5-5-v1:0` takes the `claude-opus-5-5` row.

| Model | Input | Output | Cache read | Cache write (5 min) | Cache write (1 h) |
|---|---|---|---|---|---|
| `claude-opus-5-5` | 4 | 20 | 0.20 | 5 | 8 |
| `claude-opus-5` | 5 | 25 | 0.50 | 6.25 | 10 |
| `claude-sonnet-5-5` | 2 | 10 | 0.10 | 2.50 | 4 |
| `claude-sonnet-5` | 2 | 10 | 0.20 | 2.50 | 4 |
| `claude-haiku-5-5`, prompt of 100,000 tokens or fewer | 0.10 | 0.50 | 0.01 | 0.125 | 0.20 |
| `claude-haiku-5-5`, prompt above 100,000 tokens | 0.50 | 2.50 | 0.05 | 0.625 | 1 |
| `claude-fable-5-2`, `claude-mythos-5-2` | 8 | 40 | 0.20 | 10 | 16 |
| `claude-fable-5-1`, `claude-mythos-5-1` | 10 | 50 | 0.25 | 12.50 | 20 |
| `claude-fable-5`, `claude-mythos-5` | 10 | 50 | 1 | 12.50 | 20 |
| `claude-opus-4-8`, `claude-opus-4-7`, `claude-opus-4-6` | 5 | 25 | 0.50 | 6.25 | 10 |
| `claude-sonnet-4-6` | 3 | 15 | 0.30 | 3.75 | 6 |
| `claude-haiku-4-5` | 1 | 5 | 0.10 | 1.25 | 2 |

A rate of `knownRates` or `llm.prices.rates` can carry `cacheReadPerMTok`, `cacheWritePerMTok` and
`cacheWrite1hPerMTok`. `staticPrices` passes them to the price as `cacheReadUsdPerMtok`,
`cacheWriteUsdPerMtok` and `cacheWrite1hUsdPerMtok`. The 5-minute part of a cache write is
`cacheWriteTokens` minus `cacheWrite1hTokens`. The table `llm_prices` has no 1-hour column, so a
price from the table bills 1-hour writes at its 5-minute rate.

A rate can carry `tiers`: each tier holds `abovePromptTokens` and its own token rates. The prompt
of a call is its input, cache-read and cache-write tokens. A prompt above the highest threshold
that it passes bills every token at the rates of that tier.

A model without a price in any of them gives `cost_usd` null, never 0, and the manager logs one
warning per driver and model. `staticPrices(rates)` gives the price source of a fixed list, for a
project that passes its own `prices` dependency.

```bash
lw llm prices set anthropic claude-opus-5-5 --input 4 --output 20 --cache-read 0.2 --source "pricing page"
lw llm prices list --at 2026-11-11T00:00:00Z
```

## Moving a chain to a newer Claude model

A link names its model, so a move to a newer Claude model is one line of config. The newer model
can answer the same request in another way, and the module sets no new default for it. `effort`,
`maxTokens`, `timeoutMs` and the retry counts stay what the project sets in the request or in
config. Measure each task in the
ledger before and after the move, and change a value only where a measurement asks for it.

| What changes | What to do |
|---|---|
| Claude Opus 5.5 runs at effort `medium` when the request sets no `effort`. Claude Opus 4.8 and Claude Opus 5 run at `high`. | Set the level of a task in `llm.effort` (see Default effort per task), or set `effort` per call. Compare the levels per task on cost and on the answers. |
| Thinking tokens count toward `max_tokens`. A model that thinks more can stop before its answer ends. The cut-off answer fails with kind `truncated`, and the next link runs. A call with no `maxTokens` sends `llm.maxTokensDefault` (4096), and the manager logs one warning per task on a model that thinks on every call. | Count the rows with `stop_reason = 'max_tokens'` per task (first query below). Raise `maxTokens` of the request or of the profile, or `llm.maxTokensDefault`, where the share grows. |
| `timeoutMs` of the profile (60 s by default) covers one HTTP request. A long answer with no stream can pass it. | Read `latency_ms` per task (second query below). Use `stream` for a long answer, or raise `timeoutMs`. |
| The text that Claude Opus 5.5 writes between tool calls comes back in thinking blocks with empty text. | Set `providerOptions.anthropic.thinking.display` to `updates` or `summarized` to get it. This object replaces the `thinking` field of the driver, so add `type: 'adaptive'` to it. |
| A refusal fails the attempt with kind `refusal`, and the next link runs. | Give a task with one link a second link. Without one, a refusal ends the call. |
| The model checks that the earlier turns of a tool loop come back unchanged. | Build each assistant turn with `assistantMessage(result)`, so `native` goes back as the model wrote it. |
| A model on a refusal list gets no disabled thinking and no forced tool choice (see Drivers). | A `required` request can now get a text answer. The answer check fails it with kind `rejected`, and the next link runs. Count those rows by `error_kind`. |

The share of answers that stopped at `max_tokens`, per task and model, over the last 7 days. A row
with no answer, and a row written before the column existed, has a null `stop_reason` and does not
count:

```sql
SELECT task,
       model,
       count(*) AS answers,
       count(*) FILTER (WHERE stop_reason = 'max_tokens') AS cut_off,
       round(count(*) FILTER (WHERE stop_reason = 'max_tokens')::numeric / count(*), 4) AS cut_off_share
FROM llm_calls
WHERE modality = 'chat'
  AND stop_reason IS NOT NULL
  AND started_at >= now() - interval '7 days'
GROUP BY task, model
ORDER BY cut_off_share DESC;
```

The 50th and 99th percentile of `latency_ms` per task and model, over the same window. Each row is
one attempt, so a timeout counts at its full time:

```sql
SELECT task,
       model,
       count(*) AS attempts,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms) AS p50_ms,
       percentile_cont(0.99) WITHIN GROUP (ORDER BY latency_ms) AS p99_ms
FROM llm_calls
WHERE modality = 'chat'
  AND started_at >= now() - interval '7 days'
GROUP BY task, model
ORDER BY p99_ms DESC;
```

To compare the old model with the new one, run each query once over a window before the move and
once over a window after it. Change the `started_at` condition to `started_at >= '<from>' AND
started_at < '<to>'`.

## Prompt files

The prompts of a project are files in one folder (`llm.prompts.dir`), or in one folder per
app (`llm.prompts.dirs`), in one prompt format.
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

## User data

`llm_calls` holds the actor id, the counts, the cost and the error text, and not the prompt or the
response. No column is personal. The daily job `llm.ledger.purge` deletes the rows older than
`ledger.retentionDays` (90).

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
