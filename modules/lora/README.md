# lora

Role: `py` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)). TS has the surface that `module.toml` lists: the config, the provider, the table and the catalog service.

The `lora` module keeps a catalog of LoRA files, trains new LoRAs with ai-toolkit or
musubi-tuner, and loads a LoRA into a diffusers pipeline or a ComfyUI graph. The catalog has
system LoRAs that every tenant reads, and LoRAs of one tenant or one user. A new LoRA is
`pending` until a reviewer approves it.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/lora` | `import { LORA, loraProvider } from '@launchwrighthq/lora'` |
| Python | `launchwright-lora` | `from launchwright.lora import LoraCatalog, LoraProvider, LoraTraining` |

## What it gives

| Part | TS | Python |
|---|---|---|
| Table | `loras` (`lora.loras`, physical name `lora_loras`) | `lora_table(name)` |
| Catalog | `LoraService`: `register`, `review`, `list`, `get`; token `LORA` | `LoraCatalog`: `register`, `list`, `get`, `usable` |
| Permissions | `loraPermissions`: `lora.read`, `lora.write`, `lora.review` | none |
| Events | `loraRegistered`, `loraReviewed` (`contracts/events/lora.json`), emitted in the transaction of the change: a failed event write rolls the change back | none |
| Trainers | none | `TrainerManager`, `AiToolkitTrainer`, `MusubiTunerTrainer`, `FakeTrainer` |
| Train and register | none | `LoraTraining.train` |
| Dataset builder | none | `build_dataset`, `check_dataset`, `DatasetImage`, `Dataset` |
| Training as a broker call | none | `train_call`, `stage_dataset`, `train_request`, `run_typed_train_call`, `TrainCallRegistrar`, `url_get`, `url_put`; untyped: `submit_train_call`, `run_train_call` |
| Base models | none | `BaseTable`, `DEFAULT_BASES` |
| Loaders | none | `diffusers_plan`, `apply_plan`, `comfyui_insert` |
| Provider | `loraProvider` (needs `db` and `rbac`) | `LoraProvider` (needs `db` and `storage`) |
| Contract suite | none | `launchwright.lora.testing.TRAINER_CONTRACT` |

## The catalog

One row is one version of one LoRA file. The columns are `owner_kind`, `owner_id`, `name`,
`version`, `base_model`, `trigger_words`, `sha256`, `size_bytes`, `storage_key`, `trainer`,
`meta`, `review_status`, `reviewed_by`, `review_reason`, `reviewed_at`, `created_by` and the
timestamps. `(tenant_id, owner_kind, owner_id, name, version)` is unique.

| Owner kind | `tenant_id` | `owner_id` |
|---|---|---|
| `system` | `SYSTEM_TENANT_ID` (`ffffffff-ffff-ffff-ffff-ffffffffffff`) | `system` |
| `tenant` | the tenant | the tenant id |
| `user` | the tenant of the user | the user id |

### System rows and tenancy

The table has a `tenant_id` column like every tenant table, and the column is NOT NULL. A system
row uses the max UUID as its tenant. A read in tenant T selects
`tenant_id IN (T, SYSTEM_TENANT_ID)`, so each tenant sees its own rows and the system rows, and
never the rows of another tenant. A write goes through `scopedQuery` with one tenant: the
tenant of the actor, or `SYSTEM_TENANT_ID` for a system row. `list({ includeSystem: false })`
leaves the system rows out.

### Rules (TS)

- `register` needs `lora.write` in the tenant of the new row. The row is `pending`. Without
  `version`, the row gets the next version of its owner and name. A parallel register that takes
  the same version tries again, up to 3 times. A taken version throws `lora.version.exists`.
- `review(actor, id, 'approved' | 'rejected', reason?)` needs `lora.review` in the tenant of the
  row. A later decision replaces an earlier one, so a reviewer can withdraw an approval.
- `list` and `get` need `lora.read` in the tenant of the actor. `list` filters by `baseModel`,
  `reviewStatus`, `ownerKind`, `ownerId` and `name`, and pages with `limit` and `offset`.
- A system row needs the leaf in `SYSTEM_TENANT_ID`. Only a global role assignment (or an actor
  with `via: 'system'`) applies there. So a tenant admin cannot write or review a system LoRA.
- A missing leaf throws `lora.forbidden`. A bad input throws `lora.register.invalid` with the
  field. A name and a base-model key match `^[a-z0-9][a-z0-9._-]{0,63}$`.

### Rules (Python)

Python is worker code. It does not check `rbac` leaves. `register(LoraRegistration(...))` always
writes a `pending` row, with the same version rule as TS. `LoraRegistration` holds the fields of
the row: `tenant_id`, `owner_kind`, `name`, `base_model`, `sha256`, `size_bytes`, `storage_key`,
`created_by`, and the optional `owner_id`, `trigger_words`, `trainer`, `meta` and `version`. Review stays on the TS side. `usable(tenant, base)` gives the
approved rows of a base model that a generation in the tenant can load.

## The trainer driver kind

`LoraTrainer` has `write_config(job) -> Path` and `train(job, on_progress) -> TrainResult`.
`TrainJob` holds the name, the base-model key, the base model path, the dataset folder (images
plus one `.txt` caption each), the work folder, the trigger words, `steps`, `rank`, `alpha`,
`learning_rate`, `resolution`, `batch_size`, `seed`, `helpers` and `options`. `TrainResult` holds
the LoRA file, its sha256 and size, the last step and the final loss.

| Driver | Config file | Commands | Progress line | Output |
|---|---|---|---|---|
| `ai-toolkit` | `<work>/config/<name>.json`, an `extension` job with one `sd_trainer` process | `<command> <config>` | `<name>: 12%\|...\| 120/1000 [..., lr: 1.0e-04 loss: 4.1e-01]` | `<work>/output/<name>/<name>.safetensors` |
| `musubi-tuner` | `<work>/config/dataset.toml` | `<command> musubi_tuner.<module>` for the latent cache, the text encoder cache and the training network | `steps: 10%\|...\| 100/1000 [..., avr_loss=0.0812]` | `<work>/output/<name>.safetensors` |
| `fake` | `<work>/config/<name>.json` | none | about 10 readings | `<work>/output/<name>.safetensors`, the same bytes for the same job |

- A run writes every output line to `<work>/train.log`. A carriage return ends a line, so each
  tqdm reading is one reading. Other bars (a latent cache bar) are skipped.
- The child gets a new process group and an environment of only `inheritEnv` names plus `env`.
  So a database URL or a store key of the worker never reaches the trainer.
- The trainer does not outlive the worker. An exception in the wait, such as
  `KeyboardInterrupt` or `SystemExit`, stops it before `train` raises again. On Linux the trainer
  gets SIGTERM when the worker dies with no cleanup, for example on SIGKILL.
- Errors: `lora.job.invalid` (with `field`), `lora.base.unknown`, `lora.base.unsupported`,
  `lora.trainer.start`, `lora.trainer.failed` (exit code and the last 20 log lines),
  `lora.trainer.timeout`, `lora.trainer.output` (exit 0 but no file).
- An exception in `on_progress` stops the trainer, and `train` raises it again. Use it to
  cancel a run.
- musubi-tuner gets helper files from `job.helpers`: `vae` and `t5` for Wan, `vae` and
  `text_encoder` for Qwen-Image, `vae`, `text_encoder1` and `text_encoder2` for HunyuanVideo.
- `job.options` go to ai-toolkit as keys of the `process` entry, and to musubi-tuner as
  `--<key> <value>` arguments of the training module (`True` gives the flag alone).

## The dataset builder

A dataset has 4 to 50 images (`MIN_IMAGES`, `MAX_IMAGES`) and one caption file per image. Each
caption is one line that starts with the trigger word.

- `build_dataset(images, trigger_word, folder)` writes `001.<format>` and `001.txt` for each
  `DatasetImage(source, caption)`. `source` is a file path or the image bytes. The folder must be
  new or empty.
- The builder joins the lines of a caption into one line. A caption that does not start with the
  trigger word gets `<trigger>, ` in front. An empty caption becomes the trigger word.
- The trigger word is one token with no space and no comma. `lwstyle` starts `lwstyle, a car`.
  `lw` does not start `lwstyle, a car`.
- `check_dataset(folder, trigger_word)` checks a folder that exists. It skips subfolders and
  files that are not images or `.txt` captions, for example a latent cache folder.
- Both give a `Dataset` with the sha256, the size, the format and the caption of each image.
- The format comes from the first bytes of the file: PNG, JPEG or WebP. Any other file fails.

`build_dataset` raises `lora.dataset.invalid` for a count outside 4 to 50, a file that is not an
image, a duplicate image, a caption over 2000 characters, a bad trigger word or a folder that is
not empty. `check_dataset` also raises it for an image with no caption, a caption with no image,
two images with one stem, and a caption that does not start with the trigger word.

## Training as a broker call

A training run on an untrusted GPU host is a typed `gpu` broker call: a job of the
shared job table whose kind is a host service. The default service is `lora.train`
(`TRAIN_SERVICE`). The broker presigns the inputs and the output slots, and it checks each output
in the store before the call is done.

| Step | Side | Function |
|---|---|---|
| 1 | control | `build_dataset` writes the dataset. `train_call(dataset, name=, base=, model=, ...)` gives the `TrainCall`. |
| 2 | control | `stage_dataset(dataset, store, prefix)` puts each image at `<prefix>/sha256/<hex>` of the default storage driver. An image that the store holds is not written again. |
| 3 | control | `GpuCalls.submit(CallRequest.model_validate(train_request(call, prefix)), tenant_id=)`. The request has one input per image, in order, and the call as `params`. Its version is `TRAIN_VERSION`. |
| 4 | host | The replica claims the call with `HttpBrokerClient.claim` of `gpu` and runs `run_typed_train_call(call, trainers=, work_dir=, get=client.get_object, put=client.put_object)`. `url_get` and `url_put` fit too. |
| 5 | host | It checks the payload, the two output slots, one input per image and the base. Then it fetches each image, checks its sha256 and size, builds `<work_dir>/dataset` and runs the trainer. |
| 6 | host | It puts the LoRA file to slot 0 and a `TrainSummary` (`trainer`, `steps`, `finalLoss`, `sha256`, `size`) to slot 1. It returns the `outputs` of `done`: key, sha256 and size of each. |
| 7 | host, broker | The replica sends `client.done(call.id, call.service, seconds, outputs=[ObjectRef.model_validate(o) for o in outputs])`. The broker checks each output in the store. The job result is `{digest, outputs}`. |
| 8 | control | `TrainCallRegistrar(storage, catalog).register(call, result["outputs"], tenant_id=, owner_kind=, created_by=)` checks the summary, copies the file to the catalog key of `LoraTraining` and registers a `pending` row. |

Two submits of one live call in one tenant share the job, because the dedupe key is the call digest.
Two tenants never share a job. A submit
after `done` gets the checked outputs of the first call (`Submitted.reused`), and step 8 takes
those outputs as well.

`TrainCall` holds `name`, `base`, `model` (the base model path on the host), `trigger_word`,
`images` (4 to 50 of `sha256`, `size`, `format`, `caption`), `trainer` and the training fields of
`TrainJob`. A caption must start with the trigger word, and two images must not share a sha256.

`work_dir` must be new or empty, so use one folder per attempt, for example
`<root>/<call id>-<attempts>`. Host errors: `lora.call.invalid` (the payload), `lora.call.slots`
(fewer than two output slots), `lora.call.blob` (an image with no input, or a fetched image that
differs from its sha256 or size), `lora.base.unsupported`, `lora.call.work_dir`,
`lora.dataset.invalid`, `lora.call.transfer` (a GET or a PUT failed) and the trainer errors. No
GET happens before the payload, the slots, the inputs and the base pass. Control errors:
`lora.call.output` (fewer than two outputs, a summary that differs or names another file, a LoRA
slot with another size, or catalog bytes that differ from the sha256) and `lora.storage.put`. No
row is registered after an error.

The output slots keep their PUT URLs after `done`, so a host can change a slot later. Step 8
hashes the bytes at the catalog key (`object_sha256`). A key that holds other bytes gets the copy
again. When the copied bytes differ from the sha256, step 8 deletes the key and raises
`lora.call.output`.

`url_get` and `url_put` use the standard library and wait 600 seconds without a byte at most.
`UrlBlobs.of(settings)` gives `get` and `put` with the `lora.transfer*` keys. A transfer resolves
the host once and connects to the checked address. It refuses a host with a loopback, private,
link-local, CGNAT, multicast or reserved address unless `transferAllowPrivate` is true. It
follows no redirect, and a GET body over `transferMaxBytes` fails. Each refusal raises
`lora.call.transfer` with `reason` `private_address`, `redirect` or `too_large` in its context. An
error holds the method and the HTTP status, never the URL. Replace them with any `get(url) -> bytes` and `put(url, path)`, for example
`get_object` and `put_object` of `HttpBrokerClient`, which raise `gpu.call.transfer`.

The untyped form stays: `submit_train_call(queue, call, tenant_id=)` enqueues the `TrainCall` as
the payload, and `run_train_call(payload, trainers=, work_dir=, fetch=)` runs it with
`fetch(sha256)`, for example a GET of `HttpBrokerClient.weight_url`. It has no output check.

## The base-model table

`BaseTable` maps a `base_model` key to the trainers that train it and the loaders that load it.
`lora.bases` in config adds an entry or replaces one. The ai-toolkit `arch` values and the
musubi-tuner modules follow the current releases of those tools. No entry was run on a GPU here.

| Base | Target | Trainers | Loaders |
|---|---|---|---|
| `sd15`, `sdxl`, `flux-dev`, `flux2-dev`, `qwen-image-edit` | image | ai-toolkit | diffusers, comfyui |
| `qwen-image` | image | ai-toolkit, musubi-tuner | diffusers, comfyui |
| `wan-2.1-t2v-14b`, `wan-2.2-t2v-a14b` | video | ai-toolkit, musubi-tuner | diffusers, comfyui |
| `wan-2.2-i2v-a14b`, `hunyuan-video` | video | musubi-tuner | diffusers, comfyui |

The `fake` trainer trains every base of the table.

## Loaders

- `diffusers_plan(loras, base=, fuse=)` gives `LoaderCall`s: one
  `load_lora_weights(<folder>, weight_name=<file>, adapter_name=<adapter>)` per LoRA, then
  `set_adapters([...], adapter_weights=[...])`, then `fuse_lora(adapter_names=[...])` with
  `fuse=True`. `apply_plan(pipe, plan)` makes the calls. The module does not import diffusers.
- `comfyui_insert(graph, loras, model_node=)` gives a copy of an API-format graph with one
  `LoraLoaderModelOnly` node per LoRA. The chain starts at output 0 of the model loader
  (`CheckpointLoaderSimple`, `UNETLoader` and others, or `model_node`). Each input that read that
  output reads the last LoRA node instead. CLIP and VAE links do not change.
- A loader checks each `LoraUse.base` against the table (`lora.loader.unsupported`) and against
  the base of the pipeline (`lora.base.mismatch`).

## Config keys

Section `lora`. TS reads `maxLimit`, `defaultLimit` and `versionAttempts`. Python reads every key.

| Key | Default | Meaning |
|---|---|---|
| `maxLimit` | `200` | The largest page of `list`. |
| `defaultLimit` | `50` | The page of `list` when the caller names no limit. |
| `versionAttempts` | `3` | The inserts of a register with no version, when a parallel register takes the same next version. Then it fails with `lora.version.exists`. |
| `transferTimeoutSeconds` | `600` | Python only: the seconds without a byte before a transfer of `UrlBlobs.of(settings)` fails. |
| `transferMaxBytes` | `2147483648` (2 GiB) | Python only: the largest GET body of `UrlBlobs.of(settings)`. The body is held in memory. |
| `transferAllowPrivate` | `false` | Python only: true lets `UrlBlobs.of(settings)` reach a loopback, private or link-local address, for example a MinIO store on the host network. |
| `table` | `lora_loras` | Python only: the physical table name. Set it when `db.tables.lora.loras` renames the table. |
| `trainer`, `storage`, `bases` | none | Python only. The TS schema accepts them, and the Python settings check their keys (below). |

Python reads the keys below. The TS schema accepts them and does not check them.

| Python key | Default | Meaning |
|---|---|---|
| `trainer.default` | `fake` | The trainer that `TrainerManager.driver()` gives. |
| `trainer.drivers.<name>.command` | `["python", "run.py"]` (ai-toolkit), `["python", "-m"]` (musubi-tuner) | The argv prefix. The program is a path or a name on `PATH`. A missing program fails boot. |
| `trainer.drivers.<name>.cwd` | none | The trainer checkout. |
| `trainer.drivers.<name>.timeoutSeconds` | `14400` | The time limit of one command. |
| `trainer.drivers.<name>.stopGraceSeconds` | `30` | The time between SIGTERM and SIGKILL. |
| `trainer.drivers.<name>.env` | `{}` | More environment for the trainer, for example `HF_HUB_OFFLINE`. Secret values are allowed. |
| `trainer.drivers.<name>.inheritEnv` | `PATH`, `HOME`, `CUDA_VISIBLE_DEVICES`, `HF_HOME` and others | The names that the trainer gets from the worker. |
| `trainer.drivers.ai-toolkit.device` | `cuda:0` | The device of the job. |
| `trainer.drivers.musubi-tuner.discreteFlowShift`, `textBatchSize` | `3.0`, `16` | Training and cache arguments. |
| `storage.driver` | storage default | The storage driver of the LoRA files. |
| `storage.prefix` | `lora` | The key is `<tenant>/<prefix>/<sha256>.safetensors`. |
| `storage.template` | none | A storage key template with `tenant`, `module` (`lora`) and `id` (the sha256), in place of the prefix. |
| `bases.<key>` | none | `target`, `trainers`, `loaders`, `aiToolkit`, `musubi` (`arch`, `task`, `i2v`), `noiseScheduler`. `noiseScheduler` is the scheduler of an ai-toolkit job, default `flowmatch`. An entry replaces the whole default entry, so an entry of the SD 1.5 or SDXL family sets `ddpm`. |

A bad key fails boot with `BootError` that names the key, for example
`lora.trainer.drivers.ai-toolkit.command` or `lora.bases.<key>`.

## Example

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
```

