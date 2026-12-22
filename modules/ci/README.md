# ci

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `ci` module gives a project its CI:

- three GitHub Actions workflow stubs with a runner choice: `github`, `ubicloud` or `self-hosted`,
  one Dockerfile per app with an image, which takes the stamp of the run, and `deploy.yml` with
  one job per environment of `deploy/environments.toml`;
- a local Actions runner, `lw ci run`, that runs a workflow on this machine;
- registry retention, `lw ci prune`, with `ghcr` and `docr` drivers;
- `lw ci doctor`, which names the reason a deploy job cannot start;
- the gate, `lw verify`, with test impact and a time budget per step, and `lw test` on a test
  target as its last step.

TS only. The module needs the kernel and `testing`, which owns `lw test`.

## Commands

| Command | What it does |
|---|---|
| `lw ci workflows [--force \| --check]` | Writes `gate.yml`, `release.yml` and `images.yml` to `ci.workflows`, `deploy.yml` from `deploy/environments.toml` (see "The deploy workflow"), and `<app path>/Dockerfile` for each node and python app of the apps section with `.dockerignore` at the root (see "Images"). It writes a missing file and keeps a file that the project changed. `--force` overwrites it. `--check` writes nothing and exits 1 when a file is missing or differs. It never deletes a workflow file. |
| `lw ci prune [--apply] [--registry <driver>]` | Plans the retention of `ci.registry.repositories` and prints one line per manifest. `--apply` deletes the stale manifests. Exit 1 on a registry error. |
| `lw ci run <workflow> [--job <id>] [--event <name>] [--base-ref <ref>] [--keep]` | Runs a workflow on this machine. `<workflow>` is a name in `ci.workflows` or a path. `--job` runs one job and the jobs it needs. `--keep` keeps the temp workspace. |
| `lw ci doctor` | Names each key that a CI environment requires and the repository secrets lack, a billing block in the last runs of `deploy.yml`, and a missing Ubicloud GitHub App. It reads names and states through `gh`, never a value. Exit 1 on a problem. |
| `lw verify [--local \| --devbox \| --target <name>] [--all] [--base <ref>] [--no-test] [--retry-failed]` | Runs the gate. `--local`, `--devbox` or `--target` picks the test target of the `lw test` step. `--no-test` leaves out that step. `--retry-failed` carries the steps that passed in the last run. |

## Config keys

Section `ci` in `launchwright.config.ts`:

| Key | Default | Meaning |
|---|---|---|
| `runner` | `github` | `github` gives `runs-on: ubuntu-24.04`. `ubicloud` gives `ubicloud-standard-4`. `self-hosted` uses `labels`. |
| `labels` | `[]` | The `runs-on` labels. Required for `self-hosted`. When set, they also replace the label of `github` and `ubicloud`. |
| `workflows` | `.github/workflows` | Where `lw ci workflows` writes and where `lw ci run` reads. |
| `base` | `main` | The branch that `lw verify` and `lw test` compare with for test impact. |
| `budgetMs` | `1800000` | The time budget of a gate step without its own `budgetMs`: 30 minutes. |
| `testShards` | `4` | The number of `lw test --shard` jobs in the `gate` workflow stub, 1 to 64. |
| `gate` | `[]` | The gate steps: `{ name, cmd, when?, budgetMs?, after? }`. |
| `parallel` | `1` | The number of gate steps that run at one time, 1 to 32. |
| `killGraceMs` | `2000` | The time between SIGTERM and SIGKILL when the budget of a child process runs out. |
| `captureTimeoutMs` | `60000` | The budget of a short query: a git call of the gate or of `lw ci run`, and a `gh` call. |
| `deployTimeoutMinutes` | `60` | The `timeout-minutes` of each deploy job of `deploy.yml`. |
| `buildTimeoutMs` | `3600000` | The budget of one `docker buildx build` of the `docker/build-push-action` shim of `lw ci run`. |
| `registry.default`, `registry.drivers.<name>` | `fake`, `{}` | The registry driver of `lw ci prune` and the config of each driver. |
| `registry.repositories` | `[]` | The repositories that `lw ci prune` reads. |
| `registry.days`, `registry.keepNewest` | `14`, `5` | Keep every manifest younger than `days`, and the `keepNewest` newest. |
| `registry.buildTag` | `^[1-9][0-9]{0,8}-[0-9a-f]{7}$` | The pattern of a tag the pipeline mints per build: the release id `<build>-<sha7>` (`RELEASE_ID` of the kernel). Any other tag protects its manifest. |

