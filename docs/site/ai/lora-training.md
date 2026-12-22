---
title: LoRA Training
sources:
  - modules/lora/README.md
  - modules/lora/module.toml
  - modules/lora/ts/src/config.mts
  - modules/lora/ts/src/provider.mts
  - modules/lora/ts/src/permissions.mts
  - modules/lora/ts/src/index.mts
  - modules/lora/ts/src/services/types.mts
  - modules/lora/ts/src/services/catalog.mts
  - modules/lora/py/src/launchwright/lora/__init__.py
  - modules/lora/py/src/launchwright/lora/services/training.py
  - modules/lora/py/src/launchwright/lora/services/catalog.py
  - modules/lora/py/src/launchwright/lora/services/bases.py
  - modules/lora/py/src/launchwright/lora/services/loaders.py
  - modules/lora/py/src/launchwright/lora/drivers/trainer/contract.py
  - modules/lora/py/src/launchwright/lora/drivers/trainer/fake.py
  - modules/lora/py/src/launchwright/lora/settings.py
synced:
  commit: 9f0160f6a
  hash: sha256:cc139681f2675e1770076ec84a6a7f13c244cdfe1e8147d64ae5fbb9cb70daf5
---

# LoRA Training

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [The Catalog](#the-catalog)
  - [Owners and Tenants](#owners-and-tenants)
  - [Registering and Reviewing](#registering-and-reviewing)
- [Training a LoRA](#training-a-lora)
  - [Configuring a Trainer](#configuring-a-trainer)
  - [Building a Dataset](#building-a-dataset)
  - [Running a Job](#running-a-job)
  - [Training on an Untrusted Host](#training-on-an-untrusted-host)
  - [Base Models](#base-models)
- [Loading a LoRA](#loading-a-lora)
- [Configuration](#configuration)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A LoRA is a small file that changes the style of an image or video model. The `lora` module keeps a
catalog of LoRA files, trains new ones with ai-toolkit or musubi-tuner, and loads a LoRA into a
diffusers pipeline or a ComfyUI graph. A new LoRA is `pending` until a reviewer approves it, and a
generation reads only approved LoRAs. This page trains a `brand-style` LoRA for the cover art of
the `podcasts` project, reviews it, and uses it in a ComfyUI graph.

## Adding the Module {#adding-the-module}

Add the module to the `podcasts` project:

```bash
lw add lora
```

`lw add` also adds the modules that `lora` requires: `db`, `rbac` and `storage`. The module has
a TypeScript side and a Python side. The TypeScript side owns the table `lora_loras` and the
catalog service that checks permissions. Run the `db` migration to create the table. The Python
side is worker code: it trains, uploads the file and registers the row. Add `launchwright-lora` to
the dependencies of the Python worker.

## The Catalog {#the-catalog}

One row is one version of one LoRA file. A row holds the owner, the name, the version, the base
model, the trigger words, the sha256 and size of the file, its storage key, the trainer, a `meta`
object, and the review status. The tuple of tenant, owner kind, owner id, name and version is unique.

### Owners and Tenants {#owners-and-tenants}

| Owner kind | `tenant_id` | `owner_id` |
|---|---|---|
| `system` | `SYSTEM_TENANT_ID` (`ffffffff-ffff-ffff-ffff-ffffffffffff`) | `system` |
| `tenant` | The tenant. | The tenant id. |
| `user` | The tenant of the user. | The user id. |

A system LoRA is for every tenant. Its row uses the maximum UUID as its tenant, so a read in tenant
`T` selects the tenants `T` and `SYSTEM_TENANT_ID`. A tenant never sees the rows of another tenant.
`list({ includeSystem: false })` leaves the system rows out.

### Registering and Reviewing {#registering-and-reviewing}

The service `LORA` is a `LoraService`. Each call checks a permission leaf of the actor through
`rbac`: `lora.read`, `lora.write` and `lora.review`. The file must already be in storage at
`storageKey`:

```ts
import { LORA } from '@launchwrighthq/lora';

const catalog = app.get(LORA);
const row = await catalog.register(actor, {
  owner: { kind: 'tenant' },
  name: 'brand-style',
  baseModel: 'flux-dev',
  triggerWords: ['brandstyle'],
  sha256,
  sizeBytes,
  storageKey,
});
await catalog.review(reviewer, row.id, 'approved');
const approved = await catalog.list(actor, { baseModel: 'flux-dev', reviewStatus: 'approved' });
```

`register` writes a `pending` row and emits `loraRegistered`. Each `review` emits `loraReviewed`
with the new status, so a listener can load an approved LoRA without polling the catalog. These
events come from the TS service only. Each emit joins the transaction of its change, so a failed
event write rolls the change back. Without `version`, the row gets the next version of its owner
and name. A taken version fails with `lora.version.exists`. `review` takes `'approved'` or
`'rejected'` and an optional reason. A later decision replaces an earlier one, so a reviewer can
withdraw an approval. `review` of an id that the tenant and the system catalog do not hold fails
with `lora.not-found`. `get(actor, id)` reads one row and returns `undefined` for an id of another
tenant. `list` filters by `baseModel`, `reviewStatus`, `ownerKind`, `ownerId` and
`name`, and pages with `limit` and `offset`. Without a `limit`, a page holds `defaultLimit` rows
(default 50). A `limit` outside 1 to `maxLimit` fails with `db.page.invalid`. A register without
`version` tries `versionAttempts` inserts (default 3) when parallel registers take the same next
version. The name and the base-model key match
`^[a-z0-9][a-z0-9._-]{0,63}$`. A bad input fails with `lora.register.invalid`, and a missing leaf
fails with `lora.forbidden`. `review` reads `reviewedAt` from the kernel `CLOCK`.

In Python, `LoraCatalog.register(LoraRegistration(...))` writes the same `pending` row. A
`LoraRegistration` holds `tenant_id`, `owner_kind`, `name`, `base_model`, `sha256`, `size_bytes`,
`storage_key` and `created_by`, and the optional `owner_id`, `trigger_words`, `trainer`, `meta`
and `version`.

> [!NOTE]
> A system LoRA needs the leaf in `SYSTEM_TENANT_ID`. Only a global role assignment, or an actor
> with `via: 'system'`, applies there. A tenant admin cannot write or review a system LoRA.

## Training a LoRA {#training-a-lora}

Training runs in Python. A trainer driver writes the config of the tool, runs it in a child
process, reads its progress, and returns the file with its sha256. The drivers are `ai-toolkit`,
`musubi-tuner` and `fake`.

### Configuring a Trainer {#configuring-a-trainer}

The `lora` section has the Python keys `trainer`, `storage` and `bases`. The TypeScript schema
reads only the catalog keys, so the `trainer` keys pass through it unchanged:

```ts
modules: {
  // ...
  lora: {
    trainer: {
      default: 'ai-toolkit',
      drivers: {
        'ai-toolkit': { command: ['/opt/ai-toolkit/venv/bin/python', 'run.py'], cwd: '/opt/ai-toolkit' },
      },
    },
    storage: { prefix: 'lora' },
  },
},
```

The `command` is the argv prefix of the tool. A missing program fails boot with the key
`lora.trainer.drivers.ai-toolkit.command`. The child gets a new process group and an env of only the
names in `inheritEnv`, plus `env`. A database URL or a store key of the worker never reaches the
trainer. `timeoutSeconds` (default 14400) limits one command, and `stopGraceSeconds` (default 30) is
the time between SIGTERM and SIGKILL.

### Building a Dataset {#building-a-dataset}

A dataset has 4 to 50 images and one caption file per image. Each caption is one line that starts
with the trigger word. `build_dataset` writes `001.<format>` and `001.txt` for each image into a new
or empty folder:

```python
from launchwright.lora import DatasetImage, build_dataset

dataset = build_dataset(
    [DatasetImage(Path(f"/work/brand/raw/{n}.png"), "a studio microphone") for n in range(1, 9)],
    "brandstyle",
    Path("/work/brand/dataset"),
)
```

A caption that does not start with the trigger word gets `brandstyle, ` in front. The trigger word
is one token with no space and no comma. `check_dataset(folder, trigger_word)` checks a folder that
exists. Both give a `Dataset` with the sha256, the size, the format and the caption of each image.
A bad count, a file that is not a PNG, JPEG or WebP image, a duplicate image or a bad caption raises
`lora.dataset.invalid`.

### Running a Job {#running-a-job}

`LoraTraining.train` runs the trainer, uploads the file to storage and registers a `pending` row.
The dataset folder holds the images and one `.txt` caption for each image. The base model comes from
[Model Weights](model-weights.md):

```python
from pathlib import Path

from launchwright.db import DbProvider
from launchwright.kernel import make_container
from launchwright.lora import LoraProvider, LoraTraining, TrainJob
from launchwright.storage import StorageProvider

container = make_container(
    [DbProvider(), StorageProvider(), LoraProvider()],
    {
        "db": {"url": database_url},
        "storage": {"default": "s3", "drivers": {"s3": {"bucket": "podcasts-private"}}},
        "lora": {
            "trainer": {
                "default": "ai-toolkit",
                "drivers": {"ai-toolkit": {"command": ["/opt/ai-toolkit/venv/bin/python", "run.py"], "cwd": "/opt/ai-toolkit"}},
            }
        },
    },
)
training = await container.get(LoraTraining)
job = TrainJob(
    name="brand-style",
    base="flux-dev",
    model="/weights/sets/flux-dev",
    dataset=Path("/work/brand/dataset"),
    work_dir=Path("/work/brand"),
    trigger_words=("brandstyle",),
    steps=2000,
)
trained = await training.train(job, tenant_id=tenant_id, owner_kind="tenant", created_by="worker", on_progress=print)
```

The job also takes `rank`, `alpha`, `learning_rate`, `resolution`, `batch_size`, `seed`, `helpers`
and `options`. `helpers` names the other model files that a trainer needs, such as the `vae` and
`t5` of Wan. `options` go to ai-toolkit as keys of the `process` entry, and to musubi-tuner as
`--<key> <value>` arguments. The file lands at `<tenant>/<prefix>/<sha256>.safetensors`, and the
`meta` of the row keeps the steps, the final loss and the training settings.

`on_progress` receives a `TrainProgress` with `step`, `total` and `loss`. An exception in the
callback stops the trainer, and `train` raises it again, so a callback can cancel a run. A run
writes every output line to `<work>/train.log`. These errors can come from a run:
`lora.job.invalid`, `lora.base.unknown`, `lora.base.unsupported`, `lora.trainer.start`,
`lora.trainer.failed` (the exit code and the last 20 log lines), `lora.trainer.timeout` and
`lora.trainer.output` (exit code 0 but no file). After the run, a failed upload fails with
`lora.storage.put`.

> [!WARNING]
> Run `LoraTraining.train` on a trusted worker, because it needs the database and the store. On an
> untrusted GPU host, run the training as a broker call.

### Training on an Untrusted Host {#training-on-an-untrusted-host}

A training run on an untrusted GPU host is a typed call of the `gpu` broker, with the service
`lora.train`. The broker presigns the inputs and the output slots, and it checks each output in the
store before the call is done. The control side stages the images and submits the call:

```python
from launchwright.gpu.broker import CallRequest
from launchwright.lora import stage_dataset, train_call, train_request

call = train_call(dataset, name="brand-style", base="flux-dev", model="/weights/sets/flux-dev")
stage_dataset(dataset, store, "weights")
submitted = await calls.submit(CallRequest.model_validate(train_request(call, "weights")), tenant_id=tenant_id)
```

The host replica claims the call with `HttpBrokerClient` of `gpu`, runs it and sends the outputs:

```python
from launchwright.gpu import ObjectRef
from launchwright.lora import run_typed_train_call

[call] = await client.claim(["lora.train"])
outputs = await run_typed_train_call(call, trainers=trainers, work_dir=work_dir, get=client.get_object, put=client.put_object)
await client.done(call.id, call.service, seconds, outputs=[ObjectRef.model_validate(o) for o in outputs])
```

`run_typed_train_call` checks the payload, fetches each image, checks its sha256 and size, and runs
the trainer. It puts the LoRA file in slot 0 and a `TrainSummary` in slot 1, and returns the key,
the sha256 and the size of each. `url_get` and `url_put` of `launchwright.lora` fit `get` and `put`
too. They use the standard library, and an error holds the method and the HTTP status, never the
URL. `UrlBlobs.of(settings)` gives the same `get` and `put` with the wait of
`transferTimeoutSeconds` (default 600 seconds without a byte). A transfer resolves the host once
and connects to the checked address. It refuses a host with a loopback, private, link-local,
CGNAT, multicast or reserved address unless `transferAllowPrivate` is true. It follows no
redirect, and a GET body over `transferMaxBytes` fails. Each refusal raises `lora.call.transfer`
with `reason` `private_address`, `redirect` or `too_large` in its context. When the call is done, the control side registers the row with
`TrainCallRegistrar(storage, catalog).register(call, result["outputs"], ...)`. The registrar checks
the summary, copies the file to the catalog key and registers a `pending` row.

Two submits of one live call in one tenant share the job, because the dedupe key is the call digest.
Two tenants never share a job. A submit
after `done` gets the checked outputs of the first call. `work_dir` must be new or empty, so use
one folder per attempt. A wrong output raises `lora.call.output`, and no row is registered.

### Base Models {#base-models}

`BaseTable` maps a `base_model` key to the trainers that train it and the loaders that load it.
`train` checks the table before the run and raises `lora.base.unsupported` when the trainer does
not train the base.

| Base | Target | Trainers |
|---|---|---|
| `sd15`, `sdxl`, `flux-dev`, `flux2-dev`, `qwen-image-edit` | image | ai-toolkit |
| `qwen-image` | image | ai-toolkit, musubi-tuner |
| `wan-2.1-t2v-14b`, `wan-2.2-t2v-a14b` | video | ai-toolkit, musubi-tuner |
| `wan-2.2-i2v-a14b`, `hunyuan-video` | video | musubi-tuner |

The `lora.bases.<key>` config adds an entry or replaces one. The `fake` trainer trains every base of
the table.

## Loading a LoRA {#loading-a-lora}

A generation reads the approved rows for its base model. In Python, `LoraCatalog.usable` gives
them, and `LoraCatalog.get(tenant_id, lora_id)` reads one row of the tenant or of the system
catalog.
A `LoraUse` names the file, the adapter, the weight and the base:

```python
from launchwright.lora import LoraCatalog, LoraUse, comfyui_insert

catalog = await container.get(LoraCatalog)
uses = [
    LoraUse(f"{row.name}-v{row.version}.safetensors", row.name, 0.8, row.base_model)
    for row in await catalog.usable(tenant_id, "flux-dev")
]
graph = comfyui_insert(flux_graph, uses, base="flux-dev")
```

`comfyui_insert` returns a copy of an API-format graph with one `LoraLoaderModelOnly` node for each
LoRA. The chain starts at output 0 of the model loader. Each input that read that output reads the
last LoRA node instead. CLIP and VAE links do not change. Give the graph to the `comfyui` image
driver of [AI Media](ai-media.md).

For a diffusers pipeline, `diffusers_plan(uses, base="flux-dev", fuse=False)` returns the calls
`load_lora_weights` and `set_adapters`, and with `fuse=True` also `fuse_lora`. `apply_plan` makes the
calls on the pipeline. The module does not import diffusers. A loader checks each `LoraUse.base`
against the table (`lora.loader.unsupported`) and against the base of the pipeline
(`lora.base.mismatch`).

## Configuration {#configuration}

The TypeScript side reads three keys: `maxLimit`, the largest page of `list` (default 200),
`defaultLimit`, the page of `list` without a limit (default 50), and `versionAttempts`, the inserts
of a register without a version (default 3). The Python side reads these keys too, and the keys
below:

| Key | Default | Meaning |
|---|---|---|
| `transferTimeoutSeconds` | `600` | The seconds without a byte before a transfer of `UrlBlobs.of(settings)` fails. |
| `transferMaxBytes` | `2147483648` (2 GiB) | The largest GET body of `UrlBlobs.of(settings)`. The body is held in memory. |
| `transferAllowPrivate` | `false` | True lets `UrlBlobs.of(settings)` reach a loopback, private or link-local address, for example a MinIO store on the host network. |
| `table` | `lora_loras` | The table name for Python. Set it when `db.tables.lora.loras` renames the table. |
| `trainer.default` | `fake` | The trainer that `TrainerManager.driver()` gives. |
| `trainer.drivers.<name>.command` | per driver | The argv prefix of the tool. |
| `trainer.drivers.<name>.cwd` | none | The checkout of the tool. |
| `trainer.drivers.<name>.timeoutSeconds` | `14400` | The time limit of one command. |
| `trainer.drivers.<name>.stopGraceSeconds` | `30` | The time between SIGTERM and SIGKILL when a run stops. |
| `trainer.drivers.<name>.env` | `{}` | More env for the trainer. Secret values are allowed. |
| `trainer.drivers.<name>.inheritEnv` | a short list | The names that the trainer gets from the worker. |
| `storage.driver` | storage default | The storage driver of the LoRA files. |
| `storage.prefix` | `lora` | The key prefix of the files. |
| `bases.<key>` | none | A base-model entry: `target`, `trainers`, `loaders`, `aiToolkit`, `musubi`, `noiseScheduler`. `noiseScheduler` is the scheduler of an ai-toolkit job, default `flowmatch`. An entry replaces the whole default entry, so an entry of the SD 1.5 or SDXL family sets `ddpm`. |

A bad key fails boot with `BootError` that names the key.

## Testing {#testing}

The `fake` trainer needs no process and no GPU. It reports about ten progress readings and writes a
small file whose bytes follow the job, so one job always gives one sha256:

```python
from pathlib import Path

from launchwright.lora import FakeTrainer, TrainJob, TrainProgress


def job_in(root: Path) -> TrainJob:
    dataset = root / "dataset"
    dataset.mkdir()
    (dataset / "cover-1.png").write_bytes(b"png")
    (dataset / "cover-1.txt").write_text("a podcast cover in brandstyle\n")
    return TrainJob(
        name="brand-style",
        base="flux-dev",
        model="/weights/sets/flux-dev",
        dataset=dataset,
        work_dir=root / "work",
        trigger_words=("brandstyle",),
        steps=200,
    )


def test_the_fake_trainer_reports_progress_and_gives_a_stable_file(tmp_path: Path) -> None:
    seen: list[TrainProgress] = []
    job = job_in(tmp_path)

    first = FakeTrainer().train(job, seen.append)
    second = FakeTrainer().train(job)

    assert seen[-1].step == job.steps
    assert first.path == tmp_path / "work" / "output" / "brand-style.safetensors"
    assert first.sha256 == second.sha256
```

The catalog of the TypeScript side runs on PGlite. The test registers a row and approves it:

```ts
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { type Actor, createPermissionRegistry, rbacPermissions, RbacStore, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loraPermissions, loras, LoraService } from '@launchwrighthq/lora';

const TENANT = '0190f0f0-0000-7000-8000-000000000001';
const SYSTEM: Actor = { userId: 'system', tenantId: TENANT, via: 'system' };
const admin: Actor = { userId: 'admin1', tenantId: TENANT, via: 'session' };

let db: Db;
let catalog: LoraService;

beforeEach(async () => {
  db = await createTestDb([roles, rolePermissions, userRoles, loras]);
  const rbac = new RbacStore(db, createPermissionRegistry([rbacPermissions, loraPermissions]));
  catalog = new LoraService({ db, rbac }, { maxLimit: 20 });
  const editor = await rbac.createRole(SYSTEM, { slug: 'lora-editor', label: 'LoRA editor' });
  await rbac.grant(SYSTEM, editor.id, ['lora.read', 'lora.write', 'lora.review']);
  await rbac.assign(SYSTEM, 'admin1', editor.id, TENANT);
});

afterEach(async () => db.close());

describe('brand-style LoRA', () => {
  it('stays pending until a reviewer approves it', async () => {
    const row = await catalog.register(admin, {
      owner: { kind: 'tenant' },
      name: 'brand-style',
      baseModel: 'flux-dev',
      sha256: 'a'.repeat(64),
      sizeBytes: 1234,
      storageKey: 'lora/brand-style.safetensors',
    });
    expect(row.reviewStatus).toBe('pending');

    const reviewed = await catalog.review(admin, row.id, 'approved');

    expect(reviewed.reviewStatus).toBe('approved');
  });
});
```

`launchwright.lora.testing` has `TRAINER_CONTRACT`, the contract suite for a trainer driver of your
own. The ai-toolkit and musubi-tuner drivers run against stub scripts that print their progress
lines, so no test loads a model or starts a GPU.

`LoraService.register` and `review` take an optional `{ tx }`. In Python, `LoraCatalog.register`
takes `conn=`, a SQLAlchemy connection or session, and inserts in a savepoint of it. See [Joining a
Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module lora](../reference/modules/lora.md): the config keys, the table and the permissions.
- [Driver kind trainer](../reference/drivers/lora-trainer.md): the trainer contract.
- [AI Media](ai-media.md): the image and video drivers that load a LoRA graph.
- [Model Weights](model-weights.md): the base models that a trainer reads.
- [Authorization](../security/authorization.md): the roles and leaves behind `lora.read`, `lora.write` and `lora.review`.
