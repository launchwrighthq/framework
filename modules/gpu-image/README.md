# gpu-image

Role: `py` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `gpu-image` module builds the GPU images of a project and keeps the hosts on them. It keeps
base lines and family venvs as data, gives each image a content-hash tag in a base half and a
code half, refuses an image that holds weights, an environment file or (when untrusted) project
sources, pulls the image of the current tree with a disk floor, and updates the code of a
running host by an overlay with an atomic swap and a rollback. One reader names the code that a
host runs, and each service gets a version from its contract, weights and code.

| Side | Package | Import |
|---|---|---|
| Python | `launchwright-gpu-image` | `from launchwright.gpu_image import GpuImages, GpuImageProvider` |

There is no TS side. Every Docker call goes through the `DockerClient` driver kind. No test calls
Docker. The kind has image calls (`build`, `push`, `pull`, `tag`, `images`, `remove`, `inspect`,
`disk_free`, `compressed_size`, `files`) and container calls (`run`, `ps`, `rm`, `logs`, `version`,
`login`). Each container call takes `host`, a `DOCKER_HOST` value. The `local-docker` provider of
`gpu` uses the container calls.

## What it gives

| Name | What it does |
|---|---|
| `load_recipes`, `builtin_bases` | Read the base lines, the families, the builders and the targets of a project. |
| `render_dockerfile`, `render_deps`, `render_base` | The Dockerfile of one pool target. |
| `image_tags`, `base_manifest`, `code_manifest`, `code_tree` | The tags `base-<B>` and `img-<B>-<C>` of a tree. |
| `guard_image`, `scan`, `classify`, `GuardPolicy` | The image guard and its report. |
| `pull_image`, `file_lock`, `PullResult` | Auto pull: lock, disk floor, base fallback, prune. |
| `pack_overlay`, `publish_overlay`, `read_pointer` | The publish side of a quick update. |
| `ReleaseHost`, `linked_code` | The host side: install, swap, restart hook, health check, rollback. |
| `BrokerOverlays`, `SignedOverlay` | The overlay of a host with no store key, through a broker-signed URL. |
| `running_code`, `RunningCode`, `read_image_file` | The one reader of the code that a host runs. |
| `HttpRegistry`, `resolve_image`, `ResolvedImage`, `FakeRegistry` (`.testing`) | The manifest digest of a tag in the registry, and the image that a new machine runs. |
| `service_version`, `weights_manifest`, `ServiceRecipe` | The version of a service: contract, weights and code. |
| `GpuImages` | `build`, `pull`, `prune`, `publish`, `apply`, `apply_signed`, `tags`, `variants` and `service_version` for the settings of a project. |
| `build`, `pull`, `update`, `prune`, `main` | The commands as functions. `lw-gpu` is the console script. |
| `DOCKER_CONTRACT`, `DockerEmulator` (`.testing`) | The contract suite of the driver kind, and a `docker` CLI emulator. |

## Recipes

```
gpu/bases/<name>.toml        a base line; the module ships cu128 and cu130, a project file overrides one
gpu/families/<name>.toml     a family venv at /opt/svc/<name>
gpu/families/<name>.txt      the exact pins of the family, as a pip requirements file
gpu/families/<name>.sh       the build script of a family (optional)
gpu/builders/<name>.toml     a builder stage bld-<name> on an image pinned by digest (optional)
gpu/images.toml              one [target.<name>] table per pool target, one [service.<name>] per service
```

A base line is `python:3.12-slim`, the torch trio from one PyTorch index, the CUDA libraries of the
wheels on the loader path (`ldconfig`), and a check command. The build fails when the torch wheel
was built for another CUDA line. There is no `nvidia/cuda` image.

```toml
# gpu/bases/cu128.toml (the shipped one)
name = "cu128"
from = "python:3.12-slim"
python = "3.12"
cuda = "12.8"
index = "https://download.pytorch.org/whl/cu128"

[torch]
torch = "2.11.0"
torchvision = "0.26.0"
torchaudio = "2.11.0"

[check]
command = """python -c "import sys, torch; ..." """
```

`cu130` pins torch 2.13.0, torchvision 0.28.0 and torchaudio 2.11.0 from the cu130 index. Check
them against the index before the first build of that line.

