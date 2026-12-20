# secrets

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `secrets` module reads secrets from a store, seals single values for the database, and
redacts secret keys in logs and output. Spec sections 2.11.1 and 2.23 describe it. No driver
logs or prints a value. An error names the key, never the value.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/secrets` | `import { SECRETS, SEALED_BOX, redact } from '@launchwrighthq/secrets'` |
| TS, the AWS stores | `@launchwrighthq/secrets/aws` | `import { AwsSsmDriver, AwsSecretsManagerDriver } from '@launchwrighthq/secrets/aws'` |
| Python | `launchwright-secrets` | `from launchwright.secrets import SealedBox, SecretsManager, redact` |

The Python side gives `SealedBox`, `redact`, `SecretsProvider` and the read side of the store:
`get` and `list` of every driver except `github`, which is a write target for CI.

## What it gives

| Part | TS | Python |
|---|---|---|
| Store manager | `SECRETS` token, `SecretsManager` | `SecretsManager` (read side) |
| Store drivers | `SecretsDriver` (kind `store`, spec version `1`) | `SecretsDriver`: `file`, `instance`, `aws-secrets-manager`, `aws-ssm`, `infisical`, `fake` |
| Sealed box | `SEALED_BOX` token, `SealedBox` (`openSealedOrLegacy` reads a foreign value too) | `SealedBox` |
| Reseal | `lw secrets reseal`, `reseal`, `sealedColumnConfig` (config `secrets.columns`), `legacyBoxOf`, `LegacyReaders` | `reseal`, `lw-secrets-reseal` |
| Redaction | `redact(value, keys, { allow })`, `keyWords` | `redact(value, keys, allow=...)`, `key_words` |
| Provider | `secretsProvider`, the env slice token `SECRETS_ENV` | `SecretsProvider(env=...)` |
| Contract suite | `storeContract`, `STORE_SEED` from `@launchwrighthq/secrets/testing` | `STORE_CONTRACT`, `STORE_SEED` from `launchwright.secrets.testing` |

## Store drivers

`SecretsDriver` has `get(key)`. The capability `write` adds `set(key, value)`. The capability
`list` adds `list(prefix)`, which returns the keys with that prefix, sorted.

| Driver | Capabilities | Config keys |
|---|---|---|
| `file` | `list` | `path`: one dotenv file or a list. A later file wins. |
| `instance` | the ones of `store` | `store` (`aws-secrets-manager` or `aws-ssm`), `source` (`auto`, `imds`, `ecs`), `region`, `ecsRelativeUri`, `ecsFullUri`, `ecsAuthToken`, `imdsEndpoint`, `ecsEndpoint`, `timeoutMs`, `refreshMs` (default `300000`, the time before expiry at which it fetches new role credentials), and the keys of the store |
| `aws-secrets-manager` | `write`, `list` | `region`, `prefix`, `kmsKeyId`, `endpoint`, `accessKeyId`, `secretAccessKey`, `sessionToken`, `maxAttempts`, `timeoutSeconds` (Python, `10`) |
| `aws-ssm` | `write`, `list` | `region`, `path`, `kmsKeyId`, `endpoint`, `accessKeyId`, `secretAccessKey`, `sessionToken`, `maxAttempts`, `timeoutSeconds` (Python, `10`) |
| `infisical` | `write`, `list` | `clientId`, `clientSecret`, `projectId`, `environment`, `secretPath` (default `/`), `siteUrl`, `timeoutMs`, `refreshMs` (default `60000`, the time before expiry at which it logs in again) |
| `github` | `write`, `list`, `writeOnly` | `owner`, `repo`, `environment` (none: repository secrets), `token`, `apiUrl` (default `https://api.github.com`) |
| `fake` | `write`, `list` | `values`: the start values |
| `none` | none | none. No store: `get` throws `secrets.store.none` with the key name. |

- `file` reads the files on each call. It fails at boot when a file does not exist.
- `none` is for an app that uses only the sealed box. Boot opens no file and no client, and a
  deployed environment accepts it. It is `NoSecretStore`, not a store driver, so it runs no contract
  suite. A wrong config fails at the first store read.
- `instance` gets the role credentials from EC2 IMDSv2 or from the ECS task credential endpoint.
  It caches them until five minutes before they expire. With `imds` and no `region`, it reads the
  region from IMDS. The module reads no environment variable, so the project passes
  `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI` to `ecsRelativeUri` through its config.
