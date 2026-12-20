---
title: Secrets
sources:
  - modules/secrets/README.md
  - modules/secrets/ts/src/config.mts
  - modules/secrets/ts/src/index.mts
  - modules/secrets/ts/src/provider.mts
  - modules/secrets/ts/src/tokens.mts
  - modules/secrets/ts/src/services/manager.mts
  - modules/secrets/ts/src/services/sealed-box.mts
  - modules/secrets/ts/src/services/redact.mts
  - modules/secrets/ts/src/services/legacy-box.mts
  - modules/secrets/ts/src/services/reseal.mts
  - modules/secrets/ts/src/services/reseal-plan.mts
  - modules/secrets/ts/src/commands/secrets.command.mts
  - modules/secrets/ts/src/drivers/store/fake.mts
  - modules/secrets/ts/src/drivers/store/github.mts
  - modules/secrets/ts/src/drivers/store/infisical.mts
  - modules/secrets/ts/src/drivers/store/aws-ssm.mts
  - modules/secrets/ts/src/drivers/store/aws-secrets-manager.mts
  - modules/secrets/ts/src/drivers/store/instance.mts
  - modules/secrets/ts/src/services/instance-credentials.mts
  - modules/secrets/ts/src/drivers/store/contract.mts
  - modules/secrets/ts/src/testing/index.mts
synced:
  commit: 9f0160f6a
  hash: sha256:8cb271094ce4f896fdeff7755d233fc2a7b860a8cf23dc916310a8c746bb9ba3
---

# Secrets