A family is one venv made with `--system-site-packages`, so it shares the torch of its base line.
Every line of its lock must be an exact pin (`==` or `name @ url`). The options `-r`, `-c` and `-e`
are refused, because they name inputs that the tag does not cover.

```toml
# gpu/families/speech.toml
lock = "speech.txt"
check = "import faster_whisper"   # runs in the venv at build
base = "cu128"                    # optional: the line this family needs
apt = []                          # optional
```

A family that does not fit in a lock runs a build script. It needs `lock`, `script` or both, and
the lock installs first. The stage copies the script and `files` to `/build/families/<name>/`,
makes the venv with `lw_venv`, and runs `bash <script> <venv>`. Each builder of `uses` is mounted
read-only at `/build/uses/<builder>` for that run only. `files` and `uses` need a script.

```toml
# gpu/families/comfyui.toml
script = "comfyui.sh"               # relative to this file
files = ["config/gpu/nodes.txt"]     # extra inputs, relative to the project root
uses = ["flash-attn"]               # builder names
check = "import torch, flash_attn_2_cuda"

# gpu/builders/flash-attn.toml
from = "nvidia/cuda:12.8.1-devel-ubuntu24.04@sha256:<64 hex>"   # a digest is required
script = "flash-attn.sh"            # runs as: flash-attn.sh /out
files = ["config/gpu/torch-cu128.txt"]
apt = ["python3.12-venv", "python3.12-dev"]
output = "/out"                     # the default
```

A script and a builder read `/build/lw/family.sh` through `BASH_ENV`. It gives four functions:

| Function | What it does |
|---|---|
| `lw_venv <dir>` | A venv with `--system-site-packages`, and a `pip.conf` that holds the base torch pins as a constraint. |
| `lw_pin <url> <40-hex commit> <dest>` | A checkout of one commit with no history. A tag, a branch or a short hash exits 2. |
| `lw_no_torch <requirements>` | Deletes the `torch`, `torchvision` and `torchaudio` lines of a requirements file. |
| `lw_same_torch <venv>` | Fails when the venv imports another torch than the base line. |

The `system` stage writes the functions and `/build/lw/torch-constraints.txt` only for a target
with a script family. A builder stage writes the functions too.

```toml
# gpu/images.toml
[target.gpu]
base = "cu128"
families = ["speech", "vision"]
trusted = false                     # an untrusted image holds bytecode, no .py of the project
pythonpath = ["src"]                # under /opt/lw/current
entrypoint = ["python", "-m", "app.host"]
apt = ["ffmpeg"]
repository = "ghcr.io/acme/app-gpu" # optional; default <gpu-image.repository>-<target>
env = { HF_HUB_OFFLINE = "1" }      # optional; ENV of the deps stage, never a secret
weightsLock = true                  # optional; bake the weights lock without its meta
check = "import app.host"           # optional; each family interpreter runs it with the code

[service."speech.transcribe"]       # optional: a versioned service
contract = 3                        # an integer; move it on a breaking change of inputs or outputs
weights = ["whisper"]               # set names of weights.lock
paths = ["src/app/speech"]          # code paths of the service, relative to the project root
```

An `env` name matches `^[A-Z][A-Z0-9_]{0,63}$` and does not start with `LW_`. A value that holds a
connection string raises `gpu-image.recipe.invalid`.

### Files from another image

A target takes a program that `apt` does not hold from another image. Each `copy` entry names one
image pinned by digest and a list of absolute file paths. The `deps` stage copies each file to the
same path, with one `COPY --from=<image>` line per path. A path holds no glob, no space, no `..`
and no end slash, so one path is one file. The copied file must run on the base line: a static
binary does.

```toml
# gpu/images.toml
[[target.gpu.copy]]
from = "tailscale/tailscale@sha256:<64 hex>"   # a digest is required
paths = ["/usr/local/bin/tailscale", "/usr/local/bin/tailscaled"]
```

The entry is part of the rendered `deps` stage, so a new or changed entry moves `B`. A host that
joins a tailnet needs these two binaries (see The host join in the README of `gpu`).

### Variants of one target

A pool that rents a source image and a bytecode image names both in one target:

```toml
[target.gpu-pool]
base = "cu128"
families = ["speech", "vision"]

[target.gpu-pool.variants]
trusted = "ghcr.io/acme/app-gpu/gpu-pool"
untrusted = "ghcr.io/acme/app-gpu/gpu-pool-rented"
```