- `aws-secrets-manager` keeps one secret per key, named `prefix + key`.
- `aws-ssm` keeps one `SecureString` parameter per key, named `path + key`.
- Without `accessKeyId`, the TS AWS drivers use the default credential chain of the AWS SDK. That
  chain covers a Lambda role. Python has no default chain: a Python AWS driver needs both keys,
  else it fails with `secrets.aws.credentials`. The `instance` driver gives role credentials.
- The Python drivers have `list` and no `set`. Python builds a store driver at its first use, so a
  Python process that reads no secret boots without the store settings.
- `infisical` logs in with a Universal Auth machine identity and uses the v3 raw secrets API.
- `github` writes GitHub Actions secrets of a repository, or of one environment of it, through the
  REST API (`/repos/<owner>/<repo>/actions/secrets` or `.../environments/<environment>/secrets`).
  `set` reads the public key once and sends the value as a libsodium sealed box (X25519,
  XSalsa20-Poly1305). GitHub never returns a value, so the store has the capability `writeOnly`:
  `get` returns undefined for every key, and `lw env push --store github` sends every key. `list`
  returns the secret names. A name that GitHub refuses (`GITHUB_*`) throws `secrets.github.name`.

## Sealed box

`seal(plain, aad)` encrypts with AES-256-GCM and a random 12-byte nonce. The output is
`v1.` + base64url(nonce | ciphertext | tag), without padding. The AAD binds the value to its
place, for example `users.email:42`. `open(sealed, aad)` throws `secrets.sealed.open` for a wrong
key, a wrong AAD or a changed byte. `blindIndex(value)` is HMAC-SHA256 hex with a separate key, for
equality lookups on a sealed column. TS and Python write the same bytes. `indexKey` is optional: a
box without it seals and opens, and `blindIndex` (Python `blind_index`) throws
`secrets.sealed.no_index`.
`fixtures/sealed-box/vectors.json` holds values sealed by each side, and each side opens both.

`derive(subject, alphabet, length, { classes })` gives a deterministic secret from the seal key,
for example a service password per host. Block i is HMAC-SHA256(key, UTF-8(subject) | uint32_be(i)). A
byte below the largest multiple of the alphabet size that fits in 256 picks
`alphabet[byte % size]`, and a larger byte is skipped, so each character is equally likely. The
stream is cut into candidates of `length` characters; the first one with a character of each
group in `classes` is the secret. Start `subject` with a domain label (`smtp:<host>`). The Python
`SealedBox.derive` gives the same text: `fixtures/sealed-box/derive.json` holds the vectors. A bad
argument throws `secrets.sealed.derive`.

`deriveBytes(subject, length)` (Python `derive_bytes`) gives `length` deterministic bytes, 1 to
8160, from the key of `deriveKey`, for example an HMAC key per purpose. Block i is
HMAC-SHA256(key, `launchwright.derive_bytes` | 0x00 | UTF-8(subject) | uint32_be(i)). The blocks are
joined and cut to `length`. The label keeps the bytes apart from the stream of `derive`, so the bytes
of a subject never give its `derive` text. Start `subject` with a domain label (`hmac:webhooks`).
`fixtures/sealed-box/derive.json` holds the byte vectors under `bytes`, and both sides read them.

### Key ids

The sealed box holds one or more keys by key id. `sealed.key` is the key with the id `default`, and
`sealed.keys` adds more ids. `seal` uses the key of `sealed.current` and writes
`v2.<kid>.` + base64url(nonce | ciphertext | tag). For the id `default`, it writes the `v1.` layout,
so a project with one key keeps the stored form of today.

`open` reads the key id of the value and uses that key. A `v1.` value opens with the id `default`.
A key id that `sealed.keys` does not hold throws `secrets.sealed.unknown_key`. `derive` uses the
key of `sealed.deriveKey`, so a new `current` key keeps each derived value. `sealedKeyId(value)`
returns the key id of a value, and `box.isCurrent(value)` is true for a value of the current id.

To rotate, add the new key under a new id, set `current` to it, and keep `deriveKey`. Keep the old
key until `lw secrets reseal` has sealed every value again.

```ts
sealed: { key: env.FIELD_KEY, keys: { k2026: env.SEAL_KEY_2026 }, current: 'k2026', indexKey: env.FIELD_INDEX_KEY },
```

## Foreign sealed values