```python
from pathlib import Path

from launchwright.db import DbProvider
from launchwright.kernel import make_container
from launchwright.lora import (
    LoraCatalog,
    LoraProvider,
    LoraTraining,
    LoraUse,
    TrainJob,
    comfyui_insert,
)
from launchwright.storage import StorageProvider

container = make_container(
    [DbProvider(), StorageProvider(), LoraProvider()],
    {
        "db": {"url": database_url},
        "storage": {"default": "s3", "drivers": {"s3": {"bucket": "private"}}},
        "lora": {
            "trainer": {
                "default": "ai-toolkit",
                "drivers": {
                    "ai-toolkit": {
                        "command": ["/opt/ai-toolkit/venv/bin/python", "run.py"],
                        "cwd": "/opt/ai-toolkit",
                    }
                },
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
trained = await training.train(
    job, tenant_id=tenant_id, owner_kind="tenant", created_by="worker", on_progress=print
)

catalog = await container.get(LoraCatalog)
uses = [
    LoraUse(f"{r.name}-v{r.version}.safetensors", r.name, 0.8, r.base_model)
    for r in await catalog.usable(tenant_id, "flux-dev")
]
graph = comfyui_insert(flux_graph, uses, base="flux-dev")
```

## User data

`lora_loras` holds ids in `owner_id`, `created_by` and `reviewed_by`, and no personal column.

## Tests

```bash
pnpm lw-test lora
```

The TS tests run on PGlite. The trainer tests run stub scripts in `py/tests/support/bin`. They print
the ai-toolkit and musubi-tuner progress lines and write the LoRA file. The stub runs start a
process, so they are `integration` tests, with the `lora.trainer` contract on both stub drivers; the
fake runs the contract in `py/tests/contract/`. The catalog, training and cross-language tests are
`integration` tests on the worker database of the test Postgres that `lw test` starts. The
cross-language test registers rows through `ts/tests/support/cross.mts`, lists them in Python,
then registers in Python and lists in TS. A unit test runs steps 3 to 8 through the broker HTTP
app in process, with `broker_client` and `FakeStorageUrls` of `launchwright.gpu.testing`. No test
loads a model, starts a GPU or calls a service.

## Links

- Reference: [lora](../../docs/site/reference/modules/lora.md).
- Guide: [LoRA Training](../../docs/site/ai/lora-training.md).