| Case | Behavior |
|---|---|
| `variants` with `trusted` or `repository` on the same target | `gpu-image.recipe.invalid`. |
| `variants` with one of `trusted` and `untrusted` | `gpu-image.recipe.invalid` ("variants needs both trusted and untrusted"). A pool of the target rents on both policies, and a missing variant would leave the pool on an old repository with the new halves. |
| Render | Both variants share every stage up to `deps`, so they share one `B`. The `code` and `image` stages render once per variant, to `<out>/<target>.<variant>.Dockerfile`. The label `dev.launchwright.trusted` sits in the `image` stage. |
| `image.json` | `target` is the target name in each variant. |
| Guard | The `trusted` variant gets the trusted policy, and the `untrusted` variant the untrusted policy. |
| `GpuImages.variants(target)` | The variant names, sorted. A target without variants gives `()`. |
| `GpuImages.tags(target, variant=...)` | `ImageTags` with the repository of the variant and `variant` set. With no `variant`, or with a name that the target lacks, it raises `gpu-image.target.variant` with the variant names. A target without variants refuses a `variant` with the same error. |
| `build` | It builds and guards each variant, then pushes `base-<B>` and `img-<B>-<C>` to the repository of each variant. `variant=` or `--variant` builds one. `BuildResult.variant` names it. |
| `pull` | `pull(target, variant=...)` and `lw-gpu pull <target> --variant <name>`. |
| `prune` | It prunes the repository of each variant. The key of a result is `<target>.<variant>`. |
| `publish(target)` | A target with an `untrusted` variant needs `overlay.bytecode = true`. One overlay serves both variants, because they share `B`. |

### The weights lock in the base

A target with `weightsLock = true` holds the lock of `gpu-image.weightsLock` at
`/opt/lw/weights.lock`, without the `meta` of its sets. `GpuImages.dockerfile` writes
`dump_lock(strip_meta(lock))` to `<out>/<target>.weights.lock`, and the `deps` stage copies that
file. The base manifest gains one line `weights <sha256>` over the digest of each set, in name
order. A `meta` edit or a comment edit moves neither `B` nor the bytes of the baked file. A changed
file digest moves `B`. A target without the key renders as before and keeps its `B`.

A root `.dockerignore` that excludes `<out>/<target>.weights.lock` refuses the build with
`gpu-image.recipe.invalid` and the path. Add the line `!<out>/<target>.weights.lock`, or `!<out>`.
The `meta` reaches a host as code: list the lock in `gpu-image.code`, and read
`with_meta(load_lock("/opt/lw/weights.lock"), load_lock("/opt/lw/current/<lock path>"))` of
`launchwright.weights` on the host. `image_tags` and `base_manifest` take the lock as `weights`,
and raise `gpu-image.target.weights` for such a target without it.

### A target check with the code

`check` of a target is one line of Python, for example `check = "import app.replica"`. The `image`
stage runs it once in the interpreter of each family of the target (`/opt/svc/<family>/bin/python
-B -c`), after the code copy and with the `PYTHONPATH` of the target. A failed check fails the
build and names the target and the family. An untrusted image runs it on the bytecode. The check
is no part of `B`. A target with `check` and no family raises `gpu-image.recipe.invalid`.

One target gives one Dockerfile at `<out>/<target>.Dockerfile` with these stages:

| Stage | Holds | Tag |
|---|---|---|
| `bld-<name>` | one builder that a family of the target uses | |
| `system` | the base line and the apt packages of the target and its families; with a script family, the shell functions and the torch pins | |
| `fam-<name>` | one family venv | |
| `deps` | the venvs, the files of each `copy` entry, `/opt/lw/image.json` (`target`, `base`), the weights lock of a target with `weightsLock`, `PYTHONPATH`, labels, entrypoint | `base-<B>` |
| `code` | the code paths; for an untrusted target, `compileall -b` and no `.py` | |
| `image` | `deps` plus the release `/opt/lw/releases/<C>`, `/opt/lw/current`, `/opt/lw/image.json` with `code` and `release`, and the target `check` | `img-<B>-<C>` |

The `image` stage takes the build arg `LW_RELEASE` (default `dev`). `GpuImages` passes the release
id of the kernel stamp. The release id is data in the image and never a tag, because a content
hash rebuilds an image only when its inputs change.

