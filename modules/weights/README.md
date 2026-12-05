# weights

Role: `py` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `weights` module pins model weights in `weights.lock` and keeps them in a verified cache. Each
file of a set has a size and a sha256. A host fetches a file from a presigned URL first and from a
storage mirror second. A GPU host with no storage key gets each URL from the gpu broker, and
trusts it only when the signature of the broker signer checks. A file whose bytes differ from the lock is deleted, so no loader opens it.

| Side | Package | Import |
|---|---|---|
| Python | `launchwright-weights` | `from launchwright.weights import Weights, WeightsProvider` |

There is no TS side.

## What it gives

| Name | What it does |
|---|---|
| `parse_lock`, `load_lock`, `dump_lock`, `write_lock` | Read and write `weights.lock`. A bad lock raises `weights.lock.invalid` with every problem. |
| `strip_meta(lock)`, `with_meta(lock, source)` | The lock with no `meta`, and the lock with the `meta` of `source`. `with_meta` raises `weights.lock.meta_mismatch` when `source` holds a set that the lock lacks, or a set with another digest. |
| `lock_folder(folder, name=, source=)` | Hashes every file under a folder into one `WeightSet`. |
| `WeightCache` | The digest-addressed cache: `check`, `land`, `materialize`, a flock per blob. |
| `Weights` | `fetch_file`, `ensure` (every file of a set, then the set folder) and `verify`. |
| `Mirror` | The copy of each blob in a storage driver, at `<prefix>/sha256/<hex>`. |
| `BrokerSigner` | A `UrlSigner` that asks the gpu broker for each URL and checks its Ed25519 signature. |
| `BrokerUploader`, `WriteBack` | A write-back that puts a verified blob into the store through the gpu broker: upload, one PUT or one PUT per part, commit. |
| `verify_weight_url`, `weight_url_message` | The check of one broker reply, and the signed message. |
| `Sources`, `source_url` | The URL sources of a fetch in order, and the URL of a file at its lock source. |
| `token_source(token)`, `TokenSource` | The lock source of a gated `hf:` set: a token `HEAD` gives the signed CDN URL. `auth` adds the token to a file that `huggingface.co` serves itself. |
| `verify`, `fetch`, `lock`, `broker_signer`, `url_sources`, `source_token` | The commands as functions. |
| `lw-weights` | The console script: `verify`, `fetch` and `lock`. `lw gpu weights` calls it later. |

## The lock

```toml
version = 1

[[set]]
name = "whisper"
source = "hf:Systran/faster-whisper-large-v3@edaa852ec7e145841d8ffdb056a99866b5f0a478"
meta = { role = "transcribe", services = ["gpu.stt"] }
files = [
  { path = "config.json", size = 2394, sha256 = "<64 hex digits>" },
  { path = "model.bin", size = 3087284237, sha256 = "<64 hex digits>" },
]
```

A set name uses lowercase letters, digits, `.`, `_` and `-`. A path is relative POSIX and has no
`..` segment. The cache does not read `source`. A person or a broker reads it to find the bytes.
The digest of a set is the sha256 of its name, its source and one `<size> <sha256> <path>` line
per file. A changed file changes the digest of its own set only.

`meta` is optional project data of the set, in `WeightSet.meta`. Each value is a string, an
integer, a boolean or an array of those (a tuple in Python). Any other value raises
`weights.lock.invalid` with the set and the key. The digest leaves `meta` out. `dump_lock` writes
it with sorted keys, and `lw-weights lock` keeps the `meta` of a set that it replaces. A package
older than 0.9.0 refuses a lock with `meta`.

## The cache

```
<root>/blobs/sha256/<hex>            a blob whose bytes matched <hex>
<root>/blobs/sha256/<hex>.verified   the marker, written only after the sha256 matched
<root>/blobs/sha256/<hex>.partial    a download in flight; the next fetch resumes it
<root>/blobs/sha256/<hex>.lock       the flock of one fetch of the blob
<root>/sets/<name>/<digest>/         the files of a set as relative symlinks to the blobs
```

A download goes to `<hex>.partial`. The module hashes the bytes as they arrive and stops a source
that sends more bytes than the lock allows. When the size and the sha256 match, the partial file
is renamed to the blob, and the marker follows. Bytes that differ are deleted, and the fetch
raises `LaunchwrightError('weights.digest.mismatch')` when no other source gives the locked bytes.