An app can hold values that it sealed before it used `SealedBox`. Such values also start with
`v1.`, but have four dot parts and no AAD. `open` refuses such a value with
`secrets.sealed.foreign`, so it never reads as a wrong secret. The Python `SealedBox.open` refuses it the same way. A legacy reader opens it:

| Layout | Stored form |
|---|---|
| `iv-tag-body` | `v1.<iv>.<tag>.<ciphertext>` |
| `nonce-body-tag` | `v1.<nonce>.<ciphertext>.<tag>` |

Each part is base64url, AES-256-GCM, a 12-byte IV and a 16-byte tag. Config
`secrets.legacy.<name>` is `{ layout, key, keyEncoding }` (`base64` or `hex`). Boot checks each
key. `legacyBoxOf(cfg.legacy, name).open(value)` returns the plain bytes, and a wrong key or layout
throws `secrets.legacy.open`. `fixtures/legacy-box/samples.json` holds fake values sealed in each
layout under a test key.

Until the reseal has run, an app reads both forms with
`SEALED_BOX.openSealedOrLegacy(value, aad, legacyName)`. It opens a framework value with `open`
under `aad`, and a foreign value with the reader `secrets.legacy.<legacyName>` as UTF-8 text. A
foreign value has no AAD. The reader name is checked for a foreign value only, so an unknown name
throws `secrets.legacy.unknown` only when such a value arrives. A `SealedBox` built by hand takes
the readers in its `legacy` option.

```ts
const secret = app.get(SEALED_BOX).openSealedOrLegacy(row.totpSecret, `users.totp_secret:${row.id}`, 'legacy-a');
```

```bash
lw secrets reseal --table integrations --column api_token --from legacy-a --aad 'integrations.api_token:{id}' [--id id] [--plain base32] [--dry-run]
```

`lw secrets reseal` reads every row of the column (from config `db`). It opens each foreign value
with the legacy reader, turns the bytes into text (`--plain utf8`, `base32`, `hex` or `base64`,
default `utf8`), seals it with `SealedBox` under the AAD of the row (`{id}` is the row id), opens
it once more, and writes it only when the row still holds the old value. A value with an older key
id is opened and sealed again with the current key. A value that `SealedBox` opens with the
current key id stays. The command prints row ids and counts, never a value, and exits 1 when a row
fails. It needs the `db` module.

A template without `{id}` fails with `secrets.reseal.aad`, and the message names `--aad-fixed`.
Some apps sealed a column with one fixed AAD for every row. For such a column, pass `--aad-fixed`:

```bash
lw secrets reseal --table users --column totp_seed --from legacy-a --aad totp --aad-fixed
```

The command then seals each row with the template as its AAD, and prints one line on stderr:
`warning: a fixed AAD lets a sealed value move between rows`. A value sealed with a fixed AAD
opens in every row of the column, so prefer a template with `{id}` for new data. `--aad-fixed`
with a template that holds `{id}` is a usage error and exits 2. `--plan` does not take
`--aad-fixed`.

### Configured columns

A project can declare its sealed columns once, in config `secrets.columns`. Each entry has a name
and the fields of the column form:

| Field | Default | Meaning |
|---|---|---|
| `table` | required | The table, a lower-case SQL name or `schema.table`. |
| `column` | required | The sealed column. |
| `id` | `id` | The column that identifies a row. |
| `aad` | required | The AAD template with `{id}`, or one fixed AAD when `aadFixed` is true. |
| `aadFixed` | `false` | Seal every row with `aad` as one fixed AAD. `aad` then holds no `{id}`. |
| `from` | none | The reader of `secrets.legacy` for the foreign values. Without it, a foreign value fails its row with `secrets.sealed.foreign`. |
| `plain` | `utf8` | How the opened bytes become text: `utf8`, `base32`, `hex` or `base64`. |

An `aad` without `{id}` and no `aadFixed`, or with `{id}` and `aadFixed`, fails config validation.

```ts
secrets: {
  legacy: { 'legacy-a': { layout: 'nonce-body-tag', key: env.OLD_TOTP_KEY } },
  columns: { 'users-totp': { table: 'users', column: 'totp_secret', aad: 'users.totp_secret:{id}', from: 'legacy-a' } },
},
```

```bash
lw secrets reseal --configured [--only NAME]... [--dry-run]
```

