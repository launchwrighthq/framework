# qa

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `qa` module runs QA passes with evidence. A pass opens each state of a change on one or more
legs, records screenshots, videos and traces through one runner, and writes a report that
`lw qa report check` can verify.

The QA engine is the public library `launchwrighthq/qa`, npm name `@launchwrighthq/qa`. This
module is its adapter and publishes as `@launchwrighthq/qa-adapter` (`package` in `module.toml`).
The adapter depends on the library under the alias `@launchwrighthq/qa-engine`
(`npm:@launchwrighthq/qa@^<version>`, the npm package). A framework app imports
`@launchwrighthq/qa-adapter` and never the library itself. The adapter adds only the framework parts:

| Part | File |
|---|---|
| `qaProvider`: binds `QA_TARGETS` of the library and the QA shift clock in a framework app. | `ts/src/provider.mts` |
| `qaDeviceProvider`, `qaIntakeProvider`: the same for the device targets and the intake config. | `ts/src/device/provider.mts`, `ts/src/intake/provider.mts` |
| The `/__qa/session`, `/__qa/persona/:id` and `/__qa/clock` routes on the `auth`, `db` and `http` modules. | `ts/src/routes.mts`, `ts/src/http/` |
| `lw qa`: the `lw qa` command of the library, with the device and intake extensions. | `ts/src/commands/qa.command.mts` |

Every other export re-exports the library: `@launchwrighthq/qa-adapter`, `/world`, `/states`, `/sink`,
`/render`, `/testing`, `/device` and `/intake`. The library vendors its own copy of the kernel, so
its tokens and its `LaunchwrightError` are not the ones of `@launchwrighthq/kernel`. A framework app
uses the providers of this module, never the ones of the library.

It requires `kernel`, `testing`, `db` and `tunnel`. It uses `client` (the persona launch and
`/__states`), `auth`, `http`, `queue`, `storage` and `dev` when the project has them.

| Submodule | Default | Holds |
|---|---|---|
| `world` | on | Personas and facts, the QA database, `lw qa world`, `lw qa fixture`, `lw qa worktree`, `lw qa job`. |
| `states` | on | The state scan, the solver, the delivery map, `lw qa states`, `lw qa paths`. |
| `sink` | off | `lw qa sink`. |
| `render` | off | The spec renderer and its page template. |
| `device` | off | The rigs, the devices, the device targets and `qaDeviceProvider`. |
| `intake` | off | The `qa.intake` drivers and `qaIntakeProvider`. |

`lw qa device` and `lw qa intake` run with this module alone. Another module can extend `lw qa`: an
extension module is named `qa-<x>` and exports `qaExtension` from its package root. `lw qa` loads
each one that the project config enables.

## Commands

| Command | Does |
|---|---|
| `lw qa changes [--since <date\|sha> \| --last] [--json]` | Groups the commits of a range by workspace area and lists the signals of a visible change. |
| `lw qa session resolve <spec.md>` | What a spec promised and what was built, as JSON. |
| `lw qa session resolve --issue <id>...` | One row seed per intake issue. |
| `lw qa session check <plan.shots.json>` | Validates a plan and prints every problem. |
| `lw qa session run <plan.shots.json> [--legs a,b] [--only <id>] [--base [<surface>=]<url>] [--allow-all] [--allow <item-id>]...` | Runs every row on every leg, records the evidence, and writes the ledger and `results.jsonl`. It first prints the run contract and exits 2 on an empty credential or an item with no grant. |
| `lw qa consent show\|reset [<hash>]`, `lw qa consent grant <item-id> [<hash>]` | Reads, removes or grants the local consent records of the run contract under `.lw/qa/consent`. |
| `lw qa sweep plan --world <f> --delivery <f> [--out <f>]` | Plans one row per world state and address. |
| `lw qa report check\|update\|render <report.md>` | Checks a report, writes its generated parts, or renders it to HTML. |
| `lw qa publish <slug>` | Copies the report, the ledger and the evidence to the `qa.publish.storage` disk. |
| `lw qa gc --keep <n>` | Deletes the evidence of all but the `n` newest reports. |
| `lw qa check [--build]` | The testability gate (below). Exits 1 on a finding. |
| `lw qa world reset\|status\|api\|list [--json]` | Seeds, checks, serves or lists the QA world. |
| `lw qa fixture arm <fact> [--persona <p>]`, `disarm` | Arms a fact on the QA database, and undoes it. |
| `lw qa worktree [--keep-db] [--cleanup] [--set-menu]` | Runs a worktree as the dev stack on a copy of the dev database. |
| `lw qa job [list]`, `lw qa job run <name>` | Lists the registered jobs, or runs one on the QA app. |
| `lw qa states scan\|plan\|run\|report` | The state union inventory, and mounted and intercepted capture. |
| `lw qa paths plan\|crawl\|record\|report` | Crawls the taps that reach each route, and records them live. |
| `lw qa device <verb> [--device <name>]` | Drives a rig device (see `lw-qa-device`). |
| `lw qa telegram [--port <p>]` | The fake Bot API and the `/__tg` chat page (below). |
| `lw qa intake github <url>`, `telegram --chat <id>`, `list` | Reads issues into local records (see `lw-qa-intake`). |
| `lw qa sink [--tunnel <driver>] [--fault <rule>]...` | A recording HTTP sink with fault rules behind a tunnel. |
| `lw qa ssr [app] [--url <origin>] [--widths 390,1440] [--mini] [--persona <id>] [--out <dir>]` | The parity check of server-rendered pages (below). Exits 1 on a failed URL. |

