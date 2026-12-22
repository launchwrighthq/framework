---
title: CI
sources:
  - modules/ci/README.md
  - modules/ci/ts/src/config.mts
  - modules/ci/ts/src/index.mts
  - modules/ci/ts/src/commands/ci.command.mts
  - modules/ci/ts/src/commands/verify.command.mts
  - modules/ci/ts/src/services/gate.mts
  - modules/ci/ts/src/services/record.mts
  - modules/ci/ts/src/services/stubs.mts
  - modules/ci/ts/src/services/retention.mts
  - modules/ci/ts/src/services/github.mts
  - modules/ci/ts/src/services/runner.mts
  - modules/ci/ts/src/drivers/registry/contract.mts
  - modules/ci/ts/src/drivers/registry/fake.mts
  - modules/ci/ts/src/testing/index.mts
  - modules/ci/stubs/.github/workflows/gate.yml
  - modules/ci/stubs/.github/workflows/release.yml
  - modules/ci/stubs/.github/workflows/images.yml
  - modules/ci/ts/src/services/deploy-workflow.mts
  - modules/ci/ts/src/services/deploy-facts.mts
  - modules/ci/ts/src/services/doctor.mts
  - modules/ci/stubs/apps/api/Dockerfile
  - modules/ci/stubs/@runtime/node/Dockerfile
  - modules/ci/stubs/@runtime/python/Dockerfile
  - modules/ci/stubs/.dockerignore
synced:
  commit: f4cf8c0e3
  hash: sha256:552b6b1b4bbf1a14db7124a95e351e0f7245188977b0725f2a8ffff7a28b0ae4
---

