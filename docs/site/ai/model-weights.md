---
title: Model Weights
sources:
  - modules/weights/README.md
  - modules/weights/module.toml
  - modules/weights/py/src/launchwright/weights/settings.py
  - modules/weights/py/src/launchwright/weights/provider.py
  - modules/weights/py/src/launchwright/weights/__init__.py
  - modules/weights/py/src/launchwright/weights/commands/weights_command.py
  - modules/weights/py/src/launchwright/weights/services/store.py
  - modules/weights/py/src/launchwright/weights/services/lock.py
  - modules/weights/py/src/launchwright/weights/services/broker.py
  - modules/weights/py/src/launchwright/weights/services/sources.py
  - cli/src/commands/python.mts
synced:
  commit: 14848def6
  hash: sha256:9373decaacf32ad037e2cd46995cd5715e13e42b6aa958a7309b3154cc1f3177
---

# Model Weights

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Locking a Weight Set](#locking-a-weight-set)
- [Fetching Weights](#fetching-weights)
  - [The Cache](#the-cache)
  - [The Sources](#the-sources)
  - [A Gated Source](#a-gated-source)
- [Verifying the Cache](#verifying-the-cache)
- [Fetching on an Untrusted Host](#fetching-on-an-untrusted-host)
- [Using Weights in Code](#using-weights-in-code)
- [Configuration](#configuration)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

Model weights are large files that code must never trust on sight. The `weights` module pins each
file in `weights.lock` with a size and a sha256. It keeps the files in a cache that is addressed by
digest. A fetch tries a presigned URL first and a storage mirror second. A file whose bytes differ
from the lock is deleted, so no loader opens it. A GPU host with no storage key asks the GPU broker
for each URL, and trusts the URL only when the broker signature checks. This page locks and
fetches the `whisper` weights of the `podcasts` transcription pool.

## Adding the Module {#adding-the-module}

The module is Python only. `lw add weights` lists the module in `launchwright.config.ts` with an
empty section, `weights: {}`, and adds `launchwright-weights` to `pyproject.toml`. It also adds the
`storage` module, which holds the mirror. The TypeScript side has no schema for the section, and the
commands do not read it. The commands are `lw-weights verify`, `lw-weights fetch` and
`lw-weights lock`. In a project, `lw gpu weights` runs `uv run lw-weights` with the arguments that
you give. It writes no config file, so pass `--config` with a TOML file that holds a `weights` table
and, for the mirror, a `storage` table. [Configuration](#configuration) shows the file. Outside a
project, run `uv run lw-weights` yourself.

## Locking a Weight Set {#locking-a-weight-set}

A set is a folder of files with one name. `lw-weights lock` hashes a folder and writes the set to
the lock file. The `lock` command reads `--lock` and ignores the config file:

```bash
lw gpu weights --lock weights.lock lock models/whisper --name whisper --source "hf:Systran/faster-whisper-large-v3@edaa852"
```

For a folder of two files, the command prints one line with the name, the file count and the
digest of the set:

```text
locked whisper 2 files 7aa703e1eb33825f9b02cd8e5b9d1cfa9bdf1d7e0266e4a4d0f77482af8569d8
```

The lock file is TOML. Commit it, so a reviewer sees each change of a weight:

```toml
version = 1

[[set]]
name = "whisper"
source = "hf:Systran/faster-whisper-large-v3@edaa852"
files = [
  { path = "config.json", size = 14, sha256 = "09d343c37de0bba143b7ff45f82c0ab9308531dcc78b56b8eb40c5938c4be418" },
  { path = "model.bin", size = 700, sha256 = "a82087423a13cb9d32812403246e56861ec29245d76c8c90a455255bf91dff17" },
]
```

A set name uses lowercase letters, digits, `.`, `_` and `-`. A path is relative and has no `..`
segment. The cache does not read `source`. A person or a broker reads it to find the bytes. The
digest of a set is the sha256 of its name, its source and one `<size> <sha256> <path>` line for
each file, so a changed file changes the digest of its own set only. A bad lock fails with
`weights.lock.invalid` and lists every problem.

A set can hold project data in an inline `meta` table, for example the services that load the set:

```toml
[[set]]
name = "whisper"
source = "hf:Systran/faster-whisper-large-v3@edaa852"
meta = { gated = false, role = "transcribe", services = ["gpu.stt"] }
files = [ ... ]
```

Each `meta` value is a string, an integer, a boolean or an array of those. Any other value fails
with `weights.lock.invalid`, which names the set and the key. Code reads the table as
`WeightSet.meta`, where an array is a tuple. The digest of the set leaves `meta` out, so a `meta`
edit moves no digest. `lw-weights lock` writes `meta` with sorted keys, and keeps the `meta` of a
set that it locks again. A `weights` package older than 0.9.0 refuses a lock with `meta`, so update
the package on every host before you add the table.

`strip_meta(lock)` returns the lock with no `meta`, and `with_meta(lock, source)` returns it with
the `meta` of the same sets in `source`. A set that `source` lacks keeps its own `meta`. Every
digest stays. `with_meta` raises `weights.lock.meta_mismatch` when
`source` holds a set that the lock lacks, or a set with another digest. A GPU image bakes the lock
without `meta`, see [GPU Images](gpu-images.md#weights-lock-in-the-base).

## Fetching Weights {#fetching-weights}

`lw-weights fetch` makes every file of a set present and verified. With no set name, it fetches
every set, smallest first. With the mirror of the `podcasts` project set up, the first fetch reads
each file from the mirror:

```bash
lw gpu weights --config lw.toml fetch whisper
```

```text
mirror whisper config.json
mirror whisper model.bin
set whisper /weights/sets/whisper/7aa703e1eb33825f9b02cd8e5b9d1cfa9bdf1d7e0266e4a4d0f77482af8569d8
```

The last line gives the folder of the set. A loader opens `model.bin` in that folder. The exit
code is 0 when every file matches the lock, 1 when no source gives a file, and 2 for bad input.

### The Cache {#the-cache}

The cache root is `weights.root`. A blob is stored by its sha256:

```text
<root>/blobs/sha256/<hex>            a blob whose bytes matched <hex>
<root>/blobs/sha256/<hex>.verified   the marker, written after the sha256 matched
<root>/blobs/sha256/<hex>.partial    a download in flight; the next fetch resumes it
<root>/blobs/sha256/<hex>.lock       the flock of one fetch of the blob
<root>/sets/<name>/<digest>/         the files of a set as relative symlinks to the blobs
```

A download goes to `<hex>.partial`. The module hashes the bytes as they arrive, and it stops a
source that sends more bytes than the lock allows. When the size and the sha256 match, the partial
file becomes the blob. Bytes that differ are deleted, and the fetch fails with
`weights.digest.mismatch` when no other source gives the locked bytes. Two fetches of one blob wait
on its `flock`, so the second one downloads nothing.

### The Sources {#the-sources}

A fetch tries the sources in this order:

1. A presigned URL from a signer. A broker can sign it. A `.partial` file resumes with a `Range`
   header. A 403, a 410 or a broken transfer asks the signer for a new URL, at most `refreshes`
   times.
2. The URL of `--urls urls.json`, a JSON object from a sha256 to a URL.
3. With `--from-source`, the URL of the file at its lock source. `hf:<org>/<repo>@<revision>`
   gives `https://huggingface.co/<org>/<repo>/resolve/<revision>/<path>`, and `https://<base>`
   gives `<base>/<path>`. A gated Hugging Face repository needs a token: see
   [A Gated Source](#a-gated-source).
4. The mirror. It is a storage driver that keeps each blob at `<prefix>/sha256/<hex>`. With
   `mirror.presign`, a presigned GET streams the blob.

After a verified fetch from a URL, the module writes the blob back to the mirror when the mirror
does not hold it. The `fetch` line then ends with `written back`. A failed write-back is logged,
and the blob stays verified in the cache. No URL goes to a log line or an error.

### A Gated Source {#a-gated-source}

A gated Hugging Face repository answers only with a token of an account that accepted its terms.
`--source-token-env NAME` reads that token from the variable `NAME`. It needs `--from-source`:

```bash
lw gpu weights --config lw.toml fetch flux-dev --from-source --source-token-env HF_TOKEN
```

For each file of an `hf:` set, the fetch sends a `HEAD` of the resolve URL with the token and does
not follow the redirect. A large file answers 302, and its `Location` is a signed CDN URL. The fetch
downloads that URL without the token. A small file that `huggingface.co` serves itself gets the
token on its download too. The token goes to `huggingface.co` only. An `https://` set gets its
plain URL, and the token is never sent. A 401 or a 403 fails with `weights.source.denied`, exit code
1. The error names the set and the path, and no line holds the token or a signed URL. An unset or
empty variable fails with `weights.source.token`, exit code 2.

Keep the token off the GPU hosts and off the broker. With `weights.mirror` in the config, the fetch
writes each verified blob to the mirror. Run it once per gated set, from an operator machine, before
a pool rents. A host then gets each blob from the broker as a store blob. In code,
`token_source(token)` gives the same source as a `UrlSigner`, and its `auth` adds the token to the
download client.

## Verifying the Cache {#verifying-the-cache}

`lw-weights verify` hashes every cached file and deletes each one that differs from the lock. Run
it before a job starts on a long-lived host:

```bash
lw gpu weights --config lw.toml verify
```

```text
ok whisper config.json
ok whisper model.bin
2 files checked, 0 missing or differing
```

After a bad write to one blob, the same command exits with 1:

```text
mismatch whisper config.json
ok whisper model.bin
2 files checked, 1 missing or differing
```

With `rehash = true` (the default), `ensure` also hashes each cached blob again before it gives the
folder. A blob that differs is deleted and fetched again. With `rehash = false`, the marker and the
size are enough.

## Fetching on an Untrusted Host {#fetching-on-an-untrusted-host}

A rented GPU host holds a broker token and no storage key. `lw-weights fetch --broker` sends
`POST <broker>/v1/weights/url` with `{ sha256 }` and the bearer token for each file. The broker
answers with a URL, an expiry and an Ed25519 signature. The host checks the reply before it opens
the URL:

1. A key of `weights.broker.publicKeys` (or `--broker-key`) must verify the signature over
   `lw-weights-url-v1\n<sha256>\n<expires_at>\n<url>`. The sha256 is the one that the host asked
   for, so a reply for another blob fails.
2. `expires_at`, in Unix seconds, must be in the future.

```bash
lw gpu weights --config lw.toml fetch whisper --broker --broker-token-file /run/lw/broker-token
```

A reply that fails a check raises `weights.broker.signature`, `weights.broker.expired` or
`weights.broker.reply`, and the host downloads nothing from it. A 401 or 403 raises
`weights.broker.denied`. A 404, a 5xx, or a broker that does not answer goes on to the next URL
source, then the mirror. Give more than one public key to rotate the signing key.

> [!WARNING]
> A broker without `broker.weights.signingKey` sends unsigned replies, and the host refuses
> them. Set the signing key in the `gpu` section on the control side, and the
> matching public key in `weights.broker.publicKeys` on the host.

The broker signs a URL only for a blob that the store holds. `--urls` and `--from-source` go with
`--broker` as later sources:

```bash
lw gpu weights --config lw.toml fetch whisper --broker --broker-token-file /run/lw/broker-token --from-source
```

With no mirror, the host writes a blob that came from a later source back to the store through the
broker (`BrokerUploader`). The broker checks the size and the sha256 before the blob reaches the
store, and a blob that the broker signed is never sent back. A failed write-back sets
`FetchedFile.write_back_error`, and the blob stays verified in the cache. A blob above the upload
limit of the broker gives `weights.write_back.too_large` there. Set
`weights.broker.writeBack` to `false` to turn it off. [GPU Fleet](gpu-fleet.md) describes the
broker.

## Using Weights in Code {#using-weights-in-code}

`WeightsProvider` binds `Weights` and `WeightsLock`. `ensure` fetches what is missing, checks the
set, and returns the folder:

```python
from launchwright.kernel import make_container
from launchwright.storage import StorageProvider
from launchwright.weights import Weights, WeightsLock, WeightsProvider

container = make_container(
    [StorageProvider(), WeightsProvider()],
    {
        "storage": {"default": "s3", "drivers": {"s3": {"bucket": "podcasts-models", "region": "auto"}}},
        "weights": {"root": "/weights", "mirror": {"prefix": "weights", "presign": True}},
    },
)
weights = await container.get(Weights)
lock = await container.get(WeightsLock)

folder = weights.ensure(lock.get("whisper")).folder
model_path = folder / "model.bin"
```

Pass a `UrlSigner` as the second argument of `ensure` to fetch through signed URLs. `lock.get` raises
`weights.set.unknown` for a name that the lock does not have. Boot checks that the mirror driver
exists in the `storage` section and, with `mirror.presign`, that the driver can presign.

## Configuration {#configuration}

The settings come from `lw.toml`. The file holds a `weights` table and, for the mirror, a `storage`
table. This is the file of `podcasts`, with an S3 mirror and the broker of the GPU fleet:

```toml
[storage]
default = "s3"

[storage.drivers.s3]
bucket = "podcasts-models"
region = "auto"

[weights]
root = "/weights"
lock = "weights.lock"

[weights.mirror]
prefix = "weights"
presign = true

[weights.broker]
url = "https://broker.podcasts.example.com"
publicKeys = ["<base64 public key>"]
```

Replace the placeholder `<base64 public key>` with the public key of the broker signer. A key that
is not 32 bytes of base64 is refused. For a test, a `local` storage driver replaces the S3 driver.

| Key | Default | Meaning |
|---|---|---|
| `root` | `.lw/weights` | The cache root. |
| `lock` | `weights.lock` | The lock file. |
| `rehash` | `true` | Hash each cached blob again before `ensure` gives it. |
| `timeoutSeconds` | `600` | The timeout of one HTTP request. |
| `refreshes` | `2` | New URLs for each source after a 403, a 410 or a broken transfer. 0 to 10. |
| `mirror.driver` | storage default | The storage driver of the mirror. |
| `mirror.prefix` | `weights` | The key prefix of the blobs. |
| `mirror.writeBack` | `true` | Write a blob that came from a URL back to the mirror. |
| `mirror.presign` | `false` | Read the mirror through a streamed presigned GET. |
| `mirror.presignSeconds` | `3600` | The life of that URL. 60 to 604800. |
| `broker.url` | required | The broker URL, `http://` or `https://`. |
| `broker.publicKeys` | required | The base64 Ed25519 public keys of the signer. Each key is 32 bytes. |
| `broker.writeBack` | `true` | With `fetch --broker` and no mirror, write a blob fetched from a URL back through the broker. |

A bad key fails boot with `BootError` that names it, for example `weights.mirror.driver` for a
driver that the `storage` section does not have.

## Testing {#testing}

A mirror on the `local` storage driver tests the fetch path without a network call. The tests
below lock a folder of two files, copy the blobs into a local mirror, and fetch them. The second
test corrupts one blob and checks that no source gives the locked bytes:

```python
from pathlib import Path

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.storage import StorageManager
from launchwright.weights import WeightsSettings, build_weights, lock_folder


def mirrored(root: Path):
    folder = root / "whisper"
    folder.mkdir()
    (folder / "config.json").write_text('{"layers": 2}\n')
    (folder / "model.bin").write_bytes(b"weights" * 100)
    weight_set = lock_folder(folder, name="whisper", source="hf:example/whisper@abc123")
    blobs = root / "store" / "weights" / "sha256"
    blobs.mkdir(parents=True)
    for file in weight_set.files:
        (blobs / file.sha256).write_bytes((folder / file.path).read_bytes())
    storage = StorageManager({"default": "local", "drivers": {"local": {"root": str(root / "store")}}})
    settings = WeightsSettings.model_validate({"root": str(root / "cache"), "mirror": {"prefix": "weights"}})
    return weight_set, build_weights(settings, storage)


def test_ensure_fetches_every_file_from_the_mirror(tmp_path: Path) -> None:
    weight_set, weights = mirrored(tmp_path)

    ensured = weights.ensure(weight_set)

    assert (ensured.folder / "model.bin").read_bytes() == b"weights" * 100
    weights.close()


def test_a_corrupt_mirror_blob_is_never_opened(tmp_path: Path) -> None:
    weight_set, weights = mirrored(tmp_path)
    model = next(file for file in weight_set.files if file.path == "model.bin")
    (tmp_path / "store" / "weights" / "sha256" / model.sha256).write_bytes(b"not the weights")

    with pytest.raises(LaunchwrightError) as failed:
        weights.ensure(weight_set)

    assert failed.value.code == "weights.digest.mismatch"
    weights.close()
```

The module tests answer every URL with `respx`. The broker tests make an Ed25519 key pair for each
test, and a fixed test vector checks the signed message against the signer of the GPU broker.

## Reference {#reference}

- [Module weights](../reference/modules/weights.md): the config keys and the commands.
- [GPU Fleet](gpu-fleet.md): the broker that signs the weight URLs.
- [GPU Images](gpu-images.md): the image guard that keeps weights out of an image.
- [File Storage](../digging-deeper/file-storage.md): the storage drivers that hold the mirror.
