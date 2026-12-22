---
title: Prompt Files
sources:
  - modules/llm/README.md
  - modules/llm/ts/src/config.mts
  - modules/llm/ts/src/services/prompts.mts
  - modules/llm/ts/src/store/services/prompt-store.mts
  - modules/llm/ts/src/services/manager.mts
  - modules/llm/ts/src/store/commands/llm.command.mts
  - modules/llm/ts/src/testing/index.mts
  - modules/llm/ts/src/console/index.mts
  - modules/llm/ts/src/console/http/prompts.mts
  - modules/llm/py/src/launchwright/llm/__init__.py
  - modules/llm/py/src/launchwright/llm/services/prompts.py
  - modules/llm/py/src/launchwright/llm/services/manager.py
  - modules/llm/py/src/launchwright/llm/testing/__init__.py
synced:
  commit: 45cf97413
  hash: sha256:71fa43399c120fa7a6b262f8ba616efaf6dc65fe83e87bf730a7c4be5caa81b3
---

# Prompt Files

- [Introduction](#introduction)
- [The Prompt Folder](#the-prompt-folder)
- [Writing a Call](#writing-a-call)
  - [Frontmatter](#frontmatter)
  - [Role Blocks](#role-blocks)
  - [Fragments, Tables and Schemas](#fragments-tables-schemas)
- [Running a Call](#running-a-call)
- [The Prompt Hash](#the-prompt-hash)
- [Checking the Folder](#checking-the-folder)
- [Overriding a File at Run Time](#overriding-a-file)
- [Using the Folder From Python](#using-the-folder-from-python)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A prompt file keeps the text of a model call out of your code. The files live in one folder,
and the `llm` module loads them with the same rules in TypeScript and in Python. A loader refuses
a file that breaks the format, so a typo fails at boot and not in front of a user. Each call has a
hash that the ledger records, so a change of wording shows in the cost and quality data. This page
writes the `episodes/summarize` call of the `podcasts` project and runs it on the `summarize` task
of [LLM Calls](llm-calls.md).

## The Prompt Folder {#the-prompt-folder}

Set the folder in the `llm` section. A relative path starts at the project root, whatever the folder
of the process:

```ts
llm: {
  // ...
  prompts: { dir: 'apps/api/prompts' },
},
```

Boot checks every file of the folder against the format. A fault fails `app.boot()` with the key
`llm.prompts.dir`. A folder that does not exist fails the same way.

`prompts.dirs` gives an app its own folder. Here app `ai` reads `apps/ai/prompts`, and every other
app reads `apps/api/prompts`:

```ts
prompts: { dir: 'apps/api/prompts', dirs: { ai: 'apps/ai/prompts' } },
```

A prompt file is `<feature>/<name>` with one of four kinds. The feature and the name are lowercase
words joined by `-`. The `podcasts` folder holds these files:

```text
apps/api/prompts/
  episodes/
    summarize.prompt
    _tone.prompt
    styles.yaml
    summarize.json
```

| File | Kind |
|---|---|
| `episodes/summarize.prompt` | A call. Its name is `episodes/summarize`. |
| `episodes/_tone.prompt` | A fragment. A name that starts with `_` is never a call. |
| `episodes/styles.yaml` | A table of wording, read by key. |
| `episodes/summarize.json` | An output schema that a call names. |

Any other file type in the folder is a fault.

## Writing a Call {#writing-a-call}

A call file is YAML frontmatter, then one block for each role. This is `episodes/summarize.prompt`:

```text
---
description: The summary of one episode.
task: summarize
schema: episodes/summarize
variables:
  title: the episode title
  notes: the show notes
  style: a key of episodes/styles
---
{% block system %}
You write podcast summaries. {% include "episodes/_tone.prompt" %}
{% endblock %}
{% block user %}
{{ table("episodes/styles")[style] }}
Title: {{ title }}
{{ notes }}
{% endblock %}
```

### Frontmatter {#frontmatter}

A call takes these keys and no others:

| Key | Meaning |
|---|---|
| `description` | One line of text. Required. |
| `task` or `service` | The routing task of the call. One of them is required. `task` wins. |
| `schema` | A `.json` file beside the call, written as `<feature>/<name>` without the extension. |
| `reads` | Fragments and tables that your code renders into a variable. They join the hash. |
| `variables` | Each variable name with a one-line meaning. Required, and `{}` is valid. |

A fragment takes `description` and `variables` only.

### Role Blocks {#role-blocks}

A call holds a `system` block, a `user` block or both, each at most once. Blocks do not nest, and
no text may sit outside a block. A template holds four things: variables, `if`, `for`, and
`include` of one named fragment. It also has the function `table("<feature>/<name>")`. A `set`, a
macro, a filter and a test are faults. A variable value is never read as template syntax, so a
listener cannot inject a tag through a title.

The frontmatter and the template must agree. A variable that a block uses must be declared, and a
declared variable must be used.

### Fragments, Tables and Schemas {#fragments-tables-schemas}

A fragment holds text that several calls share. It holds no block. Its whole body is what
`include` inserts. This is `episodes/_tone.prompt`:

```text
---
description: The tone of every episode text.
variables: {}
---
Use plain words and short sentences.
```

A table is a YAML mapping. `episodes/styles.yaml` holds the wording that the `style` variable
picks:

```text
brief: Write two sentences.
detailed: Write one paragraph with the main points.
```

A schema is JSON. `episodes/summarize.json` is the answer schema of the call:

```text
{"type": "object", "properties": {"summary": {"type": "string"}, "topics": {"type": "array", "items": {"type": "string"}}}, "required": ["summary", "topics"]}
```

## Running a Call {#running-a-call}

`llm.run` renders a call and sends it as a chat on the task of its frontmatter. The schema of the
call is the answer schema, so the parsed answer is in `json`:

```ts
import { LLM } from '@launchwrighthq/llm';

const llm = app.get(LLM);
const summary = await llm.run(
  'episodes/summarize',
  { title: 'Pilot', notes, style: 'brief' },
  {},
  { tenant, actor: `user:${userId}` },
);
console.log(summary.json);
```

The arguments after the name are the variables, a `ChatRequest` for more options (tools, `maxTokens`,
more messages) and the `CallOptions`. `llm.prompt` is async. It renders without sending
and returns a promise of a `RenderedPrompt` with `name`, `hash`, `task`, `messages` and `schema`,
so write `await llm.prompt('episodes/summarize', variables)`. For `episodes/summarize`
with `style: 'brief'` it returns these messages:

```text
system: You write podcast summaries. Use plain words and short sentences.
user:   Write two sentences.
        Title: Pilot
        We meet.
```

The loader refuses a call that does not match its frontmatter. A missing variable fails with
`episodes/summarize: the user block needs style`. An extra variable fails with
`episodes/summarize: extra is not a declared variable`. A name that is a fragment fails with
`no prompt call is named 'episodes/_tone'`.

> [!NOTE]
> Pass integers and strings. Jinja2 and nunjucks print a float, a boolean or a list in different
> ways, so the same variables could render different text in TypeScript and in Python.

## The Prompt Hash {#the-prompt-hash}

The version of a call is its `prompt_hash`. It is the first 12 hex characters of a SHA-256 over
every file that a render can read: the call, its fragments, its tables, its schema and its `reads`.
The `episodes/summarize` call reads four files and has the hash `0383cd2d45e8`. Edit one word of
`styles.yaml` and the hash changes.

Every `llm_calls` row stores the call name and the hash. It never stores the message text or a
variable value. To see the calls of one wording, filter the ledger by `prompt_hash`.

## Checking the Folder {#checking-the-folder}

`lw llm prompts list` prints one line for each call: the name, the hash, the task and the
description, separated by tabs. Spaces replace the tabs here:

```bash
lw llm prompts list
```

```text
episodes/summarize  0383cd2d45e8  summarize  The summary of one episode.
```

`lw llm prompts check` holds every file to the format. It prints one line for each fault and exits
with 1. When the folder is clean it prints the file count and exits with 0:

```bash
lw llm prompts check
```

```text
4 prompt files checked, no faults
```

Both commands read `prompts.dir` and each folder of `prompts.dirs`. A line of an app folder starts
with the app name, such as `ai: episodes/summarize`.

A user block that filters the title and reads an undeclared `host` gives these lines:

```text
episodes/summarize.prompt: line 5: a filter is outside the format (variables, if, for, include)
episodes/summarize.prompt: uses 'host', which its frontmatter does not declare
```

## Overriding a File at Run Time {#overriding-a-file}

An operator can change the wording without a deploy. Set `prompts.overrides: true` and the service
reads `llm_prompts` rows over the files. The newest version of a path replaces the file, and the
hash covers the override text. The service keeps the rows in memory for `prompts.cacheMs`
(default `30000`).

The service reads each file of the folder once per process and keeps each loaded call by name, so
a call whose prompt is in memory reads no file. Restart the process to read an edited file. A
changed override row gives a new library at the next read of the rows, and each call loads again
from it.

`PromptOverrides.put` checks the new text against the format before it stores a version. A text
that breaks the format fails with `PromptError`. The token `LLM_PROMPT_OVERRIDES` gives the
`PromptOverrides` service. Both come from `@launchwrighthq/llm/store`, because the rows are a
database table. Each stored version emits `promptPublished` (`llm.prompt_published`) with the path
and the version. With `{ tx }`, `put` writes the version and its event in your transaction. Another
replica keeps its cached overrides for `prompts.cacheMs`, so a listener can use the event to act
on the new text at once.

The `console` submodule of the `llm` module gives the same control through the console. Every route is under
`/v1/console`. The route `GET /v1/console/llm/prompts` lists each file with the version in force.
The route `GET /v1/console/llm/prompts/versions` lists the versions of one file. The route
`POST /v1/console/llm/prompts/versions` adds a version from `path`, `body` and `reason`. The reads need `llm.prompts.read`, and the write needs `llm.prompts.write`,
both from a global role. A write answers 409 `llm.prompts.inactive` when `prompts.overrides` is off,
and 400 `llm.prompts.invalid` with the faults when the text breaks the format.

## Using the Folder From Python {#using-the-folder-from-python}

Python reads the same folder with Jinja2 and gives the same hash and the same messages. Use
`Library` for the folder and `LlmManager.run` to send a call:

::: code-group

```ts [TypeScript]
const call = new PromptLibrary('apps/api/prompts').load('episodes/summarize');
const rendered = call.messages({ title: 'Pilot', notes, style: 'brief' });
```

```python [Python]
from launchwright.llm import Library

call = Library("apps/api/prompts").load("episodes/summarize")
rendered = call.messages(title="Pilot", notes=notes, style="brief")
print(rendered.hash, rendered.task)
```

:::

The `PromptLibrary` class of TypeScript comes from `@launchwrighthq/llm`. The Python manager has
`prompt(name, **variables)` and `run(name, variables, req, opts)` as the TypeScript manager has.

## Testing {#testing}

`promptFileTests` adds the format test of your folder to your suite. It makes one test for each
file and one test for each call:

```ts
import { promptFileTests } from '@launchwrighthq/llm/testing';

promptFileTests('apps/api/prompts');
```

To test one wording, render the call and check the messages. The test needs no model and no
database:

```ts
import { PromptLibrary } from '@launchwrighthq/llm';
import { describe, expect, it } from 'vitest';

describe('episodes/summarize', () => {
  it('renders the brief style in the user message', () => {
    const rendered = new PromptLibrary('apps/api/prompts').load('episodes/summarize').messages({ title: 'Pilot', notes: 'We meet.', style: 'brief' });

    expect(rendered.messages.at(-1)?.content).toContain('Write two sentences.');
  });
});
```

In Python, `prompt_file_tests` from `launchwright.llm.testing` gives two pytest functions for the
folder: `test_files, test_calls = prompt_file_tests("apps/ai/prompts")`. The fixtures of the module
hold both languages to one render and one list of faults.

`PromptOverrides.put` takes an optional `{ tx }` and then stores the version in the transaction of
the caller. See [Joining a Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module llm](../reference/modules/llm.md): the `prompts` config keys, the tables and `lw llm prompts`.
- [LLM Calls](llm-calls.md): profiles, routing and the ledger that records the hash.
- [Console Pages](../basics/console-pages.md): how the console mounts the `llm` pages.
