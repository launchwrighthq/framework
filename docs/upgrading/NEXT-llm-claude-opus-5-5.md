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

## Check

`lw check` passes, and `lw db diff` reports no change after the new migration.