## The gate

`lw verify` runs each step of `ci.gate` with `bash -c` in the project root. Then it runs
`lw check` (the project layout), `lw contract --check` when the `api` module is installed, and
`lw qa check` when the `qa` module is installed. It leaves out a step that `ci.gate` already has,
by name or by command. The last step is
`lw test --gate`, with the place, the `--all` and the `--base` of `lw verify`, so the gate holds no
test step of its own. With an installed devbox client and a `.devbox/steps`, that step runs
`devbox verify`, on this machine for `local` and on a devbox host for `devbox-ssh` and
`devbox-runpod`. The gate then leaves each `ci.gate` step that `.devbox/steps` holds to devbox and
prints `verify: devbox runs <names> from .devbox/steps`, so no step runs twice. When `lw test targets
sync` would write another `.devbox/steps`, `lw verify` exits 1 and names that command. On this machine
without devbox, and with `CI=true`, the step is `lw test --gate --direct`. The target is the one of the
flag, else `local` with `CI=true`, else `testing.targets.full`. A remote target never falls back to
this machine.

A step with `on: 'target'` runs on that target through `lw test exec <place> <cmd>`, where the place is `--local`, `--devbox` or `--target <name>`. On a
devbox target that is `devbox run -- bash -c <cmd>`, and on `local` it is this machine. A step
without `on`, or with `on: 'here'`, runs on this machine. Use `on: 'target'` for a check that must
not load the machine that runs the gate.

- **Test impact.** The gate lists the files that changed since the merge base of `HEAD` and
  `base` (`git diff --name-only`), plus untracked files. A step with `when` globs runs only when
  a changed file matches one glob. A step without `when` always runs. `--all` runs every step.
  When git cannot list the changes, the gate prints why and runs every step.
- **Time budget.** A step that runs longer than its budget is `hung`: the gate kills it with its
  process group, and the step fails. The `lw test` step has no budget when it runs `devbox verify`, and the gate prints
  `verify: lw test runs devbox verify on <target> with no budget kill: the devbox watchdog owns its limit`.
  The devbox watchdog stops a hung run (exit 10), a SIGTERM stops it with exit 143, and the next
  `devbox verify` on the same files resumes it from its ledger
  with only the units that did not pass, up to `DEVBOX_MAX_RESUMES` times. A kill by the gate
  would lose that resume. In every other case the `lw test` step keeps its budget, and so does
  each step of `ci.gate`, also one with `on: 'target'`.
- **Parallel steps.** `ci.parallel` steps run at one time (default 1: one after another). A step
  with `after: [<step>, ...]` starts when each named step has ended, whatever its result. `after`
  names only steps before it in `ci.gate`.
- **Report.** The gate prints one line per step with its duration, in config order, as soon as the
  step and every step before it have ended. A failed step also prints the last 40 lines of its
  output. Every step runs, also after a failure. The total is the wall time of the gate.
- **Record and retry.** Each run writes `.lw/verify/record.json`: the commit, the sha256 of each
  changed file, and for each step its command and whether it passed. `lw verify --retry-failed`
  carries a step that passed with the same command when no file changed since the record touches
  it (`when`, or any file for a step without `when`). A carried step prints
  `skip ... passed in the last run, --retry-failed`. The other steps run with the usual test
  impact. Without a record, `--retry-failed` exits 2.
- **Result record.** A red `lw verify` prints one last stdout line:
  `verify: failures {"<step>": {"code": N, "attributable": bool, "failedFiles": [...]}}`. It
  holds one entry per failed or hung step, by step name. A hung step has the code 124. The step
  `lw test` takes `attributable` and `failedFiles` from the record that `lw test` printed (see
  the `testing` module). Each other step has `attributable: false` and no file. A green run
  prints no record. The land command of agent-harness reads this line from its gate log.