### `lw qa check`

`lw qa check` prints each finding as `<rule> <file>:<line> <message>` and exits 1 on any.
`lw verify` of the `ci` module runs it after the steps of `ci.gate` when the `qa` module is
installed. A `ci.gate` step named `lw qa check` replaces the added step.

| Rule | Fails |
|---|---|
| `C1` | A state union that is neither an input nor an output, and an `@qa-states ignore` tag without a reason. |
| `C3` | A line in `qa.clientRoots` that reads `?qa=`, calls `get('qa')`, `has('qa')` or `getAll('qa')`, names `QA_PERSONA_PARAM`, reads a QA env flag (`import.meta.env.*QA*`, `process.env.*QA*`), a QA global (`window.__*qa*`) or a QA flag name (`isQa`, `qaMode`, `QA_MODE`, `__QA__`). A comment line passes. A file that holds `lw-qa-dev-only` is dev-only code and passes. |
| `C4` | A union that no route of `qa.routeTables` delivers and no harness can mount. |
| `S1` | Raw SQL in a `.world.mts`, and a `.feature.mts` with a client route (it names `web_app`, `webApp` or `miniApp`) and no `.world.mts` beside it. |
| `S3` | A file in `qa.buildDirs` that holds `lw-qa-dev-only`. A missing folder is a finding only with `--build`. |
| `wait` | `waitForTimeout` in a `.world.mts`, a `.shots.json`, or a code or JSON file under a `qa/` folder. The report assets and the render output are not read. |

### `lw qa ssr`

`lw qa ssr [app]` checks that each server-rendered page looks the same before and after
hydration. It needs the bundle of `lw build <app>` in `dist/<app>/server/entry-server.mjs`, else it
exits 2. It boots the QA app of `qa.app` on the QA world, serves it on `127.0.0.1`, and stops it at
the end. `--url` visits a running server instead, and the QA app boots for its route table only.

A web run signs a QA persona in through `POST /__qa/session` when `--persona` is given, or with
the first persona of the world files when the config sets `qa.sessionRoute`. Each browser
context then starts with the session cookie, so a page behind sign-in renders for that persona.
With `qa.routes` off, the run goes on signed out and prints one line that says so.

The check visits each page route of the app. A route with parameters takes the URLs of the
`examples` export of its page. A route with parameters and no examples is `skipped`. A page that
renders in the browser only (`ssr: false` on the page, the group or the app) is `client-rendered`.

For each URL, at 390 px and 1440 px (`--widths`), Chromium takes screenshot A with scripts off,
and screenshot B with scripts on once the network is quiet for 500 ms. A URL passes when:

- 0.1 % of the pixels differ at most. The boxes of `[data-lw-volatile]` and `[data-lw-client-only]`
  elements are masked.
- Hydration removed 0 nodes from `#app`. A removal inside a `[data-lw-client-only]` box is its
  mount and does not count.
- The console holds no error.
- No `[data-lw-client-only]` box changed its size.

