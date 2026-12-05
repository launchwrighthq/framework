# Upgrade note: the llm module on Claude Opus 5.5

The `anthropic` chat driver now sends requests that Claude Opus 5.5 and the other 5.5 and 5.2
models accept. The ledger also records why each call stopped.

## Changes that can break a project

- On `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-fable-5-1`, `claude-fable-5-2`,
  `claude-mythos-5-1` and `claude-mythos-5-2`, a request with `toolChoice: 'required'` goes out as `tool_choice: { type: 'auto' }`.
  An answer with no tool call then fails with kind `rejected`, and the chain goes to the next
  link. Before, the API refused the request with HTTP 400.
- On the same models and on `claude-fable-5` and `claude-mythos-5`, `thinking: 'off'` sends no
  `thinking` field. The model then thinks when it decides to.
- `llm_calls` has a new nullable text column `stop_reason`. Run `lw db diff` to get the
  migration. The playground migration is `0020_llm_calls_stop_reason.sql`.
- A project chat driver can set `native` on its `ChatResult`. A driver that sets nothing keeps
  the old replay.
- An answer that stops at `max_tokens` now fails with kind `truncated` (code `llm.truncated`), and
  the next link runs with no retry. Before, the call returned the partial answer. Set
  `limits.<task>.onTruncated: 'accept'` (Python `on_truncated`) to keep the old behavior for a task.
- The new config map `llm.effort` gives a task its default `effort` (`low`, `medium`, `high`,
  `xhigh` or `max`). A request `effort` wins. A level outside the five fails config load.
- The built-in Anthropic rates (`knownRates`) changed. `claude-sonnet-5` now bills $2 / $10 per
  million tokens instead of $3 / $15. Every `anthropic` row now has a cache-read and a cache-write
  rate, so cache tokens no longer bill at the input rate. `cost_usd` of new rows changes for a
  project without its own `llm.prices.rates` or `llm_prices` row.

## Check

`lw check` passes, and `lw db diff` reports no change after the new migration.
