# playground: working on this project

This is a Launchwright project. `launchwright.config.ts` lists its modules and drivers.
`lw --help` lists every command.

## Rules

- **Project anatomy.** Each file sits in its folder with its suffix (spec 2.24.3). `lw check`
  names every file that does not, with the folder where it belongs. Make new files with
  `lw make:endpoint`, `make:page`, `make:job`, `make:command`, `make:table` or `make:feature`.
- **Modules.** Add a module with `lw add <module>` and remove it with `lw remove <module>`.
  Stub files land at their real paths, and the project owns them from then on.
- **Config.** Module config goes in `launchwright.config.ts`. Env keys go in `env.toml`, never
  a secret value.
- **Errors.** No empty `catch`. Wrap an error with a cause.
- **Prose.** Docs and comments use Simplified Technical English. No em dashes.

## Gates

```bash
lw check
lw verify
```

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
| QA testability: a persona or a fact for every state, a trigger for every state union, no QA flag in a component | `apps/client/**`, `apps/api/**`, `packages/**`, `qa/**`, `**/*.world.mts`, `**/*.feature.mts` | `.claude/rules/lw/qa-testability.md` |
| Tests: tiers, names, the rules for test content, timeouts and workers, and how to run lw test | `**/tests/**`, `**/testing/**` | `.claude/rules/lw/testing.md` |

Skills: `lw-spec-write`, `lw-spec-audit`, `lw-spec-reconcile`, `lw-goal-spec`, `lw-work-status`, `lw-branch-audit`, `lw-land`, `lw-env`, `lw-deploy-status`, `lw-spec-mockup`, `lw-brand`, `lw-deploy-compose-ssh`, `lw-deploy-aws`, `lw-deploy-digitalocean`, `lw-deploy-digitalocean-app`, `lw-deploy-ssh-nodes`, `lw-lab`, `lw-monitoring`, `lw-infra-cost`, `lw-fleet-billing`, `lw-perf`, `lw-qa-pass`, `lw-qa-worktree`, `lw-qa-device`, `lw-qa-intake`, `lw-qa-world`, `lw-telegram-setup`, `lw-testing`, `lw-dev-tailnet`. Claude Code runs one as `/<name>`, Codex as `$<name>`.
A skill reads project facts from `.agents/harness.toml` and free-text notes from `.claude/adapters/<skill name without lw->/`.

<!-- lw-harness:end -->
