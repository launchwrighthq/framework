---
title: GPU Images
sources:
  - modules/gpu-image/README.md
  - modules/gpu-image/module.toml
  - modules/gpu-image/py/src/launchwright/gpu_image/settings.py
  - modules/gpu-image/py/src/launchwright/gpu_image/commands/gpu_command.py
  - modules/gpu-image/py/src/launchwright/gpu_image/services/images.py
  - modules/gpu-image/py/src/launchwright/gpu_image/services/broker.py
  - modules/gpu-image/py/src/launchwright/gpu_image/services/recipes.py
  - modules/gpu-image/py/src/launchwright/gpu_image/services/scripts.py
  - modules/gpu-image/py/src/launchwright/gpu_image/services/tags.py
  - modules/gpu-image/py/src/launchwright/gpu_image/services/guard.py
  - modules/gpu-image/py/src/launchwright/gpu_image/services/running.py
  - modules/gpu-image/py/src/launchwright/gpu_image/services/versions.py
  - modules/gpu-image/py/src/launchwright/gpu_image/services/bases/cu128.toml
  - modules/gpu-image/py/src/launchwright/gpu_image/__init__.py
  - modules/gpu-image/py/src/launchwright/gpu_image/drivers/docker/fake.py
  - modules/gpu-image/py/src/launchwright/gpu_image/drivers/docker/cli.py
  - modules/gpu-image/py/src/launchwright/gpu_image/testing/__init__.py
  - modules/gpu-image/py/src/launchwright/gpu_image/testing/containers.py
  - cli/src/commands/python.mts
synced:
  commit: 9f0160f6a
  hash: sha256:22326d9fd31e0e52633ede95e0533cac6db856aa1d77cf0b5e2d1535a1817ec5
---

