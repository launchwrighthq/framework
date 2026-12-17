---
title: Write a Deploy Step
sources:
  - modules/deploy/ts/src/drivers/step/contract.mts
  - modules/deploy/ts/src/drivers/step/fake.mts
  - modules/deploy/ts/src/drivers/step/command.mts
  - modules/deploy/ts/src/services/managers.mts
  - modules/deploy/ts/src/services/run-engine.mts
  - modules/deploy/ts/src/services/mask.mts
  - modules/deploy/ts/src/services/progress.mts
  - modules/deploy/ts/src/services/step-lines.mts
  - modules/deploy/ts/src/tokens.mts
  - modules/deploy/ts/src/testing/index.mts
  - modules/deploy/ts/src/testing/step-contract.mts
  - modules/deploy/ts/src/testing/deploy-step-contract.mts
  - modules/deploy/ts/src/testing/target-contract-suite.mts
  - modules/deploy/fixtures/contract/step.cases.json
synced:
  commit: 07455b766
  hash: sha256:4f24884f962e04c836a52757e3f9e00f5f9968ba794d81d926c5632242ddc5c9
---

# Write a Deploy Step

- [Introduction](#introduction)
- [The Step Interface](#the-step-interface)
  - [The Run Context](#the-run-context)
  - [Plan and Apply](#plan-and-apply)
- [Writing the Step](#writing-the-step)
- [Registering the Kind](#registering-the-kind)
- [Using the Step in an Environment](#using-the-step)
- [Rules for a Step](#rules-for-a-step)
- [Adding a Target Driver](#adding-a-target-driver)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

`lw deploy run` runs the steps of one environment in order. The framework ships the step kinds
`network`, `infra`, `images`, `migrate`, `prepare`, `release`, `verify`, `command`, `host-script`,
`compute` and `host-env`. A project
adds a kind of its own when a deploy needs work that no built-in kind does. This page adds the kind
`media-bucket` to the `podcasts` project: it makes each object storage bucket that the episodes
need and that the storage lacks. [Deployment](../getting-started/deployment.md) shows the run
itself.

## The Step Interface {#the-step-interface}

A step is a driver of the kind `deploy.step`, spec version `1`. It implements `DeployStep` of
`@launchwrighthq/deploy`:

```ts
interface DeployStep extends Driver {
  readonly title?: string;
  requires(): string[];
  plan(ctx: RunContext): Promise<StepPlan>;
  apply(plan: StepPlan, ctx: RunContext): Promise<StepResult>;
  finish?(ctx: RunContext): Promise<void>;
}
```

`requires()` names the env keys of the step. Before step 1, the run collects the keys of every
selected step and stops with `deploy.run.keys` when one is missing or empty. The message names
each key and no value.

`title` is the plain name of the step in its start and end lines, such as "Database migration".
A kind without a title uses the step name. The `title` field of a step entry overrides both.

### The Run Context {#the-run-context}

The run gives each step one `RunContext`:

| Field | What it holds |
|---|---|
| `environment` | The environment name of `deploy/environments.toml`. |
| `commit` | The full sha of the deploy commit. |
| `apply` | True with `--apply` and `--rollback`. |
| `ci` | True in a CI job (`CI=true`). |
| `root` | The project root. |
| `env` | The key set of the run: `.env.ci`, then `LW_CI_SECRETS`, then the shell. |
| `targets` | The targets of the step, in release order: the `targets` of its entry, else every target of the environment. A rollback run gives them last first. |
| `earlier` | The steps that ran before this one, each with its name, kind, state and outputs. A step that a plan run did not apply also names its `pending` outputs. A step with secret outputs names their keys in `secretOutputs`. |
| `rollback` | The run and the release ids that a rollback run returns to. Set in a rollback run only. |
| `run` | The run id. A Terraform state mirror records it with each copy. |
| `allowEmptyState` | True with `--allow-empty-state`: a plan passes the empty-primary guard of a Terraform state. |
| `log(line)` | Prints one line of step output. The run masks every operator value in it. An apply run also keeps the masked line in the stored log of the step, which `lw deploy runs <environment> --run <run id> --log <step>` prints. A line `lw-progress <text>` becomes a milestone, as with `progress`, and does not print as it is. |
| `progress(text)` | Reports a milestone: one short line that says where the step is. The run masks it, prints it as `  > <text>`, keeps it in the step log, and stores it as the latest milestone of the step in the run record, cut at 200 characters. Each line of `text` is one milestone, and an empty text gives none. |
| `addSecrets(values)` | Adds secret values to the mask of the run. Each later log line, step summary, error text and the run record show `***` for them. Optional. |

`outputsOf(ctx, kind)` gives the outputs of the last earlier step of a kind, or `undefined`. The
`release` step reads `outputsOf(ctx, 'images')` this way.

### Plan and Apply {#plan-and-apply}

The run calls `plan` for each step. A plan says `unchanged` or `planned`, with an optional
`summary`, `outputs` for later plans and `record` fields for the run record. A plan that gives an
output only on its apply names it in `pending`, so a later plan waits for it and does not fail.
The pending name `*` makes every output of the step wait. A plan or a result names the keys of its
secret outputs in `secretOutputs`, and the step gives their values to `ctx.addSecrets` as soon as it
reads them. In a plan run, a step whose target takes its nodes from a pending output plans as
`waits for <step>.<name>`, and every output of it waits. With `--apply`, the
run calls `apply` for a plan that says `planned`. A result says `unchanged` or `changed`, and its
`outputs` replace the outputs of the plan. A step that throws fails the run, and the later steps
print `skipped`.

The run calls `finish` of each started step at the end of the run, the last step first, also after
a failure. A step lets go there of what it holds for the run, such as a temporary folder. The
`network` step leaves the tailnet there in a CI run.

## Writing the Step {#writing-the-step}

The step takes its settings from its entry in the environments file, and the storage API through
its constructor, so a test gives it a fake. The file is
`apps/api/src/domain/deploy/media-bucket-step.mts`:

```ts
import { type DeployStep, type RunContext, STEP_SPEC_VERSION, type StepPlan, type StepResult } from '@launchwrighthq/deploy';
import { BaseDriver, z } from '@launchwrighthq/kernel';

/** The calls of the object storage API that the step makes. */
export interface BucketApi {
  list(token: string): Promise<string[]>;
  create(token: string, name: string): Promise<void>;
}

const mediaBucketConfig = z.strictObject({
  buckets: z.array(z.string().regex(/^[a-z0-9-]+$/)).min(1),
});

export class MediaBucketStep extends BaseDriver implements DeployStep {
  readonly title = 'Media buckets';
  private readonly cfg: z.infer<typeof mediaBucketConfig>;

  constructor(settings: Record<string, unknown>, private readonly api: BucketApi) {
    super('media-bucket', STEP_SPEC_VERSION, []);
    this.cfg = mediaBucketConfig.parse(settings);
  }

  requires(): string[] {
    return ['MEDIA_API_TOKEN'];
  }

  private async missing(ctx: RunContext): Promise<string[]> {
    const have = new Set(await this.api.list(ctx.env['MEDIA_API_TOKEN'] ?? ''));
    return this.cfg.buckets.filter((name) => !have.has(name));
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    const missing = await this.missing(ctx);
    if (missing.length === 0) return { state: 'unchanged', summary: 'every bucket exists' };
    return { state: 'planned', summary: `create ${missing.join(', ')}`, record: { create: missing } };
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    const missing = await this.missing(ctx);
    for (const name of missing) {
      await this.api.create(ctx.env['MEDIA_API_TOKEN'] ?? '', name);
      ctx.progress(`created bucket ${name}`);
    }
    return { state: 'changed', summary: `created ${missing.join(', ')}`, outputs: { buckets: this.cfg.buckets } };
  }
}
```

The constructor parses the settings with zod. A bad setting then fails the run before step 1 with
`deploy.step.config`, which names the environment, the step and the setting. The apply reads the
storage again, so it creates only what is still missing. Each created bucket is a milestone, so
`lw deploy runs` shows how far a slow apply got.

## Registering the Kind {#registering-the-kind}

`DeployStepManager.extend(kind, factory)` adds the kind. Call it in `register()` of a project
provider that requires `deploy`. `lw deploy run` loads each provider of
`apps/api/src/providers/*.provider.mts`, so the file is
`apps/api/src/providers/deploy-steps.provider.mts`:

```ts
import { DEPLOY_STEPS } from '@launchwrighthq/deploy';
import { provider } from '@launchwrighthq/kernel';
import { httpBucketApi } from '../domain/deploy/bucket-api.mts';
import { MediaBucketStep } from '../domain/deploy/media-bucket-step.mts';

export default provider({
  name: 'deploy-steps',
  requires: ['deploy'],
  register(app) {
    app.get(DEPLOY_STEPS).extend('media-bucket', (settings) => new MediaBucketStep(settings, httpBucketApi()));
  },
});
```

`httpBucketApi` is the client of the storage API of `podcasts`. The factory gets the settings of
the entry without `kind` and `name`, and the container as its second argument. The run builds a new
step for each run. A kind that no factory has fails with `deploy.step.kind`, and the message names
the known kinds.

## Using the Step in an Environment {#using-the-step}

The environment names the kind and its settings. The step runs before `release`, so the buckets
exist when the new release starts:

```toml
[[environments.production.steps]]
kind = "media-bucket"
name = "buckets"
buckets = ["episodes", "artwork"]

[[environments.production.steps]]
kind = "release"
```

Add `MEDIA_API_TOKEN` to `env.toml` with `scope = "operator"`, so `.env.ci.example` lists it and no
release env gets it. The plan of a run then prints a start line and an end line for the step:

```text
buckets      started           Media buckets
buckets      planned      0.4s Media buckets: create artwork
```

The apply prints one milestone per bucket between the two lines:

```text
buckets      started           Media buckets
  > created bucket artwork
buckets      changed      1.2s Media buckets: created artwork
```

The entry takes the optional fields `title`, `start`, `done` and `failed` for its own words in
these lines. [Adding Your Own Deploy Step](../getting-started/deployment.md#add-your-own-deploy-step)
shows them, and the `command` route that needs no code.

A later step reads the outputs with `outputsOf(ctx, 'media-bucket')`.

## Rules for a Step {#rules-for-a-step}

- A plan after an apply says `unchanged`. A second `--apply` with no change then reports every
  step `unchanged`.
- `requires()` names every key that the step reads, in upper snake case.
- No key value reaches a log line, a summary, an output or an error. The run masks each value of
  `.env.ci` and `LW_CI_SECRETS`. The step masks a value that it derives from a key itself.
- A step that runs a child process gives it `ctx.env` as its env, and writes each output line
  through `ctx.log`. A `lw-progress <text>` line of the child then becomes a milestone.
- A long step reports a milestone at each real checkpoint with `ctx.progress`. A raw output line,
  such as a Docker layer, stays a `ctx.log` line.
- A failure throws a `LaunchwrightError` with a code and the cause. The run prints the code and the
  message.
- The `command` kind runs a shell line with no code of your own. Use it for a one-line task, such
  as `pnpm lw verify` before the release.

## Adding a Target Driver {#adding-a-target-driver}

A target with a driver of your own deploys through the `release` step too.
`TargetManager.extend(driver, factory)` adds the driver, through `app.get(DEPLOY_TARGETS)` in the
same provider. `deploy/targets.toml` then names it in `driver`. A `DeployTarget` has
`plan(release, opts)`, `apply(plan, hooks)`, `status()` and `rollback(to, hooks, opts)`. `opts`
holds `env`, the key set of the run, and a plan also gets `allowEmptyState`. A target that keeps
no Terraform state ignores both. A target that does gives the state mirrors that its apply left
behind in `mirrorsBehind` of the result, and the `release` step records them. The run checks no
key of a project target driver before step 1. The optional method `releaseEnvValues(keys)` reads keys from
the env of the release that runs on a node, or gives null when no node runs one. The release plan
reads a key of `[secrets] computed` through it when no compute step of the run gives the key.
A driver that declares the capability `once` has a method `runOnce(node, release, request)`. It
runs `request.command` once in a one-off container of `request.service` of the release on that
node, gives each output line to `request.log`, and returns `{ exit, tail }`. The `migrate` table of
the `release` step needs it.

## Testing {#testing}

`@launchwrighthq/deploy/testing` gives the contract suite that every built-in step passes.
`runDeployStepContract(factory)` registers three cases: `requires` names each key in upper snake
case, a plan after an apply says `unchanged`, and no log line, milestone, plan or result holds a
key value.
The default context gives each required key a value that holds a mark, and the last case looks for
that mark. The test of `media-bucket` is `apps/api/tests/contract/deploy-step.test.mts`:

```ts
import { runDeployStepContract } from '@launchwrighthq/deploy/testing';
import { describe } from 'vitest';
import { MediaBucketStep } from '../../src/domain/deploy/media-bucket-step.mts';
import { MemoryBuckets } from '../support/memory-buckets.mts';

describe('media-bucket step', () => {
  runDeployStepContract(() => new MediaBucketStep({ buckets: ['episodes', 'artwork'] }, new MemoryBuckets()));
});
```

`MemoryBuckets` keeps the bucket names in a `Set`, and its constructor takes the names that exist
at the start. `factory` gives a new step for each case.
`runDeployStepContract(factory, { context })` takes a context of your own when the step needs a
world, such as earlier outputs or targets.

`stepContext(overrides)` gives a run context for a unit test. Its `lines` field collects each log
line, and its `milestones` field each milestone. As in a run, a `lw-progress <text>` log line goes
to `milestones` and not to `lines`:

```ts
import { stepContext } from '@launchwrighthq/deploy/testing';
import { describe, expect, it } from 'vitest';
import { MediaBucketStep } from '../../../../src/domain/deploy/media-bucket-step.mts';
import { MemoryBuckets } from '../../../support/memory-buckets.mts';

describe('MediaBucketStep', () => {
  it('plans only the buckets that the storage lacks', async () => {
    const api = new MemoryBuckets(['episodes']);
    const step = new MediaBucketStep({ buckets: ['episodes', 'artwork'] }, api);
    const plan = await step.plan(stepContext({ env: { MEDIA_API_TOKEN: 'media-token-1' } }));
    expect([plan.state, plan.summary]).toEqual(['planned', 'create artwork']);
  });

  it('reports one milestone per created bucket', async () => {
    const ctx = stepContext({ env: { MEDIA_API_TOKEN: 'media-token-1' } });
    const step = new MediaBucketStep({ buckets: ['episodes', 'artwork'] }, new MemoryBuckets(['episodes']));
    await step.apply(await step.plan(ctx), ctx);
    expect(ctx.milestones).toEqual(['created bucket artwork']);
  });
});
```

`runTargetContract(factory, { arrange })` gives a target driver of your own the suite that every
built-in target passes. `arrange` sets the scenario of each case on the world of the driver, such
as a fake host or a stubbed API. The scenarios are `healthy`, `mismatch`, `unhealthy` and
`once-exit`. A driver with `once` makes each one-off run exit 3 under `once-exit`.

`fakeNodes({ <node>: { services, digests, release, envDigest } })` gives the SSH client of a
`compose-ssh` target for a test with no machine. `digests` holds the image digest of each running
service by service name. `new ComposeSshTarget(settings, { ssh: fakeNodes(nodes) })` needs no
`privateKey`, and its `plan()` compares digests as on a real host.

## Reference {#reference}

- [Driver kind step](../reference/drivers/deploy-step.md): the deploy step contract.
- [Driver kind target](../reference/drivers/deploy-target.md): the deploy target contract.
- [Module deploy](../reference/modules/deploy.md): the config keys and every `lw deploy` command.
- [Drivers and Contracts](../architecture/drivers-contracts.md#adding-a-driver): why `extend()`
  runs in `register()`.