`--configured` runs the column form on each entry of `secrets.columns`, in config order, or on each
entry that `--only` names. It checks every reader and AAD before the first column runs. It seals
each foreign value again, and each value with an older key id, so the same run also rotates a TS
app to `sealed.current`. The output has the lines of the column form for each column, and the exit
code is 1 when a row of any column fails. `--configured` does not take a column flag, `--only`
without `--configured` is a usage error, and so is a name that `secrets.columns` does not hold.

### The env file of `--env`

Both forms of `lw secrets reseal` evaluate the project config with the env file of `--env`, with
the shell env over it (CLI need `envFileConfig`). So `lw --env staging secrets reseal` reads the
sealed key and the legacy reader keys from that file. The env key names of `sealed.keys` read the
same values: the CLI gives the command option `envFileValues`, and the shell wins. The column form
then reads section `db` as `lw db` does. When a `pg` section has no `url`, the `DATABASE_URL` of
the env file of `--env` fills it. `lw --env local` reads `.env.local`, and `lw --env staging` reads
the file of `dev.envFiles.named`. The command never prints a URL or a key.

## Key ids

The sealed box holds one or more keys by key id, in TS and in Python. `sealed.key` is the key
with the id `default`. `sealed.keys` maps more key ids to env key names, for example `{ k2026: 'SEAL_KEY_2026' }`. The TS box reads each named env key from the env
slice that the app binds as `SECRETS_ENV`. In a process that holds a sealing key, an unset or empty
env key fails boot with `secrets.sealed.key`, and the message names the env key, never a value.
Section "A process without a sealing key" gives the rule for a process that holds none.

The module reads no global env. A TS project binds the slice in a project provider:
`register(app) { app.instance(SECRETS_ENV, process.env) }`. The Python
`SecretsProvider(env=loaded.values)` reads the env keys from the loaded env slice
(`load_settings(...).values`) only. Without `SECRETS_ENV` or `env`, the slice is empty, so each env
key of `sealed.keys` is unset. BREAKING (0.8.0): neither language falls back to `process.env` or
`os.environ`. To migrate, bind `SECRETS_ENV` in TS, and pass `env=loaded.values` in Python with the
env key declared in the `env.toml` of the app.

| Key id | Stored form |
|---|---|
| `default` | `v1.<body>`, the form of a value without a key id |
| any other | `v2.<kid>.<body>` |

The body is base64url(nonce | ciphertext | tag) in both forms. A key id has 1 to 64 letters,
digits, `_` or `-`. `seal` uses the key of `sealed.current`. `open` reads the key id of the value
and uses that key. A key id with no key throws `secrets.sealed.unknown_key` with `keyId` in the
context, in both languages. `sealedKeyId(value)` (Python `key_id_of`) gives the key id of a value,
and `isCurrent(value)` (Python `is_current`) is true for a value of the current key id.

`derive` uses the key of `sealed.deriveKey`, so a new `current` keeps each derived value. Without
`current` or `deriveKey`, the key id is the only key, else `default`. Any other ring fails boot
until you set it. So a ring of `k2025` and `k2026` needs `deriveKey: 'k2025'`.
`fixtures/sealed-box/vectors.json` holds `v2.<kid>.` values that each side sealed, under `keyed`.

```ts
sealed: { key: env.FIELD_KEY, keys: { k2026: 'SEAL_KEY_2026' }, current: 'k2026', deriveKey: 'default', indexKey: env.FIELD_INDEX_KEY },
```

## Reseal plans

A project plan is a list of `ResealColumn` and `ResealTable` entries from
`launchwright.secrets`. `ResealColumn(table, column, read, context, id="id", json_path=(),
needs=None)` names one sealed column. `read(value, row)` opens a stored value and returns the plain
text. `context(row)` gives the AAD of the row.

| Field | Meaning |
|---|---|
| `id` | The column that identifies a row, or a tuple of columns for a composite id, such as `("tenant_id", "id")`. |
| `json_path` | The keys of a value nested in a JSON column, such as `("smtp", "password")`. The write changes that value only (`jsonb_set`) and keeps the rest of the document. A row without the path is skipped. A text column must hold JSON. A `json` column keeps its type, and Postgres writes the whole document again in the `jsonb` text form: the values stay, and the key order, the white space and duplicate keys can change. |
| `needs` | The columns that `read` and `context` use. With `needs` on each column of a table, the store reads only the id columns, the sealed columns and `needs`. Without it, the store reads every column. |