# CI

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Writing the Workflows](#writing-the-workflows)
  - [Choosing the Runner](#choosing-the-runner)
  - [The Four Workflows](#the-four-workflows)
  - [The Image Layers](#the-image-layers)
  - [The Deploy Workflow](#the-deploy-workflow)
- [Running the Gate](#running-the-gate)
  - [Listing the Gate Steps](#listing-the-gate-steps)
  - [Test Impact](#test-impact)
  - [Budgets and Parallel Steps](#budgets-and-parallel-steps)
  - [Retrying a Failed Gate](#retrying-a-failed-gate)
- [Running a Workflow Locally](#running-a-workflow-locally)
- [Pruning the Registry](#pruning-the-registry)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `ci` module gives a project its CI. It writes four GitHub Actions workflows, runs a workflow
on your machine, prunes old images from the container registry and gives the gate `lw verify`.
The gate is one command that runs the same checks on your machine and in CI. This page sets up CI
for the `podcasts` project: a gate with three checks, workflows on a Ubicloud runner, a local run of
the gate workflow and a registry that keeps the last two weeks of images.

## Adding the Module {#adding-the-module}

The module needs `kernel` and `testing`, which owns `lw test`. Add it to the `podcasts` project:

```bash
lw add ci
```

The module adds no env key. The config section is `ci`. With no keys, the runner is `github`, the
workflows go to `.github/workflows` and the gate has no step of its own.

## Writing the Workflows {#writing-the-workflows}

`lw ci workflows` writes the four workflow files to the folder of `ci.workflows`. It writes a
missing file and keeps a file that you changed:

```bash
lw ci workflows
```

Each line names the state of a file: `written`, `same` or `kept`. A `kept` line ends with a note
that `--force` overwrites the file. `--check` writes nothing and exits 1 when a file is missing or
differs, so a CI job can check that the files stay current.

### Choosing the Runner {#choosing-the-runner}

The config key `runner` sets the `runs-on` line of every job. `podcasts` runs on Ubicloud:

```ts
modules: {
  // ...
  ci: {
    runner: 'ubicloud',
    testShards: 4,
  },
},
```

| `runner` | `runs-on` |
|---|---|
| `github` | `ubuntu-24.04` |
| `ubicloud` | `ubicloud-standard-4` |
| `self-hosted` | the `labels` that you list. At least one label is required. |

`labels` replaces the label of `github` and `ubicloud` too. A label holds letters, digits, `.`, `_`
and `-`. After a change of `runner`, run `lw ci workflows --force` to rewrite the files.

### The Four Workflows {#the-four-workflows}

| File | Runs | What it does |
|---|---|---|
| `gate.yml` | On a push to `main`, a pull request and a manual dispatch | The `verify` job runs `lw verify --no-test`. The `test` job runs `lw test` in `testShards` shards. The `test-count` job checks that the shards cover every planned test file. |
| `release.yml` | On a tag `v*` | The `gate` job runs `lw verify --all`. The `release` job creates a GitHub release with the `CHANGELOG.md` section of the tag version as its notes. |
| `images.yml` | On a push to `main` that touches `apps/`, `packages/` or `package-lock.json` | The `stamp` job runs `lw version --env`. Builds one image per app in the matrix, pushes it to GHCR and tags it `<app>:<release id>`. The matrix has one `{ name, path }` entry per `node` and `python` app. |
| `deploy.yml` | On a push to the branch of an environment and a manual dispatch | The `gate` job runs `lw verify --all`. Then one job per environment with a branch runs `lw deploy run <environment> --apply`. See [The Deploy Workflow](#the-deploy-workflow). |

The `stamp` job checks out the full history (`fetch-depth: 0`) and gives `version`, `release`,
`commit` and `built_at` to the later jobs as job outputs. Each image gets the build args
`LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` and `LW_BUILT_AT`, and the labels
`org.opencontainers.image.version` and `org.opencontainers.image.revision`. The one moving tag of an
image is `buildcache`, which no release reads. See [Versioning and Releases](./versioning.md).

Each app of runtime `node` or `python` has its own image. A `web` app has none, because the `node`
app that serves it carries its files. `lw ci workflows` writes `<app path>/Dockerfile` for each such
app of the `apps` section when it is missing, from the image stub of the runtime. Its `ARG` and
`ENV` lines give the four variables and `LW_APP_PATH` to the app. The Python stub runs
`python -m <app>` by default, with each `-` of the app name as `_`. Run
`lw ci workflows --force` after a change to the `apps` section, so the build matrix of `images.yml`
follows it.

The build context of every image is the project root. `lw new` and `lw ci workflows` write
`.dockerignore` there. It keeps out `node_modules`, `.venv`, `__pycache__`, `.git`, the `.lw`
folder of the root and every `.env` file except `.env.example`. So the image installs its own
packages, and no local secret reaches it.

The files belong to the project after you write them. Change a stub when the project has another
default app.

### The Image Layers {#the-image-layers}

Each Dockerfile installs the dependencies before it copies the source. So a change in
`apps/api/src/` uploads the source layers of the `podcasts` API only, and each node pulls only those.
This is the order of the Node file:

```text
# syntax=docker/dockerfile:1
FROM node:22-slim AS manifests
WORKDIR /manifests
COPY --parents package.json package-lock.json .npmr[c] **/package.json vendo[r] patche[s] ./
# A script here keeps only the install scripts of each package.json, and the scripts that they call.

FROM node:22-slim
WORKDIR /app
COPY --from=manifests /manifests ./
RUN npm ci
COPY --exclude=vendor . .
RUN npm rebuild --ignore-scripts --script-shell=/bin/true
ARG LW_RELEASE
```

The Python file writes the locked third-party packages to `pylock.toml` in its `manifests` stage and
installs them. Then it copies the source, and `uv sync` installs the project packages. An edit of a
`package.json` script such as `dev`, or of a tool section in `pyproject.toml`, keeps the dependency
layer. An edit of a script that an install script calls runs the install again.

`npm ci` runs before the source is there, so it skips the `bin` commands of your workspace packages.
`npm rebuild` links them after the copy, and `--script-shell=/bin/true` keeps the install scripts
from a second run. The source copy leaves `vendor/` out, because the install layer holds it already.
Put a new step of your own, such as `RUN npx lw build client`, after `npm rebuild`.

> [!NOTE]
> The install also gets the root folder `patches/`, for a `postinstall` such as `patch-package`. An
> install script that reads another project file, or the `patches/` folder of a workspace, needs a
> `COPY` of it in the `manifests` stage. `patch-package` passes with no folder, so a missing `COPY`
> gives a green build with the unpatched package.

`lw check` refuses a Dockerfile that installs after it copies the source. See
[The Image Rules](../getting-started/lw-cli.md#image-rules).

A CI runner starts with an empty Docker cache. So each build of `images.yml` also pushes the tag
`<app>:buildcache`, and the next build reads its layers. The first build finds no such tag and runs
without a cache.

### The Deploy Workflow {#the-deploy-workflow}

`lw ci workflows` writes `deploy.yml` from `deploy/environments.toml` of the `deploy` module. Each
environment with a `branch` gets one job, on the runner that its `runner` names: `github` gives
`ubuntu-24.04`, and a `ubicloud-*` label stays as it is. A project with no such environment gets
no `deploy.yml`, and `lw ci workflows` keeps a file that is there.

Each job passes every repository secret to the run in `LW_CI_SECRETS`, one secret per key. It ends
after `ci.deployTimeoutMinutes` (default 60 minutes), also when it waits for a runner that never comes. A job whose environment has a
`network` step installs tailscale before the run, and one with an `infra` step installs terraform.
The job uploads the JSON record of the run as
the artifact `deploy-record-<environment>`, also after a failed run. GitHub keeps it 14 days. A
failed upload does not fail the job. The run log of the environment keeps the record too. `--check` names each job that
differs from the environments file. [Deployment](../getting-started/deployment.md#deploying-from-ci)
sets up the `podcasts` jobs.

`lw ci doctor` names the reason that a deploy job cannot start, and reads no value:

```bash
lw ci doctor
```

It names each key that an environment requires and the repository secrets lack. It names a billing
block in the last 5 runs of `deploy.yml`: GitHub then starts no job of the account on any runner.
In that case, `lw deploy run <environment> --apply` on a laptop deploys. For a `ubicloud-*` runner,
it checks that the Ubicloud GitHub App is installed on the organization. A `problem` line gives
exit 1.

## Running the Gate {#running-the-gate}

`lw verify` runs the steps of `ci.gate`, then `lw test`. The same command runs in the `verify` job
of CI and at your desk, so a green gate on your machine predicts a green gate in CI. The gate and each `lw` step of it
evaluate the config with the shell only, never with your local env file.

### Listing the Gate Steps {#listing-the-gate-steps}

A step has a `name`, a `cmd` and optional `when`, `budgetMs`, `after` and `on`. The command runs with
`bash -c` in the project root. Two steps cannot share a name. `podcasts` has three steps:

```ts
ci: {
  runner: 'ubicloud',
  gate: [
    { name: 'typecheck', cmd: 'npm run typecheck' },
    { name: 'lint', cmd: 'npx eslint .', budgetMs: 120_000 },
    { name: 'docs', cmd: 'npm run docs:check', when: ['docs/**'] },
  ],
},
```

After the steps of `ci.gate`, the gate runs `lw check`, which fails on a project file outside the
layout. It runs `lw contract --check` when the `api` module is installed, and `lw qa check` when
the `qa` module is installed. The gate leaves out a step that `ci.gate` already has, by name or by
command. The last step is `lw test --gate`, so the gate holds no test step of its own.
When that step runs `devbox verify`, it runs every step of `.devbox/steps`, which
`lw test targets sync` writes from your test folders and `ci.gate`. The gate then leaves each
`ci.gate` step in that file to devbox, and prints its name. A step with
`on: 'target'` runs on the test target through `lw test exec`, so a heavy check does not load the
machine that runs the gate. A step with no `on` runs on this machine. The target is the one of
`--local`, `--devbox` or `--target`, else `local` when `CI=true`, else `testing.targets.full`. A
remote target never falls back to this machine.

```bash
lw verify
```

The gate prints one line per step. For a change of three files outside `docs/`, the `docs` step
skips, because no changed file matches its glob:

```text
verify: 3 changed files since main
ok    typecheck    8.2s
ok    lint         2.0s
skip  docs       -      no changed file matches when
ok    lw test     26.3s
verify: green in 36.9s
```

A failed step prints the last 40 lines of its output under its line. Every step runs, also after a
failure, so one run reports all of them. The gate exits 0 when every step is `ok` or `skip`.

A red gate prints the result record as its last line. It holds one entry per failed or hung step:

```bash
verify: failures {"lint": {"code": 1, "attributable": false, "failedFiles": []}}
```

A hung step has the code 124. The step `lw test` takes `attributable` and `failedFiles` from the
record that `lw test` prints. Each other step names no file. The land command of the agent harness
reads this line from its gate log.

### Test Impact {#test-impact}

The gate lists the files that changed since the merge base of `HEAD` and `ci.base`, plus the
untracked files. A step with `when` globs runs only when a changed file matches one glob. A step
without `when` always runs. `--base <ref>` compares with another ref, and `--all` runs every step.
When git cannot list the changes, the gate prints why and runs every step.

### Budgets and Parallel Steps {#budgets-and-parallel-steps}

A step that runs longer than its budget is `hung`. The gate kills it with its process group, and the
step fails. The budget is the `budgetMs` of the step, else `ci.budgetMs` (1800000, 30 minutes).
The gate sends SIGTERM first, and SIGKILL `ci.killGraceMs` later (default 2000).

The `lw test` step has no budget kill when it runs `devbox verify`, on this machine or on a devbox
host. The gate prints `verify: lw test runs devbox verify on <target> with no budget kill`. The devbox
watchdog owns the limit of that run, and its stop resumes from the ledger with the files that did not
pass. Without devbox, `lw test` keeps its budget. Every step of `ci.gate` that the gate runs itself
keeps its budget.

A git query of the
gate, such as the diff of test impact, has the budget `ci.captureTimeoutMs` (default 60000).

`ci.parallel` sets how many steps run at one time. The default is 1: one after another. A step with
`after` waits for the named steps, whatever their result. `after` names only steps before it in
`ci.gate`. `podcasts` runs the type check and the lint together, and the docs check after both:

```ts
ci: {
  parallel: 2,
  gate: [
    { name: 'typecheck', cmd: 'npm run typecheck' },
    { name: 'lint', cmd: 'npx eslint .' },
    { name: 'docs', cmd: 'npm run docs:check', when: ['docs/**'], after: ['typecheck', 'lint'] },
  ],
},
```

The report keeps the config order. A line appears as soon as its step and every step before it
have ended.

### Retrying a Failed Gate {#retrying-a-failed-gate}

Each run writes `.lw/verify/record.json`: the commit, the sha256 of each changed file and, for each
step, its command and whether it passed. After a red run, fix the failing file and run:

```bash
lw verify --retry-failed
```

A step that passed carries over when no file that changed since the record touches it. A carried
step prints `skip` with the reason `passed in the last run, --retry-failed`. The other steps run
with the usual test impact. Without a record, `--retry-failed` exits 2. `--no-test` leaves out the
`lw test` step, as the `verify` job of `gate.yml` does.

## Running a Workflow Locally {#running-a-workflow-locally}

`lw ci run` runs a workflow on your machine, so you find a broken job before you push. The
argument is a name in `ci.workflows` or a path:

```bash
lw ci run gate
lw ci run gate --job verify
```

The runner reads the YAML and runs the jobs in `needs` order, with the `if:` conditions, `env:`,
the matrix, the outputs, `$GITHUB_OUTPUT` and `$GITHUB_ENV` of Actions. Each `run:` step runs with
`bash --noprofile --norc -eo pipefail` in a temporary workspace. `--job` runs one job and the jobs
that it needs, `--event` names the event, `--base-ref` sets the base ref and `--keep` keeps the
workspace. A step runs for its `timeout-minutes`, else for 360 minutes, the default of Actions.
After that time, the runner kills the step and the step fails. The `docker/build-push-action` shim
gives one `docker buildx build` the budget `ci.buildTimeoutMs` (default 3600000, 60 minutes).

The runner supports a fixed set of actions: `actions/checkout`, `actions/setup-node`,
`astral-sh/setup-uv`, `actions/upload-artifact`, `actions/download-artifact`,
`docker/setup-buildx-action`, `docker/build-push-action` and `hashicorp/setup-terraform`. A step
that uses another action fails before it runs, and the message names the action. An expression that
the runner does not know fails the same way.

Two sources fill the context of the run. `secrets.X` comes from the store driver of the `secrets`
module. A missing key fails the run and names the key. The runner shows each secret value as `***`
in the log. `vars.X` comes from `gh variable list`. When `gh` cannot answer, the run stops with
`ci.run.vars`. A job with `uses: ./.github/workflows/<file>.yml` runs that file here too.

> [!NOTE]
> A local `type=gha` cache has no service. The build runs without it and the log says so.

## Pruning the Registry {#pruning-the-registry}

Every merge to `main` pushes a new image. `lw ci prune` removes the old ones. Name the repositories
and the policy. `podcasts` keeps every image of the last 14 days and the 5 newest:

```ts
ci: {
  registry: {
    default: 'ghcr',
    drivers: { ghcr: { token: process.env['GHCR_TOKEN'] ?? '', owner: 'acme' } },
    repositories: ['podcasts-api'],
    days: 14,
    keepNewest: 5,
  },
},
```

Without `--apply`, the command is a rehearsal and deletes nothing:

```bash
lw ci prune
lw ci prune --apply
```

The first lines of the rehearsal state the policy and the mode:

```text
registry ghcr: keep 14 days, the 5 newest, every moving tag
mode: rehearsal, nothing is deleted (--apply deletes)
```

One line per manifest follows, with the verdict, the short digest, the rule and the tags. The
rules run in order, and the first match wins:

| Rule | Kept | When |
|---|---|---|
| `moving-tag` | yes | A tag does not match `registry.buildTag` (`production`, `live`, `buildcache`, a tag that you pushed by hand). |
| `live` | yes | A running deployment pins the digest. Only a driver with the `live` capability has this rule. |
| `undated` | yes | The update time is unreadable. |
| `recent` | yes | The manifest is younger than `days`. |
| `floor` | yes | The manifest is among the `keepNewest` newest. |
| `untagged`, `stale` | no | Any other manifest. |

`buildTag` is the pattern of a tag that the pipeline mints for each build. The default,
`^[1-9][0-9]{0,8}-[0-9a-f]{7}$`, is a release id such as `1842-a1b2c3d`. The `ghcr` and `docr` drivers manage the registry. `docr`
has the `live` capability, which reads the digests that each App Platform app pins, and the `gc`
capability, which starts one garbage collection after a deletion. A missing repository fails with
`ci.registry.not-found`.

## Testing {#testing}

The `fake` registry holds manifests in memory, so a test runs a real prune with no network. This
test of the `podcasts` retention policy applies a prune and reads what the fake removed:

```ts
import { prune } from '@launchwrighthq/ci';
import { FakeRegistry } from '@launchwrighthq/ci/testing';
import { describe, expect, it } from 'vitest';

const NOW = Date.parse('2026-11-14T12:00:00Z');
const day = (n: number): string => new Date(NOW - n * 86_400_000).toISOString();
const digest = (c: string): string => `sha256:${c.repeat(64)}`;

describe('registry retention', () => {
  it('deletes an old image that no rule keeps', async () => {
    const registry = new FakeRegistry({
      repositories: {
        'podcasts-api': [
          { digest: digest('a'), tags: ['1842-aaaaaaa'], updatedAt: day(1) },
          { digest: digest('b'), tags: ['1700-bbbbbbb'], updatedAt: day(40) },
          { digest: digest('c'), tags: [], updatedAt: day(50) },
        ],
      },
    });

    await prune(registry, { repositories: ['podcasts-api'], days: 14, keepNewest: 1, buildTag: /^[1-9][0-9]{0,8}-[0-9a-f]{7}$/, now: NOW, apply: true, out: () => undefined });

    expect(registry.removed).toEqual([
      { repository: 'podcasts-api', digest: digest('b') },
      { repository: 'podcasts-api', digest: digest('c') },
    ]);
  });
});
```

`@launchwrighthq/ci/testing` also gives `registryContract`, the contract suite that every registry
driver passes. The real drivers replay recorded HTTP, so no test calls GHCR or DigitalOcean.

## Reference {#reference}

- [Module ci](../reference/modules/ci.md): the config keys and the commands `lw ci workflows`, `lw ci run`, `lw ci prune`, `lw ci doctor` and `lw verify`.
- [Driver kind registry](../reference/drivers/ci-registry.md): the registry contract of `ghcr`, `docr` and `fake`.
- [Deployment](../getting-started/deployment.md): the `deploy.yml` workflow and the deploy module.
- [Ops](ops.md): the cost report and the alert relays for the fleet that CI deploys to.
