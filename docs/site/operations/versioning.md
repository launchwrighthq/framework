---
title: Versioning and Releases
sources:
  - modules/release/README.md
  - modules/release/ts/src/index.mts
  - modules/release/ts/src/config.mts
  - modules/release/ts/src/commands/version.command.mts
  - modules/release/ts/src/commands/release.command.mts
  - modules/release/ts/src/services/version-check.mts
  - modules/release/ts/src/services/build-stamp.mts
  - modules/release/ts/src/services/release.mts
  - modules/kernel/ts/src/services/stamp.mts
  - modules/kernel/ts/src/services/stamp-source.mts
  - modules/client/ts/src/services/min-version.mts
  - modules/client/ts/src/services/client-version.mts
  - modules/gpu-image/py/src/launchwright/gpu_image/services/running.py
  - modules/gpu-image/py/src/launchwright/gpu_image/services/versions.py
synced:
  commit: 6b372c81b
  hash: sha256:a40f84fe09f21c458f23a28d8ea60408d31f2502ec1cb7ad321b4bdcaa609fe3
---

# Versioning and Releases

- [Introduction](#introduction)
- [The Version](#the-version)
  - [Copies of the Version](#copies-of-the-version)
  - [The Version Check](#the-version-check)
- [The Release Id](#the-release-id)
  - [Printing the Stamp](#printing-the-stamp)
- [Releasing a Version](#releasing-a-version)
  - [Choosing the Bump](#choosing-the-bump)
  - [The Changelog Section](#the-changelog-section)
  - [Pushing the Release](#pushing-the-release)
- [Reading the Stamp](#reading-the-stamp)
  - [Where Each Surface Shows It](#where-each-surface-shows-it)
  - [The New Version Notice](#the-new-version-notice)
  - [Native Clients and the Minimum Version](#native-clients-and-the-minimum-version)
  - [Deploy Status and Drift](#deploy-status-and-drift)
  - [GPU Code](#gpu-code)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A project has one product version and one release id per build. The version is a semver in the
root `VERSION` file, and only `lw release` moves it. The release id names one exact build, for
example `1842-a1b2c3d`. The kernel config section `stamp` carries both to every module, so the
API, the web client, the console, the bot, the logs and the deploys show the same values. This page
releases version `1.5.0` of the `podcasts` project and follows its release id to each surface.

## The Version {#the-version}

`VERSION` at the project root holds one line: the version and a newline. The format is
`MAJOR.MINOR.PATCH` with an optional pre-release, such as `1.5.0-rc.1`. Build metadata (`+...`) is
refused, because the release id carries the build. `lw new` writes `0.1.0`:

```bash
cat VERSION
# 0.1.0
```

The version is one for the whole project: the backend, the web client, the Mini App, the console,
the bot and the Python services. A deploy never moves it. Ten deploys in one week carry the same
version, and each one has its own release id.

### Copies of the Version {#copies-of-the-version}

These files are copies of `VERSION`:

- each `package.json` with a `version` field, at the root and in each workspace folder;
- each `pyproject.toml` with `[project] version`, at the root and in each workspace folder;
- the Expo app config, when the project has one.

The workspace folders come from `workspaces` of the root `package.json`, `packages` of
`pnpm-workspace.yaml` and `[tool.uv.workspace] members` of the root `pyproject.toml`. A
`package.json` with no `version` field is no copy. Never edit a copy by hand: `lw release` writes
every copy.

### The Version Check {#the-version-check}

`lw check` runs the version check. Each finding names the file and the code:

| Case | Code |
|---|---|
| `VERSION` is missing, has more than one line, or is not semver | `release.version.file` |
| A copy holds another version | `release.version.copy` |
| The top version section of `CHANGELOG.md` is not `VERSION` | `release.version.changelog` |
| Tag `v<VERSION>` points at a commit whose `VERSION` differs | `release.version.tag` |

A tag whose commit has no `VERSION` file passes, because it predates the file. With no finding,
`lw check` prints one line:

```bash
lw check
# version 1.4.0: 4 copies agree
```

## The Release Id {#the-release-id}

The release id is `<build>-<sha7>`. `<build>` is `git rev-list --count HEAD` of the built commit,
so a higher number on one branch is newer. `<sha7>` is the first 7 hex digits of the commit, so the
id is unique across branches. Two CI runs of one commit give the same id. A local run has the
release id `dev`.

### Printing the Stamp {#printing-the-stamp}

`lw version` prints the stamp of the checkout:

```bash
lw version
# version  1.4.0
# release  1842-a1b2c3d
# commit   a1b2c3d4e5f60718293a4b5c6d7e8f9012345678
# built    2026-11-20T10:31:07Z
```

`lw version --env` prints the `LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` and `LW_BUILT_AT` lines for
`$GITHUB_ENV`. `lw version --json` prints the same values as one object. With `CI=true`, the
command refuses a shallow clone (`release.stamp.shallow`) and a dirty tree (`release.stamp.dirty`).
Without CI, a dirty tree gives release `dev`.

The `ci` stub `deploy.yml` runs `lw version --env` once, in its `stamp` job. Every later job of the
run reads the four values, so every image of one run carries one release id. See
[CI](./ci.md).

## Releasing a Version {#releasing-a-version}

Run `lw release` on the base branch with a clean tree:

```bash
lw release --dry-run
lw release
```

The command refuses a dirty tree (`release.dirty`), another branch (`release.branch`), a failing
version check, and a tag that already exists here or on `origin` (`release.tag.exists`). It reads
the commits since the last `v*` tag and refuses when there are none (`release.commits.none`).
`--dry-run` prints the plan and changes nothing. The plan ends with one `writes <file>` line per
file that the release writes, and one `runs <command>` line per lockfile command.

The release writes `VERSION` and every copy, and refreshes the lockfiles of those copies: pnpm or
npm for a `package.json` copy, `uv lock` for a `pyproject.toml` copy. It writes the changelog
section, then runs the verify command. A failed verify restores every file and commits nothing
(`release.verify`). Then the release commits `chore(release): vX.Y.Z` and creates the annotated tag
`vX.Y.Z`. A failed tag, such as a signing key that does not answer, keeps the commit and stops with
`release.tag`. The message holds the `git tag -a` command to run after you fix the cause.

Each shell command of the release, the verify command included, has `release.shellTimeoutMs`
(default 2 hours). A command that runs longer gets SIGTERM, and the release restores every file and
fails with `release.run.timeout`. Each git call has `release.gitTimeoutMs` (default 5 minutes).

### Choosing the Bump {#choosing-the-bump}

`lw release` proposes the bump from the conventional commits since the last tag:

| Commits since the last tag | At `1.x` and later | At `0.x` |
|---|---|---|
| A `!` after the type, or a `BREAKING CHANGE:` footer | major | minor |
| A `feat` | minor | minor |
| Only `fix`, `perf`, `refactor`, `revert` and others | patch | patch |

Name the bump to override the proposal: `lw release minor`, or the exact version
`lw release 1.5.0`.

### The Changelog Section {#the-changelog-section}

The release writes one section at the top of `CHANGELOG.md`:

```md
## 1.5.0 (2026-11-20)

### Features
- episodes: add the transcript download (b2c3d4e)

### Fixes
- player: keep the position after a reload (c3d4e5f)
```

Each line is the commit subject without its type, the scope first, then the short sha. `chore`,
`docs`, `test`, `ci`, `build` and `style` commits stay out, unless they are breaking. An empty
group stays out.

`runRelease` with `layout: 'framework'` also writes module changelogs. A commit whose scope names
`modules/<scope>/` goes to `modules/<scope>/CHANGELOG.md`. A comma scope, such as
`feat(audit,storage)`, goes to the changelog of each module that it names. A part that names no
module, such as `cli` in `fix(testing,cli)`, also puts the line in the root section. The root
section holds the other commits and a table of the changed modules.

The framework layout also needs an upgrade note for a breaking release. When a commit since the
last tag is breaking and `docs/upgrading/X.Y.Z.md` does not exist, the release refuses
(`release.upgrade.missing`). The message names the file and each breaking commit, and the release
writes nothing. `--dry-run` refuses too. Write and commit the note, then run the release again.
The note can say `Date: not released yet.`: the release commit writes the release date into its
`Date:` line.

A breaking commit of the framework also carries a `!` in its subject. When a commit holds a
`BREAKING CHANGE:` footer and no `!`, the release refuses with `release.breaking.unmarked` and
names each commit. Reword each subject to `type(scope)!:`, then run the release again.

An upgrade note of a later version blocks a smaller release. With `docs/upgrading/0.8.0.md`
committed, `pnpm lw-release patch` at 0.7.3 refuses with `release.upgrade.ahead`. The base branch
holds the work of 0.8.0, and a patch would ship it. Release 0.8.0, or move the note out first.

`pnpm lw-release` writes only four framework copies: `cli/package.json`,
`modules/ui/ts/package.json`, `modules/observe/ts/package.json` and the observe Python version
module `modules/observe/py/src/launchwright/observe/services/package.py`. A reader in the
repository needs the version of each. Every other framework `package.json` and every
`pyproject.toml` holds `0.0.0`, and the pack writes the release version into each packed
`package.json` and wheel. A release commit then changes `VERSION`, the changelogs and the four
copies. The release runs no `uv lock`, because it writes no `pyproject.toml`, so `uv.lock` keeps
its bytes. A devbox step that reads none of these files keeps its key, and the next gate carries
it.

A Python package that a project installs from the git tag reports version `0.0.0` in its
metadata. The tag in `[tool.uv.sources]` fixes the code, and uv ignores the `~=` range of a
requirement with a git source. Observe reads its SDK version from its version module, so it
reports the release version in a checkout, a git tag install and a wheel. A wheel of the GitHub
release carries the release version in its metadata too.

A release in which no commit gets a line has one line in its section:
`No feature, fix or breaking change.` The GitHub release of the tag needs a body.

### Pushing the Release {#pushing-the-release}

Add `--push` to push the branch and the tag in one atomic push:

```bash
lw release --push
# git push --atomic origin main refs/tags/v1.5.0
```

A refused push moves neither the branch nor the tag on `origin` (`release.push`). Without `--push`,
the command prints the push command. The `ci` stub `release.yml` runs on the tag and creates the
GitHub release with the changelog section as its notes.

The `release` config section sets the base branch, the verify command and the two budgets:

```ts
modules: {
  release: { base: 'main', verify: 'lw verify' },
},
```

## Reading the Stamp {#reading-the-stamp}

The project loader fills the kernel config section `stamp` from the four `LW_*` variables. With no
variables, it reads `VERSION`, sets release `dev` and reads the commit of the checkout. A `stamp`
key in `launchwright.config.ts` is refused (`kernel.config.stamp`). A module reads the section:

::: code-group

```ts [TypeScript]
import type { Stamp } from '@launchwrighthq/kernel';

const stamp = app.config.section<Stamp>('stamp');
app.log.info('podcasts.ready', { release: stamp.release });
```

```python [Python]
from launchwright.kernel import Stamp

stamp = await container.get(Stamp)
```

:::

The section has the fields `version`, `release`, `commit` (null with no git) and `builtAt`.

### Where Each Surface Shows It {#where-each-surface-shows-it}

| Surface | Where the stamp shows |
|---|---|
| API | The `x-lw-release` header of every answer, the health answer, `GET /version`, and the start line `app.start`. The MCP server names the version as its `serverInfo.version`. A Python app serves `GET /version` when it calls `create_app(container, version=True)`. |
| Web client and Mini App | `import.meta.env.LW_VERSION` and `LW_RELEASE` from the `build` preset. `NewVersionNotice` shows once per release. |
| Console | The release toast and the environment badge, which shows the version and the release id. |
| Edge app | The `x-lw-release` header. `lw edge build` writes the stamp into the bundle. |
| Telegram bot | The admin command `/version`. The command menu syncs once per release after a deploy. |
| Logs and errors | `version` and `release` on each log line. The Sentry driver sends the release, and `hiddenSourcemaps` uploads the source maps under it. |
| Native and CLI clients | The `x-lw-client` header. `client.min_version` refuses an older client with `426`. |
| Deploys | Image tag `<app>:<release id>`. `lw deploy status` reads `GET /version` of each node. |
| GPU hosts | `running_code()` and `service_version()` of `gpu-image`. `lw fleet status` shows `base`, `code` and `release` of each host. |

`GET /version` answers the full stamp, with no auth and `cache-control: no-store`:

```bash
curl -s https://api.podcasts.example/version
# {"version":"1.5.0","release":"1843-b2c3d4e","commit":"b2c3d4e...","builtAt":"2026-11-20T10:31:07Z"}
```

### The New Version Notice {#the-new-version-notice}

The `build` preset stamps each bundle. `createReleaseWatch()` compares the bundle release with
`x-lw-release` of each API answer and each document answer. Any difference counts, so a rollback
asks for a reload too. The notice shows once per release, and a `dev` bundle shows nothing. The
console release toast follows the same rule.

### Native Clients and the Minimum Version {#native-clients-and-the-minimum-version}

A native client and a CLI client send `x-lw-client: <surface>/<version>/<release>`, for example
`ios/1.5.0/1843-b2c3d4e`. `createApiClient` adds the header from the bundle stamp. A web client
sends no header.

The minimum version of each surface is dynamic config, so a change needs no deploy. Set
`client.min_version.ios`, `client.min_version.android` or `client.min_version.cli`. A request whose
version is below the minimum gets `426` with the code `client.outdated` and `minVersion`. A request
with no header always passes. `isOutdated(error)` reads the answer, and `useUpdateRequired(gate)`
of each adapter renders the update screen. See [Client Apps](../clients-ui/client-apps.md).

### Deploy Status and Drift {#deploy-status-and-drift}

`lw deploy apply` takes the release id from the image tag, and the release record adds `version`
and `commit`. `lw deploy status` reads `GET /version` of each node. A node that reports another
release than the record gets the verdict `drift`, and the command exits 1. `lw deploy rollback --to
1842-a1b2c3d` goes back to an earlier release id. See [Deployment](../getting-started/deployment.md).

### GPU Code {#gpu-code}

GPU images keep their content-hash tags `base-<B>` and `img-<B>-<C>`. The release id goes into
`/opt/lw/image.json` as data. `running_code()` names the code that a host runs. It reads the
overlay `current` pointer first, then `image.json`, then gives `dev` for each field:

```python
from launchwright.gpu_image import running_code

code = running_code()
print(code.base, code.code, code.release)
```

`service_version(service)` gives `<contract>-<weights12>-<code12>`. A weights change moves
`weights12` only, and a code change in the service paths moves `code12` only. Store it with each
output, so the output names the contract, the weights and the code that made it. The agent sends
`running_code()` to the fleet on each beat. See [GPU Fleet](../ai/gpu-fleet.md) and
[GPU Images](../ai/gpu-images.md).

## Testing {#testing}

The version check reads files and git only, so a test runs it on a temp folder:

```ts
import { checkVersion } from '@launchwrighthq/release';

const report = checkVersion(root);
expect(report.findings).toEqual([]);
```

Give a module a fixed stamp through the config sections, for example
`projectSections(config, 'local', { vars: { LW_RELEASE: '1842-a1b2c3d' } })`.

## Reference {#reference}

- [release module](../reference/modules/release.md)
- [kernel module](../reference/modules/kernel.md)
- [http module](../reference/modules/http.md)
- [client module](../reference/modules/client.md)
- [deploy module](../reference/modules/deploy.md)
- [gpu-image module](../reference/modules/gpu-image.md)