`ResealTable(table, setup=(), teardown=(), batch_size=None)` holds SQL for one table. `setup` runs
before the rows are read and `teardown` after the last write, in the transaction of the table. A
failure rolls both back. Use it, for example, to turn a trigger off for the reseal. `batch_size` sets
the rows of each fetch for this table, for example `50` for a table with wide rows. A `ResealTable`
without a `ResealColumn` of its table, or a second one, is `secrets.reseal.plan`. So is a
`batch_size` below 1.

```python
from launchwright.secrets import ResealColumn, ResealTable

RESEAL_PLAN = [
    ResealColumn(table="accounts", column="password_sealed", read=open_v1, context=lambda row: f"account:{row['id']}"),
    ResealColumn(table="settings", column="document", read=open_v1, context=lambda row: f"settings:{row['tenant_id']}:{row['id']}",
                 id=("tenant_id", "id"), json_path=("smtp", "password"), needs=()),
    ResealTable("settings", setup=("alter table settings disable trigger audit_settings",),
                teardown=("alter table settings enable trigger audit_settings",)),
]
```

```bash
lw secrets reseal --plan app.sealed:RESEAL_PLAN --app worker [--sync] [--dry-run]
lw secrets reseal --plan launchwright.secrets:ROTATE --columns app.sealed:RESEAL_PLAN --app worker [--sync] [--dry-run]
lw secrets reseal --plan app.sealed:RESEAL_PLAN --app worker.jobs [--sync] [--dry-run]
lw secrets reseal --plan app.sealed:RESEAL_PLAN --app worker --batch-size 200
```

`--batch-size <n>` sets the rows of each fetch for each table of the plan (default
`secrets.resealBatchSize`, 1000). The
`batch_size` of a `ResealTable` wins for its table. A value below 1 exits 2. `--batch-size` goes with
`--plan` only: the column form reads every row at once. In Python, `reseal(plan, box, store,
batch_size=n)` and `lw-secrets-reseal --batch-size n` do the same.

`--app` also takes `<app>.<process>`. The run then gets the env slice of that process, and it runs
in the folder of the app.

The plan form reads the Python app from `contracts/apps.json` (`lw contract` writes it). It writes
`secrets.sealed` and `db` of the project config to a JSON file with mode 0600 in a new temp folder.
Then it runs `uv run --no-sync lw-secrets-reseal --config <file> --plan <module:attr>` in the folder of the
app, with the env slice of the app, and removes the file. The CLI gives that env slice
(`appEnv` of the command options); without it, the command fails with `secrets.reseal.env`. An app
that is not a Python app fails with `secrets.reseal.app`. The command exits with the exit code of
Python. The console script `lw-secrets-reseal` also runs alone, with a JSON or TOML `--config`
file. It needs the `db` extra (`launchwright-secrets[db]`).

The run also passes `--env-file <file>`, the env file of `--env` relative to the project root (CLI
option `envFile`). A config error of Python names that file, for example
`invalid setting: Field required (module db, key db.url, env file .env.local)`. Without
`--env-file`, the error says that the values come from the `--config` file.

Before Python runs, the command checks each env key of `secrets.sealed.keys` in the env slice of
`--app`. A missing or malformed env key fails with `secrets.sealed.key` and exit code 1, and the
message names the config key, the env key, the app and the cause. It never holds a value.

| Cause | Message |
|---|---|
| missing | `secrets.sealed.keys.k1: the env key SEAL_KEY_2026 is missing from the env slice of --app worker. Name an app or process that env.toml gives SEAL_KEY_2026, or set SEAL_KEY_2026 in the env file.` |
| malformed | `secrets.sealed.keys.k1: the env key SEAL_KEY_2026 in the env slice of --app worker is malformed: the env key SEAL_KEY_2026 must be 32 bytes (base64), it is 12` |

A bare app gets the env keys of the modules of the app. When `env.toml` gives the sealing key to
processes only, name the process: `--app worker.jobs`. In both languages, the error
`secrets.sealed.<key> is invalid` of the sealed box ends with its cause, for example
`: the env key SEAL_KEY_2026 of key id k1 is not set`.

BREAKING: the run passes `--no-sync`, so a reseal never installs or removes a package in the venv of
the app. To migrate, run `uv sync` in the app before the reseal, or pass `--sync` to get the old
`uv run` with a venv sync.

1. Each table runs in one transaction. The rows are read with `FOR UPDATE` through a server-side
   cursor, `secrets.resealBatchSize` rows per fetch (`PostgresResealStore(url, schema, batch_size=...)`), or the size of
   `ResealTable.batch_size`, else `--batch-size`.
