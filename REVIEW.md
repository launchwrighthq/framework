# Code review of this repository

This file guides the review of a diff, such as `/code-review`. Two other checks answer other
questions. A QA pass (`/lw-verify`, `pnpm lw-qa`) shows that the running app does it.
`/lw-spec-audit` shows that each requirement of a spec is built.

## Severity

| Level | Meaning | QA severity |
|---|---|---|
| Important | Wrong behavior, lost data, a leaked secret, a broken public export, or code that fails with two replicas. | `critical`, `high` |
| Nit | Every other finding that is worth a change. | `medium`, `low` |

Report at most five nits. When there are more, give the five best and the count of the rest.

## Evidence

- Each finding names a file and a line, and the input or the state that triggers it.
- `CONFIRMED` means reproduced: a failing test, a command output or a row of a QA ledger.
- `SUSPECTED` means read from the code and not reproduced. Say what must be true to reproduce it.
- A claim about a visible page is `SUSPECTED` until a QA row shows it. Name the row that would show
  it, such as `profile.member` of `playground/qa/`.
- Read the callers and the tests before you report. Drop a finding that no input can trigger.

## Always check

- A service method that writes takes `{ tx }` (TypeScript) or `conn=` (Python), and uses it for
  each statement.
- A driver kind has a `fake` driver, and every driver runs the contract suite.
- A new public export has its entry in `contracts/operations/<module>.json`.
- A breaking change has its section in `docs/upgrading/<version>.md`.
- State that two replicas share is in the database, and scheduled work takes a leader lock.
- A signature or a token is compared with `safeEqual` or `safe_equal`, and no log line holds it.
- Framework code holds no product code, product rule or product word.

## Do not report

- Generated files: `docs/site/reference/`, `*.gen.*`, lockfiles, recorded fixtures and changelogs.
- Installed copies of the harness: `.claude/`, `.codex/`, `.agents/` and `.githooks/`.
- Anything that a gate step checks, such as types, lint, format and prose rules. The list under
  "Always check" is the exception. `tools/repo/README.md` names each step.
