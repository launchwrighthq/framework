---
title: LLM Calls
sources:
  - modules/llm/README.md
  - modules/llm/module.toml
  - modules/llm/env.toml
  - modules/llm/ts/package.json
  - modules/llm/ts/src/index.mts
  - modules/llm/ts/src/config.mts
  - modules/llm/ts/src/provider.mts
  - modules/llm/ts/src/tokens.mts
  - modules/llm/ts/src/services/manager.mts
  - modules/llm/ts/src/services/routing.mts
  - modules/llm/ts/src/services/types.mts
  - modules/llm/ts/src/drivers/chat/anthropic.mts
  - modules/llm/ts/src/services/errors.mts
  - modules/llm/ts/src/services/policies.mts
  - modules/llm/ts/src/store/schema.mts
  - modules/llm/ts/src/services/ledger.mts
  - modules/llm/ts/src/services/prices.mts
  - modules/llm/ts/src/services/model-data.mts
  - modules/llm/ts/src/services/model-match.mts
  - modules/llm/ts/src/services/max-tokens.mts
  - modules/llm/fixtures/models.json
  - modules/llm/ts/src/services/env-config.mts
  - modules/llm/ts/src/services/concurrency.mts
  - modules/llm/ts/src/services/limits.mts
  - modules/llm/ts/src/services/probe.mts
  - modules/llm/ts/src/store/index.mts
  - modules/llm/ts/src/store/provider.mts
  - modules/llm/ts/src/store/commands/llm.command.mts
  - modules/llm/ts/src/store/testing/index.mts
  - modules/llm/ts/src/drivers/chat/contract.mts
  - modules/llm/ts/src/drivers/chat/fake.mts
  - modules/llm/ts/src/testing/index.mts
  - modules/llm/py/src/launchwright/llm/__init__.py
  - modules/llm/py/src/launchwright/llm/services/manager.py
  - contracts/llm-routing.schema.json
  - modules/kernel/ts/src/services/env-grammar.mts
  - modules/kernel/ts/src/services/args.mts
synced:
  commit: 2a8fa7438
  hash: sha256:db169a5dbace87f2eda0fcb390a1835a8f76609657d045fb2c113375322c8c8d
---