The report notes a page whose client entry sets no `lw:hydrated` performance mark. `--mini` runs
the Mini App under its mount. It launches each URL as a QA persona (`--persona`, else the first
of the world files), signed with the QA token of the first bot of `telegram.bots`. Screenshot A
blocks the scripts of the app origin only, and the run holds `qa.miniappSessionRoute` until B is
taken. It then releases the exchange, and a box outside `[data-lw-session-gate]` that moves fails
the URL. The report goes to `--out`, default `.lw/qa/ssr/<run id>/`: `report.json`, `report.txt`
and the two screenshots of each URL and width. It needs `@playwright/test` and `sharp`.

### `lw qa telegram`

`lw qa telegram [--port <p>]` starts the fake Telegram server of the library (`./telegram-fake`,
which `@launchwrighthq/telegram/testing` re-exports) on `127.0.0.1`, on the port of `qa.telegramUrl` (default 9102). It serves the bots of
`telegram.bots` with the fake tokens of the QA API, and one chat per persona of the world files,
with the persona's `qaTelegramId` and a first name from its id. When a bot uses the webhook
transport (the default), the server posts each update to
`http://127.0.0.1:<qa.apiPort><telegram.webhook.path>/{botId}` with the secret header of
`telegram.webhook.secret`. Otherwise the bots read `getUpdates`. It prints the URL and the
`/__tg` page, and runs until Ctrl-C. It refuses the production environment
(`qa.telegram.production`), a project with no bot (`qa.telegram.no-bot`), and a webhook bot
without `telegram.webhook.secret` (`qa.telegram.webhook`).

## Config keys

Section `qa`.

| Key | Default | Meaning |
|---|---|---|
| `reportDir` | `docs/qa` | Reports, `assets/<slug>/`, `dist/`. |
| `database` | `<dev.project>_qa` | The QA database. The stack refuses any other name and a host that is not loopback. |
| `apiPort` | `9101` | The port of `lw qa world api`. |
| `app` | `apps/api/src/main.mts` | The project module that exports `qaApp = { create(sections, env), serve(app) }`. |
| `telegramUrl` | `http://127.0.0.1:9102` | The fake Bot API that the QA app calls (`telegram.apiUrl`). |
| `seed` | none | The project's base seed command, run before the persona and fact seeds. |
| `sessionRoute` | `/auth/session` | The route that answers the user of a session cookie, for the web persona check. |
| `miniappSessionRoute` | `/auth/telegram/initdata` | The route that signs Mini App `initData` in, for the Mini App persona check. |
| `clientRoots` | `["apps/client/src"]` | The roots of the state scan and of rule C3. |
| `buildDirs` | `["apps/client/dist"]` | The production client builds that rule S3 scans. |
| `baseUrls.<surface>` | none | The origin of `web`, `miniapp` or `bot`. `--base` overrides one. |
| `routeTables` | `["apps/api/src/routes.mts"]` | The route table files of the delivery scan. An entry is a path (the `web` surface) or `{ file, surface }`. |
| `extensions` | `[]` | Project extension modules that `lw qa` loads after the built-in ones: a path under the project root, such as `./qa/extensions/hello.mts`, or a package name. |
| `typeRoots` | `[]` | Folders that only declare types, for the parameter shapes of the scan. |
| `routeWrappers.<name>` | `{}` | The prefix that a route table wrapper function adds, for example `localized = "/:lang?"`. Only for a wrapper whose body the scan cannot read, such as one from a package. |
| `states.delivery` | none | The tracked JSON file of `lw qa states run` that maps a union name to its delivery descriptor. Without it, the run reads `.lw/qa/delivery.json` when it exists. |
| `states.mounts` | none | The tracked JSON file that maps a union name to its mount hints. Without it, the run reads `.lw/qa/mounts.json` when it exists. |
| `paths.dismiss` | `[]` | What clears a dialog or sheet over a page before the crawl reads it, tried in order: a CSS selector, `{ role, name }` or `{ key }`. |
| `paths.overlayWaitMs` | `0` | How long the crawl waits after each settle for an overlay or a dismiss control to show. 20000 at most. |
| `paths.fixture.persona` | none | The persona that `lw qa paths crawl` and `lw qa paths record` sign in as. |
| `paths.shell` | none | A CSS selector of the app shell. The crawl never treats a matching element or its ancestors as an overlay. |
| `legs.<name>` | six legs (below) | A leg definition, or `false` to remove a default leg. |
| `routes` | `false` | Mounts `/__qa/*`. Boot fails with `qa.routes.production` in production. |
| `evidence.blankStdDev` | `2` | A PNG with a lower luminance standard deviation (0 to 255) is `blank`. |
| `evidence.videoCapS` | `170` | A longer video is `over-budget`. |
| `evidence.blackRatio` | `0.95` | A video that `ffmpeg blackdetect` finds black for more of its length is `blank-video`. |
| `evidence.attempts` | `3` | The attempts of a device row. |
| `score.weights.findings` | `0.35` | The weight of the findings dimension of the 0-100 score: each `CONFIRMED` finding of section 4 deducts by its severity tag. |
| `score.weights.console` | `0.1` | The weight of the console error dimension. |
| `score.weights.coverage` | `0.15` | The weight of the row and leg coverage dimension. |
| `score.weights.evidence` | `0.1` | The weight of the evidence dimension: the share of evidence that passed its checks. |
| `score.weights.accessibility` | `0.15` | The weight of the accessibility dimension. |
| `score.weights.performance` | `0.15` | The weight of the performance dimension. |
| `score.gaugeColor` | `#7c3aed` | The ring colour of the score gauge: a hex, functional or named CSS colour. |
| `device` | `{}` | The rigs and devices of the device targets (`lw-qa-device`). |
| `intake` | `{}` | The drivers of the issue intake (`lw-qa-intake`). |
| `publish.storage` | none | The `storage` disk of `lw qa publish`. |
| `sessionCheckTimeoutMs` | `10000` | The longest wait of `POST /__qa/session` for the session route. Over it, the route answers 502 `qa.session.check`. Key of the adapter. |

