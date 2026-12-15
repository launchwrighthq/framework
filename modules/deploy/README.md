# deploy

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `deploy` module puts a built image on servers and tells what runs there. It gives deploy
targets, server providers, a rollout with a digest check and a health gate, tenant folders, a
release log and an autoscaler with a spend cap. `lw deploy run` runs the ordered steps of one
environment, from a laptop or from CI.

| Side                       | Package                      | Import                                                                      |
| -------------------------- | ---------------------------- | --------------------------------------------------------------------------- |
| TS                         | `@launchwrighthq/deploy`     | `import { DEPLOY, deployProvider } from '@launchwrighthq/deploy'`           |
| TS, the AWS driver classes | `@launchwrighthq/deploy/aws` | `import { AwsTarget, AwsServerProvider } from '@launchwrighthq/deploy/aws'` |

There is no Python side.

## What it gives

| Part              | Exports                                                                                                                                                                                                                                                                                               |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deploy targets    | `DEPLOY_TARGETS` token, `TargetManager`, `DeployTarget` (kind `target`, spec version `1`)                                                                                                                                                                                                             |
| Server providers  | `DEPLOY_SERVERS` token, `ServerManager`, `ServerProvider` (kind `server`, spec version `1`)                                                                                                                                                                                                           |
| Deploy service    | `DEPLOY` token, `DeployService`: plan, apply, status, rollback, tenants, autoscaler                                                                                                                                                                                                                   |
| Deploy steps      | `DEPLOY_STEPS` token, `DeployStepManager`, `DeployStep` (kind `deploy.step`, spec version `1`), `outputsOf`, the step classes `TailscaleStep`, `InfraStep`, `ImagesStep`, `MigrateStep`, `PrepareStep`, `ReleaseStep`, `VerifyStep`, `CommandStep`, `FakeStep`                                        |
| Environments file | `ENVIRONMENTS_FILE`, `loadEnvironments`, `parseEnvironments`, `pickEnvironment`                                                                                                                                                                                                                       |
| Deploy run        | `deployRun`, `runEnvironment`, `selectSteps`, `missingRunKeys`, `RunRecord`, `RunStore`, `gitRunStore`, `rollbackRun`, `checkCommit`                                                                                                                                                                  |
| Image inputs      | `appInputs`, `inputHash`, `checkImageCoverage`, `COVERAGE_ROOTS`, `dockerRegistry`, `REGISTRY_KEYS`                                                                                                                                                                                                   |
| Rollout           | `rollout(plan, ops, gate)` over a `NodeOps` interface                                                                                                                                                                                                                                                 |
| Fleet file        | `targetsFile` zod schema, `loadTargets`, `parseTargets`                                                                                                                                                                                                                                               |
| Tenant folders    | `listTenants`, `activeTenants`, `setTenantActive`                                                                                                                                                                                                                                                     |
| Autoscaler        | `Autoscaler`, `LoadSignal`                                                                                                                                                                                                                                                                            |
| Terraform         | `TerraformRunner`, `CliTerraformRunner`, `refuseLocalState`                                                                                                                                                                                                                                           |
| SSH               | `SshClient`, `Ssh2Client` (on `ssh2`)                                                                                                                                                                                                                                                                 |
| Command           | `deployCommand`: `lw deploy run <environment>`, `lw deploy plan\|apply\|status\|rollback [target]`, `lw deploy tenant`, `lw deploy node prepare`                                                                                                                                                      |
| Testing           | `@launchwrighthq/deploy/testing`: `runDeployStepContract`, `runTargetContract`, `stepContext`, `targetContract`, `serverContract`, `FakeSshClient`, `FakeDockerHost`, `fakeNodes`, `FakeTerraform`, `FixedLoadSignal`, `FakeRegistry`, `FakeDocker`, `FakeProcesses`, `FakeTailnet`, `FakeMigrations` |

## Deploy runs

`lw deploy run <environment>` runs the steps of one environment of `deploy/environments.toml` in
order. Without `--apply` it plans each step and changes nothing. With `--apply` it applies each
step whose plan is not `unchanged`. A laptop and a CI job run the same command. `lw new` and
`lw add deploy` write `deploy/environments.toml` with a `production` environment that has no
branch, so only an operator deploys it until the file names one.

### The environments file

```toml
[environments.production]
branch = "main"                  # the CI trigger, and the origin branch of the commit rule
runner = "ubicloud-standard-4"   # or "github", the default
targets = ["control", "web"]     # names of deploy/targets.toml, in release order

[[environments.production.steps]]
kind = "network"

[[environments.production.steps]]
kind = "images"
repository = "ghcr.io/acme"

[[environments.production.steps]]
kind = "migrate"

[[environments.production.steps]]
kind = "release"

[[environments.production.steps]]
kind = "verify"
health = ["https://app.example.com/health"]

[environments.staging]
branch = "staging"
extends = "production"
targets = ["staging"]
```

| Field             | Default      | Meaning                                                                                                                                                                                       |
| ----------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `branch`          | none         | The branch whose push deploys the environment in CI, and the origin branch of the commit rule. An environment without a branch gets no CI job and no origin check.                            |
| `runner`          | `github`     | `github` or a `ubicloud-*` label. `lw ci workflows` reads it.                                                                                                                                 |
| `targets`         | `[]`         | Target names of the targets file, in release order. A name that the targets file lacks fails with `deploy.environments.target`.                                                               |
| `steps`           |              | The steps in run order. Each entry has `kind`, an optional `name` (default: the kind), an optional `targets` and the settings of its kind. Two steps of one kind need two names.              |
| `steps[].targets` | every target | The targets that the step runs over, a subset of the environment's `targets`. See "Steps scoped to targets".                                                                                  |
| `extends`         | none         | The environment whose steps, targets and runner this one copies. The fields of the environment replace the copied ones. `branch` is never copied, so one push never deploys two environments. |

An environment name and a step name hold lower case letters, digits and `-`. A missing file gives
`deploy.environments.missing`. A bad field gives `deploy.environments.invalid`, which names the
file, the environment and the field. An unknown environment gives `deploy.environments.unknown`
with the known names.

### Step kinds

Each kind is a driver of `DeployStepManager`. The run builds a new step for each run from the
settings of its entry. An unknown kind fails with `deploy.step.kind`, and a bad setting with
`deploy.step.config`, which names the environment, the step and the setting.

| Kind          | Plan                                                                                                                                                                                                                                       | Apply                                                                                                                                                                           | Settings                                                                                                                                                                                                   | Keys                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `network`     | `tailscale status --json`. `unchanged` when this machine is on the tailnet.                                                                                                                                                                | `tailscale up --auth-key=file:<file>`, from a temporary file of mode 0600. A CI run that joined runs `tailscale logout` at the end of the run.                                  | `tailscale` (default `["tailscale"]`), `hostname`                                                                                                                                                          | `TAILSCALE_AUTHKEY`                                                                               |
| `infra`       | For each root: refuses a local `terraform.tfstate` and a root with no `backend` or `cloud` block (not with `localState`), then `terraform init` and `terraform plan` to a saved plan file.                                                 | `terraform apply` of each saved plan. The outputs of root `<folder>` go to later steps as `infra.<folder>.<output>`.                                                            | `roots` (required), `backend` (each entry `-backend-config=key=value`), `localState` (default `false`), `requires`, `terraformTimeoutMs` (default 3600000, the budget of one Terraform call)               | The keys of `requires`                                                                            |
| `images`      | The input hash of each app of the release targets, and whether the registry holds the tag. See "Images".                                                                                                                                   | Builds and pushes the missing images only.                                                                                                                                      | `repository` (required), `registry` (`ghcr` or `docr`, default `ghcr`), `platforms` (default `["linux/amd64"]`), `inputs`, `build`, `extra`, `ignore`, `check` (see "Pre-push image check"), `targetsFile` | `GHCR_USER`, `GHCR_TOKEN`, or `DIGITALOCEAN_TOKEN` for `docr`                                     |
| `migrate`     | `lw db pending`: exit 0 is `unchanged`, exit 1 lists the pending migrations, and exit 3 fails with `deploy.step.migrate.unknown`, because the database holds a migration that the commit lacks.                                            | `lw db migrate`.                                                                                                                                                                | `lw` (default `["npx", "--no-install", "lw"]`), `database` (an `infra.<root>.<output>` that holds the database URL)                                                                                        | `DATABASE_URL`, or none with `database`                                                           |
| `prepare`     | For each fixed node of each target with the `prepare` capability: the pinned Docker and the target folder, and the registry login for pulls. On an `ssh-nodes` target, it checks SSH and `sudo -n true` on each node and installs nothing. | Installs Docker as `lw deploy node prepare` does, and runs `docker login` on the node with the read token on stdin.                                                             | `registry` (default `ghcr.io`), `login` (default `true`), `install` (default `true`; `false` leaves Docker to a node that keeps it itself, and the step only logs in)                                      | `DEPLOY_SSH_KEY`, `DEPLOY_HOST_KEYS`, and `GHCR_USER` with `GHCR_READ_TOKEN` when `login` is true |
| `release`     | `DeployService.plan` for each target, in the environment order, with the ref and the digest of each app from the `images` step. A target with no compose stack (`ssh-nodes`) prints `<target>: no compose stack`.                          | `DeployService.apply` and then `status`, one target at a time. A stopped rollout fails the step with `deploy.step.release.stopped`, and the targets after it stay as they were. | `services` (see "Release phases")                                                                                                                                                                          | The keys of the target drivers, see below                                                         |
| `verify`      | The same checks as apply. `unchanged` when every check holds and every tag is in place.                                                                                                                                                    | Checks that every node runs the release digest of each app, and that each `health` URL answers 200. Then it moves the environment tag to each released digest.                  | `health`, `tag` (default: the environment name), `targetsFile`                                                                                                                                             | none                                                                                              |
| `host-script` | Lists each script and node. It contacts a node only for the `creates` check.                                                                                                                                                               | Copies the files to each node and runs the scripts in order over the SSH of the target. See "Host scripts".                                                                     | `scripts` (required), `files`, `base`, `env`, `dir`, `outputs`, `secretOutputs`                                                                                                                            | `DEPLOY_SSH_KEY`, `DEPLOY_HOST_KEYS`                                                              |
| `compute`     | Runs the local command when every read output is known, and compares each file with its node.                                                                                                                                              | Writes the files that differ. See "The compute step and computed keys".                                                                                                         | `run` (required), `reads`                                                                                                                                                                                  | none                                                                                              |
| `host-env`    | Compares the sha256 of the wanted env file with the file on each node.                                                                                                                                                                     | Writes the file on each node that differs. See "The host env file".                                                                                                             | `path` (required), `keys` (required), `owner`                                                                                                                                                              | `DEPLOY_SSH_KEY`, `DEPLOY_HOST_KEYS`                                                              |
| `command`     | Prints the shell line.                                                                                                                                                                                                                     | Runs the line once per run with `sh -c` in the project root and the run env. Exit 0 is `changed`.                                                                               | `run` (required), `requires`                                                                                                                                                                               | The keys of `requires`                                                                            |
| `fake`        | The fake step of the tests.                                                                                                                                                                                                                |                                                                                                                                                                                 |                                                                                                                                                                                                            |                                                                                                   |