# LLM Calls

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
  - [Without a Database](#without-a-database)
- [Profiles](#profiles)
  - [Keys](#keys)
  - [Other OpenAI-Compatible Hosts](#compatible-hosts)
  - [Profiles From Env](#profiles-from-env)
- [Task Routing](#task-routing)
  - [The Chain Syntax](#chain-syntax)
  - [Overrides and the Fallback](#overrides-and-fallback)
- [Calling a Model](#calling-a-model)
  - [Chat](#chat)
  - [Tool Loops](#tool-loops)
  - [Options per Profile](#options-per-profile)
  - [Streaming](#streaming)
  - [Images, Speech and Transcripts](#images-speech-transcripts)
  - [Who a Call Is For](#who-a-call-is-for)
- [Retry and Failover](#retry-and-failover)
  - [Task Limits](#task-limits)
  - [Default Effort per Task](#default-effort)
- [Capping Concurrent Calls](#capping-concurrent-calls)
  - [Hold Mode](#hold-mode)
- [The Ledger and Prices](#the-ledger-and-prices)
- [Moving a Chain to a Newer Claude Model](#newer-claude-model)
- [Checking the Setup](#checking-the-setup)
- [Calling From Python](#calling-from-python)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `llm` module sends one chat call to a model provider and keeps the rules around it in one
place.
A profile names a provider, a key and a default model. A task names a job, such as `summarize`,
and routes to a chain of profiles. The service retries one link, then fails over to the next. It
writes one ledger row for each attempt. This page gives the `podcasts` project a `summarize` task
that writes a short summary of an episode, first with one provider and then with two. The module
has the role `shared`: TS and Python get the same chat drivers and write the same ledger table.

## Adding the Module {#adding-the-module}

Add the module to the `podcasts` project:

```bash
lw add llm
```

`lw add` also adds the modules that the submodule `store` of `llm` requires: `db`, `cache` and
`secrets`. It merges the env
keys of `modules/llm/env.toml` into `env.toml`. These are `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and
`GEMINI_API_KEY`, all optional, and the key families of [Profiles From Env](#profiles-from-env).
Keep the key of each provider that you use and remove the others.
[Environment](../getting-started/environment.md#removing-unused-keys) shows the steps.

`lw add` writes this line into `launchwright.config.ts` and imports `envProfiles` from
`@launchwrighthq/kernel`:

```ts
llm: envProfiles(process.env, 'LLM', { tasks: [], refs: { API_KEY: 'keyRef' } }),
```

The module binds the token `LLM`. The package has two parts:

| Import | Holds | Loads |
|---|---|---|
| `@launchwrighthq/llm` | The call path: `LlmManager`, the drivers, routing, failover, limits, prices from config, the prompt library, `MemoryLedger`, `llmEnvConfig` | `kernel` and third-party packages only |
| `@launchwrighthq/llm/store` | The tables, `DbLedger`, `PriceBook`, `PromptOverrides`, `CallLog`, `llmProvider` and `lw llm` | `db`, `cache`, `secrets` and `drizzle-orm`, optional peers of the package |

The manifest requires `kernel`. Its submodule `store` is on by default and requires `db`, `cache`
and `secrets`, so `lw add` installs all four and `llmProvider` comes from `/store`. The provider
itself needs only `kernel` and `db`, because the ledger and the price table are database tables.
`LlmManager` reads no environment. It reads each key through its `keys` option, and the provider
passes the secrets store. Without `SECRETS` and without `keys`, a profile with `keyRef` fails its
call with `llm.keys.missing`. Pass `keys: envKeys(env)` to read keys from an env object. Without
`CACHE`, a profile with `maxInflight` fails boot.

### Without a Database {#without-a-database}

A bot that only calls a model imports the root. The root loads no database code, and the release
ships it as ESM, CommonJS and type declarations, so plain `node` and a CommonJS build load it:

```ts
import { envKeys, LlmManager, llmEnvConfig, MemoryLedger } from '@launchwrighthq/llm';

const llm = new LlmManager(llmEnvConfig(process.env), { keys: envKeys(process.env), ledger: new MemoryLedger() });
llm.checkDrivers();
const result = await llm.chat('summarize', { messages: [{ role: 'user', content: episodeText }] });
```

A `LedgerSink` of your own takes the place of `MemoryLedger`, for example one that writes a row to
a table of the bot. `llmEnvConfig` reads a short env grammar:
[Profiles From Env](#profiles-from-env) gives it.

## Profiles {#profiles}

A profile is one provider account. Profiles live in the `llm` section of `launchwright.config.ts`.
The `podcasts` project has two:

```ts
modules: {
  // ...
  llm: {
    profiles: {
      anthropic: { driver: 'anthropic', keyRef: 'ANTHROPIC_API_KEY', defaultModel: 'claude-opus-5-5', maxInflight: 8 },
      openai: { driver: 'openai', keyRef: 'OPENAI_API_KEY', defaultModel: 'gpt-5.5' },
    },
    tasks: { summarize: 'anthropic|openai' },
    fallback: 'anthropic',
  },
},
```

The `driver` key picks the implementation. The module has these drivers:

| Driver | Languages | API |
|---|---|---|
| `anthropic` | TS, Python | The Messages API |
| `openai` | TS, Python | Chat Completions, or the Responses API with `providerOptions.openai.api = 'responses'` |
| `openai-compatible` | TS, Python | Any `/chat/completions` host |
| `gemini` | TS, Python | `generateContent` |
| `llama-cpp` | Python only | A GGUF file in the process |
| `fake` | TS, Python | No network call, for tests |

The `anthropic` driver of a profile loads the Anthropic SDK on its first call, so a project without
an `anthropic` profile loads no Anthropic SDK types. Import the driver class from
`@launchwrighthq/llm/anthropic` when you build one by hand.

`LlmManager.extend(driver, factories)` adds a driver or replaces a built-in one. Each profile that
names the driver builds it at its next call. `LlmManager` is a facade over composed parts, so a
subclass reaches no helper of it. Change a public method with `container.decorate`.

The module lists `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and `GEMINI_API_KEY`. A profile for another
provider takes its key from the family `LLM_<NAME>_API_KEY` (see
[Profiles From Env](#profiles-from-env)), or from a key that you add to `env.toml` yourself.

A profile sets `defaultModel`, the chat model when a link names none. A link of a chain can name
another model. `timeoutMs` is the timeout of one HTTP
request and defaults to `60000`. `maxTokens` is the default output limit and the upper limit of a
request value. Without it, the limit is `llm.maxTokensDefault`, which defaults to 4096. Thinking
tokens count toward the limit, so a call that falls back to it on a model that thinks on every call
logs one warning per task.

Three flags describe a model that is odd. `bindsSchema: false` makes the driver ask for JSON in the
system prompt, because the endpoint does not enforce a schema. `alwaysThinks: true` marks a model
that refuses disabled thinking and a forced tool choice. `noTemperature: true` makes the driver
drop `temperature`.

The `anthropic` driver also knows the models that refuse these settings, so a profile that serves
old and new models needs no flag. TS and Python read the lists from one file,
`modules/llm/fixtures/models.json`, which the npm package and the wheel both ship. A model id
matches an entry when it contains it, so the Bedrock id `anthropic.claude-opus-5-5` matches
`claude-opus-5-5`:

| List | Entries | Effect |
|---|---|---|
| `noDisabledThinking` | `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-fable-5`, `claude-mythos-5` | `thinking: 'off'` and the `nothink` flag send no `thinking` field. |
| `noDisabledThinkingAboveHigh` | `claude-opus-5`, `claude-haiku-5-5` | The same, at effort `xhigh` or `max` only. At `high` or below, `off` sends disabled thinking. |
| `noForcedTool` | `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-fable-5-1`, `claude-fable-5-2`, `claude-mythos-5-1`, `claude-mythos-5-2` | `toolChoice: 'required'` sends `tool_choice: {type: 'auto'}`, and the answer check fails an answer with no tool call. |

The profile flags `noDisabledThinking` and `noForcedTool` replace the lists for one profile. `true`
gives the change to every model of the profile, `false` to none. Without the flag, the lists
decide. A new model that refuses a setting gets the provider's 400 until the file lists it, so set
the flag on its profile until then.

### Keys {#keys}

`keyRef` is the name of the API key in the secrets store. The service reads the key for each call
and keeps no copy. A profile without `keyRef` sends no key, which fits a local server. When the
`secrets` module is not bound, the service reads the env key of that name (`envKeys`). A call
fails over when the store has no value for the name.

### Other OpenAI-Compatible Hosts {#compatible-hosts}

The `openai-compatible` driver talks to any `/chat/completions` host. It needs `baseUrl`, except in
a profile named `deepseek`, `groq` or `openrouter`, which have a known URL. A profile for a local
server sets one:

```ts
local: { driver: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', defaultModel: 'qwen3' },
```

A bad config fails `app.boot()` with `BootError` that names the key, for example
`llm.profiles.local.baseUrl`.

### Profiles From Env {#profiles-from-env}

`envProfiles` of `@launchwrighthq/kernel` builds profiles and tasks from env keys. The module reads
no environment itself, so the config file passes the result. With these keys, the env file of the
`podcasts` project holds an `anthropic` and a `deepseek` profile and the chain of `summarize`:

```bash
LLM_ANTHROPIC_DRIVER=anthropic
LLM_ANTHROPIC_API_KEY=...
LLM_ANTHROPIC_DEFAULT_MODEL=claude-opus-5-5
LLM_DEEPSEEK_DRIVER=openai-compatible
LLM_DEEPSEEK_BASE_URL=https://api.deepseek.com
LLM_DEEPSEEK_API_KEY=...
LLM_DEEPSEEK_DEFAULT_MODEL=deepseek-v4-flash
LLM_DEEPSEEK_MAX_INFLIGHT=4
LLM_TASK_SUMMARIZE=anthropic|deepseek::nothink
```

::: code-group

```ts [TypeScript]
import { envProfiles } from '@launchwrighthq/kernel';

const llmEnv = envProfiles(process.env, 'LLM', { tasks: ['summarize'], refs: { API_KEY: 'keyRef' } });

// modules:
llm: { ...llmEnv, hold: ['summarize'] },
```

```python [Python]
import os

from launchwright.kernel import env_profiles

llm_env = env_profiles(os.environ, "LLM", tasks=["summarize"], refs={"API_KEY": "keyRef"})
```

:::

- `LLM_<NAME>_DRIVER` declares the profile `<name>` in lower case.
- The other `LLM_<NAME>_*` keys set its scalar fields: `BASE_URL`, `DEFAULT_MODEL`, `TIMEOUT_MS`,
  `MAX_TOKENS` and `MAX_INFLIGHT`.
- `LLM_<NAME>_API_KEY` becomes a `keyRef` that names the key, such as `'LLM_DEEPSEEK_API_KEY'`.
  The key value stays out of config.
- `LLM_TASK_<TASK>` is the chain of a task that `tasks` declares. `chat.reply` reads
  `LLM_TASK_CHAT_REPLY`.
- `providerOptions` and the other object fields stay in `launchwright.config.ts`.

An env value is a string. The fields `timeoutMs`, `maxTokens` and `maxInflight` take a string of
digits, and the flags `bindsSchema`, `alwaysThinks`, `noTemperature`, `noForcedTool` and
`noDisabledThinking` take exactly `"true"` or `"false"`. Any other string fails boot. [Configuration](../getting-started/configuration.md#env-profiles)
gives the full grammar and its errors.

`llmEnvConfig(process.env, { prefix: 'LLM' })` of `@launchwrighthq/llm` reads a short grammar
and gives a whole config section:

- `LLM_<NAME>_MODEL` is the default model, as `_DEFAULT_MODEL` is. No `_DRIVER` key is needed.
- `_API_KEY`, `_BASE_URL`, `_MODEL`, `_DRIVER` and `_MAX_TOKENS` declare a profile. `_TIMEOUT_MS`
  sets the timeout of a declared profile and declares none: `LLM_REQUEST_TIMEOUT_MS` alone is no profile.
- The names `anthropic`, `openai`, `deepseek`, `groq`, `openrouter` and `local` get their driver
  and base URL from `LLM_PRESETS`. Another name without `_DRIVER` is `openai-compatible`.
- `_DRIVER` is the API dialect, `anthropic` or `openai`. The base URL still
  comes from the preset of the name: `LLM_GROQ_DRIVER=openai` calls the groq host. Another value
  is ignored.
- `LLM_TASK_<TASK>` routes the task in lower case: `LLM_TASK_SUMMARY` routes `summary`.
  `LLM_TASK_FALLBACK` routes every task without a chain. Without it, the fallback is the profile
  `default`, else `anthropic`, else the first profile, when that profile has an API key.
- `lw apps contract` evaluates the config with a marker for each env value. A chain or a number with
  a marker is left out of the contract.
- A chain may hold spaces around `|` and the flag `thinking-disabled`, `no-thinking` or `nothink`
  after the model: `deepseek:deepseek-v4-flash:thinking-disabled | anthropic`. A model id with a
  colon throws `llm.env.invalid` with the key of the chain.
- A link of a profile without an API key leaves its chain. A task with no keyed link fails with a
  `config` error before any request.

## Task Routing {#task-routing}

Code never names a provider. It names a task, and the config maps the task to a chain. To move
`summarize` to another model, change one line of config.

### The Chain Syntax {#chain-syntax}

A chain has 1 to 8 links, separated by `|`, with no spaces. A link is `profile[:model][:flags]`.
The empty model in `openai::nothink` means the default model of the profile. The flags are
`nothink` (thinking off), `think` (thinking on), `json` (ask for JSON in the prompt, not a bound
schema), `nocache` (no cache breakpoints) and `notemp` (no temperature). Join several flags with a
comma, as in `openai::nothink,json`. The Python and TS parsers follow
`contracts/llm-routing.schema.json`.

A plain model holds only letters, digits and `. _ / @ + -`. Put a model with any other character,
such as the colon of an Ollama tag, in square brackets: `local:[llama3.1:8b]:nothink`. The brackets
hold any character except `]`, `|` and white space, and they are not part of the model.
`formatChain` (Python `format_chain`) writes the brackets only when the model needs them. The env
keys `LLM_TASK_<TASK>` take the bracket form too.

| Chain | Meaning |
|---|---|
| `anthropic` | The default model of the `anthropic` profile. |
| `anthropic:claude-opus-5-5` | A named model. |
| `anthropic\|openai::nothink` | `anthropic` first, then `openai` with thinking off. |
| `local::json\|anthropic` | A local model that gets JSON in the prompt, then `anthropic`. |
| `local:[llama3.1:8b]:nothink\|anthropic` | The model `llama3.1:8b` with thinking off, then `anthropic`. |

An unknown profile or flag fails at boot with the key of the task, for example
`llm.tasks.summarize`. A bracket with no close, an empty pair of brackets, or text between `]` and
the next `:` or `|` fails with `llm.route.invalid`.

### Overrides and the Fallback {#overrides-and-fallback}

The service picks the chain of a call in this order: `CallOptions.chain`, the first override with a
matching tenant, the first override with only a matching locale (`hi` matches `hi-IN`),
`tasks.<task>`, then `fallback`. A call with no chain fails with `llm.task.unrouted`.

An override gives one tenant or one locale a different chain:

```ts
llm: {
  // ...
  overrides: [{ when: { locale: 'hi' }, tasks: { summarize: 'openai' } }],
},
```

## Calling a Model {#calling-a-model}

`app.get(LLM)` gives the `LlmManager`. Every method takes the task as its first argument.

### Chat {#chat}

`chat` runs one request through the chain of the task:

```ts
import { LLM } from '@launchwrighthq/llm';

const llm = app.get(LLM);
const result = await llm.chat(
  'summarize',
  { system: 'Summarize the episode in two sentences.', messages: [{ role: 'user', content: notes }] },
  { tenant, actor: `user:${userId}` },
);
console.log(result.text, result.route.profile);
```

The result has `text`, `toolCalls`, `stopReason`, `usage` and `model`. `route` says which link
answered: `profile`, `driver`, `model`, `position` (0 is the first link) and `attempt`.

A request can carry `tools`, `toolChoice`, `maxTokens`, `temperature`, `thinking`, `effort` and
`providerOptions`. To get JSON, pass `schema`. The service parses the answer and returns it in
`result.json`:

```ts
const tags = await llm.chat('summarize', {
  messages: [{ role: 'user', content: `List the topics of this episode: ${notes}` }],
  schema: { name: 'topics', schema: { type: 'object', properties: { topics: { type: 'array', items: { type: 'string' } } }, required: ['topics'] } },
});
console.log(tags.json);
```

A prompt file can carry the system text and the schema. [Prompt Files](prompt-files.md) shows
`llm.run`.

### Tool Loops {#tool-loops}

A tool loop sends the answer back as an assistant message, then one tool message per tool call.
`assistantMessage(result)` builds the assistant message with the text, the tool calls, the
thinking blocks and the native content of the answer:

```ts
import { assistantMessage, LLM } from '@launchwrighthq/llm';

const turn = await llm.chat('browse', { tools, thinking: 'on', messages });
messages.push(assistantMessage(turn));
for (const call of turn.toolCalls) {
  const shot = await takeScreenshot(call.arguments);
  messages.push({
    role: 'tool',
    toolCallId: call.id,
    name: call.name,
    result: shot.ok
      ? [{ type: 'text', text: shot.title }, { type: 'image', mediaType: 'image/png', data: shot.png }]
      : `Error: ${shot.reason}`,
    isError: !shot.ok,
  });
}
```

A tool result is a string or a list of text and image parts. `isError` marks a call that the tool
refused or failed. Each driver sends them in its own form:

| Driver | Text and image parts | `isError` |
|---|---|---|
| `anthropic` | Both go into the `tool_result` block. The Messages API takes only text in an error result, so the images of an error result go after the run of tool results, in the same user message. | `is_error: true` on the block. |
| `openai`, `openai-compatible` | The text parts, joined by a blank line, are the tool output. The images go into one user message after the run of tool results. | No field. The text goes as it is. |
| `gemini` | As the `openai` row. | The response is `{ "error": <text> }`. |
| `llama-cpp` (Python) | The text as the `openai` row. It has no `vision`, so an image fails. | No field. |

A tool result with an image needs the `vision` capability. A driver without it fails the attempt
with the kind `unsupported`, and the call goes to the next link.

The `anthropic` driver returns its signed `thinking` and `redacted_thinking` blocks in
`result.thinking`, from `chat` and from the `finish` event of `stream`. It also sets
`result.native` to `{ driver: 'anthropic', content }` (Python `NativeContent`): every content block
of the answer, in order, as the API sent it. The text of a block stays untrimmed. A streamed text
block holds its `citations`, and a streamed tool call holds its parsed `input`. `result.text` stays
the joined, trimmed text. `native.content` is a copy, so an edit of `result.toolCalls` does not
change the turn that goes back.

An assistant turn must go back to the model unchanged. The model checks that the earlier turns of a
request match its own output. A rebuilt turn can fail that check, and it restarts the prompt cache.
Always build the turn with `assistantMessage` (Python `assistant_message`), never by hand:

| Assistant message | What the `anthropic` driver sends |
|---|---|
| `native.driver` is `anthropic` | `native.content` as it is. It reads no other field of the message. |
| No `native`, or `native` of another driver | A turn rebuilt from the fields: its own thinking blocks first, then the text, then the tool calls. |

Every other driver ignores `native` and rebuilds the turn from its fields, so a failover works as
before. A driver sends only the thinking blocks that it wrote. After a failover to another driver,
the blocks of the earlier turns go nowhere. The ledger keeps no thinking text, no signature and no
native content.

`CHAT_SPEC_VERSION` is `'2'`. A custom chat driver must read `result` as a string or a list of
parts. `native` is optional on a result and on a message, so a custom driver that ignores it works
as before. The root export has the helpers that the built-in drivers use:

| Helper (Python name) | What it gives |
|---|---|
| `toolText(result)` (`tool_text`) | The text parts of a tool result, joined by a blank line. |
| `toolImages(result)` (`tool_images`) | The image parts of a tool result, in order. |
| `splitToolImages(messages)` (`split_tool_images`) | The messages with one user message of images after each run of tool results. |
| `refuseToolImages(...)` (`refuse_tool_images`) | An `unsupported` error for a tool image on a driver without `vision`. |

The root also exports the types `ThinkingBlock`, `NativeContent`, `ToolMessage` and
`AssistantMessage`, with the same names in Python.

The ledger column `request_chars` counts only the text parts of a tool result, as `toolText`
gives them.

### Options per Profile {#options-per-profile}

`providerOptions` is keyed by driver, so two profiles on one driver get the same options.
`profileOptions` is keyed by profile name and reaches only that profile. For one attempt the
driver merges, a later key over an earlier key at the top level of the body:

1. `profiles.<name>.providerOptions[<driver>]` of the config.
2. `providerOptions[<driver>]` of the request.
3. `profileOptions[<profile name>]` of the request.

The value `OMIT` removes its key from the body, at any depth. Use it for a field that the driver
always sends and a gateway refuses:

```ts
import { OMIT } from '@launchwrighthq/llm';

await llm.chat('summarize', {
  messages,
  temperature: 0.2,
  profileOptions: { gateway: { temperature: OMIT, top_k: 20 }, local: { seed: 7 } },
});
```

`OMIT` is `Symbol.for('launchwright.llm.omit')`, so the ESM and the CommonJS build share one
value. In Python it is `launchwright.llm.OMIT`, and the request field is
`ChatRequest(profile_options=...)`. It works in a request only: JSON config has no form for it.

The beta setting `thinking.block_binding.prefix_mismatch_behavior` of the Messages API sets what the
model does with a changed earlier turn. A profile sends it through `providerOptions`. The merge is
at the top level of the body, so this `thinking` object replaces the one that the driver writes.
Add `type: 'adaptive'` when the calls need thinking on. The API refuses the field without the beta
header `anthropic-beta: thinking-binding-controls-2026-08-01`. The driver sends that header with each
body that holds `thinking.block_binding`:

```ts
anthropic: {
  driver: 'anthropic',
  keyRef: 'ANTHROPIC_API_KEY',
  defaultModel: 'claude-opus-5-5',
  providerOptions: { anthropic: { thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'error' } } } },
},
```

### Streaming {#streaming}

`stream` takes the same arguments and yields events. The last event is `finish`:

```ts
for await (const event of llm.stream('summarize', { messages })) {
  if (event.type === 'text') process.stdout.write(event.delta);
  if (event.type === 'finish') console.log(event.result.usage);
}
```

A stream fails over only until the first text or tool-call event. After that, a failure ends the
stream with the error. A stream that stopped at `max_tokens` after its text therefore ends with the
`truncated` error (see [Retry and Failover](#retry-and-failover)).

### Images, Speech and Transcripts {#images-speech-transcripts}

`llm` gives chat only. The Python module `ai-media` owns the image, speech-to-text and
text-to-speech drivers, with the hosted `openai-compatible` and `gemini` image drivers. A Python
worker calls `AiMedia`. A TS caller dispatches a job of its Python app, and that job calls
`AiMedia`. `ai-media` writes its calls to the same `llm_calls` table, so the console shows every
call and its cost. [AI Media](ai-media.md) describes the module.

### Who a Call Is For {#who-a-call-is-for}

The last argument is `CallOptions`: `chain`, `tenant`, `locale`, `actor`, `jobId`, `signal` and
`limits`. The ledger stores `tenant`, `actor` and `jobId`. The `signal` aborts the call, and an
abort stops the chain without a failover. `limits` replaces the task limits for this one call (see
[Task Limits](#task-limits)).

## Retry and Failover {#retry-and-failover}

A driver never retries. The service decides from the kind of the failure:

| Failure | What the service does |
|---|---|
| HTTP 429, 5xx, 408, a timeout, a network error | Retries the same link, up to `retry.attempts` times. Then goes to the next link. |
| HTTP 400 or 422 | Stops. The error has the code `llm.request.invalid`, unless the body has an auth or billing marker (see the note below). With `onInvalid: 'next'` (see [Task Limits](#task-limits)), goes to the next link with no retry. |
| HTTP 401, 402, 403, 404, a billing error | Goes to the next link. |
| A blank answer, a refusal, an answer that is not JSON for a schema | Goes to the next link. |
| An answer that stopped at `max_tokens` (kind `truncated`) | Goes to the next link with no retry. With `onTruncated: 'accept'` (see [Task Limits](#task-limits)), the answer goes on to the other checks. |
| A text answer with no tool call to a request with `toolChoice: 'required'` (kind `rejected`) | Goes to the next link with no retry. |
| An answer that `accept` rejects (kind `rejected`) | Goes to the next link with no retry. |
| No key in the store, no model, a full concurrency cap | Goes to the next link. A task in `hold` stops on a full cap (see [Hold Mode](#hold-mode)). |
| The caller aborts | Stops. |

A driver can send `toolChoice: 'required'` as `auto` to a model that refuses a forced tool (see
[Profiles](#profiles)). The default answer check then fails a text answer with no tool call, for
every driver. The error has the kind `rejected`, the code `llm.rejected` and the message "The
request requires a tool call, and the answer has none." An empty answer stays `blank`.

An answer with `stopReason` `max_tokens` is cut off. The service fails it before the other checks,
for every driver, in `chat` and in `stream`. The error has the kind `truncated`, the code
`llm.truncated` and the message "The answer stopped at the max_tokens limit." An empty cut-off
answer is `truncated`, not `blank`.

The wait before a retry is the `retry-after` header of the provider. Without it, the wait is
`min(maxMs, baseMs * 2^(n-1))` times a random factor from 0.5 to 1. A `retry-after` above
`retry.maxMs` sends the call to the next link at once. The defaults are `retry.attempts: 2`,
`retry.baseMs: 500` and `retry.maxMs: 30000`.

A refused key fails over because one dead key of one vendor must not stop a chain that has a second
vendor. When every link fails, the error is `LlmError` with the code `llm.chain.failed`. Its message
lists each link and its error, and its `cause` is the last error:

```ts
import { LlmError } from '@launchwrighthq/llm';

try {
  await llm.chat('summarize', { messages });
} catch (error) {
  if (error instanceof LlmError && error.code === 'llm.chain.failed') {
    console.error(error.kind, error.message);
  } else throw error;
}
```

> [!NOTE]
> A 400 or 422 body with an auth marker (`api_key_invalid`, `api key not valid`, `invalid api key`
> or `invalid x-api-key`) is an `auth` error. A body with a billing marker (`credit balance`,
> `billing`, `quota`, `insufficient_quota` or `payment required`) is a `billing` error. Both fail
> over. Every other 400 or 422 is a caller error and stops the chain, unless `onInvalid` is `next`.

A chat request can carry `accept`, a check of each answer. It runs after the built-in checks, and
its second argument is the parsed JSON of a schema answer (`undefined` without a schema). It
returns `undefined` (Python `None`) to take the answer, or a reason to reject it:

```ts
const result = await llm.chat('summarize', {
  messages,
  schema,
  accept: (answer, json) => ((json as { topics: string[] }).topics.length > 0 ? undefined : 'no topics'),
});
```

A rejected answer fails the attempt with `LlmError` kind `rejected` and code `llm.answer.rejected`,
and the next link runs. The message holds the reason, cut to 200 characters. An empty reason reads
"rejected by the answer check". The chain walk, the budget, the cap slot and the ledger stay in one
call. An error that `accept` throws ends the call unchanged, and the ledger row of that attempt has
the kind `other`. `stream` refuses a request with `accept` with `llm.request.invalid`, because a
stream sends text before the check runs.

The table above is the default policy. Three tokens hold the decisions, and a project binds or
decorates each one: `LLM_FAILOVER` (retry, next link or stop after a failure), `LLM_ANSWER_CHECK`
(the built-in checks of an answer) and `LLM_CHAIN_WALK` (the links a call tries, in order). The
defaults are `defaultFailover`, `defaultAnswerCheck` and `defaultChainWalk`. See
[Policy Tokens](../architecture/kernel-container.md#policy-tokens).

### Task Limits {#task-limits}

`limits.<task>` caps the time and the retries of one task. It applies to every chain of the task:
its own chain, an override, the fallback chain and a request chain. An entry holds at least one of
the five limits, and `limits: { summarize: {} }` fails boot:

```ts
llm: {
  tasks: { summarize: 'anthropic|local' },
  limits: { summarize: { timeoutMs: 20_000, attempts: 1, budgetMs: 60_000, onInvalid: 'next' } },
}
```

| Limit | What the service does |
|---|---|
| `timeoutMs` | Ends an attempt that runs longer, also when the driver ignores the abort signal. The shorter of it and the profile `timeoutMs` applies. The attempt fails with the kind `timeout` and follows the retry rules. In a stream, it covers the whole stream of one attempt. |
| `attempts` | Replaces `retry.attempts` for the task. `0` goes to the next link after the first failure. |
| `budgetMs` | Caps one call across every link, retry and wait, from the start of the call. Each attempt and each wait gets at most the time that is left. A spent budget, or a retry wait that reaches its end, stops the call with `llm.budget.spent` (kind `timeout`), and no other link runs. The message names each failed attempt, and the `cause` is the last error. |
| `onInvalid` | `stop` (the default) ends the call at a 400 or 422 with `llm.request.invalid`. `next` sends it to the next link with no retry on the same link. Each link keeps its ledger row with the status 400. An error that the service raises before any link, such as an unknown profile in a request chain, still stops. |
| `onTruncated` | `fail` (the default) fails an answer that stopped at `max_tokens` with the kind `truncated`, and the next link runs. `accept` sends the answer to the other checks, so the call returns it. An empty answer then fails as `blank`. Python: `on_truncated`. |

`CallOptions.limits` (Python `CallOptions(limits=TaskLimits(...))`) replaces the task limits for one
call. Each field that it sets replaces the field of `limits.<task>`, and an unset field keeps the
task value. With `chain` and `limits` per call, one manager serves chains and limits that a
project reads from its own config rows at run time:

```ts
await llm.chat('summarize', { messages }, { chain: row.chain, limits: { budgetMs: row.budgetMs, onInvalid: 'next' } });
```

A call limit takes the checks of the config: `timeoutMs` and `budgetMs` are integers above 0,
`attempts` is an integer of 0 or more, `onInvalid` is `stop` or `next`, and `onTruncated` is `fail`
or `accept`. A bad value throws
`llm.request.invalid` before the first link, with no ledger row. `maxTokens` stays a field of the
request, and `retry.baseMs` and `retry.maxMs` stay boot config.

The clock of the limits is `CLOCK` in TypeScript and `LlmManager(clock=...)` in Python, so a test
moves it with a fake clock. In Python, the clock is the only source of time: it also gives the
start and the latency of each ledger row. The retry wait calls `clock.sleep` unless you pass
`sleep=`, so a test with a fake clock and no `sleep` advances the clock to end the wait.

### Default Effort per Task {#default-effort}

`effort.<task>` gives a task its default `effort`: `low`, `medium`, `high`, `xhigh` or `max`. The
map is empty by default. A project moves a task to another level in config, with no code change:

```ts
llm: {
  tasks: { summarize: 'anthropic:claude-opus-5-5|openai' },
  effort: { summarize: 'high' },
}
```

A call of the task sends that effort to every link when the request sets no `effort`, in `chat` and
in `stream`. A request `effort` wins. A task with no entry sends no effort, so the provider default
applies. A level outside the five fails config load and names `llm.effort.<task>`. Python reads the
same map as `LlmSettings.effort`.
On the `openai` driver an effort wins over `thinking: 'off'`, so a `nothink` link of a task with
an entry thinks at that level.

## Capping Concurrent Calls {#capping-concurrent-calls}

`maxInflight` limits the calls of one profile across all processes. The `anthropic` profile above
allows 8 at once. The cap keeps its slots in the `cache` module, under the keys
`llm:inflight:<profile>:<slot>`. A call that finds no free slot waits up to `concurrency.waitMs`
(default `30000`), polling every `concurrency.pollMs` (default `100`). Then it fails over with the
kind `capacity`. A task with `budgetMs` waits at most the budget that is left. A crashed process
frees its slot when the key expires.

> [!WARNING]
> When the cache driver keeps no values, such as the `none` driver, the cap is not enforced. The
> service logs one warning for each capped profile. Boot fails with the key
> `llm.profiles.anthropic.maxInflight` when no `CACHE` binding exists.

### Hold Mode {#hold-mode}

A failover to the next link on a full cap is the default. A task in `hold` does not fail over on a
full cap. The `podcasts` project summarizes episodes in a queue job, so it keeps `summarize` on its
first profile:

```ts
llm: {
  // ...
  tasks: { summarize: 'anthropic|openai' },
  hold: ['summarize'],
},
```

When the profile of a link stays full for `concurrency.waitMs`, a held call throws `LlmError` with
the code `llm.capacity.held` and the kind `capacity`. `context.profile` names the profile, and the
call tries no next link. Every other failure, such as a 429, a 5xx, a refused key or a blank
answer, fails over as before.

- The rule is the same for `chat` and `stream` (before the first event), and in Python.
- The ledger writes one `llm_calls` row for the held attempt, with the error kind `capacity`.
- A profile without `maxInflight` is never full.
- A name in `hold` that no task, override or prompt file routes fails boot with the key `llm.hold`.

A caller in a queue job lets the error go up, and the queue retries the job later.

## The Ledger and Prices {#the-ledger-and-prices}

Each attempt writes one row to `llm_calls`, failures included. A chat row has the modality `chat`.
`ai-media` writes its image, speech-to-text and text-to-speech calls to the same table, with its
kind as the modality. A row holds the task, the modality,
the profile, the driver, the model, the chain position, the attempt, the status, the token counts,
the latency, `cost_usd`, the prompt name and hash, `tenant_id`, `actor`, `job_id`, the error
kind and `stop_reason`. It never holds a key, a message or a variable value. A failed ledger write
is logged at level error, and the answer stands. Set `ledger.enabled` to `false` to turn the ledger
off.

`stop_reason` says why a chat answer stopped: `end`, `tool_use`, `max_tokens`, `refusal` or
`other`. A row with an answer holds it, also when a check fails the answer. It is null for an
attempt with no answer, such as an HTTP error or a timeout, and for the rows of other modalities.
TS `DbLedger` and Python `PostgresLedger` write it, and the console calls page shows it. The column
is nullable text. `lw db schema` gives it from `@launchwrighthq/llm/schema`, and a project adds it
with its normal migration step.

With the `queue` module, the daily job `llm.ledger.purge` deletes the rows older than
`ledger.retentionDays` (default 90), 1,000 rows per statement. The scheduler leader dispatches it,
so one replica runs it. The console page of the ledger does not count the whole table. Without a
filter, its total is the row estimate of `pg_class` once the table holds `ledger.countCap` rows
(default 10,000). With a filter, the count stops at `ledger.countCap`. The answer field
`estimated` is true for both. Indexes on `status` and `prompt_name` serve the filters. The console
price table gives at most `prices.pageMax` rows per page (default 500).

Each driver checks a provider answer against a zod shape before it reads a field. An answer of the
wrong shape, such as `choices` that is not a list, fails as `malformed` and names the path of the
first bad field.

A failure that comes after an answer (`refusal`, `blank`, `malformed`, `rejected` or `truncated`) keeps the token
counts and the cost of that answer in its row, so a rejected answer shows what it cost. The cost
comes from the same prices as an answer that passes.

In Python, `PostgresLedger`, `PostgresPrices` and `PostgresPromptOverrides` take the libpq URL
(`postgresql://`) or the SQLAlchemy URL that the `db` engine writes (`postgresql+psycopg://`). They
pass it through `libpq_url` of `launchwright.kernel`, also when a caller builds one by hand.

`llm_prices` holds one rate per driver, model and start date, in USD. The newest rate at or before
a call prices it. A model without a row there takes the rate of `prices.rates` in the config, then
the rate of `knownRates`, a dated table of Anthropic and DeepSeek token rates in the root. A model
without a rate in any of them gives a null `cost_usd`, never 0, and the service logs one warning
per driver and model. A bot without `/store` gets its cost from the last two. TS and Python take
the same sources, and `knownRates` lives in `modules/llm/fixtures/models.json`.

A rate of `prices.rates` can carry `cacheReadPerMTok`, `cacheWritePerMTok` and
`cacheWrite1hPerMTok`. Without them, the cache tokens bill at the input rate, and 1-hour cache
writes bill at the 5-minute rate. The table `llm_prices` has no 1-hour column. A rate can also
carry `tiers`, a list of `{ abovePromptTokens, inputPerMTok, outputPerMTok, ... }`. The prompt of
a call is its input, cache-read and cache-write tokens, and a prompt above a threshold bills every
token at the rates of the highest tier that it passes.

`knownRates` is dated `KNOWN_RATES_DATE` (2026-12-05). Its `anthropic` rows come from the Claude
API model reference of that date, and each has the three cache rates. A cache read costs 0.1 times
the input rate, a 5-minute cache write 1.25 times and a 1-hour cache write 2 times, except where
the reference lists a cache-read price. A model id takes the row of the same id, else of the
longest listed id that it contains, so `claude-fable-5-1` has a row of its own and
`us.anthropic.claude-opus-5-5-v1:0` takes the `claude-opus-5-5` row. In USD per million tokens:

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

Set a rate of the table with `lw`:

```bash
lw llm prices set anthropic claude-opus-5-5 --input 4 --output 20 --cache-read 0.2 --source "pricing page"
lw llm prices list --at 2026-11-11T00:00:00Z
```

Each stored rate emits `priceSet` (`llm.price_set`) with the driver, the model and the start date.

The flags of `prices set` are `--input`, `--output`, `--cache-read`, `--cache-write`, `--image`,
`--kchars`, `--minute`, `--from` and `--source`. Rates are USD per million tokens, per image, per
1,000 characters and per minute. The `--at` flag of `prices list` takes an ISO date. An unknown
flag, a flag with no value, or a rate or date that does not parse prints `kernel.usage: <reason>`
and exits 1.

The token `LLM_LEDGER` binds the sink of the ledger. A project binds its own sink to replace the
database sink.

## Moving a Chain to a Newer Claude Model {#newer-claude-model}

A link names its model, so the `podcasts` project moves `summarize` to a newer Claude model with
one line of config. The newer model can answer the same request in another way. The module sets no
new default for it: `effort`, `maxTokens`, `timeoutMs` and the retry counts stay what you set in
the request or in config.
Measure the task in the ledger before and after the move, and change a value only where a
measurement asks for it.

| What changes | What to do |
|---|---|
| Claude Opus 5.5 runs at effort `medium` when the request sets no `effort`. Claude Opus 4.8 and Claude Opus 5 run at `high`. | Set the level of a task in `llm.effort` (see [Default Effort per Task](#default-effort)), or set `effort` per call. Compare the levels per task on cost and on the answers. |
| Thinking tokens count toward `max_tokens`. A model that thinks more can stop before its answer ends. The cut-off answer fails with the kind `truncated`, and the next link runs. A call with no `maxTokens` sends `llm.maxTokensDefault`, with one warning per task on a model that thinks on every call. | Count the rows with `stop_reason = 'max_tokens'` per task (first query below). Raise `maxTokens` or `llm.maxTokensDefault` where the share grows. |
| `timeoutMs` of the profile (60 s by default) covers one HTTP request. A long answer with no stream can pass it. | Read `latency_ms` per task (second query below). Use `stream` for a long answer, or raise `timeoutMs`. |
| The text that Claude Opus 5.5 writes between tool calls comes back in thinking blocks with empty text. | Set `providerOptions.anthropic.thinking.display` to `updates` or `summarized`. Add `type: 'adaptive'` to the same object (see [Options per Profile](#options-per-profile)). |
| A refusal fails the attempt with the kind `refusal`, and the next link runs. | Give a task with one link a second link. Without one, a refusal ends the call. |
| The model checks that the earlier turns of a tool loop come back unchanged. | Build each assistant turn with `assistantMessage` (see [Tool Loops](#tool-loops)). |
| A model on a refusal list gets no disabled thinking and no forced tool choice (see [Profiles](#profiles)). | A `required` request can get a text answer, which fails with the kind `rejected`. Count those rows by `error_kind`. |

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

To compare the old model with the new one, run each query over a window before the move and over a
window after it. Change the `started_at` condition to `started_at >= '<from>' AND started_at < '<to>'`.

## Checking the Setup {#checking-the-setup}

`lw llm probe` asks each profile for its model list. It reports whether the default model is in the
list, and sends one schema call to check that the endpoint enforces the schema. The command
reports each chain that does not parse or that names an unknown profile:

```bash
lw llm probe --profile anthropic
```

`--no-schema` skips the schema call, and `--profile` limits the probe to one profile. Repeat
`--profile` to probe more than one. The exit
code is 1 when a chain is bad, a schema call fails or a default model is not in the list.

## Calling From Python {#calling-from-python}

The Python distribution `launchwright-llm` has the same chat drivers, the same chain syntax and the
same methods. It writes the same `llm_calls` table. Python takes the config keys in camel case or
snake case. Its prices come from the same three sources as TS: the `llm_prices` table through
`PostgresPrices`, `prices.rates` and the known rates of `models.json`. The Python secrets module has no store drivers, so the app passes `keys`, an async
function from a key reference to the key.

::: code-group

```ts [TypeScript]
const result = await llm.chat('summarize', { messages: [{ role: 'user', content: notes }] });
```

```python [Python]
from launchwright.llm import ChatRequest, LlmManager, MemoryLedger, UserMessage

llm = LlmManager(
    {
        "profiles": {"local": {"driver": "llama-cpp", "defaultModel": "/models/qwen.gguf"}},
        "tasks": {"summarize": "local"},
    },
    ledger=MemoryLedger(),
)
result = await llm.chat("summarize", ChatRequest(messages=[UserMessage(notes)]))
```

:::

`LlmProvider(keys=..., cache=..., drivers=...)` builds the service from the shared settings.
`drivers` holds the drivers of the project by name, for example
`LlmProvider(drivers={"custom": DriverFactories(chat=...)})`. The provider calls `extend` before
the boot check, so a profile that names a project driver boots.

Sync Python code calls the service through `to_sync` of `launchwright.kernel`. `to_sync(llm).chat(...)`
blocks, and `to_sync(llm).stream(...)` gives an iterator. The module has no sync facade of its own.
[TypeScript and Python](../architecture/typescript-python.md) shows `to_sync`.

## Testing {#testing}

A profile with the driver `fake` answers without a network call. It returns `Fake answer to: <text>`
for a plain request, a sample JSON value for a schema and a tool call when tools exist. The marker
`[case:status-429]` in a user message makes the fake fail with that HTTP status, and `[case:blank]`
makes it answer with an empty text. The test below boots the module on an in-memory database:

```ts
import { dbProvider, DB } from '@launchwrighthq/db';
import { createApp } from '@launchwrighthq/kernel';
import { LLM } from '@launchwrighthq/llm';
import { llmProvider } from '@launchwrighthq/llm/store';
import { createLlmTables } from '@launchwrighthq/llm/store/testing';
import { afterEach, describe, expect, it } from 'vitest';

describe('summarize task', () => {
  let app: ReturnType<typeof createApp>;
  afterEach(async () => {
    await app.shutdown();
  });

  async function boot(): Promise<void> {
    app = createApp({
      providers: [dbProvider, llmProvider],
      config: {
        db: { driver: 'pglite' },
        llm: {
          profiles: { primary: { driver: 'fake', defaultModel: 'fake-small' }, backup: { driver: 'fake', defaultModel: 'fake-large' } },
          tasks: { summarize: 'primary|backup' },
        },
      },
    });
    await app.boot();
    await createLlmTables(app.get(DB));
  }

  it('answers the summarize task on the first profile', async () => {
    await boot();

    const result = await app.get(LLM).chat('summarize', { messages: [{ role: 'user', content: 'Hello.' }] });

    expect(result.route.profile).toBe('primary');
  });

  it('reports a failed chain when every profile refuses the key', async () => {
    await boot();

    const failed = app.get(LLM).chat('summarize', { messages: [{ role: 'user', content: '[case:status-401] Hello.' }] });

    await expect(failed).rejects.toMatchObject({ code: 'llm.chain.failed', kind: 'auth' });
  });
});
```

`@launchwrighthq/llm/store/testing` also exports `createLlmTestDb`. `@launchwrighthq/llm/testing`
needs no database and exports `MemoryLedger`, `FakeChatDriver`, `replay` and `loadExchanges` for
recorded HTTP, and the contract suite `chatContract` for a chat driver of your own. Every driver of
the module passes its contract suite on recorded HTTP exchanges, so no test calls a live provider.
The case list `fixtures/contract/chat.cases.json` of the module runs in the TS and the Python
suite. The image, speech and transcript fakes and contracts are in [AI Media](ai-media.md#testing).

## Reference {#reference}

- [Module llm](../reference/modules/llm.md): the config keys, the env keys, the tables and the commands.
- [Driver kind chat](../reference/drivers/llm-chat.md): the driver contract.
- [Prompt Files](prompt-files.md): the prompt format, the hash and the format test.
- [Secrets](../security/secrets.md): the store that holds the API keys.
- [AI Media](ai-media.md): the Python module for image, speech, transcript and video models.