`lw-gpu build` takes these options:

| Option | Behavior |
|---|---|
| `--release <id>` | The id goes into `image.json`. Without the option, `lw-gpu build` reads `LW_RELEASE`, then takes `dev`. A value that is not `dev` or `<build>-<sha7>` fails with `gpu-image.release.invalid` and exit code 2. |
| `--variant trusted\|untrusted` | Builds one variant of each named target. A target without that variant fails with `gpu-image.target.variant`. |
| `--cache-from <ref>`, `--cache-to <ref>` | Each value is a BuildKit cache reference, for example `type=registry,ref=<repo>:buildcache`. Each option may repeat. The `cli` driver passes each one to `docker build`, and adds `--load` so that the guard can read the image. An empty value or a value with a line break fails with `gpu-image.build.invalid`. `BuildRequest.cache_from` and `cache_to` hold them, and `GpuImages.build(cache_from=..., cache_to=...)` sets them. |

The builder must be able to export a cache. A builder that cannot fails the build with the docker
message.

The `code` stage keeps the sources of an untrusted target. No image keeps that stage, so no layer
of the image holds them.

## Tags

`B` is the first 12 hex digits of the sha256 of the base manifest: the rendered `deps` stages, the
sha256 of each family lock, a `script <sha256> <path>` line per family script and a
`file <sha256> <x|-> <path>` line per file of its `files`, and per builder that a family uses a
`builder <sha256 of the stage> <name>` line with its script and file lines. A target with no script
family keeps its `B`. The tag covers the script, not the bytes that it fetches, so each install in
a script pins a version, a hash or a commit. `C` is the same over the code manifest: one line per file or
symlink of the code paths, with the sha256 of the bytes and the executable bit. A code edit moves
`C` only. A lock, script, builder or recipe edit moves `B` only. File times and TOML comments move neither. The
walk skips `__pycache__`, `*.pyc`, `.git`, `.venv`, `node_modules` and tool caches. A `.env*` file
in a code path raises `gpu-image.code.env_file`, and a symlink out of the project raises
`gpu-image.code.link`. A target with `weightsLock` adds the line `weights <sha256>` (see "The
weights lock in the base"). The variants of a target have the same `B` and the same `C`.

## Image guard

`lw-gpu build` reads every file of every layer of the built image (`docker image save`, read as a
stream) and refuses the image before any push. A file that a later layer deletes still counts.

| Reason | Files |
|---|---|
| `env_file` | a name that starts with `.env`, in any image |
| `weights_dir` | anything under `/weights` |
| `weights_file` | `.safetensors`, `.gguf`, `.ggml`, `.ckpt`, `.pt` at any size, except a small data file of an installed package; `.bin`, `.pth`, `.onnx`, `.h5`, `.msgpack`, `.npz` above `guard.thresholdBytes`; `.onnx` under `weights`, `models`, `checkpoints` or `huggingface` |
| `python_source` | in an untrusted image only: `.py` under `guard.sourceRoots` (default `/opt/lw/`) or in a `site-packages` folder of `guard.appPackages` |

Third-party sources stay allowed, because triton compiles kernels from Python source. The report
gives one line per finding and a summary line. `gpu-image.guard.refused` carries the findings.

## Auto pull

`lw-gpu pull <target>` hashes the tree, then:

1. It takes an exclusive `flock` on `lockFile`. A second pull exits with `gpu-image.pull.busy`.
2. When the local Docker has `img-<B>-<C>`, it is done (`present`).
3. Else it reads the compressed size of `img-<B>-<C>` in the registry, or of `base-<B>` when the
   registry has no image of this code. Neither: `gpu-image.pull.missing`.
4. It needs `diskFloor` (2.5) times the compressed size free on the Docker root. Below that, it
   removes older `img-*` and `base-*` tags of the repository once. Still below: `gpu-image.pull.disk`.
5. It pulls, tags the image `<repository>:<localTag>`, and prunes older tags of the repository.
   Prune keeps the `keep` newest tags of each kind and skips a tag that a container uses.

With `base-<B>` the code comes from an overlay or a mounted checkout. The command says so.

## Running code and service version

`running_code(root="/opt/lw")` gives `{ target, base, code, release }` of a host. Each field comes
from the overlay that `current` points at, then from `image.json`, then `dev`. The release
follows the code: an overlay with no release gives `dev`, and the release of `image.json` never
names the code of an overlay. A bad value in either file raises `gpu-image.identity.invalid`. The
`gpu` host agent sends this object on register and on each beat.

`GpuImages.service_version(service)` gives `<contract>-<weights12>-<code12>` for a service of
`images.toml`:

| Part | Value |
|---|---|
| `contract` | The integer `contract` of the service. |
| `weights12` | 12 hex of the sha256 of one line per named weight set of `weightsLock`, with the digest of the set. |
| `code12` | 12 hex of the code manifest of the service `paths`, the line format of `C`. |

A changed weights entry moves `weights12` only. A changed file of the service paths moves `code12`
only. A set or a file that the service does not name moves nothing. A product stores the version
with each output. A service that names weight sets with no lock raises `gpu-image.service.weights`.
An unknown service raises `gpu-image.service.unknown`.

## Registry digest resolve

`HttpRegistry(username, password).digest(repository, tag)` gives the manifest digest of a tag over
the OCI distribution API (`HEAD /v2/<name>/manifests/<tag>`), or None when the registry has no
such tag. A 401 with a `Bearer` challenge gets a pull token from the token URL of the challenge, then
the request runs once more. The login goes only to an https token URL. A repository without a
registry host is a Docker Hub repository.

`resolve_image(registry, repository, base, code)` gives `img-<base>-<code>` when the registry has
it, else `base-<base>`, as a `ResolvedImage` with `ref` = `<repository>@<digest>`, or None when
neither tag exists. The `gpu` fleet rents a pool by this reference (`gpu.images.resolve`).

| Code | When |
|---|---|
| `gpu-image.registry.unreachable` | The registry did not answer. |
| `gpu-image.registry.refused` | A status other than 200 or 404, no pull token, a token URL that is not https, or a reply without a sha256 digest. The context has `ref` and `status`, never the login. |

The tests replay the recorded GHCR replies of `fixtures/registry/ghcr.json` through the `fetch`
argument of `HttpRegistry`.

## Quick update

`lw-gpu update <target>` packs the code tree into a deterministic tar.gz with `lw-overlay.json`
(target, `B`, `C`, the release id), puts it at `<prefix>/<target>/<B>/<C>.tar.gz`, then puts the pointer
`<prefix>/<target>/<B>/target.json` (key, size, sha256). An untrusted target needs
`overlay.bytecode = true`: the overlay then holds `.pyc` of this interpreter, and a host with
another Python refuses it.

On the host, `lw-gpu update --host` reads `/opt/lw/image.json` (target and `B` of the running
image) and the pointer, then `ReleaseHost.update`:

1. Downloads the tarball and checks its size and sha256. A difference installs nothing.
2. Extracts it (tar filter `data`) into `releases/.<C>.partial`, checks the manifest, and renames
   the folder to `releases/<C>`.
3. Points `previous` at the old release and `current` at the new one. Each link is a new symlink
   renamed over the old one. `state.json` records a pending health check with a deadline.
4. Calls the restart hook (`--restart CMD`, or `reexec` in a Python agent).
5. Runs the health check (`--health CMD` in the release folder, until it exits 0 or
   `host.healthSeconds` pass). Pass: the release stays and older releases go. Fail or late:
   `current` points back at the previous release, the hook restarts again, and the code gets one
   failure. A code with 2 failures is refused on that host.

A Python agent that re-execs itself calls `ReleaseHost.settle(health, restart=...)` at its start
to finish a pending check. The `gpu` host agent (`lw-gpu-agent`) needs no restart hook: it sees
`current` move and restarts its replicas on the new release (see the `gpu` README).

### A host with no store key

A rented untrusted host has no storage credential. Its config has a `[gpu-image.broker]` table
(`url`, `token`: the broker URL and the host token) and no `[storage]` table. `token` is the
token text, or `{ env = "<KEY>" }` for the env key that holds it. With the env form, one config
file serves every host and holds no token. A key that is not set or is empty fails with
`gpu-image.broker.token` and exit code 2. Then
`lw-gpu update --host --code <C>` builds no storage manager. `BrokerOverlays.resolve` asks
`GET /v1/overlay?code=<C>&target=<T>` of the `gpu` broker with the bearer token, and gets a
presigned GET of the tarball with the pointer fields. `download` reads the URL with no token, and
`ReleaseHost.update` runs the steps above. `--code` defaults to `LW_TARGET_CODE`, which the host
agent sets for its `updateCommand`. No URL and no token goes to a log line or an error.

| Broker answer | Error | Exit code |
|---|---|---|
| 401 or 403 | `gpu-image.broker.denied` | 1 |
| 404 | `gpu-image.overlay.missing` | 1 |
| 409 (a code that is not the target code of the host) | `gpu-image.overlay.code` | 1 |
| No connection | `gpu-image.broker.unreachable` | 1 |
| Another status or a bad body | `gpu-image.broker.reply` | 1 |

A config with a `[storage]` table reads the store, unless the broker table sets `use = "always"`.

`url` takes the same env form as `token`: `url = { env = "LW_BROKER_URL" }` reads the URL from the
process env. A key that is not set, is empty or holds no `http` or `https` URL fails with
`gpu-image.broker.url` and exit code 2. The error names the key only. With `use = "always"`,
`update --host` takes the overlay through the broker also when the config holds a `[storage]`
table, and builds no storage manager for that command. `update <target>` still publishes through
`[storage]`. One config file in the image then serves a rented host and a host with a store key:

```toml
[gpu-image.broker]
url = { env = "LW_BROKER_URL" }
token = { env = "LW_BROKER_TOKEN" }
use = "always"
```

### The code watch of a dev run

A `lw dev` run in fleet mode `local` or `rent` runs `lw-gpu update` for you. It watches the
`code` paths and the `recipes` folder of each target in `images.toml` that a pool of the run uses.
A pool uses a target when its image, or the image of its shape, is in the repository of the
target: `repository` of `[target.<name>]`, else `<repository>-<name>`. After 10 s with no further
change, the run hashes both trees:

| Change | Action |
|---|---|
| The code paths | `lw-gpu update <target>` publishes the overlay. The run gives the pools of the target the new code, and each host takes it at its next beat. |
| The recipe folder | The run prints `base changed for <target>: run lw gpu build <target>; hosts keep the old base`, and publishes nothing. |
| Nothing | Nothing. |

The run gives `lw-gpu` a private TOML config (mode 0600) with the sections `gpu-image` and
`storage` of the project. A failed publish prints its error, and the next change tries again. The
watch never rents or releases a host. `dev.fleet.watch: false` turns it off. See "The GPU fleet"
in the `dev` README.

## Drivers

| Driver | What it does |
|---|---|
| `cli` | Runs the `docker` binary. Config `binary` (`docker`), `platform` (`linux/amd64`, for `compressed_size`), `echo` (`false`: show build, push and pull output), and the time limits in seconds: `containerTimeout` (`120`, one container call), `callTimeout` (`300`, a local image call), `transferTimeout` (`14400`, a build, push, pull or image save). |
| `fake` | Local images and one registry in memory. `seed` adds an image. `used` holds the references a container uses. |

The kind has `build`, `push`, `pull`, `tag`, `images`, `remove`, `inspect`, `disk_free`,
`compressed_size` and `files`. A build with `cache_from` or `cache_to` leaves the image in the
local store. A missing image raises `gpu-image.docker.not_found`. `remove` of an
image that a container uses raises `gpu-image.docker.in_use`. `disk_free` reads the file system of
`DockerRootDir` on this machine, so it needs a local Docker daemon.

## Config keys

Config section `gpu-image`. `GpuImageProvider` needs `StorageProvider`, and takes the release id
of the kernel stamp. The module requires `weights` for the lock of service versions.

| Key | Default | Meaning |
|---|---|---|
| `repository` | required | The image repository. A target's image goes to `<repository>-<target>`. |
| `root` | `.` | The project root: the build context and the root of the code paths. |
| `recipes` | `gpu` | The recipe folder, relative to `root`. |
| `code` | `["src"]` | The code paths of the `C` half, relative to `root`. |
| `out` | `.lw/gpu-image` | Where the rendered Dockerfiles go. |
| `docker.default` | `cli` | The docker driver. |
| `docker.drivers.<name>` | none | The config of a driver. |
| `diskFloor` | `2.5` | Free disk needed, as a factor of the compressed size. 1 or more. |
| `keep` | `1` | Older tags of each kind that prune keeps. 0 to 20. |
| `localTag` | `current` | The tag a pulled image also gets. Null for none. |
| `lockFile` | `.lw/gpu-image/pull.lock` | The flock of one pull, relative to `root`. |
| `weightsLock` | `weights.lock` | The `weights.lock` that service versions read, relative to `root`. |
| `guard.thresholdBytes` | 10 MiB | The size above which `.bin`, `.pth` and similar files are weights. |
| `guard.sourceRoots` | `["opt/lw/"]` | Paths that hold only project code. |
| `guard.appPackages` | `[]` | Project packages, refused as `.py` in a `site-packages` of an untrusted image. |
| `guard.allow` | `[]` | Absolute path globs that the guard accepts. |
| `overlay.driver` | storage default | The storage driver of the overlays. |
| `overlay.prefix` | `gpu-overlays` | The key prefix. |
| `overlay.bytecode` | `false` | Ship `.pyc` instead of `.py`. Needed for an untrusted target. |
| `host.root` | `/opt/lw` | The release root on a host. |
| `host.healthSeconds` | `180` | The time the health check of a new release may take. |
| `host.healthIntervalSeconds` | `2` | The pause between two runs of the health command of `update --host`. |
| `host.restartSeconds` | `300` | The time the restart command of `update --host` may take. A longer run is killed and counts as failed. |
| `broker.url`, `broker.token` | none | The broker and the host token of `update --host`. Each one is the text or `{ env = "<KEY>" }`, the env key that holds it. The token is a secret, left out of `repr`. |
| `broker.use` | `without-storage` | `without-storage`: only a config with no `[storage]` table takes the overlay through the broker. `always`: `update --host` takes the broker with that table too. |

A bad key fails boot with `BootError`. The error names the key, for example `gpu-image.repository`
or `gpu-image.docker.drivers.cli.platform`.

## Example

```python
from launchwright.kernel import make_container
from launchwright.storage import StorageProvider
from launchwright.gpu_image import GpuImageProvider, GpuImages

container = make_container(
    [StorageProvider(), GpuImageProvider()],
    {
        "storage": {"default": "s3", "drivers": {"s3": {"bucket": "releases", "region": "auto"}}},
        "gpu-image": {"repository": "ghcr.io/acme/app", "code": ["src", "pyproject.toml"]},
    },
)
images = await container.get(GpuImages)
for built in images.build(push=True):
    print(built.tags.image_ref)
ref = images.publish("gpu-trusted")  # a code-only change: hosts on base-<B> take it in seconds
```

The CLI:

```bash
lw-gpu --config lw.toml build --push             # every target: render, build, guard, push
lw-gpu --config lw.toml build gpu-pool --variant untrusted --release 1842-a1b2c3d \
  --cache-from type=registry,ref=ghcr.io/acme/app-gpu/cache:gpu-pool \
  --cache-to type=registry,ref=ghcr.io/acme/app-gpu/cache:gpu-pool,mode=max
lw-gpu --config lw.toml pull gpu                 # auto pull of this tree
lw-gpu --config lw.toml update gpu               # publish the code overlay
lw-gpu --config lw.toml update --host --restart "supervisorctl restart app" --health "curl -fsS localhost:8000/health"
lw-gpu --config host.toml update --host --code 0123456789ab   # host.toml: [gpu-image.broker], no [storage]
lw-gpu --config lw.toml prune
```

Exit code 0 means done, 1 means refused (guard, disk floor, missing image, rollback), 2 means bad
input.

## Tests

```bash
pnpm lw-test gpu-image
```

The `fake` driver and the `cli` driver over `DockerEmulator` run the same contract suite, with the
case names of `fixtures/contract/docker.cases.json`. The `cli` parsers read recorded `docker`
output from `fixtures/docker/`. The `integration` tests start real processes: a `docker-stub`
script stands in for the binary, and the restart and health hooks run scripts through `sh`. A
test runs the `image.json` line of the `image` stage through `sh` and reads it with
`running_code`. Another runs the family shell functions of a rendered Dockerfile through `sh`, with
`lw_pin` against a local git repository. `module.toml [testing] binaries` lists `sh`, `printf` and
`git`; the stub sits in the temp folder of the test, so it needs no entry.

## Links

- Reference: [gpu-image](../../docs/site/reference/modules/gpu-image.md).
- Guide: [GPU Images](../../docs/site/ai/gpu-images.md).