The release id of a run is `c-` and the first 12 hex of the deploy commit, one id for every
target. The `release` step needs an `images` step before it, else it fails with
`deploy.step.release.images`. A plan run has no digest for an image that `images` builds, so the
release plan of that target says that it waits for the build.

The run adds the keys of the target drivers of the environment: `DEPLOY_SSH_KEY` for
`compose-ssh` and `ssh-nodes`, `DIGITALOCEAN_TOKEN` and `DEPLOY_SSH_KEY` for `digitalocean`, and
`DIGITALOCEAN_TOKEN` for `digitalocean-app`. `aws` needs none, because it falls back to the AWS
credential chain. A project target driver adds none.

A step that runs a child process gives it the run env, and writes each output line through the
run log. A step gives later steps its outputs, which `outputsOf(ctx, kind)` reads. A step with
`finish(ctx)` lets go of what it holds for the run, such as a tailnet join or a temporary folder.
The run calls `finish` of each started step, the last one first, also after a failure.

### The run

```bash
lw deploy run production                         # plan every step, change nothing
lw deploy run production --apply                 # run it
lw deploy run production --apply --only images,release
lw deploy run production --apply --from migrate
lw deploy run production --skip network
lw deploy run production --commit 1a2b3c4        # another commit of the environment branch
lw deploy run production --rollback              # return to the last good run
```

1. Read the environments file, the targets file and the key set. Print the name of each key that
   the shell replaced.
2. Check the commit rule. Build the selected steps. Collect the keys that each selected step
   `requires`, and the keys of the target drivers. A missing or empty key fails with
   `deploy.run.keys`, which names each key and prints no value.
3. With `--apply`, take the lock of the environment.
4. For each step in order, run `plan`. With `--apply`, run `apply` for a step whose plan is
   `planned`. Print one step line: the name, the state, the duration and a summary. Each output
   line of a step follows, indented by two spaces.
5. On the first `failed` step, stop. The later steps print `skipped`. Standard error names the
   step and its error code and message.
6. Append the record to the log and drop the lock, also after a failure. Print the record as one
   JSON line, the last line of standard output.

The states are `unchanged`, `planned`, `changed`, `failed` and `skipped`. A second `--apply` with
no change prints `unchanged` for every step. With `--json`, the step lines go to standard error,
and standard output holds the record only.

| Flag                                 | What it does                                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `--apply`                            | Applies the steps, takes the lock and appends the record.                                        |
| `--only a,b`, `--skip a`, `--from x` | Select steps by name, in file order. An unknown name fails with `deploy.run.select`.             |
| `--commit <sha>`                     | Deploys another commit. The default is `HEAD`.                                                   |
| `--env-file <path>`                  | Reads the keys from this file in place of `.env.ci`.                                             |
| `--allow-unpushed`                   | Lifts the origin check of the commit rule. The record says `allowUnpushed`.                      |
| `--break-lock`                       | Deletes a lock older than `deploy.lockTimeoutMs` (default 2 hours) before the run takes its own. |
| `--rollback [--to <run id>]`         | Runs the rollback. It takes no `--only`, `--skip` or `--from`.                                   |
| `--json`                             | Prints the record only on standard output.                                                       |

Exit 0 when every step passed, 1 when a step failed, and 2 for a usage error or a refusal before
step 1 (`deploy.run.*`, `deploy.environments.*`, `deploy.step.*`, `env.ci-secrets.*`).

### The key set

The CLI builds the key set of a run from three sources. A later source wins:

1. `.env.ci` in the project root, or the file of `--env-file`. A missing `.env.ci` gives no
   values. A missing `--env-file` fails.
2. `LW_CI_SECRETS`: the JSON object of the repository secrets that a CI job passes. A value that
   is not a JSON object of strings fails with `env.ci-secrets.invalid`.
3. The environment of the shell. The run prints the name of each key whose value the shell
   replaced.

Then, for the environment `staging`, a key `<KEY>_STAGING` replaces `<KEY>`. The environment name
is upper case, with each `-` as `_`. No other environment sees that value. `LW_CI_SECRETS`
itself stays out of the set, so no child process gets it.

The CLI evaluates `launchwright.config.ts` with the key set, so `process.env['DEPLOY_SSH_KEY']` in
the config reads it. Each step and each child process gets the key set as its env. The run
replaces each value of the env file, of `LW_CI_SECRETS` and of a replaced shell key with `***` in
every step line, log line, error and record. A value shorter than 4 characters is not masked.

### Images

The `images` step tags each app image by a hash of its build inputs at the deploy commit:

| Input                               | Source                                                                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| The app folder and its `Dockerfile` | The app path of `contracts/apps.json` at the commit. An app folder with no `Dockerfile` fails with `deploy.images.dockerfile`. |
| Root manifests and lockfiles        | `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `pyproject.toml`, `uv.lock`, `.dockerignore`                          |
| Workspace packages                  | The packages of the pnpm workspace and the uv workspace that the app depends on, transitively                                  |
| Vendored packages                   | `vendor/`                                                                                                                      |
| Project additions                   | The globs of `inputs.<app>`                                                                                                    |
| Served web apps                     | The folder of each web app that the node app renders on the server, and of the client-rendered web app whose build it serves   |

The hash is a sha256 over the recipe version (`IMAGE_RECIPE_VERSION`), the platforms, and each
input path with its git object id at the commit, sorted by path. The step reads git objects, so
a file outside the commit cannot change the hash. The image ref is
`<repository>/<project>-<app>:in-<first 12 hex>`, where `project` comes from the targets file.

1. The plan looks up each tag. A tag that the registry holds for every platform is complete, and
   the plan says `reuse` with its digest. A missing tag says `build`.
2. The apply runs `git archive` of the commit and builds each missing image with
   `docker buildx build --push --provenance=false`. The build args are `LW_APP_PATH`,
   `LW_VERSION` (the `VERSION` file at the commit), `LW_RELEASE` (`<commit count>-<sha7>`),
   `LW_COMMIT` and `LW_BUILT_AT`. The digest comes from `--metadata-file`.
3. `verify` copies each released digest to the tag `<repository>/<project>-<app>:<tag>` with
   `docker buildx imagetools create`. A copy that names another digest fails with
   `deploy.verify.tag`, which names the tag.

The plan reads the Dockerfile of a node app that serves a web app. For a web app that it renders
on the server, the Dockerfile needs a `lw build` line that names the web app or no app, else the
plan fails with `deploy.images.ssr_bundle`. When the node app renders the documents of none of its web
apps and the commit holds the folder of its first web app, the Dockerfile needs that
`lw build` line or a `COPY` of `<app path>/dist` or `dist/<app>`, else the plan fails with
`deploy.images.web_build`. The Dockerfile is the one of the app's `build` entry, else
`<app path>/Dockerfile`. A web app that an extra image names in `serves`, while a release target
lists that image, needs no build in the node app: the extra image holds and serves it, for
example a console in its own nginx image.

The outputs of the step are `{ registry, images: { <app>: { ref, digest, action } } }`. A reused
image keeps the stamp of the commit that built it. The run record holds the deploy commit.

Each registry session logs in with the declared keys in a new temporary `DOCKER_CONFIG` folder,
with the password on stdin. `ghcr` takes `GHCR_USER` and `GHCR_TOKEN`. `docr` takes
`DIGITALOCEAN_TOKEN` with the user name `lw-deploy`. The session deletes the folder at its end,
also after a failure, so a run never reads or writes `~/.docker`.

A path filter never decides a build, so a project checks that each folder is an input.
`checkImageCoverage({ git, commit, apps, inputs, ignore })` gives one finding for each folder
`apps/<x>`, `packages/<x>` or `modules/<x>` of the commit that is in no app image input and
matches no glob of `ignore`. A guards test of the project fails on any finding.

### Build location and extra images

An app builds `<app path>/Dockerfile` with the repository as the build context. The `build` setting
of the `images` step changes that per app, for a Dockerfile at the repository root:

```toml
[[environments.production.steps]]
kind = "images"
repository = "ghcr.io/acme"
build = { api = { dockerfile = "Dockerfile.backend", context = "." } }
```

`dockerfile` and `context` are paths from the repository root, with no `..`. The Dockerfile is an
input of the tag. A `context` other than the root adds its folder to the inputs. An app with no
`build` entry keeps its tag.

`contexts` adds named build contexts, for a Dockerfile that reads another folder with
`COPY --from=<name>`. It maps a name to a folder from the repository root, and the build runs
`docker buildx build --build-context <name>=<folder>`. Each folder is an input of the tag. An
extra image takes `contexts` too.

```toml
build = { api = { dockerfile = "Dockerfile.backend", context = ".", contexts = { codes = "packages/codes" } } }
```

An extra image has no app in `contracts/apps.json`: a web app in its own nginx image, or any
product image. Declare it in `extra`, and list it in `images` of each target that runs it:

```toml
[[environments.production.steps]]
kind = "images"
repository = "ghcr.io/acme"
extra = { admin = { dockerfile = "Dockerfile.admin", context = ".", inputs = ["apps/console", "packages/ui"] } }

[targets.production]
apps = ["api"]
images = ["admin"]

