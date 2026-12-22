---
title: File Storage
sources:
  - modules/storage/README.md
  - modules/storage/module.toml
  - modules/storage/env.toml
  - modules/storage/ts/src/config.mts
  - modules/storage/ts/src/tokens.mts
  - modules/storage/ts/src/provider.mts
  - modules/storage/ts/src/services/manager.mts
  - modules/storage/ts/src/services/keys.mts
  - modules/storage/ts/src/services/tenant-storage.mts
  - modules/storage/ts/src/services/body.mts
  - modules/storage/ts/src/drivers/storage/contract.mts
  - modules/storage/ts/src/drivers/storage/local.mts
  - modules/storage/ts/src/drivers/storage/fake.mts
  - modules/storage/ts/src/drivers/storage/s3.mts
  - modules/storage/ts/src/http/index.mts
  - modules/storage/ts/src/http/routes.mts
  - modules/storage/ts/src/testing/index.mts
  - modules/storage/ts/src/testing/conditional-put-contract.mts
  - modules/storage/py/src/launchwright/storage/services/manager.py
  - modules/storage/py/src/launchwright/storage/services/keys.py
  - contracts/storage-keys.schema.json
synced:
  commit: 45cf97413
  hash: sha256:329d9415c5211278b637c79aed215437d96f7792f5aeec92159fdaf98fbfea7d
---

