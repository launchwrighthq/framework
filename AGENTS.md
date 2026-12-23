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

## Commands

```bash
node_modules/.bin/devbox verify                   # the land gate, on a devbox host
node_modules/.bin/devbox verify --plan            # what it would run, and why
node_modules/.bin/devbox result --log <step>      # the log of a failed step
node_modules/.bin/devbox doctor                   # the first step when a devbox run fails
pnpm lw-test                                      # devbox verify through lw test
pnpm lw-test <paths | modules>                    # the same gate, only the steps or files named
pnpm lw-test --failed                             # the failed files and steps of the last gate
pnpm lw-test --local                              # devbox verify --local, on this machine
node_modules/.bin/devbox run -- <command>         # one command on devbox, never on this machine
node_modules/.bin/devbox run -- pnpm typecheck
node_modules/.bin/devbox run -- pnpm lw-docs stale
pnpm lw-qa --only <row>                           # playground QA rows on devbox, evidence copied back
tools/repo/gate.sh --only typecheck,lint          # some gate steps, on this machine
```

Run tests, typecheck and every other check on devbox, not on a workstation. Parallel agent runs
overload a workstation. `pnpm lw-test` runs `devbox verify` (`targets.default` and `targets.full`
are `devbox-ssh`), and devbox selects the tests. Run the other checks through `devbox run`.
Pass `--local` or `--direct` only when devbox is down and the user approves.

`pnpm lw-test` is `lw test` of the framework (`tools/repo/test.mts`). Never run `vitest` or
`pytest` yourself: the `test-runner-guard` hook refuses them. The framework has no
`launchwright.config.ts`, so `lw verify` does not run here.

A devbox host is busy only when `node_modules/.bin/devbox status` shows `queued` above 0 on it. A
gate that waits a few seconds for its grant, or runs long, is not a busy devbox: report the gate's
phase and time from that view, and never tell the operator the devbox is busy without that number.

`playground/` is a project made with `lw new` that enables every module with fake or local
drivers. Its tests are the synthetic checks of the framework that run locally. A module change that
breaks another module, a driver contract or a project file shows there.

## Reviews

- `/lw-verify` checks a change in the running app: a page, a bot or a CLI command.
- `/code-review` reads the diff and follows [REVIEW.md](REVIEW.md).
- `/lw-spec-audit` checks each requirement of a spec.

## Gate, packages and release

[tools/repo/README.md](tools/repo/README.md) holds the gate steps and what fails each one, the
package and guard details, the release, the publish and the pins. Read it when a gate step fails and
the reason is not clear, and before you do one of these:

- Change a gate step, `.devbox/steps`, a guard or its allow list.
- Add a package, a dependency or a heavy SDK.
- Move the devbox pin or the harness pin.
- Release, publish, or change how the docs site builds.

Each addition below needs a second edit:

| You add | Also do this |
|---|---|
| A package, a test folder, a workspace dependency or a fixture that a package ships | Run `pnpm lw-test targets sync`, which writes `.devbox/steps`. |
| A public export of a shared module or a surface | Add its entry to `contracts/operations/<module>.json`. |
| A workspace dependency | Add its line to `references` of the package `tsconfig.json`. |
| A dependency that another package has | Use one range in both. Align on the newer range. |
| An import in a test | List the package in the `package.json` beside it. The root `node_modules` holds no hoisted package. |
| A provider driver | Call HTTP through `providerRequest` or `provider_request` only. Export a heavy SDK from a subpath. |

- **Size.** A function has 100 lines at most, and a service class has 300 at most.
- **Allow lists.** The lists of the structure guards under `tools/fixtures/` only shrink.
- **Versions.** Only `pnpm lw-release` moves the root `VERSION`. A new `package.json` or
  `pyproject.toml` holds `0.0.0`. A breaking change needs `docs/upgrading/<version>.md`.
- **Generated text.** Change a module summary in its `module.toml`, never in the root `README.md`.

## Agent harness

`tools/repo/framework-config.mts` holds the harness config of this repository. Change that config or
a module manifest, never an installed copy in `.claude/`, `.codex/`, `.agents/` or `.githooks/`.
Then run `pnpm harness sync` here and `lw harness sync` in `playground/`. A harness change is a
release of the harness repository first. `pnpm harness check` checks the install.
`python3 .claude/agent-harness/bin/ah config get <key>` prints one fact, for example
`harness.baseBranch`.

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

Skills: `lw-spec-write`, `lw-spec-audit`, `lw-spec-reconcile`, `lw-goal-spec`, `lw-work-status`, `lw-branch-audit`, `lw-land`, `lw-env`, `lw-deploy-status`, `lw-spec-mockup`, `lw-docs`, `lw-verify`, `lw-testing`. Claude Code runs one as `/<name>`, Codex as `$<name>`.
A skill reads project facts from `.agents/harness.toml` and free-text notes from `.claude/adapters/<skill name without lw->/`.

<!-- lw-harness:end -->