- [Introduction](#introduction)
- [Reading Secrets from a Store](#reading-secrets)
  - [Choosing a Store Driver](#choosing-a-store-driver)
  - [Store Drivers](#store-drivers)
  - [Reading and Writing a Value](#reading-and-writing-a-value)
- [Sealing Database Values](#sealing-database-values)
  - [Configuring the Keys](#configuring-the-keys)
  - [Seal and Open](#seal-and-open)
  - [Blind Index](#blind-index)
  - [Derived Secrets](#derived-secrets)
  - [Key Ids and Rotation](#key-ids-and-rotation)
  - [A Process Without a Sealing Key](#process-without-a-sealing-key)
- [Foreign Sealed Values](#foreign-sealed-values)
  - [Reseal Plans](#reseal-plans)
- [Redaction](#redaction)
  - [Project Lists](#project-lists)
- [Python Access](#python-access)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `secrets` module reads secrets from a store, seals single values for the database, and redacts
secret keys in logs and output. No driver logs or prints a value, and an error names the key, never
the value. The TypeScript package is `@launchwrighthq/secrets`. The Python package
`launchwright-secrets` gives `SealedBox`, `redact`, `SecretsProvider` and the read side of the store
drivers: `get` and `list` of each driver except `github`.

This page follows the `podcasts` project from [Installation](../getting-started/installation.md). On a
laptop it reads secrets from `.env.local`. In production it reads them from AWS SSM with the role of
the instance. It also seals the email address of each listener in the database.

```bash
lw add secrets
```

## Reading Secrets from a Store {#reading-secrets}

### Choosing a Store Driver {#choosing-a-store-driver}

`secrets.default` names the driver that `driver()` returns. `secrets.drivers.<name>` holds the
settings of each driver. Boot builds each listed driver, so a missing setting stops the boot with a key
such as `secrets.drivers.file.path`. The `drivers` key of the project config picks the store per
environment, as [Configuration](../getting-started/configuration.md#drivers-per-environment) explains:

```ts
modules: {
  secrets: {
    drivers: {
      file: { path: '.env.local' },
      instance: { store: 'aws-ssm', path: '/podcasts/prod/' },
    },
  },
},
drivers: {
  local: { secrets: 'file' },
  production: { secrets: 'instance' },
},
```

### Store Drivers {#store-drivers}

A driver has `get(key)`. The capability `write` adds `set(key, value)`. The capability `list` adds
`list(prefix)`, which gives the keys with that prefix, sorted.

| Driver | Capabilities | Settings |
|---|---|---|
| `file` | `list` | `path`: one dotenv file or a list. A later file wins. |
| `instance` | those of its `store` | `store` (`aws-secrets-manager` or `aws-ssm`), `source` (`auto`, `imds`, `ecs`), `region`, and the keys of the store |
| `aws-secrets-manager` | `write`, `list` | `region`, `prefix`, `kmsKeyId`, `endpoint`, `accessKeyId`, `secretAccessKey`, `sessionToken`, `maxAttempts`, `timeoutSeconds` (Python, `10`) |
| `aws-ssm` | `write`, `list` | `region`, `path`, `kmsKeyId`, `endpoint`, `accessKeyId`, `secretAccessKey`, `sessionToken`, `maxAttempts`, `timeoutSeconds` (Python, `10`) |
| `infisical` | `write`, `list` | `clientId`, `clientSecret`, `projectId`, `environment`, `secretPath` (`/`), `siteUrl`, `timeoutMs`, `refreshMs` (`60000`) |
| `github` | `write`, `list`, `writeOnly` | `owner`, `repo`, `environment`, `token`, `apiUrl` |
| `fake` | `write`, `list` | `values`: the start values |
| `none` | none | none |

`default: 'none'` selects no store, for an app that uses only the sealed box. Boot opens no file
and no client, and a deployed environment accepts it. Each `get` throws `secrets.store.none` with
the key name, so a wrong config fails at the first store read. `none` is not a store driver, and it
runs no contract suite.

The `file` driver reads its files on each call and fails at boot when a file does not exist. The
`instance` driver gets role credentials from EC2 IMDSv2 or from the ECS task credential endpoint and
caches them until `refreshMs` (default five minutes) before they expire. It follows no redirect, so
the ECS token reaches no other host. The module reads no environment variable, so the
project passes `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI` to `ecsRelativeUri` in its config. Without
`accessKeyId`, the AWS drivers use the default credential chain of the AWS SDK, which covers a Lambda
role. `aws-secrets-manager` keeps one secret per key, named `prefix + key`. `aws-ssm` keeps one
`SecureString` parameter per key, named `path + key`.

The `aws-ssm`, `aws-secrets-manager` and `instance` drivers of the manager check their config at
boot and load the AWS SDK on their first call. A project that uses another store loads no AWS SDK
code and no AWS SDK types. Import a driver class from the subpath when you build one by hand:

```ts
import { AwsSecretsManagerDriver, AwsSsmDriver } from '@launchwrighthq/secrets/aws';
```

The `github` driver writes GitHub Actions secrets of a repository or of one environment. GitHub never
returns a value, so the store has the capability `writeOnly`: `get` gives `undefined` for every key,
and `list` gives the names. A name that GitHub refuses (`GITHUB_*`) throws `secrets.github.name`.

A failed call of the `github` driver throws `secrets.github.request`, and a failed call of the
`infisical` driver throws `secrets.infisical.<op>`. Each error names the key and the HTTP status,
and holds no text of the response body. A GitHub answer that is not JSON also
throws `secrets.github.request`.

See the [store driver page](../reference/drivers/secrets-store.md) for the contract and for writing a
driver.

### Reading and Writing a Value {#reading-and-writing-a-value}

```ts
import { SECRETS } from '@launchwrighthq/secrets';

const mailKey = await app.get(SECRETS).driver().get('MAILGUN_API_KEY');
```

Check `supports('write')` before you call `set`. A per-tenant value uses a key from `tenantKey` of
[Tenancy](tenancy.md#per-tenant-keys).

## Sealing Database Values {#sealing-database-values}

The sealed box encrypts one value for one place in the database. A copied value does not open in
another row.

### Configuring the Keys {#configuring-the-keys}

`secrets.sealed` holds the `key` and an optional `indexKey`. Each is 32 bytes as base64. The `indexKey`
must differ from the `key`, and only the [blind index](#blind-index) needs it. Without `sealed`,
`SEALED_BOX` throws at first use. `SealedBox.generateKey()` makes a new key.

```ts
secrets: {
  sealed: { key: process.env['FIELD_KEY'], indexKey: process.env['FIELD_INDEX_KEY'] },
},
```

> [!WARNING]
> Losing the `key` makes every sealed value unreadable. Keep both keys in the secret store, and
> never put them in `launchwright.config.ts`.

### Seal and Open {#seal-and-open}

`seal(plain, aad)` encrypts with AES-256-GCM and a random 12-byte nonce. The output is `v1.` plus
base64url of nonce, ciphertext and tag. The AAD binds the value to its place, for example
`listeners.email:42`. `open(sealed, aad)` throws `secrets.sealed.open` for a wrong key, a wrong AAD or
a changed byte. TypeScript and Python write the same bytes.

```ts
import { SEALED_BOX } from '@launchwrighthq/secrets';

const box = app.get(SEALED_BOX);
const sealed = box.seal(email, `listeners.email:${id}`);
const plain = box.open(sealed, `listeners.email:${id}`);
```

### Blind Index {#blind-index}

A sealed column cannot answer a lookup. `blindIndex(value)` is an HMAC-SHA256 in hex under the
separate `indexKey`. Store it next to the sealed value and look up by it:

```ts
const row = { email: box.seal(email, `listeners.email:${id}`), emailIndex: box.blindIndex(email) };
```

A box without `indexKey` seals and opens, and `blindIndex` throws `secrets.sealed.no_index`.

### Derived Secrets {#derived-secrets}

`derive(subject, alphabet, length, { classes })` gives a secret from the seal key. The secret is the same each
time, for example an access code per partner. Start `subject` with a domain label such as `partner:<id>`.
Each character is equally likely. A bad argument throws `secrets.sealed.derive`. The Python
`SealedBox.derive` gives the same text.

`deriveBytes(subject, length)` gives 1 to 8160 deterministic bytes from the key of `deriveKey`, for
example an HMAC key per purpose. A domain label keeps the bytes apart from the text of `derive`, so
the bytes of a subject never give its `derive` text. Python `derive_bytes` gives the same bytes:

```ts
const webhookKey = box.deriveBytes('hmac:webhooks', 32);
```

### Key Ids and Rotation {#key-ids-and-rotation}

The sealed box holds one or more keys by key id. `sealed.key` is the key with the id `default`.
`sealed.keys` maps more key ids to env key names. The TS box reads each one from the env slice
that the app binds as `SECRETS_ENV`, and Python reads it as [Python Access](#python-access) shows.
`sealed.current` names the key that seals new values, and `sealed.deriveKey` names the key of
`derive`:

```ts
sealed: { key: env.FIELD_KEY, keys: { k2026: 'LISTENER_KEY' }, current: 'k2026', deriveKey: 'default', indexKey: env.FIELD_INDEX_KEY },
```

| Key id | Stored form |
|---|---|
| `default` | `v1.<body>`, the form of a value without a key id |
| any other | `v2.<kid>.<body>` |

`open` reads the key id of the value and uses that key. A key id with no key throws
`secrets.sealed.unknown_key`. In a process that holds a sealing key, an unset env key fails boot
with `secrets.sealed.key`, and the message names the env key, never a value. `sealedKeyId(value)` gives the key id of a value, and
`isCurrent(value)` is true for a value of the current key id.

The module reads no global env. Without `SECRETS_ENV`, the env slice is empty, so each env key of
`sealed.keys` is unset. Bind the slice in a project provider:

```ts
import { provider } from '@launchwrighthq/kernel';
import { SECRETS_ENV } from '@launchwrighthq/secrets';

export const podcastsEnvProvider = provider({
  name: 'podcasts-env',
  register(app) {
    app.instance(SECRETS_ENV, process.env);
  },
});
```

`buildSealedBox(cfg, env)` builds a box outside the provider. Without `env`, it uses an empty slice.

To rotate, add the new key under a new id, point `current` at it, and keep `deriveKey` on the old
key id, so each derived value stays the same. Then reseal every value with the plan `ROTATE`, as
[Reseal Plans](#reseal-plans) shows. Keep the old key until the reseal is done.

### A Process Without a Sealing Key {#process-without-a-sealing-key}

`lw apps contract` adds `secrets` to each process that lists a module which requires it, such as
`audit`. Such a process needs the redact lists and seals nothing, so its env slice often holds no
sealing key. A process holds a sealing key when `sealed.key` is set, or when its env slice sets an
env key that `sealed.keys` names. TS and Python follow the same rules:

| Process | At boot | At first use of the box |
|---|---|---|
| Holds a sealing key | Boot builds the sealed box. A bad key, an unset env key of `sealed.keys` or a bad `current` fails boot with `secrets.sealed.key`. | The box seals and opens. |
| Holds no sealing key | The process boots, and `secrets.redact` applies. | `app.get(SEALED_BOX)` (Python: the first `SealedBox`) throws `secrets.sealed.key`, with `secrets.sealed.<key>` in the context, for example `secrets.sealed.keys.k2026`. |

A module that seals resolves the box in its own boot, as `webhooks` and the TS `proxy` do. A
process that lists such a module and holds no sealing key fails boot with a `BootError` that names
`secrets.sealed.key`. To seal in a process, add the env key to its `apps` list in `env.toml`.

## Foreign Sealed Values {#foreign-sealed-values}

Some apps sealed values before they used `SealedBox`. Those values also start with `v1.` but have
four dot parts and no AAD. `open` refuses them with `secrets.sealed.foreign`, so they never read as a
wrong secret. A legacy reader opens them. Config `secrets.legacy.<name>` is `{ layout, key,
keyEncoding }`. The layouts are `iv-tag-body` and `nonce-body-tag`, and `keyEncoding` is `base64` or
`hex`. `lw secrets reseal` converts a column to the current format:

```bash
lw secrets reseal --table listeners --column email_sealed --from legacy --aad 'listeners.email:{id}' --dry-run
```

The command reads every row of the column and opens each foreign value. It seals the value under the
AAD of the row (`{id}` is the row id). It writes the row only when the row still holds the old value. A
value with an older key id is opened and sealed again with the current key. It prints row ids and
counts, never a value, and exits 1 when a row fails. It needs the `db` module.

A template without `{id}` fails with `secrets.reseal.aad`, and the message names `--aad-fixed`.
When an app sealed a column with one fixed AAD for every row, pass `--aad-fixed`:

```bash
lw secrets reseal --table listeners --column totp_seed --from legacy --aad totp --aad-fixed
```

The command seals each row with the template as its AAD. It prints one line on stderr:
`warning: a fixed AAD lets a sealed value move between rows`. A value under a fixed AAD opens in
every row of the column, so use a template with `{id}` for new data. `--aad-fixed` with a template
that holds `{id}` is a usage error, exit 2.

A TS app declares its sealed columns once in config `secrets.columns`. Each entry takes `table`,
`column`, `id`, `aad`, `aadFixed`, `from` (the legacy reader) and `plain`. Then one command seals
every column again, or the columns that `--only` names:

```bash
lw secrets reseal --configured --dry-run
lw secrets reseal --configured --only users-totp
```

An entry without `from` only rotates: a foreign value fails its row with `secrets.sealed.foreign`.
Until the reseal has run, the app reads both forms with
`SEALED_BOX.openSealedOrLegacy(value, aad, legacyName)`.

The command evaluates the project config with the env file of `--env`, and the shell env wins. So
the sealed key, the env keys of `sealed.keys` and the legacy reader keys come from that file. Both
forms read the database as `lw db` does. When section `db` has no `url` because the shell has no
`DATABASE_URL`, the `DATABASE_URL` of the env file fills it. `lw --env local` reads `.env.local`.
The command never prints the URL.

### Reseal Plans {#reseal-plans}

A layout that no built-in reader opens needs a reader of the project. A plan is a list of
`ResealColumn` and `ResealTable` entries in a Python module of a Python app.
`ResealColumn(table, column, read, context, id="id", json_path=(), needs=None)` names one sealed
column. `read` opens a stored value and returns the plain text, and `context(row)` gives the AAD of
the row:

```python
from launchwright.secrets import ResealColumn, ResealTable

RESEAL_PLAN = [
    ResealColumn(table="listeners", column="email_sealed", read=open_old_format, context=lambda row: f"listeners.email:{row['id']}"),
    ResealColumn(table="shows", column="settings", read=open_old_format, context=lambda row: f"shows:{row['tenant_id']}:{row['id']}",
                 id=("tenant_id", "id"), json_path=("webhook", "secret"), needs=()),
    ResealTable("shows", setup=("alter table shows disable trigger audit_shows",),
                teardown=("alter table shows enable trigger audit_shows",), batch_size=50),
]
```

| Field | What it does |
|---|---|
| `id` | The column that identifies a row, or a tuple of columns for a composite id. |
| `json_path` | The keys of a value nested in a JSON column. The write changes that value only and keeps the rest of the document. A row without the path is skipped. A `json` column keeps its type, and Postgres writes the whole document again in the `jsonb` text form: the values stay, and the key order, the white space and duplicate keys can change. |
| `needs` | The columns that `read` and `context` use. With `needs` on each column of a table, the store reads only the id columns, the sealed columns and `needs`. |

`ResealTable(table, setup=(), teardown=(), batch_size=None)` holds SQL that runs before the rows
are read and after the last write, in the transaction of the table. `batch_size` sets the rows of
each fetch for this table, for example `50` for a table with wide rows. A `ResealTable` without a
`ResealColumn` of its table fails with `secrets.reseal.plan`, and so does a `batch_size` below 1.

```bash
lw secrets reseal --plan podcasts_ai.sealed:RESEAL_PLAN --app ai --dry-run
lw secrets reseal --plan launchwright.secrets:ROTATE --columns podcasts_ai.sealed:RESEAL_PLAN --app ai
lw secrets reseal --plan podcasts_ai.sealed:RESEAL_PLAN --app ai.worker --sync
lw secrets reseal --plan podcasts_ai.sealed:RESEAL_PLAN --app ai --batch-size 200
```

The command runs `uv run --no-sync lw-secrets-reseal` in the folder of the app, with the same env
slice that `lw dev` gives the app. `--app` also takes `<app>.<process>`, and the run then gets the
env slice of that process. It passes `--env-file` with the env file of `--env`, so a config error
names the file to fix, for example
`invalid setting: Field required (module db, key db.url, env file .env.local)`. A run that takes
longer than `secrets.resealTimeoutMs` (default 60 minutes) gets SIGTERM and fails with `secrets.reseal.timeout`.

Before Python runs, the command checks each env key of `secrets.sealed.keys` in that env slice. A
missing or malformed key fails with `secrets.sealed.key` and exit code 1. The message names the env
key, the app and the cause, never a value:

```text
secrets.sealed.key: secrets.sealed.keys.k2026: the env key LISTENER_KEY is missing from the env slice of --app ai. Name an app or process that env.toml gives LISTENER_KEY, or set LISTENER_KEY in the env file.
```

A bare app gets the env keys of the modules of the app. When `env.toml` gives the sealing key to a
process only, run the plan with `--app ai.worker`.

`--batch-size <n>` sets the rows of each fetch for each table of the plan. The default is
`secrets.resealBatchSize` (1000). The
`batch_size` of a `ResealTable` wins for its table. A value below 1 fails with
`kernel.usage` and exit code 2. `--batch-size` goes with `--plan` only, because the column form reads every
row at once. In Python, `reseal(plan, box, store, batch_size=n)` and `lw-secrets-reseal --batch-size
n` do the same.

> [!WARNING]
> Version 0.4 runs the plan with `--no-sync`, so a reseal never installs or removes a package in the
> venv of the app. Run `uv sync` in the app before the reseal, or pass `--sync` to sync the venv
> first.

Each table runs in one transaction. The store reads the rows `FOR UPDATE` through a server-side
cursor, 1000 rows per fetch, or the `batch_size` of the table, else `--batch-size`. A null value, an empty value and a value with the current key id are
skipped, so a second run changes nothing. A value that does not open rolls back its table and stops
the run, and the message names the table, the column and the row id. A database error
(`secrets.reseal.db`) does the same, and the output still lists the tables that committed before
it. `--dry-run` opens every value
and writes nothing. It does not stop at a bad value: the output has one line per bad value, and the
exit code is 1. `ROTATE` opens each value of the `--columns` plan under any key id of the ring and
seals it with the current key.

## Redaction {#redaction}

`redact(value, keys, { allow })` returns a copy. An object key is secret when one of its words is
`password`, `secret`, `token`, `key` or `authorization`, or that word with `s`, in any case.
`keyWords` splits a key into words on `_`, `-`, `.`, white space and camelCase boundaries, so
`x-api-key`, `apiToken`, `APIKey` and `db.password` are secret. A key that equals one of `keys` is
secret too. A key in `allow` is exempt from the word rule, but not from `keys`. Each secret key
holds `[redacted]`. It walks objects, arrays and Maps at any depth and marks a cycle as
`[circular]`. The [audit log](audit-log.md#redaction) uses it. The word rule comes from the
kernel: `secrets` exports `keyWords`, `SECRET_WORDS` and `SECRET_KEY_PATTERN` of
`@launchwrighthq/kernel`.

```ts
import { redact } from '@launchwrighthq/secrets';

log.info('sign-in', redact({ listener: id, headers, sort_key: 'date' }, ['cookie'], { allow: ['sort_key'] }));
```

> [!WARNING]
> Version 0.4 matches whole words. A key such as `monkey`, `tokenizer` or `keyboard` is no longer
> redacted, and neither is a joined lower-case key such as `apikey`. Rename such a key with a
> separator (`api_key`), or pass it in `keys`.

### Project Lists {#project-lists}

Config `secrets.redact.words` adds terms to the word rule. Config `secrets.redact.allow` names whole
keys (any case) that the word rule leaves out. A term matches when its words are words of the key in
a row, so `card number` redacts `cardNumber` and `card_numbers`. The `podcasts` project hides OTP
codes and card numbers, and keeps its sort key and token counts:

```ts
modules: {
  secrets: {
    redact: { words: ['otp', 'card number'], allow: ['sort_key', 'token_count'] },
  },
},
```

The lists apply to every redaction of the process:

| Redaction | How it uses the lists |
|---|---|
| `redact` of this module | `SECRET_WORDS` plus `words`. `allow` plus the `allow` of the call. |
| The kernel logger (`jsonLogger`, `json_logger`) | `DEFAULT_REDACT` plus `words`. `allow` plus its own `allow` option. |
| The observe drivers (`redact`, and `redactText` without `terms`) | `REDACT_TERMS` of observe plus `words`. `allow`. |
| Audit rows | Through `redact`. `audit.allow` adds to `allow`, and `audit.redact` stays secret. |

The kernel holds the lists, because the kernel logger cannot read section `secrets`. Register of
the secrets provider calls `setRedactLists` (Python `set_redact_lists`) with `secrets.redact`. A
line logged before register uses the lists of an earlier app, by default none. The lists are one
value per process, and each replica reads the same config, so each one sets the same lists. A word
without a letter or a digit fails boot with `kernel.redact.word`.

## Python Access {#python-access}

```python
from launchwright.secrets import SealedBox, redact
```

`SealedBox` opens what TypeScript sealed and the reverse, key ids included. `redact(value, keys,
allow=...)` has the same rules. Python names the key id helpers `key_id_of` and `is_current`, and
gives `blind_index` and `derive_bytes`.

`SecretsProvider` also gives `SecretsManager`, the read side of the store. It reads the same
`secrets.default` and `secrets.drivers` as TypeScript and builds a driver at its first use, so a
Python process that reads no secret boots without the store settings:

```python
from launchwright.secrets import SecretsManager

store = await container.get(SecretsManager)
mail_key = await store.get("MAILGUN_API_KEY")
db_keys = await store.driver("instance").list("DB_")
```

The Python drivers are `file`, `instance`, `aws-secrets-manager`, `aws-ssm`, `infisical` and
`fake`, with the settings of the [driver table](#store-drivers). Each has the capability `list` and
no `set`: TypeScript and `lw env push` write a store. The `github` driver is a write target for CI,
so Python refuses it with `kernel.driver.unknown`. Python has no default AWS credential chain. An
AWS driver needs `accessKeyId` and `secretAccessKey`, or the `instance` driver gives the role
credentials. Without them the driver fails with `secrets.aws.credentials`.

`SecretsProvider(env=loaded.values)` reads the env keys of `sealed.keys` from the loaded env slice
(`load_settings(...).values`) only. `SecretsProvider()` and `build_sealed_box(settings)` without an
env use an empty slice, so each env key of `sealed.keys` is unset.

> [!WARNING]
> Neither language reads `process.env` or `os.environ`. A key that is set in the process env but is
> outside the slice is not read. Declare the env key in the `env.toml` of the app, so that it is in
> the slice, and pass `env=loaded.values`.

## Testing {#testing}

Use the `fake` store driver and a generated key. The test seals a listener email, opens it, and checks
that another row does not open it:

```ts
import { FakeSecretsDriver } from '@launchwrighthq/secrets/testing';
import { redact, SealedBox } from '@launchwrighthq/secrets';
import { describe, expect, it } from 'vitest';

describe('listener email', () => {
  it('opens only under its own AAD', async () => {
    const box = new SealedBox({ key: SealedBox.generateKey(), indexKey: SealedBox.generateKey() });
    const sealed = box.seal('ada@example.com', 'listeners.email:1');
    expect(box.open(sealed, 'listeners.email:1')).toBe('ada@example.com');
    expect(() => box.open(sealed, 'listeners.email:2')).toThrowError(/cannot open the sealed value/);
  });

  it('hides a token in logged data', async () => {
    const store = new FakeSecretsDriver({ values: { MAILGUN_API_KEY: 'key-123' } });
    expect(await store.get('MAILGUN_API_KEY')).toBe('key-123');
    await store.set('MAILGUN_DOMAIN', 'mg.podcasts.example.com');
    expect(await store.list('MAILGUN_')).toEqual(['MAILGUN_API_KEY', 'MAILGUN_DOMAIN']);
    expect(redact({ apiToken: 'key-123', user: 'ada' }, [])).toEqual({ apiToken: '[redacted]', user: 'ada' });
  });
});
```

Run `storeContract` from `@launchwrighthq/secrets/testing` on your own store driver, as `runContract(storeContract, () => new MyStore(config))` of `@launchwrighthq/kernel/testing`. A real store runs
it against recorded HTTP exchanges. In Python, run `STORE_CONTRACT` of
`launchwright.secrets.testing` with `contract_tests(STORE_CONTRACT, make)`. Both suites read the case
names of `fixtures/contract/store.cases.json`, and `make` gives a driver that holds `STORE_SEED`.

## Reference {#reference}

- [Module secrets](../reference/modules/secrets.md): config keys and exports.
- [Driver kind store](../reference/drivers/secrets-store.md).
- [Environment](../getting-started/environment.md): the env files and `env.toml`.
- [Authentication](authentication.md): the sealed TOTP secret.
- [Tenancy](tenancy.md): per-tenant keys.