Two fetches of one blob, in threads or in processes, wait on its `fcntl.flock`. The second fetch
finds the verified blob and downloads nothing.

With `rehash = true` (the default), `ensure` hashes each cached blob again. A blob that differs
is deleted and fetched again. With `rehash = false`, the marker and the size are enough. The
`verify` command always hashes.

## The sources

1. A presigned URL from the signer, a `UrlSigner` (a broker signs it). httpx streams the file. A
   `.partial` file resumes with `Range: bytes=<size>-`. A 403, a 410 or a broken transfer asks the
   signer for a new URL, at most `refreshes` times.
2. The mirror, through `StorageManager`. The storage stream of the blob (`open_stream`) goes to
   the partial file chunk by chunk, or with `mirror.presign` a presigned GET streams it like
   step 1. A source that sends more bytes than the lock allows is stopped at that chunk.

After a verified fetch from a URL, the blob is written back to the mirror when the mirror does
not hold it. A failed write-back is logged and set in `FetchedFile.write_back_error`. The blob
stays verified in the cache. No URL goes to a log line or an error.

A mirror driver with the storage capability `stream` (`local`, `s3`) never holds a whole blob in
memory. A driver without it (`fake`) gives its bytes as one chunk.

### A gated Hugging Face set

`lw-weights fetch --from-source --source-token-env HF_TOKEN [SET ...]` reads a token from the
variable and replaces `source_url` with `token_source(token)`:

| Set source | URL |
|---|---|
| `hf:<repo>@<rev>` | A `HEAD` of the resolve URL with `Authorization: Bearer <token>` and no redirect. A redirect to another host (the signed CDN URL of an LFS file) is the URL, fetched with no token. A redirect on `huggingface.co` is followed with the token. A 200 keeps the resolve URL, and the download client sends the token to that URL only. |
| `https://...` | The plain source URL. The token is never sent. |

A 401 or a 403 raises `weights.source.denied` (exit code 1) with the set, the path and the status.
A 404, a 5xx or a transport error gives no URL, so the fetch fails with `weights.fetch.failed`.
An unset or empty variable, or the flag without `--from-source`, raises `weights.source.token`
(exit code 2). No line and no error holds the token or a signed URL. With a mirror in the config,
each verified blob goes to the store, so an operator mirrors a gated set once before a pool rents.

## Broker-signed fetch

An untrusted host holds a broker token and no storage key. `lw-weights fetch --broker` sends
`POST <broker>/v1/weights/url` with `{ sha256 }` and the bearer token for each file. The broker
answers `{ url, expires_in, sha256, expires_at, signature }`. The host checks the reply before it
opens the URL:

1. A key of `weights.broker.publicKeys` (or `--broker-key`) verifies the Ed25519 signature over
   `lw-weights-url-v1\n<sha256>\n<expires_at>\n<url>`. The sha256 is the one the host asked
   for, so a reply for another blob fails.
2. `expires_at` (Unix seconds) is in the future.

A reply that fails a check raises `weights.broker.signature`, `weights.broker.expired` or
`weights.broker.reply`, and the host downloads nothing from it. A 401 or 403 raises
`weights.broker.denied`. A 404 (the broker does not hold the blob), a 5xx and a broker that does
not answer go on to the next URL source, then the mirror. More than one public key allows a key rotation. The gpu module
signs with `broker.weights.signingKey`.

### URL sources and write-back through the broker

The broker signs a URL only for a blob that the store holds. `fetch` asks its URL sources in this
order: the broker, the map of `--urls`, then the lock source with `--from-source` (`Sources`).
`source_url` gives the URL of a file at its lock source:

| Lock source | URL of `<path>` |
|---|---|
| `hf:<org>/<repo>@<revision>` | `https://huggingface.co/<org>/<repo>/resolve/<revision>/<path>` |
| `https://<base>` | `<base>/<path>` |

A gated Hugging Face repository needs a token: `--source-token-env` (see A gated Hugging Face set).

