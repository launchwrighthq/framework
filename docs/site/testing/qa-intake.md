---
title: QA Intake
sources:
  - modules/qa/README.md
  - modules/qa/module.toml
  - modules/qa/env.toml
  - modules/qa/ts/src/intake/index.mts
  - modules/qa/ts/src/intake/provider.mts
  - modules/qa/ts/src/commands/qa.command.mts
  - modules/qa/ts/src/intake/services/gramjs.mts
synced:
  commit: 45cf97413
  hash: sha256:e73139734708f998ec60745a3e4e4bbae6d3df56d815074d7f9c5b530b638b05
---

# QA Intake

- [Introduction](#introduction)
- [Setting Up](#setting-up)
- [Reading a GitHub Issue](#reading-a-github-issue)
- [Reading a Telegram Chat](#reading-a-telegram-chat)
  - [Choosing the Driver](#choosing-the-driver)
  - [Reviewing the Groups](#reviewing-the-groups)
- [Handing Issues to a Pass](#handing-issues-to-a-pass)
- [Privacy](#privacy)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The issue intake of the QA library reads bug reports into local issue records before a QA pass. It reads a
GitHub issue with its screenshots and videos, or a Telegram chat with its photos, videos and voice
notes. It never posts to the source. A pass then reproduces each issue and records the evidence.
This page reads a bug report about the episode page of the `podcasts` project. [QA Runs](qa-runs.md)
covers the pass itself.

## Setting Up {#setting-up}

The intake needs only the `qa` module, which carries it from the public library
`launchwrighthq/qa`. The intake keys go in key `intake` of section `qa`:

```ts
modules: {
  // ...
  qa: {
    baseUrls: { web: 'http://127.0.0.1:5173' },
    intake: { default: 'github', maxFileMb: 200 },
  },
},
```

`lw qa intake` always runs. A config section `qa-intake` is no longer needed, and `lw qa` ignores
it.

In an app, the intake comes from the opt-in submodule `intake` of `qa`. Its provider does not join
by itself, so add `qaIntakeProvider` of `@launchwrighthq/qa-adapter/intake` to the providers. It checks
`qa.intake` at boot. A bad key fails with `qa.intake.config`, and the message names each issue. Use
this provider and not the one of the library: the library reads its own copy of the kernel tokens.

| Key | Default | Meaning |
|---|---|---|
| `qa.intake.default` | `github` | The default driver. |
| `qa.intake.maxFileMb` | `200` | A larger file is `skipped: too-large`. |
| `qa.intake.drivers.<name>` | none | The keys of one driver. `telegram-mtproto` takes `apiId`, `apiHash`, `session` and `proxy`. `telegram-bot` takes `token`, `apiUrl` and `pollTimeoutS`. |

The `telegram-mtproto` driver needs GramJS. Add the npm package `@launchwrighthq/gramjs`, which is GramJS
on a current API layer. `lw qa` gives the library that package when the project has it. Else the library
loads the npm package `telegram` (2.26 or later), so a project with that package keeps working. With
neither, the driver fails with `qa.intake.telegram.peer`, and its message names `telegram`.

The `telegram-bot` driver calls the Bot API with the library's own client. The `github` driver needs the
GitHub CLI `gh` and no GramJS.

## Reading a GitHub Issue {#reading-a-github-issue}

`lw qa intake github <url>` reads one issue with your `gh` login. It downloads each image and video
that the body and the comments link, from the GitHub media hosts only:

```bash
lw qa intake github https://github.com/example-org/example-app/issues/42
```

```text
wrote github-example-org-example-app-42: 2 attachments, 0 skipped
  .lw/qa/intake/github-example-org-example-app-42/issue.md
```

The record folder holds `issue.json`, `issue.md` and `assets/`. The token goes only to GitHub
upload URLs, never into a log line or an argument list. Each `gh` call has a limit of 60 s, and a
call past it fails with `qa.intake.github.timeout`.

| Error | Meaning |
|---|---|
| `qa.intake.github.not-issue` | The link is a pull request. Give an issue link. |
| `qa.intake.github.access` | The `gh` login cannot read the repository. |
| `qa.intake.github.gh` | `gh` does not start. Install the GitHub CLI and run `gh auth login`. |

## Reading a Telegram Chat {#reading-a-telegram-chat}

`lw qa intake telegram --chat <id>` reads a chat of testers. A cursor per chat makes the next read
take only new messages. `--since` and `--until` take a date or a message id, and `--since` replaces
the cursor for one read:

```bash
lw qa intake telegram --chat -1001234567890 --since 2026-11-16
```

A read stages the messages and writes a proposal of groups. It does not write issue records yet.

### Choosing the Driver {#choosing-the-driver}

`--driver` picks `telegram-mtproto`, `telegram-bot` or `fake`. Without it, the command uses
`qa.intake.default` when that names a Telegram driver, else `telegram-mtproto`.

| Driver | Reads | Limits |
|---|---|---|
| `telegram-mtproto` | The chat history through a user session: photos, videos, documents and voice notes. | Only the read methods. Any other method fails with `qa.intake.telegram.method`. |
| `telegram-bot` | The updates that a QA bot gets in the chat. `--follow` waits for more until Ctrl-C. | No history from before the bot joined. A file over 20 MB is `skipped: too-large`. |

The env keys `QA_TELEGRAM_API_ID`, `QA_TELEGRAM_API_HASH`, `QA_TELEGRAM_SESSION` and
`QA_TELEGRAM_PROXY` (block `QA intake`) come from the `env.toml` of the module. The project maps
them to `qa.intake.drivers.telegram-mtproto`. No app gets them. A missing key fails with
`qa.intake.telegram.config`, and the message names the keys.

### Reviewing the Groups {#reviewing-the-groups}

The proposal is `.lw/qa/intake/telegram/<chat>/groups.proposed.json`. One group is one reply chain,
and the messages of one author less than 15 minutes apart join one group. Read each group, then
write `groups.json` beside the proposal. Split a group that holds two problems, join two groups
that report one problem, and drop a group that reports no problem:

```json
{ "groups": [{ "title": "Player stops after the first episode", "messages": ["412", "415"] }] }
```

Then apply the groups. The command writes one issue record per group:

```bash
lw qa intake telegram --chat -1001234567890 --apply
```

A message id that was not staged fails with `qa.intake.telegram.groups`.

## Handing Issues to a Pass {#handing-issues-to-a-pass}

`lw qa intake list` prints the records. `lw qa session resolve --issue <id>` of the `qa` module
turns them into row seeds:

```bash
lw qa intake list
lw qa session resolve --issue github-example-org-example-app-42
```

Each row of an issue has `source: issue:<id>`, and the report header has `Issues: <id>`. Section 4
of the report holds one line per issue: `REPRODUCED` or `NOT REPRODUCED`. The record store
(`writeIssue`, `readIssue`, `listIssues`) belongs to `qa`, which reads the records in the pass.
[QA Runs](qa-runs.md#the-report) covers the report.

## Privacy {#privacy}

Records stay in `.lw/qa/intake/`, which is out of git. Chat text, reporter names and media never go
into `docs/`, a commit, a log line or a published bundle. In a report, state the claim in your own
words and link reporter media at its intake path in section 4. `lw qa publish` replaces each such
link with `reporter media of issue <id> stays local`.

> [!WARNING]
> An MTProto user session can do anything that its account can do. The read-only method list is an
> accident guard, not a sandbox. Use only a session that the user supplies for QA, and never print a
> session string, a token or an API hash.

## Testing {#testing}

The intake drivers, their contract suite and the recorded sources live in the QA library
`launchwrighthq/qa`, and its tests run there. No test starts `gh` or reaches Telegram. In a project
test, the `fake` driver reads fixed items and needs no network:

```ts
import { FakeIntakeDriver } from '@launchwrighthq/qa-adapter/intake';

const driver = new FakeIntakeDriver({ maxBytes: 1024 });
```

[Contract Suites](contract-suites.md) explains how a suite binds a driver.

## Reference {#reference}

- [QA Runs](qa-runs.md): plans, legs, evidence and the report of a pass.
- [QA Devices](qa-devices.md): the device legs that a reporter's phone may need.
- [Module qa](../reference/modules/qa.md): every config key, command and export.
- [The QA library](https://github.com/launchwrighthq/qa): the intake drivers and their contract.