`ts/src/config.mts` extends the schema of the library with the adapter key `sessionCheckTimeoutMs`,
so a key of a new library tag reaches `lw qa` with the pin. The library README describes the state run, the crawl
and the overlay dismiss in detail. The path keys of `states` take `{app:<name>}` as the other path keys do.

## Legs

A leg says where a row runs. A row lists legs by name.

| Leg | Surface | Target | Device or viewport |
|---|---|---|---|
| `desktop` | web | `playwright` (Chromium) | 1440x900, dpr 1, pinned desktop user agent |
| `mobile-web` | web | `playwright` | Pixel 7, pinned desktop user agent |
| `miniapp` | miniapp | `playwright` | Pixel 7, fake Telegram launch |
| `telegram-fake` | bot | `playwright` | 1280x800, the `/__tg` chat page |
| `telegram-android` | miniapp in real Telegram | `android-adb` (or `android-emulator`) | the device the leg names |
| `safari-ios` | web | `ios-webkit` (or `browserstack`) | the device the leg names |

A leg whose target is not configured is `n/a` with the reason "no target". It is never dropped.

## Targets

Driver kind `qa.target`, spec version 1. Guide: [docs/site/reference/drivers/qa-target.md](../../docs/site/reference/drivers/qa-target.md).

| Driver | Reaches | Input | Screenshot | Video |
|---|---|---|---|---|
| `playwright` | Chromium, WebKit or Firefox on this machine | yes | yes | `.webm` |
| `android-adb` | an adb serial on USB, here or on a rig | `uiautomator`, `input`, raw CDP | `screencap`, CDP | `screenrecord` or `scrcpy --record` |
| `android-emulator` | an AVD on a rig | as `android-adb` | as `android-adb` | as `android-adb` |
| `ios-webkit` | a real iPhone through `ios_webkit_debug_proxy` | navigation only | WebView only | no |
| `ios-simulator` | `xcrun simctl` on a rig | `openurl` only | full screen | `simctl io recordVideo` |
| `browserstack` | BrowserStack Automate over W3C WebDriver | yes | yes | session video |
| `fake` | memory | yes | a fixed PNG | a fixed clip |

The `android-*`, `ios-*` and `browserstack` drivers are the device targets of the library. A row that needs a
capability that the target lacks is `n/a` with the capability name.

## Evidence

| Evidence | When | File |
|---|---|---|
| Screenshot after settle | every row, every leg | `<leg>-<id>.png` |
| Screenshot after each act step | every row with `act` | `<leg>-<id>.<n>.png` |
| Video | every row with `act`, every device row, every row with `video: true` | `<leg>-<id>.webm` or `.mp4` |
| Trace | every browser row | `<leg>-<id>.trace.zip` |
| Console and network log | every browser row | `<leg>-<id>.log.jsonl` |
| Accessibility dump | every Android row | `<leg>-<id>.ui.xml` |

