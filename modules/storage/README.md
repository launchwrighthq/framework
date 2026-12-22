# storage

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `storage` module keeps objects in a local folder, in S3 or an S3-compatible store, or in Bunny
Storage. It makes object keys from the templates of `contracts/storage-keys.schema.json` and gives
presigned URLs inside the rules of each template. Spec sections 2.6 and 2.11.2 describe it.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/storage` | `import { STORAGE, storageProvider } from '@launchwrighthq/storage'` |
| TS, the S3 driver class | `@launchwrighthq/storage/s3` | `import { S3StorageDriver, s3ClientFor } from '@launchwrighthq/storage/s3'` |
| Python | `launchwright-storage` | `from launchwright.storage import StorageManager, StorageProvider` |

## What it gives

| TS | Python | What it does |
|---|---|---|
| `STORAGE`, `StorageManager` | `StorageManager` | `driver(name?)` gives a driver. `key()` and `presign()` use a named template. |
| `storageKey(template, vars, { generation })` | `storage_key(template, vars, generation=)` | Makes a key. A template takes any `{name}` placeholder, such as `{day}`. A variable that the template does not use throws. |
| `tenantStorage(storage, tenant)` | none | The view for one tenant (see [Keys per tenant](#keys-per-tenant)). |
| `withGeneration(key, n)` | `with_generation(key, n)` | Adds `.g<n>` before the last extension: `poster.jpg` gives `poster.g3.jpg`. |
| `checkPresign(template, request)` | `check_presign(template, request)` | Checks a presign request against the rules. Returns the life of the URL. |
| `verifyLocalSignature(url, key, { secret })` | `verify_local_signature(url, key, secret=)` | Checks a URL of the `local` driver. Returns the grant or null. |
| `storageContract` (`./testing`) | `STORAGE_CONTRACT` (`.testing`) | The contract suite. A project driver runs it too. |
| `storageConditionalPutContract` (`./testing`) | none | The suite of `put` with `ifAbsent`. A driver with `conditionalPut` passes it, and a driver without it must refuse the option. |

## Drivers

| Driver | TS | Python | Capabilities |
|---|---|---|---|
| `local` | yes | yes | `copyServerSide`, `stream`, TS `conditionalPut`; `presign` with `baseUrl` and `signingKey` |
| `s3` | yes | yes | `presign`, `multipart`, `copyServerSide`, `stream`; TS also `conditionalPut`, Python also `checksum` |
| `bunny` | yes | yes | none: `copy` reads the object and writes it again through the process, and a put with `ifAbsent` throws `storage.capability.missing` |
| `fake` | yes | yes | `presign`, `multipart`, `copyServerSide`; TS also `conditionalPut`, Python also `checksum` |

A driver has `put`, `get`, `head`, `delete`, `deletePrefix`, `copy`, `list` and `presign`. `get`
and `head` give null for a missing key. `delete` ignores a missing key. `deletePrefix('')` throws,
because it selects every object. Every key must follow the `key` rule of the contract, so a key
such as `../x`, `t1/.` or `t1/p.g0.jpg` throws `storage.key.invalid`.

## Conditional put

TS `put(key, body, { ifAbsent: true })` writes only when no object has the key, in one step that
two writers cannot both pass. When an object has the key, it throws `storage.exists`. It needs the
capability `conditionalPut`, and a driver without it throws `storage.capability.missing`. The
`deploy` module takes the lock of its `s3` run store this way.

| Driver | How |
|---|---|
| `s3` | One `PutObject` with `If-None-Match: *`. HTTP 412 `PreconditionFailed` and HTTP 409 `ConditionalRequestConflict` (another conditional write of the key is in flight) become `storage.exists`. A stream body is read to bytes first, with no multipart upload. Without `ifAbsent`, a 412 stays `storage.s3.request`. |
| `local` | Writes a temp file, then `link()` creates the file of the key only when it is absent. |
| `fake` | Checks its map. |
| `bunny` | No capability. |

AWS S3 honors `If-None-Match` on a put. A store that ignores it writes the object a second time,
so check the store before you rely on the option. The Python drivers have no `ifAbsent`.

## The `local` driver

`put` and `copy` write a temp file under `.lw-tmp` and rename it, so a reader never sees half of an
object or of its metadata file. `head` and `list` give an `etag` of the modification time and the size of the file, in hex.
TS and Python give the same value for one file. `deletePrefix` also removes the folders that it
emptied, up to the root.

## Keys and templates

A key segment holds letters, digits, `.`, `_`, `-` and `=`, and may start with one dot. So
`t1/dt=2026-11-20/a.parquet` and `t1/.thumbs/a.jpg` are valid, and a segment `.` or `..` is not.
A generation suffix of 0 or with a leading zero (`.g0`, `.g01`) stays refused. The `local` driver
keeps its own folders `.lw-meta` and `.lw-tmp` under the root, so a key that starts with one of
them throws `storage.key.invalid` there, and `list` never gives their files.

A template segment is literal text or a placeholder `{name}`, where `name` starts with a lower-case
letter (`{tenant}`, `{userId}`, `{day}`). A literal segment holds letters of either case, digits,
`.`, `_`, `-` and `=`, and may start with one dot, so `{tenant}/Exports/{id}.csv` is valid. Each
placeholder needs a value, and each value follows the segment rule of a key.

A private template starts with `{tenant}`, so a key never crosses a tenant. A template with
`scope: "global"` holds keys of no tenant, such as shared assets, and needs no `{tenant}`. The
default scope is `"tenant"`. A private template without `{tenant}` and without `scope: "global"`
fails `app.boot()`.

## Keys per tenant

TS `tenantStorage(storage, tenant)` gives a view of the manager for the current tenant. `tenant` is a
function that gives the id at each call and throws without one. Pass `requireTenant` of the `db`
module: `storage` does not depend on `db`.

```ts
import { requireTenant } from '@launchwrighthq/db';
import { STORAGE, tenantStorage } from '@launchwrighthq/storage';