```
verify: 3 changed files since main
ok    typecheck    8.2s
skip  docs         -      no changed file matches when
fail  lint         2.0s  exit 1
hung  e2e        900.0s  no end within its 900.0s budget, killed
ok    lw test     26.3s
verify: red in 936.5s
```

## The deploy workflow

`lw ci workflows` writes `deploy.yml` from `deploy/environments.toml` of the `deploy` module. Each
environment with a `branch` gets one job. An environment without a `branch` gets none: it deploys
from a laptop only. With no such environment, or with no environments file, `lw ci workflows`
writes no `deploy.yml` and keeps a file that is there.

- **Triggers.** A push to the branch of an environment, and `workflow_dispatch` with the input
  `environment`, a choice of the environments with a job.
- **Gate.** The `gate` job runs `lw verify --all` on the runner of `ci.runner`. Each environment
  job needs it.
- **Environment job.** The job runs `npx lw deploy run <environment> --apply` after the toolchain
  setup of `gate.yml`. Its `if` takes a push to its branch, or a dispatch that names it. Its
  concurrency group is `deploy-<environment>`, with `cancel-in-progress: false`.
- **Runner.** `runner = "github"` gives `runs-on: ubuntu-24.04`. A `ubicloud-*` label is used as
  it is. `timeout-minutes: 60` ends a job that waits for a runner that never comes.
- **Keys.** The job sets `LW_CI_SECRETS: ${{ toJSON(secrets) }}`: every repository secret, one
  secret per key. `lw deploy run` reads only the keys that its steps declare. GitHub masks each
  value. `lw env push --store github --env ci` writes each key of `.env.ci` as one secret,
  `<KEY>_<ENVIRONMENT>` keys included.
- **Tailnet.** A job whose environment has a `network` step installs tailscale first, which
  starts `tailscaled`, and makes the runner user its operator.
- **Terraform.** A job whose environment has an `infra` step installs terraform with
  `hashicorp/setup-terraform` at version 1.15.8, with the wrapper off.
- **Record.** The run writes its JSON record to `deploy-record.json`, and the step lines go to the
  log. The job uploads the record as the artifact `deploy-record-<environment>`, also after a
  failed run.
- **Permissions.** `contents: write` lets the run push its lock and log refs. `packages: write`
  pushes images to GHCR. `id-token: write` gives a cloud login through OIDC.
- **Drift.** A file that differs from the environments file is kept, unless `--force`. `--check`
  exits 1, and the output names each job that differs: a missing job, a job of an environment
  with no branch, another branch or another runner.

Two environments with one branch, an environment named `gate`, and a branch with a character
other than letters, digits, `.`, `_`, `/` and `-` stop the command with `ci.workflows.deploy`.

## The doctor

`lw ci doctor` checks the environments with a `branch`, the ones that CI deploys. It needs the
`deploy` module, and it reads through `gh`.

| Check | Finding |
|---|---|
| Each key that the steps and the target drivers of an environment require, against `gh secret list` | Names each missing secret. A secret `<KEY>_<ENVIRONMENT>` counts for its environment. |
| The last 5 runs of `deploy.yml` (`gh run list`), and the annotations of each job of a failed run | Names a billing block, the GitHub annotation "recent account payments have failed". GitHub starts no job of the account until the bill is paid, on any runner. Until then, `lw deploy run <environment> --apply` on a workstation deploys. |
| The app installations of the organization, for an environment with a `ubicloud-*` runner | Names a missing Ubicloud GitHub App. When the token cannot list the installations, or the owner is no organization, it says that it cannot check. |

Each line is `<state> <check> <text>`, with the state `ok`, `problem` or `unknown`. A `problem`
gives exit 1.

## The stamp of a run

One CI run computes the stamp once. The `stamp` job of `images.yml` runs
`lw version --env` and gives the four values as job outputs. The `build` job reads them as
`LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` and `LW_BUILT_AT`. No other job runs `lw version`.

- **Tags.** Each image gets the tag `<app>:<release id>`, for example `api:1842-a1b2c3d`. The one
  moving tag is `<app>:buildcache`, the shared layer cache (see "The shared cache"). No image gets
  `latest` or an environment name. A deploy runs `repo@digest`.