The runner fails a row as `blank`, `not-booted`, `route-drift`, `blank-video`, `over-budget` or
`page-error`. A device row has up to `evidence.attempts` attempts. Only the runner writes the
ledger, `assets/<slug>/evidence.lock.json`: `path`, `sha256`, `bytes`, `capturedAt`, `commit`,
`dirty`, `leg`, `target`, `device`, `provenance`, `row` and `attempt` per file.

## Report files

| File | Holds |
|---|---|
| `<reportDir>/YYYY-MM-DD-<slug>.md` | The report: header lines `Date`, `Status`, `Range` or `Spec` or `Issues`, `Legs`, `Coverage`, and six sections. |
| `<reportDir>/<slug>.shots.json` | The plan: one manifest of rows. |
| `<reportDir>/assets/<slug>/` | The evidence, `evidence.lock.json` and `results.jsonl`. |
| `<reportDir>/dist/<slug>.html` | The render of `lw qa report render`. |
| `.lw/qa/states.json` | The union inventory of `lw qa states scan`. |
| `.lw/qa/intake/<id>/` | Intake records. |
| `.lw/qa/sink/<run>.jsonl` | The requests of `lw qa sink`. |

Section 3 is generated between `<!-- qa:evidence:start -->` and `<!-- qa:evidence:end -->` by
`lw qa report update`. `Status` is computed: `planned`, `passed`, `failed` or `partial`.
`lw qa report check` exits 1 on missing, blank, unembedded or edited evidence, an embed outside
`assets/<slug>/`, a missing header line or section, and a wrong `Status`. Reports and assets stay
out of git (stub `docs/qa/.gitignore`).

An issue pass has the header line `Issues: <id>, <id>`. After a row runs, section 4 holds one
line `- issue <id>: REPRODUCED` or `- issue <id>: NOT REPRODUCED` per id. The check refuses a
missing, malformed or repeated line (`issue-statement`), a line for an id that the header does not
list (`issue-unknown`), and a line with no ledger file of a row whose `source` holds
`issue:<id>` (`issue-evidence`).

Section 4 links the reporter's media at its intake path, relative from the report file:
`[reporter screenshot](../../.lw/qa/intake/<id>/assets/<file>)`. The check accepts the link only
in section 4, for an id of the `Issues:` line, to a file that `issue.json` lists and that exists
(`intake-link` otherwise). `lw qa report update` keeps section 4. `lw qa report render` writes the
link on the page. `lw qa publish` copies no intake file. It replaces each media link in the
published report and page with `reporter media of issue <id> stays local`, and refuses
(`qa.publish.intake`) a published text that still names `.lw/qa/intake/`.

## Harness

`lw harness sync` installs the skills `lw-qa-pass`, `lw-qa-worktree`, `lw-qa-device`,
`lw-qa-intake` and `lw-qa-world`, and the rule `qa-testability` (`.claude/rules/lw/qa-testability.md`).
Product facts go in `<harness.adapterDir>/qa-pass/` and `<harness.adapterDir>/qa-device/`.

`harness.toml` and `harness/` are a copy of the ones that the library ships, because `lw harness
sync` reads a module's own folder. The copy imports `@launchwrighthq/qa-adapter` where the library
imports `@launchwrighthq/qa`. The guard `ts/tests/guards/harness.test.mts` fails when the copy
differs from the pinned library in any other way. After a move of the pin, copy both from the
library and rewrite those imports.

## Moving the library pin

1. Change the version of `@launchwrighthq/qa-engine` in `ts/package.json`, in
   `modules/client/ts/package.json` (the states host) and in `modules/telegram/ts/package.json`
   (the fake Bot API), then run `pnpm install`. `tools/repo/check-deps.mjs` fails on two ranges.
   Pin the npm package, never a git tag: pnpm 11 refuses a git dependency of a dependency, so a
   project that installs the framework packages would need `blockExoticSubdeps: false`.
2. Copy `harness.toml` and `harness/` from the library, rewrite its `@launchwrighthq/qa` imports
   to `@launchwrighthq/qa-adapter`, then run `pnpm harness sync` and
   `lw harness sync` in `playground/`.
3. Run the gate. The playground QA pass runs the library end to end.

## Links

- Reference: [qa](../../docs/site/reference/modules/qa.md).
- Guide: [QA Runs](../../docs/site/testing/qa-runs.md).