const files = tenantStorage(app.get(STORAGE), requireTenant);
await files.driver().put('avatars/7.png', bytes); // object <tenant>/avatars/7.png
const key = files.key('media.poster', { module: 'media', id: 42 }, { generation: 3 });
await files.driver().put(key, jpegBytes); // object <tenant>/media/42/poster.g3.jpg
```

- Every key of the view has no tenant part, also in `list`, `head`, `key()` and `presign()`.
  `fullKey(key)` gives the key of the object in the plain store, for example for a public URL.
- `key()` and `presign()` fill `{tenant}`. A template that does not start with `{tenant}/` throws
  `storage.tenant.template`. Use the plain manager for it.
- A full key from the plain manager is not a key of the view: the view adds the tenant again.
- `deletePrefix('')` throws in the view too. Python has no view.

## Copy

TS `copy(from, to, { metadata?, contentType?, checksum? })` and Python
`copy(source, target, *, metadata=None, checksum=True, content_type=None)` take the same three
options on every driver.

| Option | Default | Effect |
|---|---|---|
| `metadata` | none | Replaces the user metadata of the target. Without it, the target keeps the metadata of the source. The cache control comes from the source in both cases. `bunny` keeps no metadata and throws `storage.option.unsupported`. |
| `contentType` (`content_type`) | none | Sets the content type of the target, for example after a conversion. Without it, the target keeps the content type of the source. The source does not change. |
| `checksum` | `true` | `s3` asks the store for a SHA-256 of the target (`ChecksumAlgorithm` `SHA256`). `false` sends no checksum request, for a store that refuses one. The other drivers ignore it. |

The capability `stream` gives an optional streaming read: TS `getStream(key)` and Python
`get_stream(key, chunk_size=)`. It gives null (None) for a missing key, and never holds the whole
object in memory. In TS, `getStream` returns the same `Readable` as `get`, which already streams on
`local` and `s3`. In Python, `get` returns `bytes`, so `get_stream` is the only way to read a
large object: it returns an `ObjectStream` of chunks that reads from the file or the S3 connection
as the caller iterates, in chunks of `streamChunkBytes` (default 1 MiB) when the caller gives no
`chunk_size`. Iterating to the end, `close()` or a `with` block frees the file or the
connection. `open_stream(driver, key)` uses `get_stream` when the driver has `stream`, else it
gives the bytes of `get` as one chunk.

In Python, the capability `multipart` also gives the calls of `MultipartStorageDriver`, for a
client that uploads parts through presigned URLs:

| Call | What it does |
|---|---|
| `create_multipart(key, content_type=, metadata=)` | Starts an upload and returns its upload id. |
| `presign_part(key, upload_id, number, expires_in=)` | A PUT URL for one part (1 to 10000). |
| `upload_part(key, upload_id, number, body)` | Sends one part from this process. |
| `complete_multipart(key, upload_id)` | Joins the parts that the store lists, in part order. No part raises `storage.multipart.empty`. |
| `abort_multipart(key, upload_id)` | Drops the upload. An unknown upload id is not an error. |

The object exists only after `complete_multipart`. An unknown upload id raises
`storage.multipart.unknown`, and a part number outside 1 to 10000 raises `storage.multipart.part`.

Every part except the last must hold at least `MIN_PART_SIZE` bytes (5 MiB, in TS and Python).
AWS S3 and MinIO refuse a smaller part at CompleteMultipartUpload with HTTP 400 `EntityTooSmall`,
and the `s3` driver raises `storage.s3.request`. The upload stays open: send a larger part with
the same number and complete again, or abort it. The `fake` driver does not check the part size.

The Python capability `checksum` gives `ChecksumStorageDriver`.
`presign_checked(key, sha256=, expires_in=, content_type=)` gives a `CheckedPut`: a PUT URL signed
to the SHA-256 of the body, and the `x-amz-checksum-sha256` header that the client sends. S3 and
R2 refuse other bytes. `checksum(key)` gives the full-object SHA-256 that the store computed, or
None when the store keeps none. A multipart object reports a `COMPOSITE` checksum, which also
gives None: the `ChecksumType` header names it, or a store without that header ends the value with
the part count, `-<n>`.
`object_sha256(driver, key)` gives the SHA-256 of the stored bytes on any driver. It reads the
store checksum when there is one and hashes a stream of the body otherwise. It never trusts the
metadata of the writer. A presigned URL is a credential for its lifetime: never log it.

The `s3` driver serves AWS S3, Cloudflare R2, Garage, Hetzner and Contabo. The `endpoint` key
selects the store. The TS and the Python `s3` drivers give the same presigned URL for the same
config, key, time and credentials. They sign only `host`, plus `content-type` for a PUT with a
content type. `fixtures/presign/cases.json` holds the URLs that both sides must give.

The `s3` driver `copy` reads the size of the source with HeadObject first. A source of 5 GiB or
less goes through one CopyObject with `ChecksumAlgorithm` `SHA256` (unless `checksum` is false), so
the store computes a SHA-256 of the target and `object_sha256` reads it without the body. With
`metadata` or `contentType`, the CopyObject has `MetadataDirective` `REPLACE`. The option that is
not given and the cache control come from the HeadObject. A larger source goes
through a multipart upload of UploadPartCopy ranges of 512 MiB (larger when 10000 parts do not
hold it), with the given `metadata` or the metadata of the source. Each part copy carries the source ETag, so a source that changes during the copy fails
it. A failed part copy aborts the upload. The target keeps the cache control of the source, and
the content type and the metadata of the source unless `contentType` or `metadata` replaces them. With `checksum` (the default), the
CreateMultipartUpload has `ChecksumAlgorithm` `SHA256`, the store computes a SHA-256 of each part,
and CompleteMultipartUpload names each part SHA-256. S3 keeps a full-object checksum of a multipart
object only for the CRC algorithms, so the target has a `COMPOSITE` SHA-256: `checksum` gives None
and `object_sha256` hashes its body.

The `local` driver signs a URL with HMAC-SHA256 over the method, the key, the expiry and the
content type. The submodule `http` serves the folder and calls `verifyLocalSignature` before it
reads or writes an object.

## The `/_lw/storage` routes

The submodule `http` (`@launchwrighthq/storage/http`, it needs the `http` module) holds `GET` and
`PUT /_lw/storage/*` (ids `storage.get` and `storage.put`). When the `http` provider is bound and
the `local` driver has a `signingKey`, the storage provider adds them to `HTTP_MODULE_ROUTES` at
boot, so `buildHonoApp` mounts them with no project route table. Each request must pass
`verifyLocalSignature` for its method, or it gets 403. A PUT must send the signed content type.
The routes have no CSRF check, because the signature is the check. Set the `baseUrl` of the driver
to `<origin>/_lw/storage`. `storage.http.prefix` moves the routes.

## Config keys

Config section `storage`. The Python settings use the same keys.

| Key | Default | Meaning |
|---|---|---|
| `default` | `local` | The driver that `driver()` gives without a name. |
| `drivers.<name>` | none | The config of each driver. Boot builds each one. |
| `templates.<name>` | none | A key template of the contract: `template`, `generation`, `visibility`, `scope`, `presign`. |
| `templates.<name>.scope` | `tenant` | `global`: the keys belong to no tenant, so a private template needs no `{tenant}`. |
| `drivers.local.root` | `.lw/storage` | The folder of the objects. |
| `drivers.local.baseUrl` | none | The URL where the submodule `http` serves the folder. Needs `signingKey`. |
| `drivers.local.signingKey` | none | The HMAC key of presigned URLs, 32 characters or more. Secret. |
| `drivers.s3.bucket` | required | The bucket. |
| `drivers.s3.region` | `us-east-1` | The region. `auto` for R2. |
| `drivers.s3.endpoint` | none | The store URL. Omit it for AWS S3. |
| `drivers.s3.forcePathStyle` | `false` | `true` gives `<endpoint>/<bucket>/<key>`. |
| `drivers.s3.credentials` | `chain` | `chain`: without keys, the driver uses the AWS credential chain. `static`: the driver needs both keys, and an empty one fails `app.boot()` with `storage.s3.credentials`. |
| `drivers.s3.accessKeyId`, `.secretAccessKey`, `.sessionToken` | none | Give the first two together. Omit them, or leave both empty, to use the AWS credential chain. Secret. |
| `drivers.s3.partSize` | 8 MiB | The part size of a multipart upload of a stream. |
| `drivers.s3.timeoutMs` | 30000 | The connect timeout, and the longest silence of a request socket. Python: the boto3 connect and read timeout. |
| `drivers.local.streamChunkBytes`, `drivers.s3.streamChunkBytes` | 1048576 | Python only: the chunk size of `get_stream` when the caller gives no `chunk_size`. |
| `drivers.bunny.zone` | required | The storage zone. |
| `drivers.bunny.accessKey` | required | The storage zone password. Secret. |
| `drivers.bunny.region` | `de` | `de` uses `storage.bunnycdn.com`. Other regions use `<region>.storage.bunnycdn.com`. |
| `drivers.bunny.endpoint` | none | Replaces the region host. |
| `drivers.bunny.timeoutMs` | 30000 | TS: the wait for the response headers. Python: the `httpx` timeout of one request. |
| `http.bodyLimit`, `http.timeoutMs` | `5gb`, `3600000` | The limits of the `/_lw/storage` routes. |
| `http.prefix`, `http.disable`, `http.replace` | none | Moves, turns off or replaces the `/_lw/storage` routes by id. |

A missing or bad key fails `app.boot()` with `BootError`. The error names the key, for example
`storage.drivers.s3.bucket`.

Use `credentials: "static"` where a store must never get ambient AWS credentials, such as a test
or dev MinIO. `lw test` gives `LW_TEST_S3_CREDENTIALS=static` with `LW_TEST_S3_URL`, and `lw dev`
gives `LW_SERVICE_MINIO_CREDENTIALS=static` with `LW_SERVICE_MINIO_URL`. Map that value to
`drivers.<name>.credentials` with the keys of the URL. A config that loses the keys then fails at
boot, and never falls back to the credentials of the host.

## Example

```ts
import { createApp } from '@launchwrighthq/kernel';
import { STORAGE, storageProvider } from '@launchwrighthq/storage';

const app = createApp({
  providers: [storageProvider],
  config: {
    storage: {
      default: 's3',
      drivers: { s3: { bucket: 'media', region: 'auto', endpoint: 'https://<account>.r2.cloudflarestorage.com', forcePathStyle: true } },
      templates: {
        'media.poster': { template: '{tenant}/{module}/{id}/poster.jpg', generation: true, visibility: 'public' },
        'media.upload': {
          template: '{tenant}/{module}/{id}/source.mp4',
          visibility: 'private',
          presign: { put: { maxTtlSeconds: 900, maxBytes: 5368709120, contentTypes: ['video/mp4'] } },
        },
      },
    },
  },
});
await app.boot();

const storage = app.get(STORAGE);
const key = storage.key('media.poster', { tenant: 't1', module: 'media', id: 42 }, { generation: 3 });
await storage.driver().put(key, jpegBytes, { contentType: 'image/jpeg' }); // t1/media/42/poster.g3.jpg

// A browser upload. The client sends the PUT to `url` with the `headers`.
const { url, headers } = await storage.presign('media.upload', { tenant: 't1', module: 'media', id: 42 }, {
  method: 'PUT',
  contentType: 'video/mp4',
  contentLength: 104857600,
});
```

## Tests

```bash
pnpm --filter @launchwrighthq/storage test
pnpm --filter @launchwrighthq/storage typecheck
pnpm lw-test storage
```

No test calls a live service. The TS `s3` tests use `aws-sdk-client-mock`. The Python `s3` tests
use `botocore.stub.Stubber` and `S3Emulator`, which answers in the same botocore event. The
`bunny` tests replace `fetch` (TS) or the `httpx` transport (Python) with an emulator that gives
the recorded responses of `fixtures/bunny/responses.json`. The Python suite
`STORAGE_UPLOAD_CONTRACT` checks the multipart calls and the checksums on every Python driver. Its
multipart case sends two parts of `MIN_PART_SIZE` and a last part of 3 bytes, so a real S3 store
accepts it. `S3Emulator` refuses a part under `MIN_PART_SIZE` before the last with
`EntityTooSmall`, as S3 does.

The TS suite `storageConditionalPutContract` (cases in `fixtures/contract/conditional-put.cases.json`)
runs on `fake`, `local`, `s3` and `bunny`. The s3 emulator of the TS tests honors `If-None-Match`
and answers 412 `PreconditionFailed`. `s3-conditional.test.mts` runs the real S3 client against
the answers of `fixtures/s3/conditional-put.json` (200, 412 and 409), which follow the documented AWS
answer format.

## Links

- Reference: [storage](../../docs/site/reference/modules/storage.md).
- Guide: [File Storage](../../docs/site/digging-deeper/file-storage.md).