- **Build args.** The build passes the four `LW_*` values and `LW_APP_PATH`, the folder of the
  app, as build args. The Dockerfile of each app sets each one as `ENV`, so the kernel of the
  running app reads the stamp of its build. A project Dockerfile keeps the `ARG` and `ENV` lines
  of the stub.
- **Labels.** `org.opencontainers.image.version` holds the version and
  `org.opencontainers.image.revision` holds the commit.
- **Retention.** `registry.buildTag` matches the release id, so `lw ci prune` prunes old release
  tags. A tag of another shape, such as a full sha of an earlier build, protects its manifest.

## Images

Each app of runtime node or python has its own image. A web app has
none: the node app that serves it carries its files. `lw ci workflows` reads the apps from config
section `apps` (`resolveApps` of the kernel, the default apps without one) and writes:

- `<app path>/Dockerfile` from the image stub of the runtime, `stubs/@runtime/node/Dockerfile` or
  `stubs/@runtime/python/Dockerfile`. The Python stub runs `python -m <app>` by default, each `-`
  of the app name as `_`: the default process of a Python app. `lw new` copies the node stub to
  `apps/api/Dockerfile`, so `lw ci workflows` finds that file the same.
- `.dockerignore` at the project root, the build context of every image, from `stubs/.dockerignore`.
  It keeps out `node_modules`, `.venv`, `__pycache__`, `.git`, the `.lw` folder of the root and
  every `.env` file except `.env.example`, so no local secret reaches an image. `lw new` copies it
  too.
- the build matrix of `images.yml`: one `{ name, path }` entry per app. `lw new` writes the matrix
  of `apps/api` only. Run `lw ci workflows --force` after a change to the apps section.

### The layer order

Each stub installs the dependencies before it copies the source, so a code change uploads the
source layers only:

| Step | Node | Python |
|---|---|---|
| Stage `manifests` | Copies `package.json`, `package-lock.json`, `.npmrc`, each `**/package.json`, `vendor/` and `patches/`. Reduces the root manifest and the manifest of each workspace that `package-lock.json` names: sorted keys, and only the scripts that `npm ci` runs (`install`, `prepare`, `prepublish` and `dependencies`, with their `pre` and `post` forms) and each script that they call. | Copies `pyproject.toml`, `uv.lock`, each `**/pyproject.toml` and `vendor/`. Writes the locked third-party packages of the app to `pylock.toml` with `uv export`. |
| Install | `npm ci` on the reduced manifests | `uv pip install --no-deps` of `pylock.toml` into `/app/.venv` |
| Source | `COPY --exclude=vendor . .`, then `npm rebuild --ignore-scripts --script-shell=/bin/true`, which links the commands of the workspace packages | `COPY --exclude=vendor . .`, then `uv sync --frozen --no-dev --no-editable --inexact`, which installs the project packages |
| Stamp | The `LW_*` stamp build args, last | The `LW_*` stamp build args, last |

An edit of another `package.json` script, or of a tool section in `pyproject.toml`, keeps the
dependency layer.

- The Node stub keeps each script that a kept script names as a word, such as `gen` in
  `npm run gen`, also through a chain of scripts and in another manifest. An edit of such a script
  runs the install again.
- `npm ci` skips the `bin` command of a workspace package, because its file comes with the source.
  `npm rebuild` adds the link and the execute bit. npm runs `prepare` in spite of
  `--ignore-scripts`, so `--script-shell=/bin/true` keeps each install script from a second run.
- The source copy leaves `vendor/` out, so the vendored files stay in the install layer. The Python
  stub also gives `uv sync` one `--no-install-package` for each installed vendored package, else uv
  installs it again.
- The Node stub copies the root folder `patches/` before the install, so a `postinstall` such as
  `patch-package` finds its patches.
- An install script that reads another project file, or the `patches/` folder of a workspace, needs a
  `COPY` of it in the `manifests` stage of the Node stub. `patch-package` passes with no folder, so a
  missing `COPY` gives a green build with the unpatched package.
- A Python dependency on a local folder outside `vendor/` needs a `COPY` of that folder in the
  `manifests` stage, and a `COPY --from=manifests` of it before the install. `lw check` accepts both.
