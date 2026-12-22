# Launchwright: working on the framework

This repo is `launchwrighthq/framework`: one TypeScript and Python framework for AI products.
The guide is `docs/site/`, and each module documents itself in `modules/<name>/README.md`. Read
the README and the guide page of a module before you change it.

The specs, the implementation plans and the research notes live in a private notes repository,
checked out at `private/` (`private/specs/`, `private/plans/`, `private/research/`). This
repository ignores that folder, and a public clone has none. In a worktree, `private` links to the
copy of the main checkout. Commit a spec in that repository with `git -C private`, never here.

The agent harness package (skills, hooks, rules, git hooks and the `ah` engine) lives in its own
repository, `launchwrighthq/agent-harness` (https://github.com/launchwrighthq/agent-harness). The framework pins one release tag as the
dev dependency `agent-harness` of `modules/harness/ts` and `modules/env/ts`. The `harness` module
writes `.agents/harness.toml` from the Launchwright config and runs the installer of the pinned
package.

## Rules

- **Framework code only.** No product code, product rules or product words.
- **Module anatomy.** Every module follows the module layout of
  `docs/site/architecture/modules-manifests.md` exactly. `lw module check` fails on a file outside
  it.
- **Drivers.** Every driver kind has `drivers/<kind>/contract.mts` (or `contract.py`), a `fake`
  driver and a contract suite. Every driver runs the suite.
- **No environment reads in modules.** Config arrives through the kernel config section.
- **Executors.** A service method that writes takes `{ tx }` (TS) or `conn=` (Python). A Python
  file that connects takes an injected `connect`. `tools/tests/guards/repo/direct-connect.test.mts`
  checks the connects.
- **Errors.** No empty `catch`, no bare `except`. Wrap with `LaunchwrightError` and a cause.
- **Secrets.** Compare signatures and tokens with `safeEqual` / `safe_equal`. Never log a value.
- **Provider tests.** Real-provider drivers use recorded HTTP fixtures, never live calls.
- **Names.** Packages are `@launchwrighthq/<module>`. Python distributions are
  `launchwright-<module>`, imported as `launchwright.<module>`.
- **Prose.** Docs and comments use Simplified Technical English. No em dashes.
- **Docs.** After a change to a module, the CLI or a contract, run `/lw-docs` before you land.

## Gates

`node_modules/.bin/devbox verify` is the land gate: `lw-land` runs it before it lands (the
`gateCommand` of `tools/repo/framework-config.mts`). It runs the steps of `.devbox/steps` on a
devbox host: one Vitest step and one pytest step per module, each in its own folder, one
`typecheck:`, `lint:` and `consumer-types:` step per package, and the other checks through
`tools/repo/gate.sh --only <step>`. devbox carries a step whose inputs did not
change, and gives a test step only the test files that read a changed file. `devbox verify --plan`
prints that plan and runs nothing. `devbox result` prints the newest record, and
`devbox result --log <step>` the log of a failed step.

A devbox host is busy only when `node_modules/.bin/devbox status` shows `queued` above 0 on it. A gate that
waits a few seconds for its grant, or runs long, is not a busy devbox: report the gate's phase
and time from that view, and never tell the operator the devbox is busy without that number.

devbox gives each step `DEVBOX_WORKERS`, its share of the token grant. `gate.sh` caps each tool
of a step by it: `pnpm -r --workspace-concurrency`, `GOMAXPROCS` for esbuild and
`RAYON_NUM_THREADS` for ruff.

The `playground` step is a runner step: `runner=vitest narrow=failed dir=playground/`. devbox picks
its Vitest files by what they read, and appends `--maxWorkers=<n>`, its ledger reporter and the files
after the `--` that ends the line. `gate.sh` gives `<n>` to `lw test` as `LW_TEST_WORKERS` and passes
the files on as they are. It leaves out only a file that `lw test --all --list` does not plan, and
prints its name. It passes the ledger reporter as `LW_TEST_VITEST_REPORTER`, which the `lwVitest`
preset loads. A rerun of one failed file runs that file alone. `workers=4` holds the step until 4
workers fit. A playground test that starts the built CLI calls `builtLw()` or `lw()` of
`playground/tests/support/playground.mts`, which puts the CLI sources in the read trace of the test.
The steps `playground-check` (`lw check` and the test types) and `playground-python` (pytest) hold
the rest of the playground checks.

`.devbox/reach.json` is the reach budget: for each hub file, the number of test files that a change
to it reruns. `devbox verify` compares the budget with its own reading when the file exists, and
reports the step `reach-budget`. The step fails when a hub reaches more test files than the budget.

```bash
node_modules/.bin/devbox reach --hubs --check     # compare the budget with the newest reading
node_modules/.bin/devbox reach --hubs --save      # accept the newest reading as the budget
```

Make the import narrower first. Save a wider reading only when a person accepts it, and commit the
file. CI has no reading, so it skips the check. `lw test targets sync` never writes the file.

CI runs the same steps: `.github/workflows/gate.yml` calls the shared workflow of the devbox
client, which makes one job per entry of `devbox ci matrix`, caches the outputs of `DEVBOX_SETUP`,
and runs `devbox verify --local --step <step> --shard <i>/<n>` in each job with the services in
Docker.

`tools/repo/gate.sh` runs the full gate on one machine without devbox, and holds the bodies of the
checks that `.devbox/steps` calls. It exits 0 only when every step passes. `--only <steps>` and
`--skip <steps>` pick steps, and `--help` lists them.

A red `pnpm lw-test`, `lw verify` and `tools/repo/gate.sh` print one last stdout line,
`verify: failures {"<step>": {"code": N, "attributable": bool, "failedFiles": [...]}}`, which the
land command of agent-harness reads.

`pnpm lw-test targets sync` writes `.devbox/steps` down to the line `# devbox:custom`. Run it after
you add a package, a test folder, a workspace dependency or a fixture that a package ships: the
`targets` step fails until you do. The lines come from three places:

| Lines | Source |
|---|---|
| `ts:<package>`, `py:<package>` | the test folders and `[testing] services` of each `module.toml` |
| `typecheck:<package>`, `lint:<package>`, `consumer-types:<package>` | `tools/repo/package-checks.mts` |
| `memory=`, `after=` and the command before a test run | `testing.targets.devbox.steps` in `tools/repo/framework-config.mts` |

The steps that read the whole repository stay below the marker, by hand. Each step of `gate.sh` has
its steps in `.devbox/steps`, and `tools/tests/guards/repo/devbox-steps.test.mts` checks the list:

| Step of `gate.sh` | Steps of `.devbox/steps` |
|---|---|
| `typecheck` | `typecheck:<package>` for each project reference of the root, and `typecheck:playground-<app>` |
| `lint` | `lint:<package>` for each module, `cli`, `tools` and each theme (ESLint), `lint:playground` (ESLint), `lint:python` and `lint:imports` |
| `consumer-types` | `consumer-types:<package>` for each module and theme |
| `test` and `contracts` | `ts:<package>` and `py:<package>` |
| `cli`, `module-check` and `harness` | `cli` |
| `playground` | `playground` (Vitest), `playground-check` and `playground-python` |
| `deps`, `ruff`, `mypy`, `docs`, `targets` and `examples` | the step of that name |

A `typecheck:` step runs `tools/repo/typecheck.mts <folder>`. It builds the declarations of the
references first, each project under its own `flock`, so steps that run at once never write one
output twice. Its inputs are the package, and of each reference the files outside `tests/`: an edit
reruns the package and its dependents, and a test edit reruns the package alone. The step fails when
tsc read a repository file that its inputs leave out.

A new public export of a shared module or a surface needs an entry in
`contracts/operations/<module>.json` (`tools/tests/guards/repo/operations.test.mts`). A provider
driver calls HTTP through `providerRequest` or `provider_request` only
(`tools/tests/guards/repo/provider-http.test.mts`).

```bash
node_modules/.bin/devbox verify                   # the land gate, on a devbox host
node_modules/.bin/devbox verify --plan            # what it would run, and why
tools/repo/gate.sh                                # the full gate on this machine
tools/repo/gate.sh --only typecheck,lint          # some steps
pnpm lw-test                                      # devbox verify through lw test
pnpm lw-test <paths | modules>                    # the same gate, only the steps or files named
pnpm lw-test --failed                             # the failed files and steps of the last gate
pnpm lw-test --local                              # devbox verify --local, on this machine
node_modules/.bin/devbox run -- <command>         # one command on devbox, never on this machine
```

Run tests, typecheck and every other check on devbox, not on a workstation. Parallel agent runs
overload a workstation. `pnpm lw-test` runs `devbox verify` (`targets.default` and `targets.full` are
`devbox-ssh`), and devbox selects the tests. Run the other checks through `devbox run`:

```bash
node_modules/.bin/devbox run -- pnpm typecheck
node_modules/.bin/devbox run -- pnpm lw-docs stale
```

Pass `--local` or `--direct` only when devbox is down and the user approves.

`pnpm lw-test` is `lw test` of the framework (`tools/repo/test.mts`). With `--direct`, it plans the
tests, runs Vitest and then pytest itself, and writes a run record. `gate.sh` and CI use that form: a
gate step never starts a second devbox gate. When the plan has the `integration` tier, it starts the test services (Postgres, Redis, RabbitMQ) through the `dev` module. Never run `vitest`
or `pytest` yourself: the `test-runner-guard` hook refuses them.

In a project, `lw verify` runs the steps of `ci.gate` and then `lw test`. The framework has no
`launchwright.config.ts`, so `lw verify` does not run here. `tools/repo/gate.sh` does its work.

The steps of `tools/repo/gate.sh`, in order:

| Step | Command | Fails when |
|---|---|---|
| `install` | `CI=true pnpm install --frozen-lockfile`, `uv sync --all-packages --frozen`, `pnpm --filter @launchwrighthq/qa-adapter exec playwright install chromium` | A lockfile is stale. |
| `deps` | `node tools/repo/check-deps.mjs`, `node tools/repo/check-imports.mjs`, then `node --import tsx tools/repo/check-version.mts` | Two workspace packages declare two ranges of one dependency, the workspace has a cycle, a file imports a package that its package does not list, a shipped file imports a dependency whose `@types` package is a dev dependency only, `cli/package.json`, `modules/ui/ts/package.json`, `modules/observe/ts/package.json` or the observe Python version module `modules/observe/py/src/launchwright/observe/services/package.py` holds a version other than the root `VERSION`, or another framework `package.json` or a `pyproject.toml` holds a version other than `0.0.0`. |
| `cli` | `tools/repo/cli-dist.sh`: builds `cli/dist`, or reuses it when it matches the CLI sources | The CLI does not build. |
| `typecheck` | `tsc -b` at the root (the project references of each package), then `typecheck` of each playground app | A package has a type error. |
| `test` | `node --import tsx tools/repo/test.mts --all --direct` | A TS or Python test fails. |
| `contracts` | Vitest on `modules/<m>/ts/tests/contract` of each module (the TS suites; the `test` step and the CI job `contracts-py` run the Python suites) | A driver fails its contract suite, or no module has a suite. The output names the module. |
| `ruff` | `uv run --no-sync ruff check modules playground/apps/ai playground/tests` | A Python file breaks a ruff rule. |
| `mypy` | `tools/repo/mypy-all.sh` (each module package), then `mypy --strict` on the playground AI app | A Python file has a type error. |
| `lint` | `tools/repo/lint.sh` (ESLint), ESLint on `playground/apps` and `playground/tests`, then `uv run --no-sync python -m launchwright.testing.services.lint --root <repo> --all`, then `node --import tsx tools/repo/import-contracts.mts` (import-linter) | A TS file breaks a lint rule, a Python test or module source file breaks a rule of the Python check of `lw test lint`, or a Python module imports a module outside its `requires`. |
| `docs` | `pnpm lw-docs gen --check`, `pnpm lw-docs build`, `ah lint` on the guide pages, `pnpm lw-docs stale` | A reference page or the README module table differs from the generator, a link is dead, or a guide page breaks the prose rules. |
| `module-check` | `node cli/dist/main.mjs module check` | A module file sits outside the module layout, or a test sits outside its tier folder. |
| `harness` | `node --import tsx tools/repo/harness.mts check`, then `lw harness check` in `playground/` | `.agents/harness.toml` differs from what sync writes, or an installed harness file differs from its lockfile hash (`ah check`). |
| `targets` | `tools/repo/test.mts targets sync --check` | `.devbox/config.env` or `.devbox/steps` differs from what `lw test targets sync` writes, or the devbox client is not the pin (see below). |
| `consumer-types` | `node tools/repo/consumer-types.mjs`: packs each module and theme, installs each package alone in a copy of `tools/fixtures/consumer-types/` and runs `tsc` on a file that imports its root export | The source of a root export has a type error under the `@types/node` range of the fixture, with `exactOptionalPropertyTypes` on, or without an optional peer. |
| `examples` | `node --import tsx examples/check.mts` in `playground/`: `lw example record --check` of the admin and client examples at the same time, on the showcase seed. Then `tools/repo/cli-dist.sh`, and `lw test --tier e2e --direct` in `playground/` on `tests/e2e/example-parity.e2e.mts`, `tests/e2e/examples.e2e.mts` and `tests/e2e/media-template.e2e.mts` | A recorded fixture of an example differs from a fresh recording, a route of an example answers no recording, or a page, an action or a read of a built example fails its e2e test. |
| `playground` | `lw check`, `tsc` on `playground/tests`, then `lw test --all --direct` in `playground/` on the `lwVitest` preset. With runner words after `--`, only the named Vitest files run, or every planned Vitest file when the words name none | Chromium, `ffmpeg` or `ffprobe` is missing, or a project file, a synthetic check or a playground test fails. |

The `test` step leaves `playground/` out (`testing.exclude` in `tools/repo/framework-config.mts`).
The playground is a project of its own, and the `playground` step runs its tests.

The root `tsconfig.json` references every package. Each package tsconfig sets `references` to the
workspace packages that its `package.json` lists, and `tsconfig.base.json` sets `composite` with
declarations in `<package>/node_modules/.tsbuild`. `tsc -b` checks each package once and reads the
declarations of its references. A new workspace dependency gets its line in `references`:
`tools/tests/guards/repo/ts-references.test.mts` fails without it. A provider driver with a heavy
SDK exports from a subpath, and `tools/tests/guards/repo/driver-subpaths.test.mts` fails when the
`.` export of a module loads an AWS or Anthropic SDK file.

`check-deps.mjs` keeps one range per dependency, so `instanceof` works across modules. Align on
the newer range. The root `node_modules` holds no hoisted package, so each package lists every
dependency that its tests import. The playground and `tools/` are workspace packages too. The
root `package.json` lists the root tooling only. The tests of `kernel`, `env` and `dev`
take `fakeClock`, `tmpDir` and `sweep` from `@launchwrighthq/kernel/testing`, because `testing` has
them as peers.
`lint.sh <module ...>` lints some modules and skips a Python-only one. It also takes the folders `cli`,
`tools`, `themes/<name>` and `modules/<name>/ts`. `node tools/repo/consumer-types.mjs --package <name>`
packs and checks one package.

The structure guards of `tools/tests/guards/repo/` each keep an allow list under `tools/fixtures/`
that only shrinks. `function-length` fails a function over 100 lines. `class-size` fails a service
class over 300 lines and a chain of more than 2 abstract classes. `error-types` fails a plain
`throw new Error` in server code and a `gpu` code without `gpu.`. `py-duplicates` fails 8 body
lines that two Python files share. `shared-helpers` fails a second definition of a shared helper.
The lint rule `lw/no-boolean-switch` fails a boolean parameter of an exported method beyond
`tools/fixtures/boolean-switches/allowed.txt`.

The devbox client is the root devDependency
`"@launchwrighthq/devbox-client": "github:launchwrighthq/devbox-client#v<version>"`.
`pnpm install` puts the command at `node_modules/.bin/devbox`. A worktree without it uses the main
checkout's copy. `tools/repo/framework-config.mts` reads
`testing.targets.devbox.version` from that line, so the pin is in one place. To move the pin,
change the tag in `package.json`, run `pnpm install`, then `pnpm lw-test targets sync --check`.
Run `node_modules/.bin/devbox doctor` first when a devbox run fails.

`playground/` is a project made with `lw new` that enables every module with fake or local
drivers. Its tests are the synthetic checks of the framework that run locally. A module change that breaks another module, a driver contract or a project file shows there.

The root `VERSION` holds the framework version, and only `pnpm lw-release` moves it. The release
also writes the copies that `tools/repo/check-version.mts` names: three npm manifests and the
observe Python version module, which a reader needs. Every other `package.json` and every
`pyproject.toml` holds `0.0.0`, and the pack writes the release version into each packed
`package.json` and wheel. A release commit changes `VERSION`, the changelogs, the four copies and the `Date:` line of
the upgrade note of its version, and runs no `uv lock`, so `uv.lock` and the devbox step keys of the checks that read no version
stay the same.
`pnpm lw-release [patch|minor|major|X.Y.Z] [--push] [--dry-run]` runs the release service of the
`release` module with the framework layout. It writes `modules/<scope>/CHANGELOG.md` from the
commit scope, and the root `CHANGELOG.md` section with the module table. Its verify step is the
land gate (`node_modules/.bin/devbox verify`). The playground keeps its own `VERSION`. A release
with a breaking commit needs `docs/upgrading/<version>.md` first, else it fails with
`release.upgrade.missing`.

A pushed tag publishes through `.github/workflows/publish.yml`. `pnpm lw-publish v<X.Y.Z>
[--no-gate] [--dry-run]` runs the same publish from a workstation, with no workflow: check out the
tag first. It runs the land gate, checks that the uv git dependencies of the tag resolve, packs,
publishes each npm package to npmjs.com with public access, and makes the GitHub release with the
wheels, the npm tarballs and their `SHA256SUMS`. It skips a version that the registry holds. On a workstation, npm reads its token from the
npm config (`npm login`). The workflow holds no npm secret: npm trusted publishing gives it a
publish token for each package that names `publish.yml` as its trusted publisher on npmjs.com.
Run `npm trust github <package> --repo launchwrighthq/framework --file publish.yml --allow-publish`
once after the first publish of a new package, which a workstation makes. The GitHub token is
`GH_TOKEN`, else the `gh` login.

A push to `main` that changes the docs site publishes it through
`.github/workflows/docs-pages.yml` to `https://launchwrighthq.github.io/framework/`. The site base
`/framework/` is in `tools/docs/site-url.mts`. `pnpm lw-docs gen` also writes the module table of
the root `README.md`, between the `lw-docs:modules` markers, from each `module.toml`. Change a
module summary in its manifest, never in the README: `lw-docs gen --check` fails on a hand edit.

## Agent harness

`pnpm harness sync` installs the pinned agent-harness package into this repo with the `testing`
module manifest.
`tools/repo/framework-config.mts` holds the config (`baseBranch`, `gateCommand`, `testCommand`).
Sync writes `.agents/harness.toml`, `.claude/agent-harness/`, `.claude/skills/`,
`.claude/rules/lw/`, `.codex/hooks.json`, `.agents/skills/`, `.githooks/` and the block below.
Change a module manifest or the config, never an installed copy. Then run `pnpm harness sync`
here and `lw harness sync` in `playground/`. A harness change is a release of the harness
repository first. To move the pin, change the tag in both `package.json` files, run `pnpm install`,
then both syncs. `pnpm harness check` and
`pnpm harness selftest` check the install. `python3 .claude/agent-harness/bin/ah config get <key>`
prints one fact, for example `harness.baseBranch`.

<!-- lw-harness:start -->
## Harness rules and skills

`ah install` writes this block from the harness manifests. Do not edit it by hand.
Claude Code loads the rule files by itself. Codex does not load `.claude/rules/` and does not expand
`@` imports, so read each rule below that covers the files you change before you change them.

| Rule | Covers | File |
|---|---|---|
| Anti-slop: Simplified Technical English, banned words and patterns, no em dashes | every file | `.claude/rules/lw/anti-slop.md` |
| Git workflow: worktrees, landing, no stash | every file | `.claude/rules/lw/git-workflow.md` |
| Secrets: never read a credential file | every file | `.claude/rules/lw/secrets.md` |
| Spec format and rendering | `docs/specs/**`, `docs/superpowers/plans/**` | `.claude/rules/lw/spec-format.md` |
| The report at the end of a task and the levels of done | every file | `.claude/rules/lw/operator-report.md` |
| Codex: hooks, trust and the skill adapters | every file | `.claude/rules/lw/codex.md` |
| Instance-agnostic code: correct with two or more replicas | every file | `.claude/rules/lw/instance-agnostic.md` |
| Code limits: one concern per file, small functions, layer boundaries, the comment budget and error handling | every file | `.claude/rules/lw/code-limits.md` |
| Core principles: truth over optimism, verify before done, ask before an uncertain change | every file | `.claude/rules/lw/core-principles.md` |
| Tests: tiers, names, the rules for test content, timeouts and workers, and how to run lw test | `**/tests/**`, `**/testing/**` | `.claude/rules/lw/testing.md` |

Skills: `lw-spec-write`, `lw-spec-audit`, `lw-spec-reconcile`, `lw-goal-spec`, `lw-work-status`, `lw-branch-audit`, `lw-land`, `lw-env`, `lw-deploy-status`, `lw-spec-mockup`, `lw-docs`, `lw-testing`. Claude Code runs one as `/<name>`, Codex as `$<name>`.
A skill reads project facts from `.agents/harness.toml` and free-text notes from `.claude/adapters/<skill name without lw->/`.

<!-- lw-harness:end -->
