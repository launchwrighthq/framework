---
name: lw-verify
description: Use in the framework repository after a change to a page, a Mini App screen, a bot reply or a CLI command, and when the user asks "does this work", "show me" or "verify this change". Runs the change in the playground on a devbox host and reports what was seen, with a screenshot or the command output. Not a code review, which is /code-review, and not the test gate, which is devbox verify.
---

# Check a change in the running playground

A green test does not show the app. This skill opens the change where it runs and reports what it
shows. Run nothing on this machine: `pnpm lw-qa` and `devbox run` use a devbox host.

## 1. Pick the surface

Read the diff. Then pick each surface that the change reaches.

| The change reaches | Leg or command | Go to |
|---|---|---|
| A page of `playground/apps/client` | `desktop` or `mobile-web` | Step 2 |
| The reader page in the Mini App, or the Mini App sign-in | `miniapp` | Step 2 |
| Another page in the Mini App | None | Step 4 |
| A bot command or reply | `telegram-fake` | Step 2 |
| An `lw` command | `devbox run` | Step 3 |
| A console page, a driver, a library function or a build script | None | Step 4 |

A module change reaches a surface when a playground page, bot or command calls it. The `desktop`
and `mobile-web` legs open the built client, with its scripts and styles. The `miniapp` leg opens
the reader page at every route.

## 2. Run rows for a page or a bot

1. Copy the closest row of `playground/qa/2026-11-12-playground.shots.json` into a new plan,
   `playground/.lw/qa/<name>.shots.json`, with a name in lower case and hyphens. Git
   ignores that folder. The `lw-qa-pass` skill in `modules/qa/harness/skills/` explains each field.
2. Write one row that shows the change. Its `expect` says what a user sees.
   A row waits for `settle` first and then runs its `act` steps. To prove the result of a click,
   add a next step on what the click shows. That step fails when the result is absent.
3. Write one row for the case that must fail or be refused, such as bad input or a reader with no
   access. Its `settle` selector is the message of the refusal, so the row passes only when the
   app refuses.
4. Use the personas `member` and `newcomer`. A state that neither one reaches needs a persona or a
   fact in `playground/apps/api/src/telegram/start.world.mts`.
5. Run the rows:

   ```bash
   pnpm lw-qa --plan playground/.lw/qa/<name>.shots.json
   ```

6. The command prints the report path. Open each `.png` under `assets/` beside the report with the
   Read tool, and look at it. A passed row proves that its selector was there. Only the screenshot
   shows the page.

| Exit code | Meaning |
|---|---|
| 0 | Each row passed on each of its legs, and each file matches its hash in the ledger. |
| 1 | A row failed or did not run, or a file differs from the ledger. The output names the reason. A row that never settled has a trace and no screenshot. |
| 2 | A flag, a row id, a leg name or the plan is wrong. No row ran, and one line names the mistake. |
| 3 | devbox did not run the rows. This says nothing about the change. |

## 3. Run a CLI command

Run the command in the playground, once with good input and once with bad input:

```bash
node_modules/.bin/devbox run -- bash -c 'tools/repo/cli-dist.sh && cd playground && node ../cli/dist/main.mjs <command>'
```

Read the output and the exit code of both. Bad input must give a message that names the problem
and the fix, and a code other than 0.

## 4. Report

- Say what you saw, in one sentence per row or command. Never report a row that you did not open.
- Name the report path that `pnpm lw-qa` printed, and the screenshot that shows the change.
  For a command, quote the lines that show the result.
- Mark a claim `CONFIRMED` when the evidence shows it, and `SUSPECTED` when you only read the code.
- When no surface shows the change, say so. Name the test that covers it, and run that test with
  `pnpm lw-test <path>`. The e2e tests of `playground/tests/e2e/` cover the console pages, and
  `playground/tests/integration/ssr-parity.test.mts` opens every Mini App page. Run a
  playground test with the command of step 3, where `<command>` is `test --target local <path>`
  and the path starts at `playground/`, such as `tests/e2e/sign-out.e2e.mts`.