With no mirror, `fetch --broker` writes a blob that came from a later source back to the store
with `BrokerUploader`. A blob that the broker signed is never sent back. It sends `POST /v1/weights/upload` with `{ sha256, size }`, puts the file to the
URL it gets (with its headers) or each part to its part URL, and sends `POST /v1/weights/commit`.
When a part fails, it sends `POST /v1/weights/abort` with `{ sha256, upload_id }`, so the parts
leave the store. The broker checks the size and the sha256 before the blob reaches the store. A 409 on upload means
that the store holds the blob, and the fetch goes on. A 413 on upload means that the blob is
above the upload limit of the broker (`gpu.broker.weights.uploadMaxBytes`), and the uploader
raises `weights.write_back.too_large`. A failed write-back sets
`FetchedFile.write_back_error` (`weights.write_back.refused`, `.too_large`, `.put`,
`.unreachable` or `weights.broker.denied`), and the blob stays verified in the cache. Config
`weights.broker.writeBack = false` turns it off. `Weights.ensure(set, signer, write_back)` takes
any `WriteBack`.

## Config keys

Config section `weights`. `WeightsProvider` needs `StorageProvider`.

| Key | Default | Meaning |
|---|---|---|
| `root` | `.lw/weights` | The cache root. |
| `lock` | `weights.lock` | The lock file. |
| `rehash` | `true` | Hash each cached blob again before `ensure` gives it. |
| `timeoutSeconds` | `600` | The httpx timeout of one request. |
| `refreshes` | `2` | New URLs per source after a 403, a 410 or a broken transfer. 0 to 10. |
| `mirror` | none | The mirror table. No mirror when it is absent. |
| `mirror.driver` | storage default | The storage driver of the mirror. |
| `mirror.prefix` | `weights` | The key prefix. Blobs are at `<prefix>/sha256/<hex>`. |
| `mirror.writeBack` | `true` | Write a blob fetched from a URL back to the mirror. |
| `broker.writeBack` | `true` | With `fetch --broker` and no mirror, write a blob fetched from a URL back through the broker. |
| `mirror.presign` | `false` | Read the mirror through a streamed presigned GET. The driver must presign. |
| `mirror.presignSeconds` | `3600` | The life of that URL. 60 to 604800. |
| `broker` | none | The broker table of `fetch --broker`. |
| `broker.url` | required | The broker URL, `http://` or `https://`. |
| `broker.publicKeys` | required | The base64 Ed25519 public keys of the broker signer. A key that is not 32 bytes fails boot. |

A bad key fails boot with `BootError`. The error names the key, for example
`weights.mirror.driver` for a driver that the `storage` section does not have.

## Example

```python
from launchwright.kernel import make_container
from launchwright.storage import StorageProvider
from launchwright.weights import Weights, WeightsLock, WeightsProvider

container = make_container(
    [StorageProvider(), WeightsProvider()],
    {
        "storage": {"default": "s3", "drivers": {"s3": {"bucket": "models", "region": "auto"}}},
        "weights": {"root": "/weights", "mirror": {"prefix": "weights", "presign": True}},
    },
)
weights = await container.get(Weights)
lock = await container.get(WeightsLock)


def broker_url(weight_set, file):
    return broker.sign_weight(weight_set.name, file.sha256)  # the project's broker client


folder = weights.ensure(lock.get("whisper"), broker_url).folder
model = load_model(folder / "model.bin")
```

The CLI:

```bash
lw-weights --lock weights.lock lock ./models/whisper --name whisper --source "hf:Systran/faster-whisper-large-v3@<commit>"
lw-weights --config lw.toml fetch whisper --urls urls.json   # urls.json: {"<sha256>": "<url>"}
lw-weights --config lw.toml fetch whisper --broker --broker-token-file /run/lw/broker-token
lw-weights --config lw.toml fetch whisper --broker --broker-token-file /run/lw/broker-token --from-source
lw-weights --config lw.toml fetch flux-dev --from-source --source-token-env HF_TOKEN
lw-weights --config lw.toml verify
```

`verify` exits 1 when a file is missing or differs, and deletes each file that differs. `fetch`
exits 1 when no source gives a file or a broker reply fails its check, and 2 for bad input.
`--broker URL` and `--broker-key KEY` (repeatable) replace the config values. `--urls` and
`--from-source` go with `--broker` as later sources.

## Tests

```bash
pnpm lw-test weights
```

`respx` answers every URL. The token source tests replay `fixtures/http/huggingface/*.json`, which
follow the Hugging Face resolve endpoint and hold a fake token only. The mirror tests use the storage `fake` and `local` drivers. The broker
tests make an Ed25519 key pair per test, and respx plays the broker. A fixed test vector checks
the message format against the signer of the gpu broker.

## Links

- Reference: [weights](../../docs/site/reference/modules/weights.md).
- Guide: [Model Weights](../../docs/site/ai/model-weights.md).