# File Storage

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
  - [Choosing a Driver](#choosing-a-driver)
  - [Timeouts and the AWS SDK](#timeouts-and-the-aws-sdk)
- [Key Templates](#key-templates)
  - [Generations](#generations)
  - [Keys per Tenant](#keys-per-tenant)
- [Storing and Reading Objects](#storing-and-reading-objects)
- [Presigned URLs](#presigned-urls)
  - [Rules of a Template](#rules-of-a-template)
  - [Signed URLs of the Local Driver](#signed-urls-of-the-local-driver)
- [Streams and Multipart Uploads](#streams-and-multipart-uploads)
- [File Storage in Python](#file-storage-in-python)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `storage` module keeps objects, such as images and audio files, in a local folder, in S3 or an
S3-compatible store, or in Bunny Storage. Your code names an object by a key. The module makes the
key from a template, so that a key never leaves the folder of its tenant, and it gives browsers a
presigned URL so that large files skip your server. This page stores the cover image and the audio
file of each episode in the `podcasts` project.

## Adding the Module {#adding-the-module}

```bash
lw add storage
```

`lw add` writes the entry `modules.storage` in `launchwright.config.ts` and merges the env keys of
the module into `env.toml`: `S3_BUCKET`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`,
`BUNNY_STORAGE_ZONE`, `BUNNY_STORAGE_ACCESS_KEY` and `AWS_REGION`. Each one is optional. Remove
the keys of a driver that you do not use.

## Configuration {#configuration}

The config section is `storage`. A new project stores files in the folder `.lw/storage`, which
needs no key. The `podcasts` production config uses Cloudflare R2, an S3-compatible store:

```ts
import { defineConfig } from '@launchwrighthq/kernel';
import { STORAGE_TEMPLATES } from './storage-templates.mts';

export default defineConfig({
  name: 'podcasts',
  modules: {
    storage: {
      default: 's3',
      drivers: {
        s3: {
          bucket: process.env['S3_BUCKET'],
          region: 'auto',
          endpoint: process.env['S3_ENDPOINT'],
          forcePathStyle: true,
          accessKeyId: process.env['S3_ACCESS_KEY_ID'],
          secretAccessKey: process.env['S3_SECRET_ACCESS_KEY'],
        },
      },
      templates: STORAGE_TEMPLATES,
    },
  },
});
```

Boot builds each configured driver. A missing or bad key fails the boot with `BootError` that
names it, for example `storage.drivers.s3.bucket`. A secret never goes into the config file:
read it from `process.env`, as [Configuration](../getting-started/configuration.md#reading-env-values)
explains.

### Choosing a Driver {#choosing-a-driver}

| Driver | Capabilities | Use |
|---|---|---|
| `local` | `copyServerSide`, `stream`, `conditionalPut`; `presign` with `baseUrl` and `signingKey` | Development and tests. Objects are files under `drivers.local.root`. |
| `s3` | `presign`, `multipart`, `copyServerSide`, `stream`, `conditionalPut` | AWS S3, Cloudflare R2, Garage, Hetzner and Contabo. `endpoint` picks the store. |
| `bunny` | none | Bunny Storage. `copy` reads the object and writes it again through your process. |
| `fake` | `presign`, `multipart`, `copyServerSide`, `conditionalPut` | Tests. Objects stay in memory. |

The client deploys of the `edge` module keep old chunks in the default driver of the deploy
environment, under the key prefix `edge.retention.prefix` (default `chunk-archive`). The implicit `local` default does not count,
so set `storage.default` or `drivers.<env>.storage`.
[Keeping Old Chunks](../operations/edge.md#keeping-old-chunks) explains the archive.

An `s3` driver without `accessKeyId` and `secretAccessKey`, or with both empty, uses the AWS
credential chain. Give the two keys together or not at all. `drivers.s3.partSize` sets the part
size of a multipart upload of a stream (8 MiB, at least 5 MiB).

`drivers.s3.credentials` is `chain` (the default) or `static`. With `static`, the driver needs both
keys, and an empty key fails the boot with `storage.s3.credentials`. Use `static` for a store that
must never get the AWS credentials of the host, such as a test or dev MinIO. `lw test` gives
`LW_TEST_S3_CREDENTIALS=static` with `LW_TEST_S3_URL`, and `lw dev` gives
`LW_SERVICE_MINIO_CREDENTIALS=static` with `LW_SERVICE_MINIO_URL`. Map the value to `credentials`
and the keys of the URL to the two keys:

```ts
const minio = new URL(process.env['LW_SERVICE_MINIO_URL'] ?? 'http://127.0.0.1:9000');

storage: {
  default: 's3',
  drivers: {
    s3: {
      bucket: 'podcasts-audio',
      endpoint: minio.origin,
      forcePathStyle: true,
      credentials: process.env['LW_SERVICE_MINIO_CREDENTIALS'] === 'static' ? 'static' : 'chain',
      accessKeyId: decodeURIComponent(minio.username),
      secretAccessKey: decodeURIComponent(minio.password),
    },
  },
},
```

A config that loses the keys then fails at boot, and never falls back to the credentials of the
host.

A driver entry with the key `driver` uses the factory of that driver, so two stores of one kind
boot under two names. The `podcasts` project keeps its media and its archive in two buckets:

```ts
storage: {
  default: 'media',
  drivers: {
    media: { driver: 's3', bucket: 'podcasts-media', region: 'auto' },
    archive: { driver: 's3', bucket: 'podcasts-archive', region: 'auto' },
  },
},
```

`storage.driver('archive')` then gives the second store. An unknown `driver` value fails the boot
with `kernel.driver.unknown`. Python reads the same entries.

### Timeouts and the AWS SDK {#timeouts-and-the-aws-sdk}

`drivers.<name>.timeoutMs` (default 30,000) bounds each request of the `s3` and `bunny` drivers. The
`s3` client fails a connect, or a socket that stays silent that long, and the call throws
`storage.s3.request`. The `bunny` driver throws `storage.bunny.request` when no response headers
come in that time. The body of a download then streams with no such limit. The Python drivers read
the same key: boto3 gets it as the connect and read timeout, and the `bunny` driver as the `httpx`
timeout.

The `s3` driver of the manager checks its config at boot and imports the AWS SDK on its first call.
A process that only uses `local`, `bunny` or `fake` never loads the SDK. Import the driver class
from the subpath when you build one by hand:

```ts
import { S3StorageDriver, s3ClientFor } from '@launchwrighthq/storage/s3';
```

## Key Templates {#key-templates}

A key template turns a few values into an object key. The config key `templates.<name>` holds the
templates. A name has dotted parts, such as `podcasts.cover`. A template is segments joined by
`/`. A segment is literal text or a placeholder `{name}`, where `name` starts with a lower-case
letter, such as `{tenant}`, `{id}` or `{day}`. A literal segment holds letters of either case,
digits, `.`, `_`, `-` and `=`, and may start with one dot. So `{tenant}/Exports/{id}.csv` is valid:

```ts
export const STORAGE_TEMPLATES = {
  'podcasts.cover': {
    template: '{tenant}/{module}/{id}/cover.jpg',
    generation: true,
    visibility: 'public',
  },
  'podcasts.audio': {
    template: '{tenant}/{module}/{id}/episode.mp3',
    visibility: 'private',
    presign: {
      get: { maxTtlSeconds: 3600 },
      put: { maxTtlSeconds: 900, maxBytes: 524_288_000, contentTypes: ['audio/mpeg'] },
    },
  },
} as const;
```

`visibility` is `public` or `private`. A CDN serves a public key without a signature, and a
reader needs a presigned URL for a private key. A private template must start with `{tenant}`, so
a key never crosses a tenant.

`scope` is `tenant` (the default) or `global`. A template with `scope: 'global'` holds keys of no
tenant, such as shared assets, and a private one needs no `{tenant}`. A private template without
`{tenant}` and without `scope: 'global'` fails the boot:

```ts
'podcasts.jingle': {
  template: 'shared/{module}/jingle.mp3',
  visibility: 'private',
  scope: 'global',
},
```

`storage.key(name, vars)` makes the key. A variable that the template does not use throws
`storage.key.unknown_variable`, and a placeholder without a value throws
`storage.key.missing_variable`. A value holds letters, digits, dot, underscore, dash and `=`, with
at most one leading dot:

```ts
import { STORAGE } from '@launchwrighthq/storage';

const storage = app.get(STORAGE);
const key = storage.key('podcasts.audio', { tenant: 't1', module: 'podcasts', id: 42 });
```

```text
t1/podcasts/42/episode.mp3
```

An unknown template name throws `storage.template.unknown`.

### Generations {#generations}

A generation puts a version number in the key, so that a CDN cache never serves an old image
under a new name. A template with `generation: true` needs `{ generation: n }`. A template without
it refuses the option. The number goes before the last extension:

```ts
const cover = storage.key('podcasts.cover', { tenant: 't1', module: 'podcasts', id: 42 }, { generation: 3 });
```

```text
t1/podcasts/42/cover.g3.jpg
```

`withGeneration(key, n)` does the same for a key you hold. A generation is an integer of 1 or
more.

### Keys per Tenant {#keys-per-tenant}

With the plain manager, your code gives the variable `tenant` of each key.
`tenantStorage(storage, tenant)` gives a view that fills it from the current tenant. `tenant` is a
function that returns the tenant id and throws without one. Pass `requireTenant` of the `db` module:

```ts
import { requireTenant } from '@launchwrighthq/db';
import { STORAGE, tenantStorage } from '@launchwrighthq/storage';

const files = tenantStorage(app.get(STORAGE), requireTenant);

const audio = files.key('podcasts.audio', { module: 'podcasts', id: 42 }); // podcasts/42/episode.mp3
await files.driver().put(audio, mp3Bytes); // the object <tenant id>/podcasts/42/episode.mp3
```

The keys of the view have no tenant part, also in `list`, `head` and `presign`. `files.fullKey(key)`
gives the key of the object in the plain store, for example for a public URL. Do not give a key of
the plain manager to the view, because the view adds the tenant again.

`key` and `presign` need a template that starts with `{tenant}/`. Another template throws
`storage.tenant.template`. Use the plain manager for it. Python has no view.

## Storing and Reading Objects {#storing-and-reading-objects}

`storage.driver()` gives the default driver, and `storage.driver('name')` gives a named one. Every
driver has the same calls:

| Call | What it does |
|---|---|
| `put(key, body, opts?)` | Stores a `Uint8Array`, a string (UTF-8) or a `Readable`. `opts` has `contentType`, `cacheControl`, `metadata` and `ifAbsent`. |
| `get(key)` | The body as a `Readable`, or `null` for a missing key. |
| `head(key)` | `{ key, size, contentType, etag, lastModified, metadata }`, or `null`. The `etag` of `local` comes from the modification time and the size of the file. |
| `delete(key)` | Deletes one object. A missing key is not an error. |
| `deletePrefix(prefix)` | Deletes every object with the prefix and returns the count. `local` also removes the folders that it emptied. An empty prefix throws `storage.prefix.empty`. |
| `copy(from, to, opts?)` | Copies one object. A missing source throws `storage.not_found`. `opts` has `metadata`, `contentType` and `checksum`. |
| `list(prefix)` | An async iterable of objects. The order is not fixed. |

The `s3` driver reads the size of the source first. A source of 5 GiB or less goes through one
`CopyObject` call with a SHA-256 checksum, which the store computes. A larger source goes through
a multipart copy of 512 MiB ranges. Each range carries the ETag of the source, so a source that
changes during the copy fails it. A failed range aborts the upload. The target keeps the cache
control of the source. It also keeps the content type and the metadata of the source, unless
`contentType` or `metadata` replaces them. With `checksum`, the store computes a
SHA-256 of each range. S3 keeps a whole-object checksum of a multipart object only for the CRC
algorithms, so the target of a multipart copy has a `COMPOSITE` SHA-256: one per part, not one of
the whole object.

```ts
import { readText } from '@launchwrighthq/storage';

const driver = storage.driver();
await driver.put(cover, jpegBytes, { contentType: 'image/jpeg', cacheControl: 'public, max-age=31536000' });

const info = await driver.head(cover);
const stream = await driver.get(key);
const text = await readText(await driver.get('t1/podcasts/42/notes.txt'));

for await (const object of driver.list('t1/podcasts/42/')) console.log(object.key, object.size);
await driver.deletePrefix('t1/podcasts/42/');
```

`readAll(stream)` reads a whole stream into a `Buffer`, and `readText` reads it as UTF-8. Every
key must follow the `key` rule of `contracts/storage-keys.schema.json`. A segment may start with
one dot and may hold `=`, so `t1/dt=2026-11-20/a.parquet` and `t1/.thumbs/a.jpg` are valid. A key
such as `../x`, `t1/.` or `t1/p.g0.jpg` throws `storage.key.invalid`. The `local` driver keeps its
own folders `.lw-meta` and `.lw-tmp` under the root, so a key that starts with one of them throws
`storage.key.invalid` there.

`put` with `ifAbsent: true` writes only when no object has the key, and throws `storage.exists`
when one has. Two writers cannot both pass, so the option can hold a lock, as the `s3` run store of
the `deploy` module does. It needs the capability `conditionalPut`. `s3` sends `If-None-Match: *`
and throws `storage.exists` on HTTP 412, and on HTTP 409 when another conditional write of the key
is in flight. `local` creates the file with `link()`, and `fake` checks its map. `bunny` lacks the capability
and throws `storage.capability.missing`. The Python drivers have no `ifAbsent`.

```ts
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { StorageDriver } from '@launchwrighthq/storage';

/** True when this worker took the lock of the nightly export, false when another worker holds it. */
async function takeExportLock(driver: StorageDriver, host: string): Promise<boolean> {
  try {
    await driver.put('t1/locks/nightly-export.json', JSON.stringify({ host }), { ifAbsent: true });
    return true;
  } catch (e) {
    if (e instanceof LaunchwrightError && e.code === 'storage.exists') return false;
    throw e;
  }
}
```

A store that ignores `If-None-Match` on a put writes the object a second time. AWS S3 honors it.
Check another S3-compatible store before you rely on the option.

`copy` takes three options, in TS and in Python:

| Option | Default | What it does |
|---|---|---|
| `metadata` | none | Replaces the user metadata of the target. Without it, the target keeps the metadata of the source. The cache control comes from the source. `bunny` keeps no metadata and throws `storage.option.unsupported`. |
| `contentType` (`content_type`) | none | Sets the content type of the target, for example after a conversion. Without it, the target keeps the content type of the source. The source does not change. |
| `checksum` | `true` | `s3` asks the store for a SHA-256 of the target, one per part for a multipart copy. `false` sends no checksum request, for a store that refuses one. The other drivers ignore it. |

```ts
await driver.copy(cover, 't1/podcasts/42/.archive/cover.jpg', { metadata: { archived: 'true' } });
await driver.copy(key, 't1/podcasts/42/episode.bin', { contentType: 'application/octet-stream' });
```

## Presigned URLs {#presigned-urls}

A presigned URL lets a browser upload or download one object without your credentials. The
browser sends the bytes to the store, so a 400 MB audio file never passes your server.
`storage.presign(name, vars, request)` checks the request against the rules of the template and
returns the URL:

```ts
const { url, headers, expiresIn } = await storage.presign(
  'podcasts.audio',
  { tenant: 't1', module: 'podcasts', id: 42 },
  { method: 'PUT', contentType: 'audio/mpeg', contentLength: 41_000_000 },
);
```

The browser sends a `PUT` to `url` with the `headers`. The result also holds `key` and `method`.
For a `GET`, the request needs only the method. The driver must have the `presign` capability.
Without it, the call throws `storage.capability.missing`.

> [!WARNING]
> A presigned URL is a credential for its lifetime. Never log it.

### Rules of a Template {#rules-of-a-template}

The `presign` rules of a template limit what a URL allows. A request outside the rules throws
`storage.presign.refused` with the reason:

| Rule | Meaning |
|---|---|
| `maxTtlSeconds` | The longest life of a URL. The default is 3600 for a `GET` and 900 for a `PUT`. The limit is 604800 (7 days). |
| `contentTypes` | A `PUT` rule. The request must name a content type from the list. `image/*` is a wildcard. |
| `maxBytes` | A `PUT` rule. The request must give `contentLength`, and it must not be larger. |

A request without `expiresIn` takes the longest life that the rule allows. A request with an
`expiresIn` above it is refused.

### Signed URLs of the Local Driver {#signed-urls-of-the-local-driver}

The `local` driver signs a URL with HMAC-SHA256 over the method, the key, the expiry and the
content type. It needs `drivers.local.baseUrl`, the URL where the submodule `http` serves the
folder, and `drivers.local.signingKey`, a secret of 32 characters or more:

```ts
storage: {
  default: 'local',
  drivers: { local: { root: '.lw/storage', baseUrl: 'http://127.0.0.1:3000/_lw/storage', signingKey: process.env['STORAGE_SIGNING_KEY'] } },
},
```

The submodule `http` (`@launchwrighthq/storage/http`) needs the `http` module. It holds the routes
`GET` and `PUT /_lw/storage/*`, with the ids `storage.get` and `storage.put`. When the `http`
provider is bound and the `local` driver has a `signingKey`, the storage provider adds the routes at
boot. `buildHonoApp` mounts them with no route table of the project. Set `baseUrl` to
`<origin>/_lw/storage`.

Each route calls `verifyLocalSignature(url, key, { secret })` before it reads or writes an object.
The function returns the grant, or `null` for a wrong key, a wrong method, an expired URL or a bad
signature. A request that fails the check gets 403. A `PUT` must send the signed content type. The
routes have no CSRF check, because the signature is the check.

The keys of `storage.http` set the routes:

| Key | Default | Meaning |
|---|---|---|
| `http.bodyLimit` | `5gb` | The largest body of a `PUT`, as a byte count or a size. |
| `http.timeoutMs` | 3600000 | The time limit of one request. |
| `http.prefix` | none | Moves the routes. |
| `http.disable` | `[]` | Route ids to turn off. |
| `http.replace` | `{}` | A handler per route id. |

`storageRoutes(app)` of `@launchwrighthq/storage/http` gives the route table, or `undefined` when no
`local` driver with a `signingKey` is configured. The keys `http.storage` and `http.routes` of the
`http` section fail the boot with "moved to storage.http".

## Streams and Multipart Uploads {#streams-and-multipart-uploads}

`get` returns a `Readable`, so a large object never sits in memory when you pipe it. A driver
with `stream` also has `getStream(key)`, which reads from the file or the connection as the
caller reads. The `s3` driver with `multipart` sends a `Readable` of any size to the store in
parts. Pass the stream to `put`:

```ts
import { createReadStream } from 'node:fs';

await driver.put(key, createReadStream('/tmp/episode.mp3'), { contentType: 'audio/mpeg' });
```

## File Storage in Python {#file-storage-in-python}

`launchwright-storage` has the same four drivers and the same key templates. Python makes the
same keys and the same presigned S3 URLs as TS for the same config, key, time and credentials:

```python
from launchwright.storage import StorageManager, storage_key

storage = StorageManager({
    "default": "s3",
    "drivers": {"s3": {"bucket": bucket, "region": "auto", "endpoint": endpoint}},
    "templates": {"podcasts.cover": {"template": "{tenant}/{module}/{id}/cover.jpg", "generation": True, "visibility": "public"}},
})
key = storage.key("podcasts.cover", {"tenant": "t1", "module": "podcasts", "id": 42}, generation=3)
```

`storage_key(template, vars, generation=)` and `with_generation(key, n)` work on a template or a
key directly. `copy(source, target, *, metadata=None, checksum=True, content_type=None)` takes
the options of TS.
In Python, `get` returns `bytes`, so use `get_stream(key, chunk_size=)` for a large
object. It returns an `ObjectStream` of chunks. Without `chunk_size`, a chunk holds the
`streamChunkBytes` of the driver config (default 1 MiB). The `multipart` capability adds
`create_multipart`, `presign_part`, `upload_part`, `complete_multipart` and `abort_multipart`, for
a client that uploads parts through presigned URLs.
Every part except the last must hold at least `MIN_PART_SIZE` bytes (5 MiB). S3 and MinIO refuse
a smaller part at `complete_multipart` with `EntityTooSmall`, and the driver raises
`storage.s3.request`. The upload stays open, so send a larger part or abort it. The `fake` driver
does not check the part size, and `S3Emulator` refuses a small part as S3 does.

The Python `s3` driver copies an object like the TS driver: one `CopyObject` with a SHA-256
checksum up to 5 GiB, and a multipart copy in 512 MiB ranges above that. It also reads empty
`accessKeyId` and `secretAccessKey` values as not set, and takes `credentials` with the same two
values.

## Testing {#testing}

The `fake` driver keeps objects in memory in `objects`, and it has `presign`. A test needs no
folder and no credential. The templates of the project are the same as in production:

```ts
import { createApp } from '@launchwrighthq/kernel';
import { type FakeStorageDriver, readText, STORAGE, storageProvider } from '@launchwrighthq/storage';
import { afterEach, describe, expect, it } from 'vitest';
import { STORAGE_TEMPLATES } from '../storage-templates.mts';

const app = createApp({
  providers: [storageProvider],
  config: { storage: { default: 'fake', templates: STORAGE_TEMPLATES } },
});

afterEach(async () => {
  await app.shutdown();
});

const vars = { tenant: 't1', module: 'podcasts', id: 42 };

describe('episode files', () => {
  it('stores a cover under a generation key', async () => {
    await app.boot();
    const storage = app.get(STORAGE);
    const key = storage.key('podcasts.cover', vars, { generation: 3 });

    await storage.driver().put(key, 'jpeg bytes', { contentType: 'image/jpeg' });

    expect(key).toBe('t1/podcasts/42/cover.g3.jpg');
    expect(await readText(await storage.driver().get(key))).toBe('jpeg bytes');
    expect((storage.driver() as FakeStorageDriver).objects.has(key)).toBe(true);
  });

  it('refuses an upload URL for a content type outside the rule', async () => {
    await app.boot();
    const request = { method: 'PUT', contentType: 'video/mp4', contentLength: 1000 } as const;

    await expect(app.get(STORAGE).presign('podcasts.audio', vars, request)).rejects.toMatchObject({
      code: 'storage.presign.refused',
    });
  });
});
```

`@launchwrighthq/storage/testing` exports `storageContract`, the suite that every driver passes,
`storageConditionalPutContract`, the suite of `put` with `ifAbsent`, and `FakeStorageDriver`. No test of the module calls a live service: the `s3` tests use
`aws-sdk-client-mock`, and the `bunny` tests replay recorded responses.

## Reference {#reference}

- [Module storage](../reference/modules/storage.md): every config key and export.
- [Driver kind storage](../reference/drivers/storage-storage.md): the storage driver contract.
- [Environment](../getting-started/environment.md): the env keys of the module.
- [Configuration](../getting-started/configuration.md): reading env values in the config file.