- A `package.json` that is no workspace of `package-lock.json`, such as a test fixture, is copied as
  it is. An edit of it runs the install again.
- `pylock.toml` is an experimental format of uv. The stub pins the uv version and passes
  `--preview-features pylock`.
- `COPY --parents` and `COPY --exclude` need the first line, `# syntax=docker/dockerfile:1`, on an
  older Docker.

`lw check` keeps the order with the rules `image.layer-order` and `image.stamp-order` (see
"Dockerfile layers" in the `kernel` README). An existing project keeps its Dockerfile until
`lw ci workflows --force`, which overwrites each stub file.

`pnpm lw-test --live docker --target local modules/ci/ts/tests/live/services/stubs.test.mts`
builds the stubs on a local Docker with a throwaway registry, and needs no account.

### The shared cache

Each build of `images.yml` pushes a second tag, `<image>:buildcache`, with an inline cache
(`--cache-to type=inline`), and reads that tag with `--cache-from`. So a new runner reuses the
dependency layers of the last push. The first build finds no such tag, runs without a cache and
creates it. No release reads the tag. `lw ci prune` keeps it as a moving tag.

## The release workflow

`release.yml` runs on a tag `v*`. The `gate` job runs `lw verify --all`. The `release` job takes
the section of the version of the tag from `CHANGELOG.md` (`## 1.5.0 (2026-11-20)` up to the next
`## ` heading), and runs `gh release create <tag> --notes-file <section>`. A version with no
section in `CHANGELOG.md` fails the job. `lw release` of the `release` module writes the section.

## The local runner

`lw ci run` reads the workflow YAML and runs its jobs in `needs` order, with the same `if:` gates,
`env:`, matrix, outputs, `$GITHUB_OUTPUT` and `$GITHUB_ENV` as Actions. Each `run:` step runs with
`bash --noprofile --norc -eo pipefail` in a temp workspace.

- **Expressions.** The subset is the contexts `github`, `env`, `secrets`, `vars`, `matrix`, `steps`,
  `needs`, `runner` and `inputs` (each input is null here, except in a reusable workflow); the operators `==`, `!=`, `&&`, `||`, `!`; the functions `success()`,
  `failure()`, `always()`, `contains`, `startsWith`, `format`, `toJSON` and `fromJSON`. Anything
  else fails before a step runs.
- **Actions.** `actions/checkout` copies the tracked files and the untracked files that git does
  not ignore into the workspace. `actions/setup-node` checks that this Node has the major version
  of `node-version`. `astral-sh/setup-uv` checks that `uv` runs. `actions/upload-artifact` copies `path` into a folder of the run, and
  `actions/download-artifact` copies the artifact `name`, or each artifact that matches `pattern`,
  into `path`. `docker/setup-buildx-action` checks that `docker buildx` runs.
  `docker/build-push-action` runs `docker buildx build` in the workspace with the inputs `context`,
  `file`, `platforms`, `push`, `load`, `provenance`, `tags`, `labels`, `build-args`, `target`,
  `cache-from` and `cache-to`, and gives the outputs `digest`, `imageid` and `metadata`. A
  `type=gha` cache has no service here: the build runs without it and says so. A pushed build
  without a digest fails the step. `hashicorp/setup-terraform` needs `terraform_version` and
  `terraform_wrapper: false`, and fails when this machine's `terraform version -json` differs, so a
  local run writes state that CI can read. Each tool runs from the PATH of the step env. Any other
  `uses:` fails before a step runs, with the name of the action.
- **Variables.** `vars.X` comes from the repository variables: `lw ci run` reads them with
  `gh variable list --json name,value`. A variable that GitHub does not hold is empty, as on
  Actions, and the log names it. When `gh` cannot answer, the run stops with `ci.run.vars`.
- **Reusable workflows.** A job with `uses: ./.github/workflows/<file>.yml` runs the jobs of that
  file here, in `needs` order. The file needs `on.workflow_call`. `with:` gives its `inputs`, with
  the `default` of each input; a missing `required` input stops the run with `ci.run.inputs`.
  `secrets: inherit` passes every secret; a map passes the named values. The job's outputs are the
  `on.workflow_call.outputs`, read over the `jobs` context of the callee. The log names a callee job
  `<caller>/<job>`. A remote reusable workflow (`owner/repo/...@ref`), a matrix on a calling job and
  more than 4 levels of calls fail the audit.