# GPU Images

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Writing Recipes](#writing-recipes)
  - [Base Lines](#base-lines)
  - [Families](#families)
  - [Family Scripts](#family-scripts)
  - [Builders](#builders)
  - [Targets](#targets)
  - [Variants of One Target](#variants)
  - [The Weights Lock in the Base](#weights-lock-in-the-base)
  - [Files from Another Image](#files-from-another-image)
  - [A Target Check](#target-check)
- [Building an Image](#building-an-image)
  - [How a Tag Is Made](#how-a-tag-is-made)
- [The Image Guard](#the-image-guard)
- [Pulling on a Host](#pulling-on-a-host)
- [Updating Code Without a Rebuild](#updating-code)
  - [A Host Without a Store Key](#host-without-a-store-key)
  - [The Code Watch of lw dev](#code-watch-of-lw-dev)
- [Reading the Running Code](#running-code)
  - [Service Versions](#service-versions)
  - [Resolving an Image Digest](#resolving-an-image-digest)
- [Pruning Old Tags](#pruning-old-tags)
- [Configuration](#configuration)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `gpu-image` module builds the Docker images that your GPU machines run. The recipes are data:
a base line with the CUDA and torch versions, and a family for each set of Python packages. Each
image gets a tag in two halves. The base half changes when a lock changes, and the code half
changes when your code changes. A guard refuses an image that holds weights, an env file or, for
an untrusted machine, your source files. A host can take a code change in seconds, without a new
image. This page builds the image of the `podcasts` speech pool, which [GPU Fleet](gpu-fleet.md)
rents.

## Adding the Module {#adding-the-module}

The module is Python only. `lw add gpu-image` lists the module in `launchwright.config.ts` with an
empty section, `'gpu-image': {}`, and adds `launchwright-gpu-image` to `pyproject.toml`. It also adds
the `storage` module, which holds the code overlays. The TypeScript side has no schema for the
section, and `lw gpu` does not pass it on. The settings live in a TOML file, `lw.toml`, which
[Configuration](#configuration) shows. Every Docker call goes through the `docker` driver kind, and
the `cli` driver runs the `docker` binary.

The kind has image calls (`build`, `push`, `pull`, `tag`, `images`, `remove`, `inspect`,
`disk_free`, `compressed_size`, `files`) and container calls (`run`, `ps`, `rm`, `logs`, `version`,
`login`). Each container call takes `host`, a `DOCKER_HOST` value. The `local-docker` provider of
[GPU Fleet](gpu-fleet.md) uses the container calls.

Each call of the `cli` driver has a time limit: 120 seconds for a container call
(`containerTimeout`), 300 seconds for a local image call (`callTimeout`), and 4 hours for a build,
a push, a pull or an image save (`transferTimeout`). The keys are seconds in
`gpu-image.docker.drivers.cli`. A call past its limit is killed and raises
`gpu-image.docker.timeout`. A `docker` binary that does not start raises
`gpu-image.docker.missing`.

The commands are `lw-gpu build`, `lw-gpu pull`, `lw-gpu update` and `lw-gpu prune`. In a project,
`lw gpu` runs `uv run lw-gpu` with the arguments that you give and the project env. Unlike
`lw fleet`, it writes no config file. Pass `--config` with a TOML file that holds a `[gpu-image]`
table and, for overlays, a `[storage]` table.

## Writing Recipes {#writing-recipes}

The recipes live in the folder `gpu/` of the project:

```text
gpu/bases/<name>.toml        a base line; the module ships cu128 and cu130
gpu/families/<name>.toml     a family venv at /opt/svc/<name>
gpu/families/<name>.txt      the exact pins of the family
gpu/families/<name>.sh       the build script of a family (optional)
gpu/builders/<name>.toml     a builder stage on an image pinned by digest (optional)
gpu/images.toml              one [target.<name>] table for each image
```

### Base Lines {#base-lines}

A base line is `python:3.12-slim`, the torch packages from one PyTorch index, the CUDA libraries
on the loader path, and a check command. The module ships `cu128` and `cu130`. The `podcasts`
project uses `cu128` as it is. A file `gpu/bases/cu128.toml` in the project replaces the shipped
one. The build fails when the torch wheel was built for another CUDA line. There is no
`nvidia/cuda` image.

### Families {#families}

A family is one venv, made with `--system-site-packages`, so it shares the torch of its base line.
The speech family of `podcasts` is two files. The lock holds exact pins:

```text
faster-whisper==1.2.1
```

The family file names the lock and a check that runs in the venv at build time:

```toml
lock = "speech.txt"
check = "import faster_whisper"
```

Every line of a lock must be an exact pin (`==` or `name @ url`). The options `-r`, `-c` and `-e`
are refused, because the tag does not cover what they name. A family can also set `base` (the line
it needs) and `apt`.

### Family Scripts {#family-scripts}

Some families do not fit in a lock: a git checkout of a pinned commit, a wheel from a URL with a
hash, or a wheel that a builder compiles. Such a family runs a build script. A family needs a
`lock`, a `script`, or both:

```toml
# gpu/families/comfyui.toml
script = "comfyui.sh"                 # relative to this file; runs as: comfyui.sh /opt/svc/comfyui
files = ["infra/gpu/nodes.txt"]       # extra inputs, relative to the project root
uses = ["flash-attn"]                 # builder outputs, mounted read-only
check = "import torch, flash_attn_2_cuda"
apt = ["git", "build-essential"]
```

The stage copies the script and the `files` to `/build/families/<name>/`, makes the venv with
`lw_venv`, installs the lock when there is one, then runs the script with bash and the venv path.
The output of each builder in `uses` is mounted at `/build/uses/<builder>` for that run only, so no
layer keeps it. `files` and `uses` need a script.

The script can call four shell functions:

| Function | What it does |
|---|---|
| `lw_venv <dir>` | Makes a venv with `--system-site-packages` over the base torch. Its `pip.conf` holds the torch pins as a constraint, so no install replaces torch. |
| `lw_pin <url> <commit> <dest>` | Checks out one commit of a git repository with no history. A tag, a branch or a short hash is refused with exit 2. |
| `lw_no_torch <requirements>` | Deletes the `torch`, `torchvision` and `torchaudio` lines of a requirements file. |
| `lw_same_torch <venv>` | Fails when the venv imports another torch version than the base line. |

```bash
# gpu/families/comfyui.sh
venv=$1
lw_pin https://github.com/comfyanonymous/ComfyUI "<40-hex commit>" "$venv/app"
lw_no_torch "$venv/app/requirements.txt"
"$venv/bin/pip" install --no-cache-dir -r "$venv/app/requirements.txt"
"$venv/bin/pip" install --no-cache-dir /build/uses/flash-attn/*.whl
lw_same_torch "$venv"
```

The tag covers the bytes of the script and of each file, not the bytes that the script fetches.
Pin each install to a version, a hash or a commit. `lw_pin` enforces it for git.

### Builders {#builders}

A builder is a stage `bld-<name>` that runs a script on its own image and writes its output, for
example a wheel that compiles on a CUDA devel image:

```toml
# gpu/builders/flash-attn.toml
from = "nvidia/cuda:12.8.1-devel-ubuntu24.04@sha256:<64 hex>"
script = "flash-attn.sh"              # relative to this file; runs as: flash-attn.sh /out
files = ["infra/gpu/torch-cu128.txt"]
apt = ["python3.12-venv", "python3.12-dev"]
output = "/out"                       # the default
```

`from` must carry `@sha256:<64 hex>`, else the load fails with `gpu-image.recipe.invalid`. The
stage gets the same shell functions as a family script. A target renders the stage of a builder
only when one of its families names it in `uses`. BuildKit caches the stage while its text and its
inputs stay the same, so a long compile runs once.

### Targets {#targets}

A target is one image, described in `gpu/images.toml`:

```toml
[target.gpu]
base = "cu128"
families = ["speech"]
trusted = false
pythonpath = ["src"]
entrypoint = ["python", "-m", "app.host"]
apt = ["ffmpeg"]
env = { HF_HUB_OFFLINE = "1" }
```

`trusted = false` marks an image for a machine that you do not own. Such an image holds bytecode
and no `.py` file of the project. `pythonpath` lists the code paths under `/opt/lw/current`. A
target can set `repository`. The default is `<gpu-image.repository>-<target>`.

`env` sets variables of the image in the `deps` stage. A value is data in the image, so it is never
a secret. A name must match `^[A-Z][A-Z0-9_]{0,63}$` and must not start with `LW_`. A value that
holds a connection string fails with `gpu-image.recipe.invalid`.

### Variants of One Target {#variants}

A pool that rents a source image on your own machines and a bytecode image on rented ones names
both in one target. `variants` takes the place of `repository` and `trusted`:

```toml
[target.gpu]
base = "cu128"
families = ["speech"]

[target.gpu.variants]
trusted = "ghcr.io/podcasts/app-gpu"
untrusted = "ghcr.io/podcasts/app-gpu-rented"
```

| Case | Behavior |
|---|---|
| `variants` beside `repository` or `trusted`, `trusted = false` included | `gpu-image.recipe.invalid`. |
| `variants` with only one of `trusted` and `untrusted` | `gpu-image.recipe.invalid`. A pool of the target rents on both policies, so it needs both repositories. |
| Render | Both variants share every stage up to `deps`, so they share one `B` and one `C`. The `code` and `image` stages render once per variant, to `<out>/<target>.<variant>.Dockerfile`. The label `dev.launchwright.trusted` sits in the `image` stage. |
| `image.json` | `target` holds the target name in each variant. |
| Guard | The `trusted` variant gets the trusted policy, and the `untrusted` variant the untrusted policy. |
| `build` | Builds and guards each variant. The push starts after each variant passes the guard, and sends both tags to the repository of each variant. `--variant <name>` builds one. The output line names the variant, for example `pushed gpu untrusted ...`. |
| `pull` | `lw-gpu pull <target> --variant <name>` pulls the image of one variant. |
| `prune` | Prunes the repository of each variant. The key of a result is `<target>.<variant>`. |
| `update <target>` | A target with an `untrusted` variant needs `overlay.bytecode = true`. One overlay serves both variants. |
| `GpuImages.tags(target)` | Needs `variant=` for such a target, else `gpu-image.target.variant` with the variant names. `GpuImages.variants(target)` gives the names. |

### The Weights Lock in the Base {#weights-lock-in-the-base}

`weightsLock = true` on a target bakes the lock that `gpu-image.weightsLock` names into the image,
at `/opt/lw/weights.lock`, without the `meta` of its sets. The base manifest gains one line
`weights <sha256>` over the digest of each set. A `meta` edit or a comment edit therefore moves no
`B`, and a changed file digest moves it. A target without the key keeps its `B`.

The command writes the stripped lock to `<out>/<target>.weights.lock`, and the `deps` stage copies
it. A root `.dockerignore` that excludes that file fails the build with `gpu-image.recipe.invalid`
and the path. Add the line `!<out>/<target>.weights.lock`, or `!<out>`. `GpuImages` reads the
lock for you. A direct call of `image_tags` or `base_manifest` for such a target takes the lock as
`weights=`, and fails with `gpu-image.target.weights` without it.

The `meta` reaches a host as code. List the lock in `gpu-image.code`, and join the two files on
the host:

```python
from launchwright.weights import load_lock, with_meta

lock = with_meta(load_lock("/opt/lw/weights.lock"), load_lock("/opt/lw/current/weights.lock"))
```

### Files from Another Image {#files-from-another-image}

A target takes a program that `apt` does not hold from another image. Each `copy` entry names one
image pinned by digest and a list of absolute file paths:

```toml
# gpu/images.toml
[[target.gpu.copy]]
from = "tailscale/tailscale@sha256:<64 hex>"   # a digest is required
paths = ["/usr/local/bin/tailscale", "/usr/local/bin/tailscaled"]
```

The `deps` stage copies each file to the same path of the target image. A path holds no glob, no
space, no `..` and no end slash, so one path is one file. An image with no digest, or a path of
another shape, fails with `gpu-image.recipe.invalid`. The copied file must run on the base line,
as a static binary does.

A new or changed entry moves `B`, because the base manifest covers the rendered `deps` stage. A
host that joins a tailnet needs the two binaries of the example (see
[The Host Join](./gpu-fleet.md#the-host-join)).

### A Target Check {#target-check}

`check` of a target is one line of Python, for example `check = "import app.host"`. The `image`
stage runs it with `python -B -c` in the interpreter of each family of the target, after the code
copy and with the `PYTHONPATH` of the target. A failed check fails the build and names the target
and the family. An untrusted image runs it on the bytecode. The check is no part of `B`. A target
with `check` and no family fails with `gpu-image.recipe.invalid`.

## Building an Image {#building-an-image}

`lw-gpu build` renders the Dockerfile of each target, builds it, runs the guard and, with
`--push`, pushes two tags. The configuration of `podcasts` has `repository` set to
`ghcr.io/podcasts/app`:

```bash
lw gpu --config lw.toml build gpu --push
```

```text
guard ghcr.io/podcasts/app-gpu:img-c2e8577ceabb-9205dd4c24e1 (untrusted): clean, 1 files read
pushed gpu ghcr.io/podcasts/app-gpu:base-c2e8577ceabb ghcr.io/podcasts/app-gpu:img-c2e8577ceabb-9205dd4c24e1
```

The command writes the Dockerfile to `.lw/gpu-image/gpu.Dockerfile`. It has these stages:

| Stage | Holds | Tag |
|---|---|---|
| `bld-<name>` | One builder that a family uses. | |
| `system` | The base line and the apt packages. With a script family, also `/build/lw/family.sh` and the torch pins. | |
| `fam-<name>` | One family venv. | |
| `deps` | The venvs, the files of each `copy` entry, `/opt/lw/image.json` (`target`, `base`), the weights lock of a target with `weightsLock`, `PYTHONPATH`, labels and the entrypoint. | `base-<B>` |
| `code` | The code paths. An untrusted target gets bytecode and no `.py`. | |
| `image` | `deps` plus the release `/opt/lw/releases/<C>`, `/opt/lw/current`, `/opt/lw/image.json` with `code` and `release`, and the target `check`. | `img-<B>-<C>` |

No image keeps the `code` stage, so no layer of the image holds the sources of an untrusted target.

The `image` stage takes the build arg `LW_RELEASE` (default `dev`). The release id is data in the
image and never a tag, because a content hash rebuilds an image only when its inputs change.
`lw-gpu build` takes these options:

| Option | Behavior |
|---|---|
| `--release <id>` | The id goes into `image.json`. Without the option, `lw-gpu build` reads `LW_RELEASE`, then takes `dev`. A value that is not `dev` or `<build>-<sha7>` fails with `gpu-image.release.invalid` and exit code 2. |
| `--variant trusted\|untrusted` | Builds one variant of each named target. A target without that variant fails with `gpu-image.target.variant`. |
| `--cache-from <ref>`, `--cache-to <ref>` | A BuildKit cache reference, for example `type=registry,ref=<repo>:buildcache`. Each option may repeat. The `cli` driver passes each one to `docker build`, and then adds `--load`, so the guard can read the image. An empty value or a value with a line break fails with `gpu-image.build.invalid`. |

The builder must be able to export a cache. A builder that cannot fails the build with the docker
message.

### How a Tag Is Made {#how-a-tag-is-made}

`B` is the first 12 hex digits of a sha256 over the base manifest: the rendered `deps` stages, the
sha256 of each family lock, and the inputs of each script. A family script adds a
`script <sha256> <path>` line and a `file <sha256> <x|-> <path>` line for each of its files. A
builder that a family uses adds `builder <sha256 of the stage> <name>` and the same script and file
lines. A target with `weightsLock` adds the line `weights <sha256>` over the digest of each set
(see [The Weights Lock in the Base](#weights-lock-in-the-base)). A target with no script family
has the same `B` as before. `C` is the same over the code
manifest: one line for each file of
the code paths, with the sha256 of its bytes and its executable bit. Change a line of
`src/app/host.py` and rebuild. Only the code half moves:

```text
guard ghcr.io/podcasts/app-gpu:img-c2e8577ceabb-00e5e23a3a64 (untrusted): clean, 1 files read
built gpu ghcr.io/podcasts/app-gpu:base-c2e8577ceabb ghcr.io/podcasts/app-gpu:img-c2e8577ceabb-00e5e23a3a64
```

A lock, script or builder edit moves `B` only. File times and TOML comments move neither half. The walk skips
`__pycache__`, `*.pyc`, `.git`, `.venv`, `node_modules` and tool caches. A `.env*` file in a code
path fails with `gpu-image.code.env_file`, and a symlink out of the project fails with
`gpu-image.code.link`.

## The Image Guard {#the-image-guard}

`lw-gpu build` reads every file of every layer of the built image and refuses the image before
any push. A file that a later layer deletes still counts.

| Reason | Files |
|---|---|
| `env_file` | A name that starts with `.env`, in any image. |
| `weights_dir` | Anything under `/weights`. |
| `weights_file` | `.safetensors`, `.gguf`, `.ggml`, `.ckpt` and `.pt` at any size, except a small data file of an installed package. `.bin`, `.pth`, `.onnx`, `.h5`, `.msgpack` and `.npz` above `guard.thresholdBytes`. |
| `python_source` | In an untrusted image only: `.py` under `guard.sourceRoots` (default `/opt/lw/`) or in a `site-packages` folder of `guard.appPackages`. |

A refused build exits with 1 and writes `error gpu-image.guard.refused` to the error stream. The
report has one line for each finding. Third-party sources stay allowed, because triton compiles
kernels from Python source. Weights belong in [Model Weights](model-weights.md), not in an image.

> [!NOTE]
> `guard.allow` takes absolute path globs that the guard accepts, for a file that you checked.

## Pulling on a Host {#pulling-on-a-host}

`lw-gpu pull <target>` hashes the tree of the host and pulls the image that matches. It takes an
exclusive lock on `lockFile`, so a second pull exits with `gpu-image.pull.busy`. Then:

1. When the local Docker has `img-<B>-<C>`, it is done.
2. Otherwise it reads the compressed size of `img-<B>-<C>` in the registry. When the registry has
   no image of this code, it reads `base-<B>`. With neither, it fails with `gpu-image.pull.missing`.
3. It needs `diskFloor` (default 2.5) times the compressed size free on the Docker root. Below
   that, it removes older `img-*` and `base-*` tags once. Still below: `gpu-image.pull.disk`.
4. It pulls, tags the image `<repository>:<localTag>`, and prunes older tags.

With `base-<B>`, the code comes from an overlay or a mounted checkout, and the command says so.

## Updating Code Without a Rebuild {#updating-code}

A code-only change does not need a new image. `lw-gpu update <target>` packs the code tree into a
tar.gz and puts it in the storage at `<prefix>/<target>/<B>/<C>.tar.gz`, with a pointer file beside
it:

```bash
lw gpu --config lw.toml update gpu
```

```text
published gpu c2e8577ceabb/9205dd4c24e1 483 bytes gpu-overlays/gpu/c2e8577ceabb/9205dd4c24e1.tar.gz
```

> [!WARNING]
> An untrusted target needs `overlay.bytecode = true`. Without it, `update` refuses with
> `gpu-image.overlay.untrusted`, because the overlay would carry `.py` files to a machine that you
> do not own. A host with another Python version refuses a bytecode overlay.

On the host, `lw-gpu update --host` reads `/opt/lw/image.json` and the pointer, then installs the
release:

1. It downloads the tarball and checks its size and sha256. A difference installs nothing.
2. It extracts the tarball into `releases/.<C>.partial`, checks the manifest, and renames the
   folder to `releases/<C>`.
3. It points `previous` at the old release and `current` at the new one, with a symlink that it
   renames over the old one.
4. It calls the restart hook (`--restart CMD`). A hook that runs longer than `host.restartSeconds`
   (300) is killed and counts as a failure.
5. It runs the health check (`--health CMD`, in the release folder) every
   `host.healthIntervalSeconds` (2) until it exits 0 or `host.healthSeconds` pass. A late check is killed and counts as a failed run. On a pass, the release stays. On a failure, `current` points back at
   the previous release, the hook restarts again, and the code gets one failure. Code with 2
   failures is refused on that host.

The exit code is 1 after a rollback. The `lw-gpu-agent` of [GPU Fleet](gpu-fleet.md) needs no
restart hook: it sees `current` move and restarts its replicas on the new release.

### A Host Without a Store Key {#host-without-a-store-key}

A rented untrusted host has no storage credential. Give its config a `[gpu-image.broker]` table
with the broker URL and the host token, and no `[storage]` table. `token` is the token text, or
`{ env = "<KEY>" }` for the env key that holds it:

```toml
[gpu-image]
repository = "ghcr.io/podcasts/app"

[gpu-image.broker]
url = "https://broker.podcasts.example.com"
token = { env = "LW_BROKER_TOKEN" }   # or the token text: "lwb.<host id>.<secret>"
```

With the env form, one config file serves every host and holds no token. A key that is not set or
is empty fails with `gpu-image.broker.token`, and the command exits 2.

`lw-gpu update --host --code <C>` then asks the broker (`GET /v1/overlay`) for a presigned URL of
overlay `<C>`, and downloads the tarball with it. The store gets no broker token. `--code`
defaults to `LW_TARGET_CODE`, which the `lw-gpu-agent` sets for its `updateCommand`. The broker
refuses a code that is not the target code of the host, and the command exits 1 with
`gpu-image.overlay.code`. A code with no published overlay, or a broker older than 0.9.0, gives
404, and the command exits 1 with `gpu-image.overlay.missing`. The steps after the download are the steps above. A config with a
`[storage]` table reads the store, unless the broker table sets `use = "always"`.

`url` takes the env form too. With `use = "always"`, `update --host` takes the overlay through the
broker also when the config holds a `[storage]` table, and builds no storage manager for that
command. `update <target>` still publishes through `[storage]`. One config file in the image then
serves a rented host and a host with a store key:

```toml
[gpu-image.broker]
url = { env = "LW_BROKER_URL" }
token = { env = "LW_BROKER_TOKEN" }
use = "always"
```

A URL key that is not set, is empty or holds no `http` or `https` URL fails with
`gpu-image.broker.url`, and the command exits 2. The error names the key only.

### The Code Watch of lw dev {#code-watch-of-lw-dev}

A `lw dev` run in fleet mode `local` or `rent` runs `update` for you. It watches the `code` paths
and the `recipes` folder of each target that a pool of the run uses. A pool uses a target when
its image is in the repository of the target. After 10 seconds with no further change, it hashes
both trees:

| Change | Action |
|---|---|
| The code paths | Publishes the overlay of the target. The hosts of the run take it at their next beat. |
| The recipe folder | Prints `base changed for <target>: run lw gpu build <target>; hosts keep the old base`, and publishes nothing. |

The watch never rents or releases a host. Turn it off with `dev.fleet.watch: false`.
[Dev Services](../operations/dev-services.md#gpu-code-watch) describes the fleet modes of a run.

## Reading the Running Code {#running-code}

`running_code()` gives `{ target, base, code, release }` of the host. Each field comes from the
overlay that `current` points at, then from `/opt/lw/image.json`, then `dev`. The release follows
the code: an overlay with no release gives `dev`. Every module that needs the running code calls
this reader:

```python
from launchwright.gpu_image import running_code

code = running_code("/opt/lw")
print(code.as_dict())
```

The `gpu` host agent sends it to the broker on register and on each beat, so the fleet knows the
code of each host. See [GPU Fleet](gpu-fleet.md).

### Service Versions {#service-versions}

A service of `gpu/images.toml` gets a version from its contract, its weights and its code:

```toml
[service."podcasts.transcribe"]
contract = 3
weights = ["whisper"]
paths = ["src/podcasts/transcribe"]
```

`GpuImages.service_version("podcasts.transcribe")` gives `<contract>-<weights12>-<code12>`. Move
`contract` on a breaking change of the inputs or outputs. `weights12` is 12 hex of the sha256 of
the named weight sets of `weights.lock` (config `weightsLock`). `code12` is 12 hex of the code
manifest of `paths`. A changed weight set moves `weights12` only, and a changed file of the paths
moves `code12` only. Store the version with each output, so an output names what made it.

### Resolving an Image Digest {#resolving-an-image-digest}

`resolve_image` finds the image that a new machine runs. It asks the registry for
`img-<base>-<code>`, else `base-<base>`, and gives a `ResolvedImage` whose `ref` is
`<repository>@<digest>`. It gives `None` when neither tag exists:

```python
from launchwright.gpu_image import HttpRegistry, resolve_image

registry = HttpRegistry(username, password)
image = resolve_image(registry, "ghcr.io/podcasts/app-gpu", "c2e8577ceabb", "9205dd4c24e1")
```

`HttpRegistry` reads the manifest digest over the OCI distribution API. It takes a pull token from
a `Bearer` challenge, and sends the login only to an `https` token URL. A registry that does not
answer raises `gpu-image.registry.unreachable`. Any other refusal raises
`gpu-image.registry.refused`, with `ref` and `status` and never the login. Each request goes through
the kernel `provider_request`, which follows no redirect, and has the time limit
`gpu.images.registryTimeoutSeconds` (30). `HttpRegistry(send=...)` takes another send function of
`provider_request`, for example one that answers with recorded replies as `HttpReply` values. The
`gpu` fleet uses this reader with `gpu.images.resolve`. `FakeRegistry` of
`launchwright.gpu_image.testing` serves
the tests.

## Pruning Old Tags {#pruning-old-tags}

`lw-gpu prune` drops older `img-*` and `base-*` tags of each target. It keeps the newest `keep`
tags of each kind (default 1) and skips a tag that a container uses.

```bash
lw gpu --config lw.toml prune
```

## Configuration {#configuration}

The settings of `lw-gpu` come from `lw.toml`. The file holds a `gpu-image` table and, for overlays,
a `storage` table. Only `repository` is required. This is the file of `podcasts`, with a local
folder as storage for the overlays:

```toml
[storage]
default = "local"

[storage.drivers.local]
root = ".lw/storage"

[gpu-image]
repository = "ghcr.io/podcasts/app"
code = ["src"]
diskFloor = 2.5
keep = 1

[gpu-image.overlay]
bytecode = true

[gpu-image.host]
root = "/opt/lw"
healthSeconds = 180
```

`root` is the build context (default `.`). `recipes` is the recipe folder (default `gpu`). `out` is
where Dockerfiles go (default `.lw/gpu-image`). `docker.default` is the docker driver (default
`cli`). `localTag` is the tag that a pulled image also gets (default `current`). A bad key makes
`lw-gpu` stop with an error that names the key, for example `gpu-image.repository`. The empty
`'gpu-image': {}` entry of `launchwright.config.ts` only marks the module as installed.
`broker.url`, `broker.token` and `broker.use` serve a host that takes its overlay through the broker
([A Host Without a Store Key](#host-without-a-store-key)). The token is a secret, and the settings
never print it.

## Testing {#testing}

The `fake` docker driver, `FakeDockerClient`, keeps local images, one registry and the containers of
each docker host in memory. `runs` records each `run` call as a `FakeRun` (`host`, `spec`), and
`set_state(container_id, state)` gives a container a state such as `exited`. Its
`build_files` argument says which files the "built" image holds, so a test can feed the guard. The
tests below build the `speech` target and check a push and a refusal:

```python
from pathlib import Path

import pytest
from launchwright.gpu_image import FakeDockerClient, GpuImages, GpuImageSettings, ImageFile
from launchwright.kernel import LaunchwrightError
from launchwright.storage import StorageManager


def write_project(root: Path) -> None:
    families = root / "gpu" / "families"
    families.mkdir(parents=True)
    (families / "speech.toml").write_text('lock = "speech.txt"\ncheck = "import faster_whisper"\n')
    (families / "speech.txt").write_text("faster-whisper==1.2.1\n")
    (root / "gpu" / "images.toml").write_text('[target.gpu]\nbase = "cu128"\nfamilies = ["speech"]\npythonpath = ["src"]\n')
    (root / "src" / "app").mkdir(parents=True)
    (root / "src" / "app" / "__init__.py").write_text("")


def images(root: Path, docker: FakeDockerClient) -> GpuImages:
    settings = GpuImageSettings.model_validate({"repository": "ghcr.io/podcasts/app", "root": str(root)})
    return GpuImages(settings, docker, StorageManager({"default": "fake"}))


def test_a_clean_image_is_built_and_pushed(tmp_path: Path) -> None:
    write_project(tmp_path)
    docker = FakeDockerClient(build_files=lambda request: [ImageFile("l0", "etc/os-release", 10)])

    result = images(tmp_path, docker).build(["gpu"], push=True)[0]

    assert result.report.ok
    assert set(docker.registry) == {result.tags.base_ref, result.tags.image_ref}


def test_an_image_with_an_env_file_is_refused(tmp_path: Path) -> None:
    write_project(tmp_path)
    docker = FakeDockerClient(build_files=lambda request: [ImageFile("l0", "app/.env", 10)])

    with pytest.raises(LaunchwrightError) as refused:
        images(tmp_path, docker).build(["gpu"], push=True)

    assert refused.value.code == "gpu-image.guard.refused"
    assert docker.registry == {}
```

`launchwright.gpu_image.testing` has `DOCKER_CONTRACT`, the contract suite for a docker driver of
your own, and `DockerEmulator`, a `docker` CLI emulator that runs the `cli` driver without Docker.
Its container part, `EmulatedContainers`, answers the container calls for each `DOCKER_HOST`.
No test calls Docker.

## Reference {#reference}

- [Module gpu-image](../reference/modules/gpu-image.md): the config keys and the commands.
- [Driver kind docker](../reference/drivers/gpu-image-docker.md): the Docker driver contract.
- [GPU Fleet](gpu-fleet.md): the pools that rent machines to run these images.
- [Model Weights](model-weights.md): how weights reach a host that the image does not hold.
