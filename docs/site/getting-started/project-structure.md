---
title: Project Structure
sources:
  - cli/src/commands/check.mts
  - cli/src/commands/make.mts
  - cli/src/commands/modules.mts
  - cli/src/commands/module-check.mts
  - cli/src/commands/new.mts
  - cli/src/services/kind-contracts.mts
  - cli/src/services/imports.mts
  - cli/src/services/roles.mts
  - cli/src/services/domains/index.mts
  - cli/src/services/domains/manifest.mts
  - cli/src/services/domains/tables.mts
  - cli/src/services/domains/import-rules.mts
  - cli/src/services/domains/cycles.mts
  - cli/src/services/domains/baseline.mts
  - modules/queue/README.md
  - modules/queue/ts/src/services/kinds.mts
  - modules/queue/py/src/launchwright/queue/services/kinds.py
  - modules/db/ts/src/services/tables-split.mts
synced:
  commit: 2a8fa7438
  hash: sha256:60473876307e5d6d10e8eb42a453a598cbe4484df6389ad395770703c493f32a
---

# Project Structure

- [Introduction](#introduction)
- [Where Code Goes](#where-code-goes)
- [Domain Modules](#domain-modules)
  - [The Manifest](#the-manifest)
  - [The Public API](#the-public-api)
  - [Declared Dependencies](#declared-dependencies)
  - [Table Ownership](#table-ownership)
  - [How Modules Talk](#how-modules-talk)
  - [Web Features](#web-features)
- [Between Languages](#between-languages)
  - [One Owner per Capability](#one-owner-per-capability)
  - [Job Kind Contracts](#job-kind-contracts)
  - [Patterns Between Languages](#patterns-between-languages)
- [Framework Roles](#framework-roles)
- [Layouts and Examples](#layouts-and-examples)
  - [The Project Layout](#the-project-layout)
  - [TS Asks Python for Work](#ts-asks-python-for-work)
  - [Chat in Each Language](#chat-in-each-language)
  - [Python Needs a Mail](#python-needs-a-mail)
  - [A TS-Only Project](#a-ts-only-project)
- [Adopting Modules](#adopting-modules)
- [Kinds and Generators](#kinds-and-generators)
- [Reference](#reference)

## Introduction {#introduction}

This page says where each kind of code goes in a Launchwright project. A project is a modular
monolith: each business area is one domain module inside the app or package that runs it. A module
has a manifest, one public entry file and private files. `lw check` enforces the module rules on
TS and Python code, and a baseline lets an existing project adopt the rules one area at a time. The
page uses the `podcasts` project, with a TS API, a Python AI app and two web apps.
[Directory Structure](directory-structure.md) gives the folders of each app.

## Where Code Goes {#where-code-goes}

| The code | It goes in | Language |
|---|---|---|
| A business area that one app runs | A domain module of that app: `apps/<app>/src/modules/<name>/` | The app's |
| A business area that two or more apps of one language run | A domain module of a package: `packages/<pkg>/src/modules/<name>/` | The package's |
| UI of one area in a web app | A feature folder: `apps/<web app>/src/features/<name>/` | TS |
| Plain shared code with no business area | A package, or code outside every module | One |
| A capability that two or more products use | A framework module, or its own repository like the QA library | One owner, or both for infrastructure |
| Work handed to the other language | A job kind contract or an outbox event | Both read the contract |
| A table | A schema file in `packages/db/src/schema/`, owned by one domain module | TS writes the migration |

A product never puts two languages in one module. A framework module holds two languages only for
infrastructure that each process needs inside the process. See [Framework Roles](#framework-roles).

## Domain Modules {#domain-modules}

A domain module is one business area in one host. A host is an app or a package. The module has
the language of its host:

| Host | Module folder |
|---|---|
| Node app | `apps/<app>/src/modules/<name>/` |
| Python app | `apps/<app>/src/<pkg>/modules/<name>/` |
| TS package | `packages/<pkg>/src/modules/<name>/` |
| Python package | `packages/<pkg>/src/<pypkg>/modules/<name>/` |

`lw check` finds each module by its `domain.toml` under `apps/*` and `packages/*`. It skips
`node_modules`, `dist`, `.venv` and dot folders. A host with a `pyproject.toml` is a Python host.

### The Manifest {#the-manifest}

`lw make:domain episodes` writes the module folder. The `podcasts` module `episodes` uses `shows`
and owns the schema file `episodes`:

```toml
# apps/api/src/modules/episodes/domain.toml
name = "episodes"
summary = "Episodes, their audio files and their publish state."
uses = ["shows"]
tables = ["episodes"]
reads = []
```

| Key | Meaning | Default |
|---|---|---|
| `name` | The module name. It equals the folder name and is unique in the project, across all hosts. | Required. |
| `summary` | One sentence about the business area. | None. |
| `uses` | The modules that this module may import. | `[]` |
| `tables` | The schema files of `packages/db/src/schema/` that this module owns. | `[name]`, when that schema file exists. |
| `reads` | The modules whose schema files this module may import, to read only. | `[]` |

| Rule | Fails when |
|---|---|
| `domain.manifest` | A key is unknown, a value has the wrong type, `name` differs from the folder name, or `domain.toml` sits outside a module folder. |
| `domain.name.clash` | Two modules have one name. The message names both folders. |
| `domain.unknown` | `uses`, `tables` or `reads` names a module or a schema file that does not exist. |

`domain.toml` and `module.toml` are two files. A framework module is an installable package with
config, env keys, drivers and contributions. A domain module is project code with a name, its
dependencies and its tables.

### The Public API {#the-public-api}

The entry file is the public API of a module: `index.mts` in TS, `__init__.py` in Python. Every
other file of the module is private. The `episodes` module:

```text
apps/api/src/modules/episodes/
  domain.toml
  index.mts                  the public API: functions, types, event definitions
  services/                  private
  http/episodes.mts          endpoints
  jobs/publish.job.mts
  commands/import-feed.command.mts
  telegram/latest.feature.mts
  cards/episode.card.tsx
  providers/episodes.provider.mts
  routes.mts                 the route group; the app's routes.mts imports it from index.mts
  permissions.mts            the permission leaves, exported through index.mts
  episodes.world.mts         QA personas and facts
```

| Rule | Fails when |
|---|---|
| `domain.internal` | A file outside module M imports a file of M other than its entry file. |

The rule holds for every importer: another module, shared code, and a test outside the tier mirror
of M. A test in `apps/api/tests/<tier>/modules/episodes/` may import the private files of
`episodes`.

Code outside every module is shared code. Any module may import it. Shared code may import the
entry file of a module, and never a private file.

`lw check` counts the imports as written. In TS, that is a static `import`, an `export ... from`
and an `import()` with a string, through relative paths, workspace package subpaths and the
`paths` aliases of the host's `tsconfig.json`. In Python, that is `import a.b` and
`from a.b import c`, absolute and relative. The check runs no project code.

> [!WARNING]
> A computed `import()` or an `importlib` call is not read. Code review covers these imports.

### Declared Dependencies {#declared-dependencies}

| Rule | Fails when |
|---|---|
| `domain.uses` | Module A imports module B, and the `uses` of A does not list B. The message gives the line to set. |
| `domain.cycle` | The `uses` graph has a cycle. The message lists the cycle. |

An import of a module in another host counts the same way. A TS module cannot import a Python
module, so a `uses` entry across languages gives `domain.unknown`.

```text
apps/api/src/modules/episodes/services/feed.mts domain.uses module episodes imports module payouts, which uses does not list; set this line in apps/api/src/modules/episodes/domain.toml: uses = ["shows", "payouts"]
```

### Table Ownership {#table-ownership}

The owner of `packages/db/src/schema/<file>.mts` is the module whose `tables` lists `<file>`. The
owner can be a TS module or a Python module. TS writes every migration, so the tables of a Python
module are TS schema files too. A schema file keeps its tables and their physical names, so no
migration runs when a project adds modules.

| Rule | Fails when |
|---|---|
| `domain.table` | Module A imports schema file F, F belongs to B, and the `reads` of A does not list B. |
| `domain.table.owner` | The project has a module, and a schema file has no owner. A warning, so a project adopts one area at a time. |
| `domain.table.shared` | Two modules list one schema file. |
| `domain.tables.aggregate` | A Python module imports the aggregate tables file. |

With a domain module in the project, `lw db tables` also writes the folder `tables/` beside the
aggregate file. It holds one Python file per schema file, `_base.py` and `__init__.py`. A Python
module imports the file of each table it owns:

```python
from podcasts_ai.tables.transcripts import transcripts
```

`from podcasts_ai.tables import transcripts` names the same file when `tables/transcripts.py`
exists. `_base.py` holds the shared `metadata` and the framework tables, and any module may import
it. The aggregate file and `tables/__init__.py` re-export every table, so code outside modules
keeps its imports. A module that imports either one gets `domain.tables.aggregate`.
[Python Access](../database/python-access.md#the-tables-py-file) describes the file.

`reads` is the one exception for a reporting area that reads the tables of many modules. It is a
reviewed line in `domain.toml`. A module with `reads` never writes the table of another module.

### How Modules Talk {#how-modules-talk}

| Need | Pattern |
|---|---|
| Read the data of another area | Call a function of the owner's entry file, such as `listEpisodes(db, showId)`. The owner writes the query, joins included. |
| Join the tables of two areas | The owner of the main table exports a query function that takes the ids of the other area. A report that joins many areas lives in a module with `reads`. |
| One transaction over two areas | The public functions take a `Db`. The caller opens the transaction and gives it to both owners. |
| React to another area | The owner exports a `defineEvent` from its entry file. Another module adds a handler in its provider. |
| React after the commit, in another process | The same event, with the outbox transport of the `queue` module. See [Events](../digging-deeper/events.md#handlers-run-after-the-commit). |
| Hand work to the other language | A job kind contract or an outbox event. See [Between Languages](#between-languages). |

The modules of one app run in one process. A call between modules is a function call in one
transaction, never an HTTP call.

### Web Features {#web-features}

A web app groups its UI by feature in `src/features/<name>/`, with an `index.ts` or `index.tsx`
entry file. The `podcasts` console has `apps/console/src/features/episodes/`. A web app holds no
domain module, because it holds UI and no tables.

| Rule | Fails when |
|---|---|
| `feature.internal` | A file outside feature F imports a file of F other than its entry file. |

A feature with no entry file is not checked, so an app adopts one feature at a time. Pages stay in
`src/pages/` by route and import features. A feature does not import a page.

## Between Languages {#between-languages}

### One Owner per Capability {#one-owner-per-capability}

Each capability has one owner language. When the other language needs the capability, it sends a
job or reacts to an event. It never gets a second copy of the feature.

| Question | Answer | Role |
|---|---|---|
| Does a process of each language need this code inside the process? | Yes | `shared`, with a contract suite in both languages |
| | No, only the TS app logic, API, console, bot or UI | `ts` |
| | No, only async workers, AI, GPU or media work | `py` |
| Does the other language need a small part, such as a check or job types? | Yes | The owner role, plus a named surface |

The `shared` role is for framework infrastructure only. A process cannot read its config, open the
database or write a log line through a remote call. A domain module of a product never holds two
languages.

### Job Kind Contracts {#job-kind-contracts}

A job kind that crosses languages has one contract file, `contracts/jobs/kinds/<kind>.json`. The
`podcasts` API asks the AI app for a transcript:

```json
{
  "kind": "transcripts.transcribe",
  "owner": "ai",
  "payload": {
    "type": "object",
    "required": ["episodeId"],
    "properties": { "episodeId": { "type": "string" } },
    "additionalProperties": false
  }
}
```

`owner` names an app of `contracts/apps.json`. `payload` is a JSON Schema (draft 2020-12). TS
dispatches the kind with `remoteJob`, and Python with `remote_job`. Neither needs a handler of its
own.

| Step | Behavior | Error code |
|---|---|---|
| Dispatch | The kind needs a contract file. | `queue.kind.unknown` |
| Dispatch | `contracts/apps.json` holds the owner app. | `queue.kind.owner.missing` |
| Dispatch | The payload passes the schema of the contract. | `queue.payload.invalid` |
| TS dispatch | A kind that a Python app owns needs a driver with a Python worker: `postgres`, `rabbitmq` or `bullmq`. | `queue.kind.driver` |
| Worker boot of the owner app | The worker has a handler for each kind that the app owns. | `queue.kind.unhandled` |
| Worker boot of another app | The worker has no handler for a kind that another app owns. | `queue.kind.owner` |

The worker check needs the app of the process. TS takes it from `worker({ process: '<app>.<process>' })`,
else from config `queue.kinds.app`. Python takes `worker(jobs, app=...)`, else settings
`kinds.app`. With no app, the worker checks no kind. The same app names the scheduler lock of
the worker, `queue.scheduler.<app>` (see [Scheduling](../digging-deeper/scheduling.md#two-apps-on-one-database)).

A project with no `contracts/jobs/kinds/` folder keeps the old behavior: a `remoteJob` dispatch
sends the payload with no check. With the folder, even an empty one, a dispatch of a kind with no
contract file fails with `queue.kind.unknown`. `lw new` writes the empty folder. A job that stays
in one language needs no contract file. [Queues](../digging-deeper/queues.md) describes jobs and
workers.

A framework module that owns a kind ships its contract file in `contracts/jobs/kinds/` of the
module. `lw new`, `lw add`, `lw upgrade` and `lw apps contract` copy these files into the project
folder. The module owns the file, so the copy replaces a changed project file. Two modules that
ship one kind fail the copy. `lw apps contract --check` writes nothing and exits 1 when a copy is
missing or differs from its module.

### Patterns Between Languages {#patterns-between-languages}

| Need | Pattern |
|---|---|
| TS asks Python for work | A job kind contract. |
| Python tells TS that something happened | An outbox event: Python writes it with `write_outbox`, and a TS handler gets it after the commit. |
| Python reads TS data at request time | The generated API client of the node app. |
| A Python reporting module reads TS tables | `reads`, read-only, through the split Python table files. |
| Python writes data | Into the tables of its own Python module. A TS module that needs the result gets it from an event. |
| Python needs a TS feature, such as a mail | An event that a TS module turns into the feature. |

Code and tables never cross the line between languages. A TS module never imports Python code,
and the reverse.

## Framework Roles {#framework-roles}

Each framework module states its role in `module.toml`, and the first line of its README repeats
it:

```toml
# modules/auth/module.toml
name = "auth"
role = "ts"
languages = ["ts", "py"]

[surface]
py = ["verify_session", "verify_api_key"]
```

| Role | Modules | Surface in the other language |
|---|---|---|
| `shared` | `kernel`, `config`, `env`, `secrets`, `db`, `queue`, `cache`, `ratelimit`, `observe`, `storage`, `http`, `i18n`, `testing`, `audit`, `rbac`, `llm` (chat), `proxy` | None. Both languages are full. |
| `py` | `ai-media`, `gpu`, `gpu-image`, `lora`, `weights` | `ai-media`, `gpu`, `lora`: a TS dispatch surface with job types and config. |
| `ts` | `auth`, `webhooks`, `lab` | A Python surface: `auth` checks a session and an API key, `webhooks` checks an inbound signature, `lab` gives the run API to a `task.py`. |
| `ts` | `mail`, `ops`, and every TS-only module | None. Python emits an event or a job result. |

A surface is small and closed. A verify surface checks a session, an API key or a signature. A
dispatch surface holds the job kinds, payload types and result types of a Python module, for TS
callers. A surface never holds a feature.

A `shared` module costs two copies of each feature. One contract case list in
`fixtures/contract/<kind>.cases.json` and one set of recorded answers in `fixtures/http/` keep the
two copies equal, and both test suites read them. A driver kind in one language only needs an
entry in `[runtime-only]` with a reason, such as the `llama_cpp` chat driver of Python `llm`.

`lw module check` runs the role guard on each framework module:

| Rule | Fails when |
|---|---|
| `module.role.invalid` | `role` is missing or not `shared`, `ts` or `py`. |
| `module.role.runtime` | A `ts` module has a `py/` folder and no `surface.py`, or a `py` module has a `ts/` folder and no `surface.ts`. |
| `module.surface.export` | A surface package exports a name that `surface` does not list. |
| `module.role.languages` | `languages` disagrees with `role` and `surface`. |
| `module.shared.driver` | A `shared` module has a driver kind in one language only, and `[runtime-only]` does not list it. |

[Modules and Manifests](../architecture/modules-manifests.md) describes the other manifest fields.

## Layouts and Examples {#layouts-and-examples}

### The Project Layout {#the-project-layout}

The `podcasts` project with domain modules:

```text
podcasts/
  launchwright.config.ts
  domains-baseline.json        accepted findings; only shrinks
  contracts/
    apps.json                  each app, its runtime, its modules and its job lanes
    db/snapshot.json
    jobs/kinds/                one file per job kind that crosses languages
    api/v1.openapi.json
  packages/
    db/
      src/schema/              one file per owner: shows.mts, episodes.mts, payouts.mts, transcripts.mts
      migrations/              one stream; TS writes every migration
  apps/
    api/src/                   TS: HTTP API, bot, app logic
      main.mts  routes.mts  permissions.mts
      modules/
        shows/                 domain.toml, index.mts, services/, http/
        episodes/              uses = ["shows"]
        payouts/               uses = ["shows"]
        notifications/         listens to events, writes mail outbox rows
    console/src/features/      episodes/, payouts/: UI only, through the API contract
    client/src/features/       player/: UI only
    ai/src/podcasts_ai/        Python: AI, GPU, media and long jobs
      main.py
      modules/
        transcripts/           domain.toml (tables = ["transcripts"]), __init__.py, jobs/
      tables/                  generated, one file per schema file
```

`lw new` writes `apps/api/src/modules/` and `contracts/jobs/kinds/`, each with a `.gitkeep`. It
writes `apps/ai` only when a chosen module has the `py` role, such as `ai-media` or `gpu`. The
project root then becomes a virtual uv workspace with the member `apps/ai`, and
`apps/ai/pyproject.toml` gets the Python requirements of the modules.

### TS Asks Python for Work {#ts-asks-python-for-work}

The `episodes` module dispatches the kind `transcripts.transcribe`. The AI app owns the kind:

```ts
// apps/api/src/modules/episodes/services/transcripts.mts
import type { App } from '@launchwrighthq/kernel';
import { QUEUE, remoteJob } from '@launchwrighthq/queue';

const transcribe = remoteJob<{ episodeId: string }>('transcripts.transcribe');

export async function requestTranscript(app: App, episodeId: string, tenantId: string): Promise<void> {
  await app.get(QUEUE).dispatch(transcribe, { episodeId }, { tenantId });
}
```

The `transcripts` module handles it. It writes the transcript and the outbox event in one
transaction:

```python
# apps/ai/src/podcasts_ai/modules/transcripts/jobs/transcribe.py
from launchwright.db import session
from launchwright.queue import JobContext, OutboxEvent, job, write_outbox
from pydantic import BaseModel

from podcasts_ai.db import engine
from podcasts_ai.modules.transcripts.services.speech import transcribe_audio
from podcasts_ai.tables.transcripts import transcripts


class Transcribe(BaseModel):
    episodeId: str


@job("transcripts.transcribe", payload=Transcribe, max_attempts=3)
async def transcribe(p: Transcribe, ctx: JobContext) -> None:
    text = await transcribe_audio(p.episodeId)
    async with session(engine) as s:
        await s.execute(transcripts.insert().values(episode_id=p.episodeId, text=text))
        await write_outbox(s, OutboxEvent("transcripts.ready", {"episodeId": p.episodeId}))
```

A TS handler gets the event after the commit:

```ts
// apps/api/src/modules/episodes/providers/episodes.provider.mts
import { defineEvent, provider } from '@launchwrighthq/kernel';
import { markTranscribed } from '../services/state.mts';

const transcriptReady = defineEvent<{ episodeId: string }>('transcripts.ready');

export default provider({
  name: 'episodes',
  requires: ['queue'],
  boot(app) {
    app.events.on(transcriptReady, async ({ episodeId }, scope) => markTranscribed(scope, episodeId));
  },
});
```

### Chat in Each Language {#chat-in-each-language}

`llm` is `shared`, so both languages call chat inside the process:

::: code-group

```ts [TypeScript]
// apps/api/src/modules/episodes/services/summary.mts: the user waits for this answer
const answer = await llm.chat('episodes.summary', { messages: [{ role: 'user', content: notes }] });
```

```python [Python]
# apps/ai/src/podcasts_ai/modules/transcripts/jobs/digest.py: a batch job, nobody waits
result = await llm.chat("transcripts.digest", ChatRequest(messages=[UserMessage(text)]))
```

:::

Both calls write one row to `llm_calls`, and the console shows both. An image, a transcript or
speech comes from the `py` module `ai-media`, through a job of the AI app.

### Python Needs a Mail {#python-needs-a-mail}

`mail` is `ts`. The digest job of the AI app writes an outbox event, and the `notifications` module
turns it into one mail:

```python
# apps/ai/src/podcasts_ai/modules/transcripts/jobs/digest.py
await write_outbox(s, OutboxEvent("transcripts.digest_ready", {"episodeId": episode_id, "userId": user_id}))
```

```ts
// apps/api/src/modules/notifications/providers/notifications.provider.mts
const digestReady = defineEvent<{ episodeId: string; userId: string }>('transcripts.digest_ready');

app.events.on(digestReady, async ({ episodeId, userId }, scope) => {
  const user = await findUser(scope.get(DB), userId);   // from the entry file of module accounts
  await scope.get(MAIL).outbox.enqueue('transcripts.digest_ready', { episodeId }, {
    recipient: user.email,
    dedupeKey: `transcripts.digest_ready:${episodeId}`,
  });
});
```

The AI app has no mail package and no mail config. TS decides whether to send, renders the
template and sends once. A second event with the same key adds no row.

### A TS-Only Project {#a-ts-only-project}

A bot with chat, mail and proxies needs no Python app. `llm`, `proxy` and `mail` all run in TS. A
project adds `apps/ai` only when it needs a `py` module, such as `ai-media` or `gpu`.

## Adopting Modules {#adopting-modules}

An existing project adopts the rules one area at a time:

1. Declare a module around existing code. Run `lw make:domain <name>`, or write `domain.toml` in
   `<source root>/modules/<name>/`, because `lw check` refuses a manifest in another folder. Move
   the files of the area into the module, or start with an entry file that re-exports them.
2. Run `lw check --baseline`. It writes `domains-baseline.json` at the project root, with one entry
   per error: rule, file and target. When the check finds no error, it writes no file.
3. Commit the baseline. `lw check` now reports each listed finding as accepted and fails only on a
   new one.
4. Fix findings: move a private import to the entry file, add a `uses` line, or move a query to the
   owner. Run `lw check --baseline` again to shrink the file.

```bash
lw check --baseline
lw check
```

```text
project anatomy: no findings
domains: 12 accepted findings in domains-baseline.json
```

| Rule | Fails when |
|---|---|
| `domain.baseline.stale` | An entry matches no finding. Run `lw check --baseline` to remove it. |

A warning, such as `domain.table.owner`, never goes into the baseline. A new entry shows in the
diff of `domains-baseline.json`, where a reviewer sees it.

## Kinds and Generators {#kinds-and-generators}

A file suffix marks the kind of a file. `lw` finds each kind in its folder at the source root of
the node app, and in the same folder inside each module. `--domain <name>` writes into that
module.

| Kind | File | Generator |
|---|---|---|
| Domain module | `<source root>/modules/<name>/` | `lw make:domain <name> [--host <app or package>] [--tenant \| --shared]` |
| Endpoint | `http/<resource>.mts` | `lw make:endpoint <resource> [--domain <name>]` |
| Job | `jobs/<name>.job.mts` | `lw make:job <name> [--domain <name>]` |
| Command | `commands/<name>.command.mts`, run as `lw <name>` | `lw make:command <name> [--domain <name>]` |
| Telegram feature | `telegram/<name>.feature.mts` | `lw make:feature <name> [--domain <name>]` |
| Card | `cards/<name>.card.tsx` | None |
| Provider | `providers/<name>.provider.mts` | None |
| QA world | `<name>.world.mts` | None |
| Page | `apps/<web app>/src/pages/<path>.page.tsx` | `lw make:page <path> [--console]` |
| Table | `packages/db/src/schema/<area>.mts` | `lw make:table <area> [--tenant \| --shared]` |
| Test | The mirror path in `tests/<tier>/` | `lw make:test <source file>` |

`lw make:domain` writes `domain.toml`, the entry file and `services/` in the first node app.
`--host` takes an app of the `apps` section, an app or package folder, or a package name under
`packages/`. It refuses a web app and a name that a module has. With `packages/db/src/schema/`, it
also writes the schema file of the module and lists it in `tables`. `--no-table` writes
`tables = []` and no schema file, for an area that owns no table.

`--tenant` marks the new table as a table of tenants, and `--shared` as a table that all tenants
share. In a project with the `tenancy` module, `lw make:table` exits 2 without one of them, and so
does `lw make:domain` when it writes a new schema file. See
[Tenant Tables](../database/tables-tenancy.md#tenant-tables). In a project that sets
`db.python.tables`, run `lw db tables` after the first module: it writes the split `tables/`
folder, and `lw check` reports `db.tables.stale` until then.

Inside a module, `lw check` accepts the kind folders and `services/`. At the module root it
accepts `domain.toml`, the entry file, `routes.mts`, `permissions.mts` and `<name>.world.mts`.
Any other folder or root file gives `anatomy.module`. A module provider goes in
`providers/<name>.provider.mts`, because the loader finds a provider only there. A `provider.mts`
at the module root gives `anatomy.module` with that path.

At the source root of the node app, `lw check` accepts `main.mts`, `routes.mts`,
`permissions.mts` and `<name>.main.mts`. A `<name>.main.mts` file is the entry of one more process
of the app, such as `bot.main.mts`. Any other root file gives `anatomy.file`. The `http/` and
`middleware/` folders hold files only. A file in a subfolder gives `anatomy.nested`, and the
message names the flat path: `http/v1/users.mts` moves to `http/v1-users.mts`.

A project command may export `needs`, as a module command does. The CLI then boots the app with
the project providers and gives `app` to `run`. Two project commands with one word, or a project
command and a module command with one word, fail every `lw` call with `command.name.clash`. The
message names both files.

## Reference {#reference}

- [CLI commands](../reference/cli.md): `lw check`, `lw make:domain` and every `lw make:*` generator.
- [Module queue](../reference/modules/queue.md): `remoteJob`, `remote_job` and the kind contract.
- [Module db](../reference/modules/db.md): the schema files and the split Python tables.
- [TypeScript and Python](../architecture/typescript-python.md): one concept in two languages.