- **Secrets.** `secrets.X` comes from the secret source that the CLI passes: the store driver of
  the `secrets` module. A missing key fails the run and names the key. The runner replaces each
  secret value in the log with `***`.

## Registry retention

`lw ci prune [--apply] [--registry <driver>]` reads the manifests of each repository in
`ci.registry.repositories` and plans which survive. Without `--apply` it deletes nothing. The
rules run in order, and the first match wins:

| Rule | Kept | When |
|---|---|---|
| `moving-tag` | yes | A tag does not match `buildTag` (`production`, `live`, `buildcache`, a tag pushed by hand). |
| `live` | yes | A running deployment pins the digest (capability `live`). |
| `undated` | yes | The update time is unreadable. |
| `recent` | yes | The manifest is younger than `days`. |
| `floor` | yes | The manifest is among the `keepNewest` newest. |
| `untagged`, `stale` | no | Any other manifest. |

The digest breaks a tie in time, so a rehearsal and an apply give the same floor. When every
manifest lists its layers, the sizes count a shared layer once.

Driver kind `ci.registry`, spec version `1`, contract `registryContract` in
`@launchwrighthq/ci/testing`:

| Driver | Capabilities | Config keys | API |
|---|---|---|---|
| `ghcr` | none | `token` (`read:packages`, `delete:packages`), `owner`, `ownerType` (`org`), `url` | GitHub packages API: a package version is a manifest. GitHub frees the bytes itself. |
| `docr` | `live`, `gc` | `token`, `registry`, `url` | DigitalOcean registry API. `live` reads the digests that each app of the account pins in its spec, its active deployment and its deployment in progress. After a deletion, `gc` starts one garbage collection. |
| `fake` | `live`, `gc` | `repositories`, `live` | Manifests in memory. |

A missing repository is `ci.registry.not-found`. Other errors are `ci.registry.auth`,
`.unavailable`, `.http` and `.read`. No message holds a credential.

## Example

```ts
import { createApp } from '@launchwrighthq/kernel';
import { ciProvider, verifyCommand } from '@launchwrighthq/ci';
import { testingProvider } from '@launchwrighthq/testing';

const app = createApp({
  providers: [testingProvider, ciProvider],
  config: {
    ci: {
      runner: 'ubicloud',
      gate: [
        { name: 'typecheck', cmd: 'npm run typecheck' },
        { name: 'lint', cmd: 'npx eslint .', budgetMs: 120_000 },
        { name: 'docs', cmd: 'npm run docs:check', when: ['docs/**'] },
      ],
    },
  },
});
await app.boot();
const code = await verifyCommand.run([], { app, cwd: process.cwd(), out: console.log, err: console.error });
```

`lw ci workflows` then writes the stubs with `runs-on: ubicloud-standard-4`. On each pull request,
the `gate` workflow runs `lw verify --no-test`, `lw test` in `testShards` shard jobs, and a count
job. The test jobs and the count job install uv and run `uv sync --all-packages --frozen` when the
project has `uv.lock`. Each test job keeps `.lw/test-runs/remote/record.json` in its artifact
`lw-test-record-<shard>`. The count job reads the record file of each shard, writes
`lw test --list --count` to `count.txt`, and fails when the planned files of the shards do not add
up to that number. It uploads the shard records and `count.txt` as the artifact `lw-test-record`,
which the `actions` test target downloads. The runner consumes each log line that starts with
`::`, so the target cannot read a record from the run log. The `actions` test target starts the workflow with the input
`lw_test_args`, a JSON list of `lw test` arguments; without it the tests run with `--all`. The input `lw_dispatch_id` names the run (`gate lw test <id>`) and its concurrency group, so the target finds its own run and two dispatches never cancel each other. Each job stops after 45 minutes, so a step
past its 30-minute budget is reported as `hung` by the gate itself.

## Links

- Reference: [ci](../../docs/site/reference/modules/ci.md).
- Guide: [CI](../../docs/site/operations/ci.md).