2. A null value, an empty value and a value with the current key id are skipped. A second run
   therefore changes nothing.
3. Each other value is opened by `read`, sealed with the AAD of `context`, and opened once more.
   The write changes the row only while the row still holds the value that was read.
4. A value that does not open rolls back its table and stops the run. The message names the
   table, the column and the row id, never a value. The exit code is 1.
   A database error (`secrets.reseal.db`) does the same. The output still lists the tables that
   committed before it.
5. `--dry-run` opens every value and writes nothing. It does not stop at a bad value: the report
   lists each one in `ResealReport.failures` (`failure` is the first), the output has one line per
   bad value, and the exit code is 1. A dry run also goes on after a table with a database error.
6. The output has one line per column with the rows read, sealed, skipped and failed. A column with
   a JSON path shows as `table.column#/key/key`.

A custom store implements `ResealStore.transaction(table, commit=...)`, which yields a `ResealRows`
with `execute(statement)`, `batches(columns, batch_size=None)` and
`write(column, row_id, old, new)`. The run passes `batch_size` only when the plan or the run sets
one, so a store whose `batches` takes `columns` only works without a batch size. `ResealTable`
is now the plan entry with `setup` and `teardown`. To migrate a store, rename its `ResealTable` type
to `ResealRows`, and replace `rows()` with `batches(columns)` and `execute(statement)`.

`ROTATE` (`ROTATE_PLAN` in TS) takes the columns of the `--columns` plan and opens each value with
the framework layout, under any key id of the ring. To rotate, set the new env key in
`sealed.keys`, point `sealed.current` at it, and keep `sealed.deriveKey` on the old key id. Then
run `ROTATE`, and keep the old key until it is done. Exit code 2 means bad input: a bad plan, a
missing `--columns` or a bad sealed box.

## Redaction

`redact(value, keys, { allow })` (Python `redact(value, keys, allow=...)`) returns a copy. An object
key is secret when one of its words is `password`, `secret`, `token`, `key` or `authorization`, or
that word with `s` (`SECRET_WORDS`, any case). `keyWords` (Python `key_words`) splits a key into
words on `_`, `-`, `.`, white space and camelCase boundaries, so `x-api-key`, `apiToken`, `APIKey`
and `db.password` are secret. A key that equals one of `keys` (any case) is secret too. A key in
`allow` (any case) is exempt from the word rule, but not from `keys`. Each secret key holds
`[redacted]`. It walks objects, arrays and Maps at any depth and marks a cycle as `[circular]`.

### Project lists

Config `secrets.redact.words` adds terms to the word rule, and `secrets.redact.allow` names whole
keys (any case) that the word rule leaves out. A term matches its words in a row, so `card number`
redacts `cardNumber` and `card_numbers`. The lists apply to every redaction of the process:

| Redaction | How it uses the lists |
|---|---|
| `redact` of this module | `SECRET_WORDS` plus `words`; `allow` plus the `allow` of the call. |
| The kernel logger (`jsonLogger`, `json_logger`) | `DEFAULT_REDACT` plus `words`; `allow` plus its own `allow` option. |
| The observe drivers (`redact`, `redactText` without `terms`) | `REDACT_TERMS` of observe plus `words`; `allow`. |
| Audit rows | Through `redact`; `audit.allow` adds to `allow`, and `audit.redact` stays secret. |

The kernel holds the lists, because the kernel logger cannot read section `secrets`. Register of
the secrets provider calls `setRedactLists(secrets.redact)` (Python `set_redact_lists`) in TS and
in Python. A line logged before register uses the lists of an earlier app, by default none. The
lists are one value per process. Each replica reads the same config, so each one sets the same
lists. A word without a letter or a digit fails boot with `kernel.redact.word`.

```ts
secrets: { redact: { words: ['otp', 'card number'], allow: ['sort_key', 'token_count'] } },
```

BREAKING: the match is by whole word, so a key such as `monkey`, `tokenizer` or `keyboard` is no
longer redacted, and neither is a joined lower-case key such as `apikey`. To migrate, rename such a
key with a separator (`api_key`), or pass it in `keys`. Put a key that is not secret, such as
`sort_key`, in `allow`.

## Config keys

Section `secrets`:

