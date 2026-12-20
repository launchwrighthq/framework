# release

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The product version of a project and the stamp of each build. The module is TS only. Python
reads the stamp from config section `stamp` of the kernel.

`lw` carries the commands of this module, so every project has `lw version` and `lw release`, and
`lw check` runs the version check.

## The version

`VERSION` at the project root holds one line: a semver `MAJOR.MINOR.PATCH` with an optional
pre-release, and a newline. Build metadata (`+...`) is refused. A new project starts at `0.1.0`.
The version moves only when an operator runs `lw release`. A deploy never moves it.

These files are copies of `VERSION`:

- each `package.json` with a `version` field, at the root and in each workspace folder;
- each `pyproject.toml` with `[project] version`, at the root and in each workspace folder;
- the Expo app config: `expo.version` of `app.json`, or a literal `version: '...'` of `app.config.*`.

The workspace folders come from `workspaces` of the root `package.json`, `packages` of
`pnpm-workspace.yaml` and `[tool.uv.workspace] members` of the root `pyproject.toml`. A
`package.json` with no `version` field is no copy.

## The version check

`lw check` runs it. Each finding names the file and the code.

| Case | Code |
|---|---|
| `VERSION` is missing, has more than one line, or is not semver | `release.version.file` |
| A copy holds another version | `release.version.copy`, with the path and both values |
| The top version section of `CHANGELOG.md` is not `VERSION` | `release.version.changelog` |
| Tag `v<VERSION>` points at a commit whose `VERSION` differs | `release.version.tag` |

The tag row runs only when the project root is the top folder of its git work tree. A project
inside another repository sees the tags of that repository. A tag whose commit has no `VERSION`
predates the file, as after the upgrade codemod, and passes.

## Commands

| Command | Does |
|---|---|
| `lw version` | Prints `version`, `release`, `commit` and `built` of the checkout. |
| `lw version --env` | Prints `LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` and `LW_BUILT_AT` lines for `$GITHUB_ENV`. |
| `lw version --json` | Prints the stamp as one JSON object `{ version, release, commit, builtAt }`. |
| `lw release [patch\|minor\|major\|<X.Y.Z>] [--push] [--dry-run]` | Releases a new version, in the steps below. |

The release id is `<build>-<sha7>`: `git rev-list --count HEAD`, then the first 7 hex digits of
the commit, for example `1842-a1b2c3d`. Two runs on one commit give the same id. With `CI=true`,
`lw version` refuses a shallow clone (`release.stamp.shallow`), a dirty tree (`release.stamp.dirty`)
and a folder with no commit (`release.stamp.git`). Without CI, each of these gives release `dev`.

## `lw release`

1. Refuse unless the tree is clean (`release.dirty`), the branch is `release.base`
   (`release.branch`), the version check passes, and tag `vX.Y.Z` is absent here and on `origin`
   (`release.tag.exists`).
2. Read the commits since the last `v*` tag, merges left out. Refuse when there are none
   (`release.commits.none`).
3. Propose the bump, unless the argument names it:

| Commits since the last tag | At `1.x` and later | At `0.x` |
|---|---|---|
| A `!` after the type, or a `BREAKING CHANGE:` footer | major | minor |
| A `feat` | minor | minor |
| Only `fix`, `perf`, `refactor`, `revert` and others | patch | patch |

4. Print the plan: the old and new version, the reason, the changelog section, one
   `writes <file>` line per file of steps 5 and 6, and one `runs <command>` line per lockfile
   command. `--dry-run` stops here.
5. Write `VERSION` and every copy. Refresh the lockfiles of the copies it wrote. A `package.json`
   copy runs `pnpm install --lockfile-only` when `pnpm-lock.yaml` exists, else
   `npm install --package-lock-only` when `package-lock.json` exists. A `pyproject.toml` copy
   runs `uv lock` when `pyproject.toml` or `uv.lock` exists.
6. Write the section `## X.Y.Z (YYYY-MM-DD)` at the top of `CHANGELOG.md`, with the groups
   `Breaking changes`, `Features`, `Fixes` and `Other changes`. Each line is the subject without
   its type, the scope first, then the short sha. `chore`, `docs`, `test`, `ci`, `build` and
   `style` commits stay out, unless they are breaking. An empty group stays out.
