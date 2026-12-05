---
title: Backup Restore
sources:
  - modules/deploy/ts/src/services/backup.mts
  - modules/deploy/ts/src/services/backup-restore.mts
  - modules/deploy/ts/src/commands/deploy.command.mts
synced:
  commit: 1c9f602f6
  hash: sha256:91b9075a4335116de0c1ed3ec1a216e20d3bbbab1735e8102a84b4140f0a95ce
---

# Backup Restore

- [Introduction](#introduction)
- [Restoring a Copy](#restoring-a-copy)
- [A Database That Holds Tables](#a-database-that-holds-tables)
- [Without Local Postgres Tools](#without-local-postgres-tools)
- [Errors](#errors)
- [Testing a Restore](#testing-a-restore)
- [Reference](#reference)

## Introduction {#introduction}

`lw deploy backup [target]` installs an encrypted backup unit on each node of a compose target
(see [Backups](/getting-started/deployment#backups)). Each night it writes a file such as
`app-db-20260501T033000Z.dump.gpg`: a `pg_dump -Fc` that gpg encrypts with the release env key
`BACKUP_ENCRYPTION_KEY`. `lw deploy backup restore` decrypts such a file and restores it into a
database.

## Restoring a Copy {#restoring-a-copy}

Copy the file from the node or from the bucket to your machine, then run:

```bash
lw deploy backup restore app-db-20260501T033000Z.dump.gpg \
  --into postgres://app:secret@db.internal:5432/app_restore --env production
```

The command reads the passphrase from `BACKUP_ENCRYPTION_KEY` of the env file of `--env`.
`--key-name <KEY>` names another key. The passphrase goes to gpg on file descriptor 3, and the
database password goes in `PGPASSWORD`, so neither shows in the process list. pg_restore runs
with `--no-owner`, `--no-privileges`, `--exit-on-error` and `--single-transaction`: a failed
restore leaves the target as it was. The command prints the count of tables before and after.

The role of `--into` must be able to create each object of the copy. An extension that a
superuser created in the source database, such as `vector`, comes with a `COMMENT ON EXTENSION`
that only its owner may run. Restore such a copy as the owner of the extension.

## A Database That Holds Tables {#a-database-that-holds-tables}

The command refuses a target database that holds tables, with `deploy.restore.not-empty`.
Restore into a new database, check it, and then switch the app to it. `--replace` restores over
the tables that are there: pg_restore drops each object of the copy first (`--clean
--if-exists`). Tables that the copy does not hold stay.

## Without Local Postgres Tools {#without-local-postgres-tools}

The command runs `psql` and `pg_restore` of your machine. Their major version must be at least
the version of `pg_dump` in the backup unit (`database.image`, default `postgres:17-alpine`).
`--image postgres:17-alpine` runs both through Docker on the host network. The libpq keys pass to
the container by name only.

## Errors {#errors}

| Code | Exit | Cause |
|---|---|---|
| `deploy.restore.file` | 2 | The file name does not end in `.dump.gpg`. |
| `deploy.restore.key` | 2 | The key is not set in the env file, or it is shorter than 32 characters. |
| `deploy.restore.url` | 2 | `--into` is not a `postgres://` URL with a host and a database. |
| `deploy.restore.connect` | 2 | psql cannot read the tables of the target. |
| `deploy.restore.not-empty` | 2 | The target holds tables and `--replace` is absent. |
| `deploy.restore.failed` | 1 | gpg or pg_restore failed. The message holds their last error line. |

## Testing a Restore {#testing-a-restore}

A backup with no tested restore is not a backup. The framework test
`modules/deploy/ts/tests/integration/services/backup-restore.test.mts` runs the real backup script
against a seeded database, restores the copy into an empty database, and compares the row count
of each table. Restore a production copy into a scratch database on a schedule, and compare the
counts of your main tables in the same way.

## Reference {#reference}

- [Module deploy](../reference/modules/deploy.md): the config keys, the commands and the exports.
- [Deployment](../getting-started/deployment.md#backups): the backup unit of a compose target.