| Key | Default | Meaning |
|---|---|---|
| `default` | `file` | The driver that `driver()` returns. `none` selects no store: a store read throws `secrets.store.none`. |
| `drivers.<name>` | `{}` | The config of each driver. Boot builds each one. |
| `sealed.key` | none | 32 bytes, base64. The AES-256-GCM key with the key id `default`. |
| `sealed.keys.<kid>` | `{}` | The env key name of the key with key id `<kid>`, for example `SEAL_KEY_2026`. The env value is 32 bytes, base64. |
| `sealed.current` | the only key id, else `default` | The key id that seals new values. |
| `sealed.deriveKey` | the only key id, else `default` | The key id of `derive`. Keep it when `current` changes. |
| `sealed.indexKey` | none | 32 bytes, base64. The blind index key. It must differ from each key. Without it, `blindIndex` throws `secrets.sealed.no_index`. |
| `legacy.<name>` | `{}` | A legacy reader: `layout`, `key`, `keyEncoding` (`base64`). |
| `columns.<name>` | `{}` | A sealed column for `lw secrets reseal --configured`: `table`, `column`, `id`, `aad`, `aadFixed`, `from`, `plain` (section Configured columns). |
| `redact.words` | `[]` | Terms that every redaction adds to its word rule (section Project lists). |
| `redact.allow` | `[]` | Whole keys (any case) that the word rule of every redaction leaves out. |
| `resealTimeoutMs` | `3600000` | The budget of one `lw secrets reseal --plan` run. A longer run gets SIGTERM and fails with `secrets.reseal.timeout`. |
| `resealBatchSize` | `1000` | Python: the rows of each fetch of `lw secrets reseal` without `--batch-size`. |

A missing or bad key fails `app.boot()` with `BootError`. The message names the key, for example
`secrets.drivers.file.path`, and the env file. Without `sealed`, `SEALED_BOX` throws at first use.

### A process without a sealing key

`lw apps contract` adds `secrets` to each process that lists a module which requires it, such as
`audit`. Such a process needs the redact lists, and it seals nothing. Its env slice often holds no
sealing key. The rule is the same in TS and Python:

1. A process holds a sealing key when `sealed.key` is set, or when its env sets one or more env
   keys that `sealed.keys` names.
2. With `sealed` set and a sealing key in the process, boot builds the sealed box. A bad key, an
   unset env key of `sealed.keys` or a bad `current` fails boot with `secrets.sealed.key`.
3. With no sealing key in the process, boot does not build the box. The process boots, and
   `secrets.redact` applies. The first `app.get(SEALED_BOX)` (Python: the first `SealedBox`)
   throws `secrets.sealed.key` with `secrets.sealed.<key>` in the context, for example
   `secrets.sealed.keys.k2026`.
4. A module that seals resolves the box in its own boot, as `webhooks` and the TS `proxy` do. A
   process that lists such a module and holds no sealing key fails boot. The `BootError` names
   `secrets.sealed.key`, and its cause has the code `secrets.sealed.key`.

The env slice of a process declares its keys. To seal in a process, add the env key to its
`apps` list in `env.toml`.

## Example

```ts
import { createApp } from '@launchwrighthq/kernel';
import { redact, SEALED_BOX, SECRETS, secretsProvider } from '@launchwrighthq/secrets';

const app = createApp({
  providers: [secretsProvider],
  config: {
    secrets: {
      default: 'instance',
      drivers: { instance: { store: 'aws-ssm', path: '/myapp/prod/' }, file: { path: '.env.local' } },
      sealed: { key: env.FIELD_KEY, indexKey: env.FIELD_INDEX_KEY },
    },
  },
});
await app.boot();

const dbPassword = await app.get(SECRETS).driver().get('DB_PASSWORD');
const box = app.get(SEALED_BOX);
const row = { email: box.seal(email, `users.email:${id}`), emailIndex: box.blindIndex(email) };
log.info('login', redact({ user: id, headers }));
```

## Tests

```bash
pnpm --filter @launchwrighthq/secrets test
pnpm --filter @launchwrighthq/secrets typecheck
pnpm lw-test secrets
```

The AWS, IMDS, ECS and Infisical tests run against a local stub server (`ts/tests/support/stub-cloud.mts`).
No test calls a live service or needs a credential. To write new vectors, run each side with
`LW_TEST_WRITE_VECTORS=1`.

## Links

- Reference: [secrets](../../docs/site/reference/modules/secrets.md).
- Guide: [Secrets](../../docs/site/security/secrets.md).