7. Run `release.verify`. A failure restores every file it wrote and commits nothing
   (`release.verify`).
8. Commit `chore(release): vX.Y.Z` and create the annotated tag `vX.Y.Z`. A failed tag keeps
   the commit and stops with `release.tag`. The message holds the `git tag -a` command to run
   after you fix the cause.
9. With `--push`, run `git push --atomic origin <base> refs/tags/vX.Y.Z`. A refused push moves
   neither the branch nor the tag on `origin` (`release.push`). Without `--push`, print that command.

## Config

Section `release` (`modules.release` in `launchwright.config.ts`):

| Key | Default | Meaning |
|---|---|---|
| `base` | `main` | The branch that `lw release` runs on and pushes. |
| `verify` | `lw verify` | The shell command of step 7. |
| `shellTimeoutMs` | `7200000` | The budget of one shell command of a release (the verify gate, a lockfile command): 2 hours. A longer run fails with `release.run.timeout`. |
| `gitTimeoutMs` | `300000` | The budget of one git call of a release: 5 minutes. A longer call fails with `release.git`. |

No key sets a release id. The stamp is config section `stamp` of the kernel.

## Reuse

The package exports the steps for a release tool of its own, such as `pnpm lw-release` of the
framework repo:

- `checkVersion(root, { patterns?, isCopy?, sources? })` gives `{ version, copies, findings }`; `assertVersion` throws the first finding.
  `isCopy` picks the version fields that hold `VERSION`. A field that it leaves out is no copy:
  the check skips it, and the release does not write it. `sources` names source files that hold
  the version in their first line such as `PACKAGE_VERSION = "1.2.3"` (copy kind `source`).
  `sourceCopies(root, files)` reads them, and a missing file or line gives `release.version.copy`.
- `buildStamp({ root, ci, now })` gives the stamp of the checkout.
- `runRelease(options)` runs steps 1 to 9; `planRelease(options)` runs steps 1 to 3 and changes nothing.
  `options.isCopy` and `options.sources` work as in `checkVersion`. A `source` copy runs no
  lockfile command. `planFiles(plan)` gives the files of steps 5 and 6.
- `pnpm lw-release` of the framework passes the `isCopy` and the `sources` of
  `tools/repo/check-version.mts`: `cli/package.json`, `modules/ui/ts/package.json`,
  `modules/observe/ts/package.json` and the observe Python version module
  `modules/observe/py/src/launchwright/observe/services/package.py`. Every other framework
  `package.json` and every `pyproject.toml` holds `0.0.0`, and the pack writes the release version
  into each packed `package.json` and wheel. So a release commit changes `VERSION`, the changelogs
  and those four copies. It runs no `uv lock`, and `uv.lock` keeps its bytes.
- `layout: 'framework'` writes the line of a commit whose scope names `modules/<scope>/` into
  `modules/<scope>/CHANGELOG.md`. A comma scope, such as `feat(audit,storage)`, writes the line
  into the changelog of each module that it names. A part that names no module, such as `cli`
  in `fix(testing,cli)`, also puts the line in the root section. The root section holds the
  other commits and a table of the changed modules. A top section `## X.Y.Z (not released)` of the same version takes the dated
  heading, and the new lines go at its end.
- `layout: 'framework'` also refuses a release with a breaking change when the commits hold no
  upgrade note `docs/upgrading/X.Y.Z.md` (`release.upgrade.missing`). The message names the
  file and each breaking commit, and nothing is written. A dry run refuses too.
- `layout: 'framework'` writes the release date into the `Date:` line of the upgrade note
  `docs/upgrading/X.Y.Z.md` when the note exists, in the release commit.
- `layout: 'framework'` also refuses a release when a commit holds a `BREAKING CHANGE:` footer
  and no `!` in its subject (`release.breaking.unmarked`). The message names each commit. Reword
  the subject to `type(scope)!:`, so that the log shows the breaking change.
- `layout: 'framework'` also refuses a release older than an upgrade note in `docs/upgrading/`
  (`release.upgrade.ahead`). The note means that the base branch holds the work of that
  version, so a patch would ship it. Release that version, or move the note out first.