[targets.production.services.admin]
app = "admin"
port = 8080
domain = "manage.example.com"
```

The tag of an extra image hashes its Dockerfile, the root manifests and lockfiles, the `context`
folder (not the root) and the `inputs` globs. A root context has no folder, so `inputs` names what
the image copies. The step builds only the extra images that a target of the environment lists. It
tags and pushes them like app images, `verify` checks and tags their digests, and the release step
puts them in `apps` of the release under the same release id. An extra image has no env slice, so
its env file is empty. Its service gets plain values from `environment`, and secret values from
`extraEnv.<service>` (see "Compose settings"), which the node writes to that service only. A target that lists `images` needs `apps`, and a service must run each listed
image with `app = "<name>"`, else the digest check fails. A listed image that the step does not
declare fails with `deploy.images.extra`, and so does an extra image with the name of an app.

### The commit rule

| Case                                             | Result                                                                                         |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| A tracked file differs from `HEAD`               | Refused with `deploy.run.dirty`, which names the files. The release log folder does not count. |
| The commit is on `origin/<branch>` after a fetch | Allowed.                                                                                       |
| The commit is not on `origin/<branch>`           | Refused with `deploy.run.unpushed`, unless `--allow-unpushed`.                                 |
| The environment has no `branch`                  | Allowed, with no origin check.                                                                 |

### Lock, log and record

One run per environment holds the lock at a time. The lock is a commit object at
`refs/lw/deploy/<environment>/lock` on origin. It holds the run id, the host, the commit and the
start time. A second run fails with `deploy.run.locked`, which names the holder and its start
time. `--break-lock` deletes a lock older than 2 hours, and refuses a younger lock with
`deploy.run.lock-young`. A token that cannot push to origin fails with `deploy.run.origin` before
step 1.

Each apply run appends its record to `runs.jsonl` in the ref `refs/lw/deploy/<environment>/log`
on origin. A run that finds a newer log fetches it and appends again. A plan run takes no lock
and writes no record. The record:

```json
{
  "run": "r-20261127-1012-a1b2",
  "environment": "production",
  "commit": "<40 hex>",
  "host": "ci",
  "result": "ok",
  "apply": true,
  "startedAt": "2026-11-27T10:12:03.000Z",
  "steps": [
    {
      "name": "images",
      "kind": "images",
      "state": "changed",
      "ms": 81234,
      "summary": "build web; reuse api",
      "images": {
        "api": "reuse in-3f9c0a1b2c4d",
        "web": "build in-77ab01c3d9e2"
      }
    }
  ],
  "releases": { "control": "c-1a2b3c4d5e6f", "web": "c-1a2b3c4d5e6f" }
}
```

`host` is `ci` in a CI job (`CI=true`), else the host name. `allowUnpushed` and `rollback` appear
when they apply. `deploy/releases/<target>.jsonl` still gets a line for each target apply.

### Rollback

`lw deploy run <environment> --rollback [--to <run id>]` reads the log of the environment. With no
`--to`, it takes the newest record before the last one that is an `ok` apply run with releases.
It runs only the `release` and `verify` steps of the environment, takes the lock, and returns each
target to the release of that run, from the last target to the first. It never runs `infra` or
`migrate`. The record names the run it returned to in `rollback`.

The `release` step returns a target through `DeployService.rollback`, which reads
`deploy/releases/<target>.jsonl` on the machine that runs it. A target that the run released
nothing on stays. A log with no such run fails with `deploy.run.rollback`.

### Adding a step kind or a target driver

A project adds a step kind with `DeployStepManager.extend` in `register()` of a provider of its
node app. `lw deploy run` loads each provider of `<node app>/src/providers/*.provider.mts`:

```ts
import { DEPLOY_STEPS } from "@launchwrighthq/deploy";
import { provider } from "@launchwrighthq/kernel";
import { VmStep } from "../deploy/vm.step.mts";

export default provider({
  name: "deploy-steps",
  requires: ["deploy"],
  register(app) {
    app.get(DEPLOY_STEPS).extend("vm", (settings) => new VmStep(settings));
  },
});
```

```toml
[[environments.production.steps]]
kind = "vm"
name = "vms"
template = 9000
```

The factory gets the settings of the entry without `kind` and `name`. A `DeployStep` has
`requires(): string[]`, `plan(ctx): Promise<StepPlan>`, `apply(plan, ctx): Promise<StepResult>`
and an optional `finish(ctx)`. The context `RunContext` gives the environment, the commit, the
project root, the key set (`env`), the targets, the earlier steps with their outputs, the
rollback run and `log(line)`.

`TargetManager.extend(driver, factory)` adds a target driver the same way, through
`app.get(DEPLOY_TARGETS)`. The `release` step then deploys a target with that driver.

`@launchwrighthq/deploy/testing` gives both contract suites. `runDeployStepContract(factory)`
checks that `requires` names keys in upper snake case, that a plan after an apply is
`unchanged`, and that no log line, plan or result holds a key value. `runTargetContract(factory,
{ arrange })` gives a project target driver the suite that every built-in target passes.

`fakeNodes({ <node>: { services, digests, release, envDigest } })` gives the SSH client of a
`compose-ssh` target for a test with no machine. `digests` holds the image digest of each running
service by service name. `new ComposeSshTarget(settings, { ssh: fakeNodes(nodes) })` needs no
`privateKey`, and its `plan()` compares digests as on a real host. A node keeps its release only
when `envDigest` equals `releaseEnvDigest(target.settings, release)`.

## Deploy targets

`DeployTarget` has `plan(release)`, `apply(plan, hooks)`, `status()` and `rollback(to)`. A
release is `{ id, image, digest, version, commit, env }`. A target runs `repo@digest`, never a
tag alone. A stopped rollout returns `status: 'stopped'` with a code. It does not throw. A node
status adds `reports`: the stamp that the app answers on `GET /version`, or null for no answer.
`compose-ssh` and `digitalocean` read it beside the `health` path of the first app service with
one (`/health` gives `/version`). The `fake` target reports the release it runs, and `reportAs`
steers it. `aws` and `digitalocean-app` leave `reports` out.

| Driver             | Capabilities                                                | What it does                                                                                                                                                                                                                          |
| ------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `compose-ssh`      | `rolling`, `digest`, `rollback`, `env`                      | Docker Compose and Caddy on any host over SSH. A tailnet host is a plain SSH host.                                                                                                                                                    |
| `digitalocean`     | `rolling`, `digest`, `rollback`, `env`                      | The droplets with one tag, as compose-ssh nodes. Status adds the managed database cluster.                                                                                                                                            |
| `digitalocean-app` | `rollback`                                                  | An App Platform app. Apply pins each image component of the spec to the build digest and waits for the deployment; a failed deployment leaves the active one serving. Status reads the digest of the active deployment per component. |
| `aws`              | `rollback` (fargate); `rolling`, `digest`, `rollback` (ec2) | The bundled Terraform: ECS Fargate with the shared ALB, or one EC2 box. Terraform runs through `TerraformRunner`.                                                                                                                     |
| `fake`             | `rolling`, `digest`, `rollback`                             | Nodes in memory with the real rollout.                                                                                                                                                                                                |
| `ssh-nodes`        | none                                                        | Servers with no compose stack that run host scripts and take node files over SSH. See "Script nodes".                                                                                                                                 |

The rollout of `rolling` targets:

0. The key check. A release names the env keys each node must hold (`requiredKeys`): the
   required keys of the app in the env registry, the target's `requiredKeys`, and the
   `keyName` of a `[backup]` unit. The list leaves out a key that no app reads: a key of scope
   `operator` or `tool`, or a key with no scope that a module of the app gives one of them. A key of
   scope `both` stays in the list. The list also leaves out a registry key whose `environments`
   list does not name the target's environment (its `env` field, default `production`). The
   target's `requiredKeys` and the backup key stay in the list in every environment, because the
   target names them itself. Each key must be in the release env or in the node's host
   env file (`hostEnv`, read by key name with `sed`, never by value). A node that lacks one
   stops the rollout before any write (`deploy.rollout.keys`), and the reason names the keys.
1. Every node checks its `publish` addresses and the host paths of its mounts, writes the release
   (`<dir>/releases/<id>/compose.yaml`, `.env` with mode 0600 through stdin, `release.json`) and
   pulls. Nothing stops. A failed check stops the rollout before the pull of that node
   (`deploy.rollout.prepare`).
2. Every node's pulled digest must equal the build digest. One mismatch stops the rollout before
   the first node changes (`deploy.rollout.digest`).
3. One node at a time: `docker compose up -d`, the health gate (containers run, each `health`
   path answers on 127.0.0.1), the running digest check. The first node that fails goes back to
   its earlier release and the rollout stops (`deploy.rollout.unhealthy`). The nodes after it
   keep the release they ran.

### Compose settings

The `compose-ssh` and `digitalocean` targets read these keys of `[targets.<name>]`:

| Key                                                                                                               | Default             | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services.<name>`                                                                                                 |                     | An app service on the release image: `port`, `health`, `command`, `domain`, `environment`, `app`, `publish`, `volumes`. A service without `port` is a worker: no published port, and the health gate checks that it runs. `health`, `domain` and `publish` need a `port`. `command` is a list, or a string that Compose splits as a shell does. `app` runs the image of that app (see below).                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `services.<name>.publish`                                                                                         | `[]`                | IPv4 or IPv6 addresses (LAN, tailnet) that publish `port` too: `ports` holds `127.0.0.1:<p>:<p>`, then `<ip>:<p>:<p>` (`[<ip>]:<p>:<p>` for IPv6). `0.0.0.0`, `::` and a duplicate are refused at `services.<name>.publish`: a public port goes through `domain` and Caddy, because Docker writes its own firewall rules. Before the pull, each node runs `ip -o addr show`, and an address that it does not hold stops the rollout with `deploy.target.publish` (node, service, address).                                                                                                                                                                                                                                                                                                                                         |
| `services.<name>.hostPort`                                                                                        | the container port  | The port of the node on `127.0.0.1` and on each `publish` address: `ports` holds `127.0.0.1:<hostPort>:<port>`, and the health gate probes `127.0.0.1:<hostPort>`. `false` publishes nothing: Caddy still reaches the service at `<service>:<port>` over the Compose network, and the service takes no `health` path or `publish` address (use `healthcheck`). Two services on one address and host port are refused at `services` with both names.                                                                                                                                                                                                                                                                                                                                                                                |
| `services.<name>.healthcheck`                                                                                     | none                | The Compose `healthcheck`: `{ test, interval, timeout, retries, startPeriod }`. `test` is an argv list (`["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:3000/health"]`) or one shell line. A duration is `15s` or `1m30s`. The health gate waits until Docker reports the container `healthy`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `services.<name>.limits`                                                                                          | none                | `{ cpus, memory }`, rendered as `deploy.resources.limits`: `cpus = 1.5`, `memory = "1g"`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `services.<name>.restart`                                                                                         | `unless-stopped`    | The restart policy: `no`, `always`, `on-failure` or `unless-stopped`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `services.<name>.stopGracePeriod`                                                                                 | Docker's 10 s       | The time between SIGTERM and SIGKILL, for example `60s`. Rendered as `stop_grace_period`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `services.<name>.logging`                                                                                         | Docker's default    | `{ driver, options }`, for example `{ driver = "local", options = { max-size = "20m", max-file = "5" } }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `services.<name>.dependsOn`                                                                                       | `{}`                | The services that start first, by name of a service, an extra service or `caddy`: `{ stalwart = { condition = "service_healthy", required = false } }`. `condition` is `service_started` (default), `service_healthy` or `service_completed_successfully`. A name that is none of these, or the service itself, is refused.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `services.<name>.volumes`                                                                                         | `[]`                | Mounts, each `{ source, target, readOnly }`. `source` is an absolute host path or a name of `volumes`, else refused at `services.<name>.volumes.<i>.source`. `target` is an absolute container path; two mounts with one target are refused. `readOnly` defaults to `true`. A host path renders as a bind with `create_host_path: false`, a name as a volume. Before the pull, each node runs `test -e` on each host path, and a missing one stops the rollout with `deploy.target.mount` (node, paths). The framework mounts what the host holds and copies nothing: the product puts the files on the node. A writable host path lets the container change host files.                                                                                                                                                           |
| `apps`                                                                                                            | none                | The apps of the `apps` section that the target deploys, one image per app. See "One image per app".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `processes.<app>`                                                                                                 | none                | The processes of an app of `apps` that the target deploys, for example `{ processing = ["control", "worker"] }`. See "One image per app".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `scale.<app>.<process>`                                                                                           | the process `count` | The copy count of a process for this target, `0` to `16`, keyed by `"<app>.<process>"`, for example `{ "processing.export" = 4 }`. It overrides `count` of the apps contract. `0` deploys no copy of that process. The deploy twin of `lw dev --scale`. See "Process copies". `scale` never reaches the driver settings.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `extras.<name>`                                                                                                   | `{}`                | A product service with its own pinned `image`: a Compose service definition as it is, for example a mail server with its ports. The render adds it with `restart: unless-stopped` and the label `dev.launchwright.extra`. The rollout, the health gate and the digest check leave it out. Its name may not be an app service or `caddy`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `extraEnv.<extra>`                                                                                                | `{}`                | A map from a container variable of an extra, or of an app service (also a service of an extra image), to a key of the secret store, for example `RABBITMQ_DEFAULT_PASS = "RABBITMQ_PASSWORD"`. Each value comes from the `[secrets]` backend, else from `[environments.<env>]` of `env.toml`, else from the key default. A key with no value throws `deploy.env.missing` with the extra and the keys. It needs `[secrets] backend`, else `deploy.env.store`. A name that neither `extras` nor `services` holds is refused at `extraEnv.<name>`. Each node writes `releases/<id>/.env.extra.<name>` at mode 0600. An extra gets it in `env_file` after the files that it names, and an app service after its own env file and `hostEnv`, so only that service reads the keys. The release log, the plan and `--json` hold no value. |
| `services.<name>.domains`                                                                                         | `[]`                | More host names of the service, beside `domain`. Hosts with the same routes share one Caddy site: `example.com, www.example.com { ... }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `services.<name>.paths`                                                                                           | `[]`                | Caddy path matchers (`/api/*`, `/health`) that go to this service on its hosts. Without `paths`, the service answers every path that no other service of the host takes, and two such services of one host are refused. A host with several services renders `@<service> path ...` and `handle @<service> { ... }` blocks, the catch-all last. `paths` needs a host.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `services.<name>.hostPaths`                                                                                       | `{}`                | Paths of one host that differ from `paths`, by host name: `{ "manage.example.com" = ["/api/*"] }`. A list for a host replaces `paths` there, and an empty list means every path of that host. A host with no entry takes `paths`. A key that is no host of the service is refused at `services.<name>.hostPaths.<host>`. Two services that answer every path of one host, after this rule, are refused. Hosts with the same routes and the same site directives share one Caddy site.                                                                                                                                                                                                                                                                                                                                              |
| `services.<name>.extraHosts`                                                                                      | `[]`                | `extra_hosts` of the container, each `<host name>:<address>`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `services.<name>.networks`                                                                                        | `{}`                | The networks that the container joins, by name of the `networks` table, each with an optional `ipv4Address` and `gwPriority` (`gw_priority`: the network with the highest value holds the default route), for example `{ core = { ipv4Address = "10.231.250.10" }, edge = { gwPriority = 1 } }`. A name that the table lacks is refused at `services.<name>.networks.<net>`.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `networks.<name>`                                                                                                 | `{}`                | Named networks of the Compose file, as Compose writes them (`ipam`, `enable_ipv6`). A fixed `ipv4Address` needs a subnet here.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `caddy.onDemandTls`                                                                                               | none                | `{ ask, proxy }`. Writes the global `on_demand_tls { ask <url> }` and a catch-all `https:// { tls { on_demand } ... }` site that proxies to `proxy` (`<service>:<port>`) or answers 404. Caddy asks `ask` before it gets a certificate for a host that no site names.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `caddy.certificates`                                                                                              | `[]`                | Extra certificate names: a host name, or `{ host, proxy }`. Each one is a site that Caddy gets and renews a certificate for, and that proxies to `proxy` or answers 404. Cloudflare-only does not apply to these sites.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `caddy.networks`                                                                                                  | `[]`                | The networks of the `networks` table that the Caddy container joins: a list of names, or a table from a name to `{ gwPriority }`. Empty: the default network. A service on a named network is not on the default one, so Caddy must join it too.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `caddy.extraHosts`                                                                                                | `[]`                | `extra_hosts` of the Caddy container, for an upstream that is no Compose service.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `caddy.http3`                                                                                                     | `true`              | `false` writes `protocols h1 h2` in the global `servers` block and publishes no `443/udp`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `caddy.healthcheck`, `caddy.limits`, `caddy.restart`, `caddy.stopGracePeriod`, `caddy.logging`, `caddy.dependsOn` | none                | The same fields as for a service, on the Caddy container. `caddy.dependsOn` turns `depends_on` into the long form: every app service with `service_started`, then these entries.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `caddy.defaults`, `caddy.sites.<site>`                                                                            | none                | The directives of the Caddyfile for every site and for one site. See "Caddy site directives".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `volumes.<name>`                                                                                                  | `{}`                | Named volumes of the Compose file, for the extra services and the app services.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `caddy.cloudflareOnly`                                                                                            | `false`             | Each site closes the connection of a peer outside the ranges of Cloudflare before the proxy runs, and Caddy reads the client address from `Cf-Connecting-Ip` of a Cloudflare peer only. The ranges come from `cloudflare-ips.json` in the folder of `deploy.file` (`deploy/cloudflare-ips.json` by default); a target without the file is refused.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `hostEnv`                                                                                                         | none                | An env file the host keeps itself, for example `/etc/app/app.env`. The app services read it after the release `.env`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `prune`                                                                                                           | `false`             | `true` runs `docker image prune -f` on each node after an applied rollout. A failed prune leaves the release applied and shows in the node detail. A stopped rollout prunes nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `sudo`                                                                                                            | `false`             | `true` runs every command of the target on the node as root with `sudo -n bash -c`: Docker, the release files, the registry login and the host scripts. For a node where root owns the folder and the SSH user is not in the `docker` group. The SSH user needs sudo without a password. `prepare` then gives a new folder to root, and the registry login is root's.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `requiredKeys`                                                                                                    | `[]`                | Env key names each node must hold before a rollout.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `backup`                                                                                                          | none                | The encrypted backup unit of `lw deploy backup`, see below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

### Caddy site directives

`caddy.defaults` holds directives for every site, and `caddy.sites.<site>` for one site. A site key
is a host name of a service, a `certificates` host or `https://` (the site of `onDemandTls`). A key
that names none is refused at `caddy.sites.<key>`. Both tables take these fields:

| Field             | Meaning                                                                                                                                                                                                                                                                                                                                                               |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `respond`         | Answers that Caddy gives before any handler, in the written order. Each one has one of `path` (a list of path matchers), `pathRegexp` or `hostRegexp`, a `status`, and optionally a `body` and a `contentType`. A multi-line `body` is written as a Caddy heredoc. A regexp group is `{re.<name>.1}` in the body, and `name` (default `answer<n>`) names the matcher. |
| `headers`         | Response headers by name. A name with a leading `-` removes the header. A value may hold Caddy placeholders.                                                                                                                                                                                                                                                          |
| `upstreamHeaders` | Request headers that every `reverse_proxy` of the site sets, as `header_up`.                                                                                                                                                                                                                                                                                          |
| `encode`          | Compression: `zstd`, `gzip`.                                                                                                                                                                                                                                                                                                                                          |
| `accessLog`       | `true` writes a JSON access log to stdout.                                                                                                                                                                                                                                                                                                                            |

A site adds to `defaults`: its answers come after the defaults, and its `headers` and
`upstreamHeaders` win by name. `inherit = false` on a site drops the defaults. A site with
`respond`, `headers` or `encode` puts its body in a `route`, which keeps the written order, so an
answer runs before a proxy and after the Cloudflare lock. Hosts that get the same routes and the
same directives share one site. A target that sets none of these keeps its Caddyfile.

```toml
[targets.production.caddy.defaults]
headers = { Strict-Transport-Security = "max-age=31536000", X-Content-Type-Options = "nosniff", "-Server" = "" }
upstreamHeaders = { X-Forwarded-For = "{client_ip}" }
respond = [{ pathRegexp = '(?i)^/+internal(/|$)', status = 404 }]

[targets.production.caddy.sites."mail.example.com"]
inherit = false
respond = [{ path = ["/admin*"], status = 404 }]
upstreamHeaders = { X-Forwarded-For = "{remote_host}" }

[targets.production.caddy.sites."https://"]
inherit = false
respond = [{ name = "policy", hostRegexp = '(?i)^mta-sts\.(.+)$', status = 200, contentType = "text/plain", body = "version: STSv1\nmode: testing\nmx: mail.{re.policy.1}\n" }]
```

### One image per app

A target with `apps = ["admin", "processing"]` deploys one image per app under one release id.
Only `compose-ssh` and `digitalocean` take `apps`. Another
driver refuses it with `deploy.target.config`.

- The deploy service reads the apps from config section `apps`, which `resolveApps` of the kernel
  fills. A config without that section (a hand-built app in a test) falls back to
  `contracts/apps.json`, which `lw contract` writes. A missing file gives `deploy.apps.missing`. A
  web app gives `deploy.apps.web`, because the node app that serves it carries its files. An
  unknown app gives `deploy.apps.unknown`.
- Each process of each app is one service: `<app>` for the process named after the app, else
  `<app>-<process>`. The service runs the process `command`, or the image default for an empty
  command. It gets `LW_APP` and `LW_PROCESS` in `environment`.
- The default process of an app runs the image command and gets no `command`. The default process
  is the one that `resolveApps` of the kernel fills for an app with no `processes`: named after the
  app, with the default entry of its runtime. An app with no processes in `contracts/apps.json`
  runs it too. The image command of the `ci` stubs is `npm start --workspace <app path>` for a Node
  app and `python -m <app>` for a Python app (each `-` of the name as `_`). A process named after
  the app with another command runs that command.
- A process `command` runs in the `WORKDIR` of the image. The Node stub sets the repository root
  (`/app`), and the Python stub sets the app folder.
- `processes.<app>` names the processes of that app that the target deploys. An app with no entry
  deploys every process. An app that `apps` does not list, or a process that the app does not
  have, gives `deploy.target.config` at `processes.<app>`. The target gets no service and no env
  file for a left-out process, its address is not in `LW_HTTP_FORWARD_TARGETS`, and a key that
  reaches only a left-out process is not required. An entry of `services.<name>` for a left-out
  process service is refused at `services.<name>`. `processes` never reaches the driver settings.
  A process subset per node is a second target with its own `hosts`.
- Each process service of a `node` app gets `LW_HTTP_FORWARD_TARGETS` in `environment`, the name
  that `lw dev` gives it too. It is a JSON object that maps `<app>.<process>` to
  `http://<service>:<port>` for each process service with a port, the address on the Compose
  network. The project config gives it to
  `http.forward.targets` with `forward: { targets: forwardTargets(process.env) }`, from
  `@launchwrighthq/http`. An entry of
  `services.<name>.environment` with the same name wins.
- An entry of `services.<name>` with the name of a process service sets its `port`, `health`,
  `domain` and `environment`. A process with `port: true` needs `services.<name>.port`, else
  `deploy.target.config` names the key. Any other entry stays a service on the release image.
- The release holds the image, the digest, the env values and the required keys of each app,
  and the env slice of each process. A key reaches a process when its `apps` list in
  `env.toml` names the app or `<app>.<process>`, or when a module of the app declares it in its
  own `env.toml`. Every other key is absent, a key with no `apps` list that no module of the app
  declares too. A node writes the slice of each process to
  `releases/<id>/.env.<app>.<process>` at mode 0600, and the service of that process reads that
  file only. A service of an app that names no process reads `.env.<app>`, every key of the app.
  An app process with a `processes.<p>.modules` list gets the module keys of the modules of its
  own list only, also when the target reads the apps from `contracts/apps.json`. A key whose
  `apps` list names the app or the process still reaches it.
- The service finds the `env.toml` of a module with `findModuleEnv` of `@launchwrighthq/env`, as
  `lw dev` does: through
  `node_modules/@launchwrighthq/<module>`, from the app folder up to the project root. A release
  package carries the file, and a framework checkout has it beside the `ts/` folder. A module
  without a TS package declares no key there, so its keys need an `apps` list.
- A target-level required key (`requiredKeys`, the backup key) counts against each app whose slice
  holds it. A key that no slice holds, or that `env.toml` does not declare, counts against the
  primary app.
- The release `image` and `digest` are those of the primary app: the target's `app` when the
  target deploys it, else its first app. The node digest of `status` counts the services of the
  primary app. `digests` gives the digest of each app.
- The key check, the digest check after the pull and the running digest check cover the image
  of each app. One app whose pull gives another digest stops the rollout before any node changes.
- A plan keeps a node only when it runs the build digest of every app.
- The release log records the image and the digest of each app (`apps`), and a rollback deploys
  every app image of that record. Status reports a problem for each app whose containers run
  another digest than the log.

### Release env digest

A compose target (`env` capability) plans a change when the rendered release env changed, even when
the image digest and health are the same. So a rotated secret or a new value reaches the containers.

- The env digest is a sha256 over the env files the release writes: `.env`, each `.env.<app>` and
  `.env.<app>.<process>`, and each `.env.extra.<extra>`. It covers the content each service
  receives. One changed value moves it. The host env file (`hostEnv`) is not in it.
- Each node keeps the digest in its `release.json`, beside the image digests. `plan` reads it back
  and compares it with the release digest. A node whose digest differs, or that stores none (a
  release made before the digest existed), is a change. A release made before the digest plans one
  change, and the next plan keeps the node.
- Apply writes the env files and runs `docker compose up -d`. Compose keeps a config hash per
  service that covers the env file content, so it recreates a service whose env file changed and
  leaves the others.
- The release log and `lw deploy status` show the env digest, short form. No surface prints a value.
- A rollback reads the env from the current secret store for the earlier release image. It records
  the env digest of that current env. It does not restore the env values the earlier release ran:
  the release log holds no value, and a secret may have rotated.

### Process copies

A process with `count` n over 1 in the apps contract runs n copies on a node, the way `lw dev`
gives n copies for a run. The apps contract that `lw contract` writes holds the `count` of each
process.

- A process with count n renders n Compose services `<service>-1` to `<service>-n`. Each copy gets
  `LW_REPLICA` in `environment`, `1` to `n`, the values that `lw dev` gives. The health gate,
  `lw deploy services`, plan, apply, status, rollback and the digest check cover each copy.
- A count of 1 renders one service named `<service>`, with no `LW_REPLICA`, as `lw dev` gives a
  single copy no `LW_REPLICA`.
- The copies of one process share the env file `.env.<app>.<process>`: the env slice is per process,
  not per copy.
- `scale."<app>.<process>"` of the target overrides the count, `0` to `16`. A value over 1 for a
  process with a port is refused with `deploy.target.config`: a compose node runs one copy of a port
  process, so scale it across nodes. Count `0` deploys no copy of that process; a lower count than a
  node ran before leaves copies that the next apply stops with `--remove-orphans`.
- A `services.<name>` entry names the base service and applies to every copy. An entry that names a
  copy (`<service>-<i>`), or a `services` entry for a process that `scale` sets to `0`, is refused
  with `deploy.target.config`. A `scale` key for a process the target does not deploy is refused.
- The `digitalocean` target renders the same copies, because it runs the same Compose render.

`lw deploy plan|apply` take one `--app-image <app>=<repo:tag>@<sha256:...>` per app. Every tag
must name the same release id, or `--id` names it. A target with one app also takes `--image` and
`--digest`. A target without `apps` takes `--image` and `--digest`, or one `--app-image` of its
`app`. `lw deploy apps [target]` prints `<app> <folder>` for each image the target runs: its
`apps`, else its `app`. For an app of `processes` it adds `<app>: processes <listed> (of <all>)`
on standard error, so a build script still reads two fields. The `images` step of `lw deploy run`
builds those images. The image stub of each runtime is in the `ci` module:
`stubs/@runtime/node/Dockerfile` and `stubs/@runtime/python/Dockerfile`. Each takes the build arg `LW_APP_PATH`, the folder of the
app.

### Node preparation

`lw deploy node prepare [target] [--node <name>]` installs Docker on a fresh manual node before the
first apply, on the `compose-ssh` and `digitalocean` targets. Without `--node`, it prepares every
fixed host of the target. For each node, over SSH, it:

- adds Docker's apt repository for the node's distribution (read from `/etc/os-release`), installs a
  pinned Docker Engine and compose plugin, and holds them with `apt-mark hold`;
- makes the target `dir` and gives it to the login user;
- checks `docker compose version`, and throws `deploy.node.prepare` when the plugin is absent.

The install runs with `sudo -n`, so the deploy user needs that sudo right. A second run finds the
pins and the folder present and reports `unchanged`, with no container restart. The pins are the
versions of `DOCKER_ENGINE_VERSION` and `DOCKER_COMPOSE_VERSION`; a target overrides them with
`[targets.<name>.node]` keys `engineVersion` and `composeVersion`. A driver without the `prepare`
capability refuses the command.

### Encrypted backup unit

`lw deploy backup [target]` writes `<dir>/backup/backup.sh`, `<project>-backup.service` and
`<project>-backup.timer` to each node, then runs `sudo -n systemctl link` and
`sudo -n systemctl enable --now <project>-backup.timer`. The deploy user needs that sudo right.
Keys of `[targets.<name>.backup]`:

| Key                                 | Default                              | Meaning                                                                                  |
| ----------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------- |
| `schedule`                          | `*-*-* 03:30:00`                     | The `OnCalendar` of the timer. A missed run runs after a restart.                        |
| `keep`                              | `7`                                  | The encrypted copies of each kind that stay on the host.                                 |
| `dir`                               | `/var/backups/<project>`             | The folder of the copies, mode 0700.                                                     |
| `database.urlKey`, `database.image` | `DATABASE_URL`, `postgres:17-alpine` | A `pg_dump -Fc` of the URL in that release env key. Without `database`, no dump.         |
| `volumes`                           | `[]`                                 | Named volumes of the project, each archived as a tar.gz.                                 |
| `keyName`                           | `BACKUP_ENCRYPTION_KEY`              | The release env key of the passphrase, 32 characters or more. The key check requires it. |
| `rcloneImage`                       | `rclone/rclone:1.68.2`               | The image of the upload.                                                                 |

The script reads the release env of `<dir>/current` with a parser that runs nothing. Each dump
and archive goes through `gpg --symmetric --cipher-algo AES256` before it touches the disk, and
lands at mode 0600. The passphrase reaches gpg on fd 3, and the database URL reaches `pg_dump`
as env, so no value is in argv or a log line. With `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`,
`BACKUP_S3_ACCESS_KEY_ID` and `BACKUP_S3_SECRET_ACCESS_KEY` in the release env, each new copy
goes to `<bucket>/<host>/<file>` with `rclone rcat`. Without them, the copies stay on the host.
Decrypt a copy with `gpg --batch --pinentry-mode loopback --passphrase-fd 3 -d <file>.gpg`.

The `aws` target keeps Terraform state in S3 with a DynamoDB lock. It refuses to plan without
`state.bucket`, and refuses a root that holds a local `terraform.tfstate`. Fargate pins the task
image to `repo@digest`, waits for the ECS deployment, and checks that every task runs the build
digest. The Terraform roots are in `ts/src/drivers/target/aws/terraform/` (see its README).

### Restore a copy

`lw deploy backup restore <copy> --into <database url>` decrypts a `*.dump.gpg` copy with the key
`--key-name` (default `BACKUP_ENCRYPTION_KEY`) of the env file of `--env`, and restores it with
`pg_restore --no-owner --no-privileges --exit-on-error --single-transaction` (`restoreBackup`).
A target database that holds tables fails with `deploy.restore.not-empty` unless `--replace` is
given, which adds `--clean --if-exists`. The key goes to gpg on fd 3 and the password in
`PGPASSWORD`. `--image <image>` runs `psql` and `pg_restore` through Docker on the host network.
The guide page is `docs/site/operations/backup-restore.md`.

### The EC2 box of the aws target

An `aws` target with `mode = "ec2"` applies the `ec2` root of the bundled Terraform, then rolls
the app on the box with compose over SSH as user `deploy`. The target `vars` hold the variables
of the root:

| Variable                | Default         | What it does                                                                                                                                                                  |
| ----------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `web_ingress_cidrs`     | `["0.0.0.0/0"]` | The IPv4 source ranges of the security group rules on ports 80 and 443. Terraform refuses an empty list.                                                                      |
| `ssh_cidrs`             | `[]`            | The IPv4 source ranges of the rule on port 22. An empty list creates no rule. Terraform refuses a range with a prefix shorter than `/8`, so `0.0.0.0/0` and `0.0.0.0/1` fail. |
| `deploy_ssh_public_key` | `""`            | One `ssh-ed25519` public key line, or empty. Terraform refuses another form.                                                                                                  |

With `caddy.cloudflareOnly`, the target passes the IPv4 ranges of `cloudflare-ips.json` as
`web_ingress_cidrs`, unless `vars` set the variable. The security group and Caddy then accept
the same IPv4 sources. The rule has no IPv6 source. A target without the ranges file is refused
(`deploy.target.config`).

`lw deploy plan` and `lw deploy apply` throw `deploy.aws.ssh` before Terraform runs when
`deploy_ssh_public_key` or `ssh_cidrs` is empty and the target sets no `sshHost`. Set both
variables, or set `sshHost` when the box has another way in, for example a tailnet name.

With a key, the first boot of a new box does these steps:

1. It creates user `deploy` in group `docker`, with the key in its `authorized_keys`.
2. It installs `amazon-ecr-credential-helper` and writes a Docker config with `credHelpers` for
   the registry of the account. The instance role signs each pull, so the box holds no token.
3. It creates `/etc/<app_name>` (mode 0750, group `deploy`) and `/srv/<app_name>`.

A new box runs Ubuntu 24.04 in the architecture of `instance_type`, so `t4g.small` gets the
arm64 image. Its root volume is encrypted. A live box keeps its image, its first-boot script and
its volume: the instance ignores a change of `ami`, `user_data` and the `encrypted` key, so a
plan never replaces a live box for them. A plan prints the warning of the check
`box_first_boot` when the live box ran older user data or has a plain root volume. Such a box can
lack user `deploy` or keep a removed key. To replace the box on purpose, run
`terraform apply -replace=module.ec2.aws_instance.app` in `.lw/deploy/<target>/ec2`. To encrypt
the volume of a live box and keep the box, encrypt a copy of its snapshot and swap the volume by
hand.

The CI role of the root (`github_deploy_role_arn`, or the CodeBuild role) can run
`terraform plan` of the root: its policy has the statement `TerraformRefreshRead`. A plan
refreshes the member password parameter of a shared cluster (`db_cluster`), so the statement
`TerraformRefreshParameters` lets the role read that value. The state, which the role reads and
writes, holds the password too. So any workflow of `github_repo` that runs on
`github_deploy_branch` can assume the GitHub OIDC role and read the member database password.

The root also outputs `instance_role_name`, `vpc_id` and `box_subnet_id`, so a project attaches
its own grants and resources to the box.

## Server providers

`ServerProvider` has `create(spec)`, `list(labels)`, `status(id)`, `destroy(id)` and, with the
capability `cancel`, `cancel(id)`.

| Driver         | Billing | Capabilities        | API                                                                                                    |
| -------------- | ------- | ------------------- | ------------------------------------------------------------------------------------------------------ |
| `hetzner`      | hourly  | `destroy`, `labels` | Hetzner Cloud `/servers`                                                                               |
| `digitalocean` | hourly  | `destroy`, `labels` | DigitalOcean `/droplets`. A label `k=v` is the tag `k:v`.                                              |
| `contabo`      | monthly | `cancel`            | Contabo `/compute/instances`. `destroy` throws `deploy.server.destroy-unsupported` and names `cancel`. |
| `aws`          | hourly  | `destroy`, `labels` | EC2 `RunInstances`, `DescribeInstances`, `TerminateInstances`. Labels are tags.                        |
| `fake`         | either  | as its billing      | Servers in memory.                                                                                     |

Errors: `deploy.server.auth`, `.not-found`, `.unavailable`, `.refused` (no capacity), `.http`,
`.read`. No message holds a credential.

### Host scripts

The `host-script` step runs project scripts on each node of the step targets whose driver has
`runHostScripts` (`compose-ssh`, `ssh-nodes`). A target with `nodesFrom` gives its nodes of this
run. It reads each file from the project root, copies it
to `dir` on the node (mode 0644, default `/var/tmp/lw-host-scripts`), and runs each script in
order with `bash` in that folder: `cd <dir> && bash ./<name> <args>`. `sudo = true` runs it with
`sudo -n`. `files` lists files that a script sources and that no one runs, and a folder there
copies every file under it. A script that exits
non-zero fails the step with `deploy.step.host-script`, which names the node, the script and the
exit code, and the scripts after it do not run on that node. The plan prints each script and node
and contacts a node only for the `creates` check, so `lw deploy run <environment>` is the dry run. A plan after an apply in the
same run says `unchanged`. A script must be safe to run on every deploy.

```toml
[[environments.production.steps]]
kind = "host-script"
dir = "/opt/app/host"
files = ["deploy/host/lib.sh"]
scripts = [{ path = "deploy/host/setup.sh", sudo = true }, { path = "deploy/host/firewall.sh", sudo = true }]
```

Without `base`, each file lands flat as `<dir>/<file name>`, and two files with one name fail with
`deploy.step.host-script.name`. With `base = "deploy/host"`, a file lands at its path under the base
(`deploy/host/systemd/a.service` at `<dir>/systemd/a.service`), the step makes each folder, and a
script runs from that path. A file outside the base fails with `deploy.step.host-script.base`.

`env` sets variables for every script, so a script finds the release files without a fixed path.
A value may hold `{dir}` (the deploy folder of the target, or the script folder `dir` on an
`ssh-nodes` node), `{release}` (the id in `current`), `{compose}` (that release's Compose file),
`{env}` (that release's env file) and `{hostEnv}` (the target's `hostEnv`). The release
placeholders are empty on a node with no release yet, and always empty on an `ssh-nodes` node. The
step runs `env NAME='value' bash ./<name>`, after `sudo -n` when the script asks for it. `env` and
`args` also take the node values of "Per-node values" and the step values of "Step values". The
step fills the target placeholders only in the text you write. A step value or a node value that
holds `{dir}` or `{}` stays as it is.

```toml
[[environments.production.steps]]
kind = "host-script"
dir = "/opt/app"
base = "deploy/host"
files = ["deploy/host/lib.sh", "deploy/host/systemd"]
env = { COMPOSE_FILE = "{compose}", ENV_FILE = "{env}" }
scripts = [{ path = "deploy/host/setup.sh", sudo = true }]
```

### Script nodes

A target with `driver = "ssh-nodes"` holds servers that run host scripts and take node files, with
no compose stack: no `services`, `caddy` or `apps`. It takes `hosts`, `pools` or `nodesFrom`, and
the SSH credentials of `compose-ssh` under `deploy.target.drivers.ssh-nodes`. A compose key such as
`services` fails the config with `deploy.target.config`.

| Step                                             | On an `ssh-nodes` target                                                               |
| ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `release`, `verify`, `migrate`                   | Not run. The plan prints `<target>: no compose stack` and sends no command.            |
| `host-script`, `compute` file writes, `host-env` | Run on each node.                                                                      |
| `prepare`                                        | Checks SSH and `sudo -n true` on each node (`deploy.node.check`). It installs nothing. |

`lw deploy plan|apply|status|rollback` on an `ssh-nodes` target fail with
`deploy.target.no_stack`. Use `lw deploy run` and its steps.

### Steps scoped to targets

`targets = [...]` on a step entry runs the step over those targets only, in environment order. A
step without the key runs over every target of the environment. A name that is not a target of the
environment fails the load with `deploy.step.targets`. A rollback run keeps the scope of each step.

```toml
[[environments.production.steps]]
kind = "host-script"
name = "gateways-install"
targets = ["gateways"]
scripts = [{ path = "deploy/host/gateway.sh", sudo = true }]
```

### Nodes from an output

`nodesFrom` gives a target its nodes from an output of an earlier step of the run, such as a
Terraform output of the `infra` step:

```toml
[targets.gateways]
driver = "ssh-nodes"
nodesFrom = { output = "infra.production.mail_gateways", name = "name", host = "ipv4s.0" }
user = "admin"
```

The output must be a list of objects. Each entry gives one node. `name`, `host`, `port` and `user`
are dotted paths into the entry, and a number in a path indexes a list. `port` defaults to 22. The
run resolves the nodes when the first step that needs the target plans. A missing output, an entry
without a name or a host, a bad port, or two entries with one name fail with
`deploy.target.nodes_from`. An empty list gives a target with no node: its steps print `no node`
and change nothing. `nodesFrom` replaces `hosts` and `pools`. Each resolved host needs its pinned
key in `DEPLOY_HOST_KEYS`.

In a plan run, an output that an earlier step gives only in its apply, such as an output of a
compute step that waits, cannot give nodes yet. A step on that target then plans as `waits for
<step>.<name>` (`deploy.target.nodes_from_waits`), and its own outputs wait too. An apply run fails
on it.

### Per-node values

Host-script `env` and `args`, and the `path` and `content` of each file of a `compute` step, take
these placeholders, filled on each node:

| Placeholder           | Value                                                                            |
| --------------------- | -------------------------------------------------------------------------------- |
| `{node.name}`         | The node name.                                                                   |
| `{node.index}`        | The position of the node in its list, from 1.                                    |
| `{node.<path>}`       | A field of the output entry of the node. A list or an object gives compact JSON. |
| `{node.<path>:json}`  | The field as compact JSON.                                                       |
| `{node.<path>:words}` | A list of scalars, joined by one space.                                          |

```toml
env = { GATEWAY_INDEX = "{node.index}", GATEWAY_IPS = "{node.ipv4s:words}" }
```

A fixed node of `hosts` or `pools` has no output entry, so a `{node.<path>}` on it fails the plan
with `deploy.step.values`. `{node.name}` and `{node.index}` work on every node. A compute file with
`path = "/etc/wg/{node.name}.conf"` and no `node` lands as `/etc/wg/gw1.conf` on `gw1` and
`/etc/wg/gw2.conf` on `gw2`.

### Script outputs

A script gives a value to later steps with a line `lw-output <name>=<value>` on its stdout. The
step reads only the names of its `outputs` list. Use script outputs for public values, such as a
public key or an address. A secret belongs in the secret store, not in a step output.

```toml
[[environments.production.steps]]
kind = "host-script"
name = "host0-keys"
targets = ["production"]
outputs = ["public_key"]
scripts = [{ path = "deploy/host/wg-key.sh", sudo = true }]
```

Each name gives two outputs of the step: `<node>.<name>`, and `<name>` as an object of node name to
value. So `{steps.host0-keys.host-0.public_key}` and `{steps.host0-keys.public_key.host-0}` read
the same value. When a node prints a name twice, the last line wins. A listed name that a node never
prints fails the apply with `deploy.step.host-script.output`.

`secretOutputs = [names]` marks outputs whose values are secret. The run masks each such value with
`***` in every later log line, step summary, error text and the run record, also on the lines of
later nodes of the same step. A host-script `env` or `args` value that reads a secret output fails
the plan with `deploy.step.secret_output`, before any node is contacted: a filled value travels on
the command line of the node. Pass a secret to a node with the `host-env` step instead. The check
reads the `secretOutputs` of the step that a value names. A `compute` step that copies a secret
output into its own `outputs` or `env` hides it from the check, so never copy one there.

The plan runs no script, so a plan run has no script output. A later step that reads one plans
with the value open and prints `waits for <step>.<name>`. The apply fails with `deploy.step.values`
when a value still waits. A step whose targets have no node gives each listed name as an empty
object, so `{steps.<step>.<name>:json}` gives `{}`.

### Step values

A setting that takes placeholders also takes the outputs of earlier steps of the run:

| Placeholder                  | Value                                   |
| ---------------------------- | --------------------------------------- |
| `{steps.<step>.<key>}`       | A scalar output of step `<step>`.       |
| `{steps.<step>.<key>:json}`  | Any output, as compact JSON.            |
| `{steps.<step>.<key>:words}` | A list of scalars, joined by one space. |

`<step>` is the step name. The key goes on as a path into the output:
`{steps.infra.production.host0_ipv4s.0}` is the first address of the Terraform output
`host0_ipv4s` of root `production`. A missing step or key fails the plan with
`deploy.step.values`, except a script output, which waits for the apply.

```toml
env = { HOST0_IPV4 = "{steps.infra.production.host0_ipv4s.0}", HOST0_PUBLIC_KEY = "{steps.host0-keys.public_key.host-0}" }
```

### Run-once scripts

A script entry with `creates = "<absolute path>"` runs only when that path does not exist on the
node. The plan checks the path and prints `<target>/<node>: skip <script>, <path> exists`. The
apply checks it again in the same SSH session. A script that skips prints no `lw-output` line,
and a listed output that no script prints fails the apply. Put a script that prints outputs in a
script entry without `creates`.

```toml
scripts = [{ path = "deploy/host/recovery-admin.sh", sudo = true, creates = "/opt/app/.recovery.env" }]
```

### The compute step and computed keys

The `compute` step runs one local command over earlier outputs. It derives files for the nodes and
keys for the release env:

```toml
[[environments.production.steps]]
kind = "compute"
name = "mail-routes"
run = "npx tsx tools/deploy/mail-gateways.mts"
reads = ["infra.production.host0_ipv4s", "infra.production.mail_gateways", "gateways-install.public_key"]
```

The step runs `run` with `sh -c` in the project root and the run env. Its stdin is one JSON object
with the value of each `reads` output, by its name. Its stdout is one JSON object:

| Field                                                      | Effect                                                                                                                                                                                                |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `files: [{ target, node?, path, content, mode?, owner? }]` | Each file goes to `node` of `target`, or to every node of the target without `node`, by an atomic rename. `mode` defaults to `0644` and `owner` to `root:root`. The target must be in the step scope. |
| `env: { KEY: value }`                                      | The computed keys. A number or a boolean becomes text. They become the output `env` of the step.                                                                                                      |
| `outputs: { name: value }`                                 | Each one becomes the output `<step>.<name>`.                                                                                                                                                          |

A file `path` and `content` take the `{node.*}` values of each node it goes to, and the
`{steps.*}` values of the run (see "Per-node values").

The plan runs the command when every read output is known. Else it prints `waits for
<step>.<name>`, runs nothing, and every output of the step waits, `env` included: a later
`{steps.<compute>.<name>}` or `{steps.<compute>.env.KEY}` plans as `waits for <compute>.<name>`.
The optional setting `outputs = [names]` lists the names of the `outputs` field that later steps
read. The plan compares the sha256 of each file with the node file and prints `write` or
`unchanged` per node and path, and `env KEY=***` per key. The apply writes only the files that
differ.

A plan is `unchanged` when every file matches its node, also when it gives env keys and outputs.
The step does not compare its env keys with the last release: the release env digest holds them, so
a changed key makes a new release in the `release` step. The run record of the step holds `files`
(`<target>/<node>:<path>`), `keys` (the names of the env keys) and `outputs` (the `outputs` field).
A non-zero exit, stdout that is no JSON object, or a bad field fails with `deploy.step.compute`. No
env value goes into the log, the record or an error message.

`[secrets] computed` lists the release keys that come from a compute step of the same run:

```toml
[secrets]
backend = "aws-ssm"
computed = ["MAIL_IP_ROUTES"]
```

A computed value wins over the store, the plain value and the default. With an env registry, each
computed key must be declared in an `env.toml`, which gives it its apps, else
`deploy.env.computed`. In a plan run whose compute step waits, the release plan prints
`waits for <step>.env`. The release env digest holds the computed keys, so a new value makes a new
release.

A run with no compute step for a listed key, such as a rollback run, `lw deploy plan`, `apply` or
`rollback`, takes the key from the env of the release that runs on the node. A `compose-ssh` target
reads `<dir>/current`, then the `.env` of that release folder and the `.env.<app>` files of its
apps, over SSH. It reads only the listed keys and logs no value. A target driver gives this read
through the optional method `releaseEnvValues(keys)`. With no release on the node, a key absent
there, or a driver without the method, the release plan fails with `deploy.env.computed`, which
names the keys and never a value.

A run that holds a compute step never reads the node: a listed key that its compute steps stop
giving fails with `deploy.env.computed`, so a stale value never goes out. With an env registry, a
target reads only the listed keys that one of its apps declares, so a target whose apps take no
computed key needs none.

### The host env file

The `host-env` step writes chosen keys of the release env source to one file on each node:

```toml
[[environments.production.steps]]
kind = "host-env"
targets = ["production"]
path = "/opt/rapidmail/.env"
keys = ["PRIMARY_DOMAIN", "HOST_ROLE", "BLOB_S3_ENDPOINT", "STALWART_ADMIN_TOKEN"]
```

Each value comes from the store of `[secrets]`, else from `[environments.<env>]` of the env
registry, else from the key default. A computed key of a compute step of the run wins. The file
holds `KEY=value` lines in the listed order. `keys = "all"` writes every key of the env source in
name order, without the registry keys of scope `operator` or `tool`. A `keys` list that names a
key of scope `tool` fails with `deploy.step.host-env.tool`, which names the key and no value. The
file has mode 0600 and the SSH user
owns it. With `owner = "user"` or `"user:group"`, the step writes and reads it with `sudo -n` and
gives it to that owner. The content goes over the stdin of the SSH channel, never in a command
line, and lands by an atomic rename. The plan prints `unchanged` for a node whose file matches the
sha256 of the wanted content. The log names keys, never a value. A listed key with no value fails
with `deploy.step.host-env.key`, and a value with a line break with `deploy.step.host-env.value`.

### Release phases

`services = [...]` on a `release` step limits the release to those services of each target: an
app service or an extra service. The step pulls, starts and gates those only, with `docker compose
up -d --no-deps <names>`, and the other services run on. A later `release` step without the key
starts the rest. A host script between the two steps gives an ordered start:

```toml
[[environments.production.steps]]
kind = "release"
name = "release-stalwart"
services = ["stalwart"]

[[environments.production.steps]]
kind = "host-script"
name = "stalwart-bootstrap"
scripts = [{ path = "deploy/host/stalwart-bootstrap.sh", sudo = true }]

[[environments.production.steps]]
kind = "release"
```

A name that the target lacks fails the plan with `deploy.step.release.services`, before any node
changes. A phase writes the release folder and keeps `current`, so status and the next plan read
the release of the last full start. A failed health gate of a phase starts the named services again
from the earlier release. The run record keeps one release id per target, from the last release
step. A rollback returns the whole target.

### Pre-push image check

`check.<image>` on the `images` step runs a local command on a built image before its push:

```toml
[[environments.production.steps]]
kind = "images"
repository = "ghcr.io/acme"
check.webmail = { run = "apps/webmail/scripts/check-image.sh", args = [] }
```

The step loads the image into the local image store (`buildx build --load`), then runs the check in
the project root with `LW_IMAGE` set to the image reference. A `run` that holds a `/` is a path from
the project root, any other `run` a command on `PATH`. A non-zero exit fails the step with
`deploy.step.images.check`, and the image is not pushed. `--load` needs one platform, or the
containerd image store of Docker. A check that names no app image and no extra image fails with
`deploy.images.check`.

### A local command after the rollout

The `command` step (see "Step kinds") runs a local shell line once per run, in the project root, with
the run env. Put it after `release` or `verify` for a check that reads the live result, such as
`run = "npm run cf:bots -- check"`. Name the keys that the line reads in `requires`, so the run
refuses to start without them and masks their values in the log. Exit 0 is `changed`, and any other
exit fails the run with `deploy.step.command`.

## The fleet file

`deploy/targets.toml` holds no credential. Example:

```toml
project = "app"
default = "production"

[secrets]
backend = "aws-ssm"          # a driver of the secrets module

[targets.production]
driver = "compose-ssh"
env = "production"           # the env values and the tenant folders of this environment
app = "api"                  # the app whose env keys the release gets
hosts = ["base-1"]
pools = ["burst"]

[targets.production.services.web]
port = 3000
health = "/health"
domain = "app.example.com"

[servers.base-1]
provider = "hetzner"
id = "202611"
host = "base-1.tail1234.ts.net"
pool = "base"
weight = 3

[pools.base]
provider = "hetzner"

[pools.burst]
provider = "digitalocean"
locations = ["fra1", "ams3"]
image = "ubuntu-24-04-x64"
max = 4
currency = "USD"
maxPerHour = 0.12
hostSuffix = ".tail1234.ts.net"
[pools.burst.types.s-2vcpu-2gb]
vcpu = 2
perHour = 0.0268

[origins.web]
pools = ["base", "burst"]
weights = { base = 3, burst = 1 }
```

`[secrets]` names where the env values of a release come from. `backend` names a driver of the
secrets module. `file` names one env file on the machine that runs the deploy, a path from the
project root or an absolute path, and needs no secrets module:

```toml
[secrets]
file = "ops/production.env"
exclude = ["DEPLOY_SSH_KEY"]
```

With `file`, each node gets `.env` from that file: the keys that the env registry gives the app, or
without a registry every key of the file except `exclude` (or the keys of `keys`). A missing file
fails with `secrets.file.missing`, and a bad line with `secrets.dotenv.parse`, which names the file
and the line and never a value. `extraEnv` reads the same file. Name exactly one of `backend` and
`file`.

A target takes `images`, the extra images that it runs (see "Build location and extra images").

The schema checks every reference: a target host, a target pool, a server pool, an origin pool
or server, and a weight key. A problem names its key path. The nodes of a compose target are its
`hosts`, the servers of its `pools`, and the running rented members of its pools.

## Tenant folders

A tenant is a folder `deploy/tenants/<slug>/<env>/`. It is on in that environment when its
`active` file exists and names its own slug and environment. Only `lw deploy tenant enable`
writes the file, so a commit or a copied folder cannot turn a tenant on. `lw deploy plan` lists
the tenants that are on.

## Autoscaler

`Autoscaler.tick(pool)` lists the pool's rented members by the labels `lw-project` and
`lw-pool`, asks a `LoadSignal` for a count, clamps it to `min` and `max`, then rents or releases.
A rent that would take the spend of the members past `maxPerHour` does not happen: a pool at its
cap rents nothing more. A pool without `maxPerHour`, or with a monthly provider, is refused.
Releases go newest first, unless the pool names its billing step.

- **Load signal.** `VictoriaCpuSignal` reads the CPU share of each running member from
  VictoriaMetrics (`/api/v1/query_range`, the `node` label of the node agent of `monitoring`) and
  tracks `targetCpu` (default 0.6). The count is ceil(members x mean CPU / target). It moves up
  when every sample of the last `scaleOutSeconds` (180) asks for more, and down, to the highest
  count of the window, when every sample of the last `scaleInSeconds` (900) asks for fewer. A
  window that the samples do not cover keeps the count. A member still starting counts as asked
  for. Config: `url`, `authorization`, `query` (`$NODES` is a regex of the member names),
  `targetCpu`, `scaleOutSeconds`, `scaleInSeconds`, `stepSeconds`. `trackCpu` is the pure rule.
- **Billing steps.** With `billingStepMinutes` on a pool (60 for an hourly bill), a member goes only
  in the last `billingTailMinutes` (10) of its step, the step that ends soonest first, then the
  dearest per vCPU. A step shorter than the tail needs one whole step. The others wait, and the
  tick says how many.
- **Drain and DNS.** With a `RecordSet` per pool (`cloudflareRecordSet`: the not-proxied A records
  of one name, TTL 60), each tick makes the records list the IPv4 of the running members. While a
  running member has no address, no record is removed. A released member loses its record first,
  then the autoscaler waits `dnsSettleMs` (30 s), runs the `drain` hook, and destroys it.
- **Deploy hold.** `lw deploy apply` and `rollback` hold scale-in of the target's `pools` while the
  rollout runs (`.lw/deploy/holds.json`, at most 45 minutes), and release the hold after it. A
  held pool releases no member and still rents. `DeployService.autoscaler(signal, extra)` reads
  the same holds.

## Config keys

Section `deploy`. Credentials only. The fleet is in the targets file.

| Key                     | Default               | Meaning                                                                                                                                                                         |
| ----------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `root`                  | `.`                   | The project root.                                                                                                                                                               |
| `file`                  | `deploy/targets.toml` | The targets file, relative to `root`. The release log (`releases/`) and `cloudflare-ips.json` sit in its folder, so `infra/deploy/targets.toml` gives `infra/deploy/releases/`. |
| `target.default`        | `fake`                | The default target driver.                                                                                                                                                      |
| `target.drivers.<name>` | `{}`                  | The config of each target driver (see the driver keys below).                                                                                                                   |
| `server.default`        | `fake`                | The default server provider.                                                                                                                                                    |
| `server.drivers.<name>` | `{}`                  | The config of each server provider (see the driver keys below).                                                                                                                 |
| `lockTimeoutMs`         | `7200000`             | The age past which `--break-lock` deletes the run lock of an environment (2 hours).                                                                                             |
| `holdMaxMinutes`        | `45`                  | The longest hold of scale-in. A rollout holds the pools of its target for this time.                                                                                            |

Driver keys. Each is a key of `<kind>.drivers.<driver>`:

| Kind     | Driver             | Keys                                                                                                                                                                                                          |
| -------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `target` | `compose-ssh`      | `privateKey` (required), `passphrase`, `user` (default `deploy`), `hostKeys` (`SHA256:...` by node name or host), `acceptUnknownHostKeys` (default false), `readyTimeoutMs`                                   |
| `target` | `aws`              | `region` (required), `accessKeyId` with `secretAccessKey`, `sessionToken`, `terraformBinary`, `terraformTimeoutMs` (default 3600000, the budget of one Terraform call)                                        |
| `target` | `digitalocean`     | `token` (required) and the keys of `compose-ssh`                                                                                                                                                              |
| `target` | `digitalocean-app` | `token` (required). The target settings: `appId` (required), `components`, `wait.attempts` (90), `wait.intervalMs` (10000).                                                                                   |
| `server` | `hetzner`          | `token`                                                                                                                                                                                                       |
| `server` | `digitalocean`     | `token`                                                                                                                                                                                                       |
| `server` | `contabo`          | `clientId`, `clientSecret`, `username`, `password`, `period` (default 1 month). `username` is a user without 2FA, such as a Technician sub-user: with MFA on, the password grant answers 401 `invalid_grant`. |
| `server` | `aws`              | `region`, `accessKeyId` with `secretAccessKey`, `subnetId`, `securityGroupIds`, `instanceProfile`                                                                                                             |

A missing or bad key fails `app.boot()` with `BootError` that names the key, for example
`deploy.target.drivers.compose-ssh.privateKey`, and the env file.

The secrets and env modules are optional at run time. With a `[secrets]` backend, a release gets
the env keys of its app from the env registry, with the values from that secrets driver.
A member of a key family that no `members` list names, such as `BOT_TOKEN_EAST`, comes in too:
`releaseEnv` lists the store keys with the family prefix and reads the plain values of the
environment. A store without `list` cannot find such a member, so a family of the app then fails
the release with `deploy.env.family`, which names the family and the store.

A required key of the app with no value fails the release with `deploy.env.missing`, which names
the keys and no value. A key of scope `operator` or `tool` is not required in the release env,
because no app reads it. An operator-only key that has a value in the release env fails with
`deploy.env.operator`. A `tool` key that has a value there fails with `deploy.env.tool`. An extra
service that maps one of these keys fails with the same codes. Each names the keys and no value. The value of a key comes from the store, then from `[environments.<env>]`,
then from its `default`, and never from its `example`.

The release env of environment E leaves out a key whose `environments` list in `env.toml` does not
name E. It neither requires the key nor carries its value, also when the store holds one, so the
key gives neither `deploy.env.missing` nor `deploy.env.operator`. A key with no list belongs to
every environment. A family member follows the list of its family, and a family outside E needs
no store `list`, so it gives no `deploy.env.family`. The keys of `extraEnv` and the target's
`requiredKeys` do not follow the list: the target names them itself.

## Commands

| Command                                                                                                                                                    | Exit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lw deploy run <environment> [--apply] [--only a,b] [--skip a] [--from x] [--commit <sha>] [--env-file <path>] [--allow-unpushed] [--break-lock] [--json]` | 0 when every step passed, 1 when a step failed, 2 for a refusal before step 1. See "Deploy runs"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `lw deploy run <environment> --rollback [--to <run id>] [--break-lock] [--json]`                                                                           | As above. Runs the `release` and `verify` steps only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `lw deploy plan [target] --image <ref> --digest <sha256:...> [--id <id>] [--json]`                                                                         | 0                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `lw deploy apply [target] --image <ref> --digest <sha256:...> [--id <id>] [--json]`                                                                        | 0 applied, 1 stopped                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `lw deploy plan\|apply [target] --app-image <app>=<ref>@<sha256:...> ... [--id <id>] [--json]`                                                             | As above, for a target with `apps`: one flag per app                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `lw deploy apps [target]`                                                                                                                                  | 0. Prints `<app> <folder>` for each image that the target runs, and the process subset of an app on standard error                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `lw deploy services [target] [--json]`                                                                                                                     | 0. Lists the services of a `compose-ssh` or `digitalocean` target from the targets file and the apps only: no SSH, no secret store, no server provider call and no image. One line per service (`<service> <app>.<process> port= publish= volumes= health= domain=`, each field only when set), per extra (`<name> extra image= env=<n keys>`), per fixed node, and `pool <name>: members not listed` per pool. `--json` gives `{ target, driver, nodes, pools, services, extras }`; `extras` holds the image and the `extraEnv` variable names, never a value. Another driver exits 2 with `deploy.target.config`. It needs no credential, so it runs with an empty `deploy.target.drivers`                                                                                                                                                                                                                                                     |
| `lw deploy status [target] [--json]`                                                                                                                       | 0 when every node is healthy, runs the last applied digest and reports its release, else 1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `lw deploy rollback [target] [--to <release id>] [--json]`                                                                                                 | 0 applied, 1 stopped                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `lw deploy tenant list [--env <env>]`, `lw deploy tenant enable\|disable <slug> --env <env>`                                                               | 0                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `lw deploy backup [target]`                                                                                                                                | 0 when the backup unit runs on every node                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `lw deploy backup restore <copy.dump.gpg> --into <url> [--replace] [--key-name <KEY>] [--image <image>] [--env <env>]`                                     | 0 when the copy is restored; 1 when gpg or pg_restore fails; 2 for `deploy.restore.*` setup errors                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `lw deploy node prepare [target] [--node <name>]`                                                                                                          | 0. Installs the pinned Docker Engine and compose plugin, makes the `dir` and checks `docker compose version` on each fixed node, or the named one. Prints `prepared` or `unchanged` per node, with the versions; `--json` gives `{ target, nodes }`. A driver without the `prepare` capability exits 2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `lw deploy cloudflare-ips [--check]`                                                                                                                       | Writes `cloudflare-ips.json` in the folder of `deploy.file` (`deploy/cloudflare-ips.json` by default) from `https://api.cloudflare.com/client/v4/ips` (no token). `--check` writes nothing and exits 1 when the file is stale or missing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `lw deploy static <folder> --project <name> [--provider <edge provider>] [--branch <branch>] [--include-ignored] [--no-retain] [--json]`                   | Uploads a static site folder (the `out` of `client` `prerender()`) through the `staticSite` capability of the `edge` module (`EdgeManager.deployStatic`). The CLI boots `edge` for it, and `storage` when the project installs it. Without `edge` it exits 2. Dot files, `node_modules` and Pages Functions inputs stay out unless `--include-ignored`. It runs the chunk retention and the probe of the `edge` README (Client deploys): the retention and probe lines print before the `deployed` line, or on standard error with `--json`. `--no-retain` turns retention off for one run. `--json` adds `retention`, `probe` and `failures`. With the `cloudflare` provider, a folder with the asset folder and no `404.html` gives a `warn` line. 0 when deployed. 1 for an `edge.*` error (`<code>: <message>`), or for a failure after the upload (a failed probe, a failed archive with `edge.retention.required`): the site is live then. |

A usage or setup error exits 2. Each apply and rollback appends one line to
`releases/<target>.jsonl` in the folder of `deploy.file` (`deploy/releases/` by default): id, image, digest, version, commit, time, status, the env digest of a
target with the `env` capability and, for a
target with apps, the image and the digest of each app, never an env value. Status reads the containers. When the containers and the log disagree, the containers
win. No deploy command writes `VERSION`: only `lw release` moves the version.

### Release id and stamp

The release id is the tag of the image: `ghcr.io/acme/app/api:1842-a1b2c3d` gives
`1842-a1b2c3d`. An image without a tag gives `d-` and 12 hex of the digest. `--id` names another
id. The `release` step of `lw deploy run` passes `c-<12 hex of the commit>` as the id. The record takes the version and the commit
from the kernel stamp of the run (config section `stamp`, from the `LW_*` variables):

| Stamp of the run                                             | Version and commit in the record            |
| ------------------------------------------------------------ | ------------------------------------------- |
| Release equals the release id                                | The version and the commit of the stamp     |
| Release `dev`, commit starts with the sha7 of the release id | The version and the commit of the stamp     |
| Release `dev`, other commit                                  | null                                        |
| Another release id                                           | Refused with `deploy.release.stamp`, exit 2 |

A rollback copies the version and the commit of the record it goes back to.

### Status verdicts

`lw deploy status` prints each node with the release that its app reports on `GET /version`, and
`--json` adds `reports` and `verdict` to each node:

| Verdict     | When                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------- |
| `ok`        | The node is healthy and reports the release of the last applied record, or its driver reads no stamp. |
| `drift`     | The node reports another release. It is a problem, and status exits 1.                                |
| `unhealthy` | The node fails its health checks.                                                                     |
| `unknown`   | The app gives no stamp, or the log has no applied release. It is no problem.                          |

A node that stores another env digest than the last applied record is an env drift problem, and
status exits 1, the same way an image digest drift is. A node that stores no env digest is not a
drift.

## Example

```ts
import { createApp } from "@launchwrighthq/kernel";
import { DEPLOY, deployProvider } from "@launchwrighthq/deploy";

const app = createApp({
  providers: [deployProvider],
  config: {
    deploy: {
      target: {
        drivers: {
          "compose-ssh": {
            privateKey: env.DEPLOY_SSH_KEY,
            hostKeys: { "base-1": env.BASE1_HOST_KEY },
          },
        },
      },
    },
  },
});
await app.boot();

const { result } = await app
  .get(DEPLOY)
  .apply("production", {
    image: "ghcr.io/org/app:1842-a1b2c3d",
    digest: built.digest,
  });
if (result.status === "stopped")
  throw new Error(`${result.code}: ${result.reason}`);
```

## Harness skills

`harness/skills/`: `lw-deploy-compose-ssh`, `lw-deploy-aws`, `lw-deploy-digitalocean`,
`lw-deploy-digitalocean-app`, `lw-deploy-ssh-nodes`.

The `lw-deploy-status` skill ships in the `agent-harness` package. It runs `ah deploy-status`,
which reads the CI runs of `deploy.yml` (which `lw ci workflows` writes) and reads each target through
`lw deploy status <target> --json`.

## Tests

```bash
pnpm lw-test deploy
pnpm --filter @launchwrighthq/deploy typecheck
```

Only the `live` test calls a live service. `pnpm lw-test --live contabo` runs
`ts/tests/live/drivers/server/contabo.test.mts`, which lists the servers of the account and reads
the status of one with the four `CONTABO_*` keys of the live env file. It creates and cancels
nothing. The other tests need no credential. Hetzner, DigitalOcean and Contabo replay recorded
HTTP fixtures (`fixtures/replay/`). AWS uses a stubbed SDK client. Compose targets run
against `FakeDockerHost` over `FakeSshClient`. The `Ssh2Client` test runs an `ssh2` server in the
test process on 127.0.0.1, with the fixed test key pairs of `fixtures/ssh/key-pairs.json`. A key
from `ssh2` `utils.generateKeyPairSync('ed25519')` fails `utils.parseKey` about once in 256 keys.
The `CliTerraformRunner` test runs a stub `terraform` script
(`ts/tests/support/bin/terraform`, copied into the temp folder of the test) in a child process,
so it is an `integration` test. The checks of the Terraform roots, the manifest
and the skills read files, so they are `guards` tests. The contract case names are in
`fixtures/contract/target.cases.json`, `fixtures/contract/server.cases.json` and
`fixtures/contract/step.cases.json`. `tests/contract/step.test.mts` runs `runDeployStepContract` on
the fake step, every built-in step and a project step added with `extend`. The steps run their
child processes through `FakeProcesses`, `FakeTailnet` and `FakeMigrations`, and the registry through
`FakeRegistry` and `FakeDocker`. The run store runs against an in-memory origin in unit tests and
against a bare git repository in its `integration` test.

## Links

- Reference: [deploy](../../docs/site/reference/modules/deploy.md).
- Guide: [Deployment](../../docs/site/getting-started/deployment.md).
