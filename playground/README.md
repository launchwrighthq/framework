# playground

The Launchwright project that enables every module. `lw new` made it from the framework's own
skeleton. It uses fake or local drivers (PGlite, the memory cache, local storage, the fake mail,
payment, edge, GPU and Bot API drivers), so its gate needs no credential and no network.

| App | What it is |
|---|---|
| `apps/api` | The TS server: route groups with public SSR pages, account pages, `/v0` (retired), `/v1` and `/v2`, and the module routes of auth, payments, telegram, seo, renderer, api and console. |
| `apps/client` | The Solid pages and `src/root.tsx`, rendered on the server with no hand entry. `lw build client` writes the web bundles to `dist/client/` and the Mini App bundles (mount `/tg/`) to `dist/client/mini/`. |
| `apps/console` | The React console: the module shell and generic pages, plus `notes.page.tsx`. |
| `apps/ai` | Python: FastAPI on `launchwright.http`, a worker over the shared job table, the generated tables, the prompt files. |

## Sample Store

Run `node --import tsx examples/storefront.mts` in this folder. Open the printed loopback URL.
Review Product X and select **Continue to payment**. The second tab simulates payment with
the fake driver. The first tab checks the result. No account, merchant key or database is required.

Change `productX` in `examples/storefront.mts` to replace the text, artwork, plan or return path.
Put the image under `examples/`. Restart the preview to load the new settings.
The browser tests use the same product with recorded Stripe and Whop subscriptions.
They check the renewal period, the checkout request and the payment receipt.

## Gate

```bash
lw check                                  # the project anatomy
lw test --all --direct                    # tests/<tier>/ and apps/*/tests/<tier>/, TS and Python
```

Run `lw test` from this folder: the paths in `launchwright.config.ts` are relative to it. The tests
run on the `lwVitest()` preset with the guards of the `testing` module, and `testing.binaries` in
`launchwright.config.ts` lists the binaries that they start. `tests/integration/new-projects.test.mts`
makes three projects with `lw new`, links them to this checkout with no network, and runs the gate
of each. The Python cross-language test uses `LW_TEST_DATABASE_URL`.
`tools/repo/gate.sh` at the repo root runs all of it with the framework gate.

`apps/api/tests/live/` holds the live check L5 of spec 3.4. The gate never runs it. It rents one droplet,
deploys the playground API to `digitalocean` and `compose-ssh`, and destroys the droplet:

```bash
LW_TEST_LIVE_CONFIG=<config.json> lw test --live digitalocean
```

`config.json` is `{ "envFile": "<file with DIGITALOCEAN_ACCESS_TOKEN>", "evidenceDir": "<folder>" }`.
The run needs `docker`, `ssh`, `ssh-keygen` and `pnpm` on this machine.

## QA

The `qa` module runs here with the QA world of `apps/api/src/telegram/start.world.mts` (personas
`member` and `newcomer`, fact `notes.first-note`), the state union `NotesState` of
`apps/client/src/components/notes-summary.tsx`, the job `app.notes_welcome` and the four-row plan
`qa/2026-11-12-playground.shots.json` on the legs `desktop`, `mobile-web`, `miniapp` and
`telegram-fake`.

| Part | Where |
|---|---|
| QA app (`qa.app`) | `qaApp` of `apps/api/src/main.mts`. The QA world turns `qa.routes` on for the QA API only. |
| Persona launch | `devTelegramHost` in the Mini App dev server of `tests/support/mini-dev.mts`. `miniDevConfig({ qaApi })` sends the `auth` routes to the QA API. |
| `/__states` | `qaStatesPage` in `apps/client/vite.config.ts`. |
| The servers of a pass | `tests/support/qa-stack.mts`: the QA world config, the QA API, the fake Bot API and both dev servers. The pass test and `pnpm lw-qa` use it. |
| The pass | `apps/client/tests/integration/qa-pass.test.mts`: world reset, job, `lw qa session run`, report update and check, the negative checks of spec 3.3, `lw qa states run`, issue resolve. |
| Production refusals | `apps/api/tests/integration/qa.test.mts`: boot with `qa.routes` in production, and `lw qa check --build` on the production client builds. |

### Run some rows and see them

`pnpm lw-qa` in the repository root runs rows of a plan on a devbox host and brings the evidence
back to this machine:

```bash
pnpm lw-qa --only profile.member                            # rows of the plan above
pnpm lw-qa --plan playground/.lw/qa/my-change.shots.json    # a plan of your own
pnpm lw-qa --check <slug>                                   # compare the files with the ledger again
```

The report, the ledger and the evidence go to `playground/.lw/qa/<slug>/`, in place of the earlier
run of that slug. The slug is the file name of the plan without `.shots.json`, in lower case with
hyphens. A name with no date gets the date of today in front, as in `2026-01-31-my-change`. `--legs`
takes leg names. The host builds the client first, so the `desktop` and `mobile-web` legs open the
built pages with their scripts and styles. The `miniapp` leg opens the reader page of
`tests/support/mini-dev/` at every route. The command compares each file with its hash in the ledger. The report holds the
rows of the run, and its first section names the rows that you left out.

A run replaces `<slug>.md`, `<slug>.shots.json` and `assets/<slug>/` in that folder. Every other file
there stays. A plan that you run from that folder also stays, with all of its rows. After a run with
`--only` or `--legs`, that plan then holds more rows than the report beside it.

| Exit code | Meaning |
|---|---|
| 0 | Each row passed on each of its legs, and each file matches the ledger. |
| 1 | A row failed or did not run, a file differs from the ledger, or the evidence is over 50 MB. |
| 2 | A flag, a row id, a leg name or the plan is wrong. No row ran, and one line names the mistake. |
| 3 | devbox did not run the rows. |

The `lw-verify` skill of the framework repository uses this command to check a change.

The pass needs Chromium (`pnpm exec playwright install chromium`, run by the gate install step)
and `ffmpeg` with `ffprobe` on the path. It launches the newest headless shell in the Playwright
cache by path. The client dev servers load `vite.node-builtins.ts`: the client index reaches
server code, and the stubs keep its `node:` imports from stopping the page.
