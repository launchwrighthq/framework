---
title: Project Assets
sources:
  - modules/assets/README.md
  - modules/assets/module.toml
  - modules/assets/env.toml
  - modules/assets/ts/src/config.mts
  - modules/assets/ts/src/provider.mts
  - modules/assets/ts/src/index.mts
  - modules/assets/ts/src/commands/*.mts
  - modules/assets/ts/src/services/*.mts
synced:
  commit: efe617fcd
  hash: sha256:faa5f3c5e6e4a9df5570ba8d3ec5c165f76585f64725041f088905e2e4025c54
---

# Project Assets

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
  - [Stores](#stores)
  - [Sets](#sets)
- [Store Keys](#store-keys)
- [Moving a Set](#moving-a-set)
- [Mirror Sets](#mirror-sets)
  - [Conflicts](#conflicts)
  - [Symlinks](#symlinks)
- [Locked Sets](#locked-sets)
  - [The Blob Cache](#the-blob-cache)
  - [Fetching a Locked Set on a GPU Host](#fetching-a-locked-set-on-a-gpu-host)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A project often keeps large data that every developer needs and git must not hold: experiment run
outputs, seed media, training sets and downloads. The `assets` module moves that data between a
checkout and a store. A set is a list of repository folders. A store is a driver of the
[File Storage](file-storage.md) module: S3 or an S3-compatible store, Bunny Storage, a local folder
or the fake driver.

A set has one of two modes:

| Mode | The store holds | Use |
|---|---|---|
| `mirror` | The newest copy of each file, under its repository path. | Files that change all the time, such as lab run outputs. |
| `locked` | Each file by its sha256. `assets.lock` in git pins the bytes. | Files that must reproduce, such as seed media and training sets. |

The `podcasts` project shares the run outputs of its lab experiments with a mirror set, and locks
the audio clips of its seed data and its training set.

## Adding the Module {#adding-the-module}

```bash
lw add assets
```

`lw add` writes the entry `modules.assets` with an empty section `{ stores: {}, sets: {} }`, and
adds the line `.lw/` to `.gitignore` when the file lacks it. Each checkout keeps its sync state and
its blob cache in `.lw/assets/`. The module adds no table and no route. Only `lw assets` moves data.

## Configuration {#configuration}

The config section is `assets`. It lives in `launchwright.config.ts`, in git, so a clone shows
where its data lives. Only the credentials of a store are secret, and they live in an env file:

```ts
modules: {
  assets: {
    stores: {
      exp:  { driver: 's3', endpoint: 'https://<account>.eu.r2.cloudflarestorage.com', bucket: 'podcasts-exp', region: 'auto' },
      seed: { driver: 's3', endpoint: 'https://<account>.eu.r2.cloudflarestorage.com', bucket: 'podcasts-seed', prefix: 'assets' },
    },
    sets: {
      'lab-runs': { paths: ['lab/*/runs'], store: 'exp', mode: 'mirror' },
      'seed-audio': { paths: ['seed/audio'], store: 'seed', mode: 'locked' },
      'training': { paths: ['apps/ml/data/training'], store: 'seed', mode: 'locked' },
    },
  },
},
```

Replace the placeholder `<account>` with the account id of the store. A bad section fails the
command with `assets.config`, which names the field, for example
`config key "assets.sets.training.store" names the unknown store "gone"; stores: exp, seed`.

### Stores {#stores}

A store takes the options of its storage driver without the credentials, plus an optional `prefix`.
The command builds the driver itself, so a store needs no `storage` section.

| Driver | Options |
|---|---|
| `s3` | `bucket`, and `region`, `endpoint`, `forcePathStyle`, `partSize`, `timeoutMs` |
| `local` | `root`, a folder relative to the project root |
| `bunny` | `zone`, and `region`, `endpoint`, `timeoutMs` |
| `fake` | none; the objects stay in memory for one command |

A store name is lower case letters and digits, because the env keys of the store use it in upper
case. `prefix` is storage key segments joined by `/`, with no `/` at either end.

### Sets {#sets}

| Key | Meaning |
|---|---|
| `paths` | Repository folder globs with `*` and `?`, for example `lab/*/runs`. |
| `store` | The name of a store of `stores`. |
| `mode` | `mirror` or `locked`. |

A set name is lower case letters, digits and `-`. A path that leaves the repository fails the
config check. A folder whose real path leaves the repository fails with `assets.path.outside`. A
file or a folder whose name starts with `.` is never part of a set.

A file that git tracks is never part of a set either. The set skips it and syncs its other files,
so a run folder can keep its `run.json` in git and its outputs in the store. Each command reads
the tracked files with one `git ls-files` call. A store object at a tracked path is skipped and
listed, so a pull never replaces a tracked file. Add the outputs of a set folder to `.gitignore`.

## Store Keys {#store-keys}

| Store driver | Env keys |
|---|---|
| `s3` | `ASSETS_<STORE>_ACCESS_KEY_ID`, `ASSETS_<STORE>_SECRET_ACCESS_KEY` |
| `bunny` | `ASSETS_<STORE>_SECRET_ACCESS_KEY`, the storage zone password |
| `local`, `fake` | none |

`<STORE>` is the store name in upper case, so the store `exp` reads `ASSETS_EXP_ACCESS_KEY_ID`. The
keys have the env key scope `tool`: a developer keeps them in `.env.local`, CI keeps them in
`.env.ci`, and no app or deploy gets them. [Key Scope](../getting-started/environment.md#key-scope)
gives the rules of the scope.

The command reads the env file of `lw --env <name>`, `.env.local` by default:

```bash
lw assets pull                  # .env.local
lw --env ci assets pull         # .env.ci
```

In a git worktree, a key that the env file of the worktree leaves empty comes from the same env
file of the main checkout. No other key comes from there. A missing key stops the command before
any transfer with `assets.credentials.missing`. The message names the keys, the env file and
`lw env pull`, and never a value.

## Moving a Set {#moving-a-set}

| Command | Does |
|---|---|
| `lw assets status [set ...]` | For each set: new, changed, same and conflicting files, both ways, with byte counts. Reads only. A locked set is checked against `assets.lock` with no store read, so it needs no credentials. |
| `lw assets pull [set ...] [--apply] [--force]` | Downloads what the checkout lacks or holds older. |
| `lw assets push [set ...] [--apply] [--force]` | Uploads what the store lacks or holds older. |
| `lw assets lock [set ...]` | Locked sets only: hashes the files on disk into `assets.lock`. |
| `lw assets verify [set ...]` | Locked sets only: hashes each local file against `assets.lock`. |

No set name means every set. `pull` and `push` are a dry run without `--apply`. The last line gives
the count to move:

```text
lab-runs (mirror, store exp): 2 files to upload (1.4 MB), 0 in conflict
  upload    lab/intro-voice/runs/20260101-1200-00000000/out/take-1.wav  1.4 MB
  upload    lab/intro-voice/runs/latest  22 B
dry run: 2 files to move (1.4 MB); add --apply to move them
```

No command deletes an object or a local file. A download goes to `<file>.part` and gets its name
after the hash check, so an interrupted download leaves no file at the set path. Hashing and
transfers stream, so no file is read whole into memory. The `s3` driver sends a file larger than
its part size in parts. At most 8 transfers run at once.

| Exit code | When |
|---|---|
| 0 | Success. `status` always exits 0. |
| 1 | A conflict, a missing credential, a missing blob, a refused key, a failed transfer, or a `verify` difference. |
| 2 | A usage error, or a set name that matches no set. The message lists the sets. |

## Mirror Sets {#mirror-sets}

The object key of a file is `<prefix>/<repository path>`. Each push writes the user metadata
`sha256`. Each checkout keeps its sync state in `.lw/assets/state.json`: per key, the sha256 and
the store version at the last pull or push. The store version is the ETag, else the `sha256`
metadata, so a multipart ETag does not break the check. A `bunny` store keeps no user metadata,
so a push sends none. The checksum that Bunny lists is the store version and the sha256 of the
object.

### Conflicts {#conflicts}

| Case | Push | Pull |
|---|---|---|
| Only local | upload | nothing |
| Only in the store | nothing (listed as kept) | download |
| Both, same bytes | nothing | nothing |
| Local changed since last sync, store unchanged | upload | refuse: conflict |
| Store changed since last sync, local unchanged | refuse: conflict | download |
| Both changed, or no sync record and bytes differ | refuse: conflict | refuse: conflict |

A push never overwrites the work of another developer without `--force`. `--force` turns each
refused case of that command into its transfer, and the report lists each file that it overwrites.
Pull refuses a store key with a `..` segment, a `.` segment or another form that is no plain
repository path, and writes nothing for it. Pull also refuses a file when a folder between the set
folder and the file is a symlink, because the write would land where the symlink points. Each
refused file is listed, and the command exits 1.

### Symlinks {#symlinks}

A relative symlink whose target stays inside its set folder travels as the object
`<link>.symlink`, which holds the target. Pull makes the symlink again, so `runs/latest` keeps
pointing at the newest run. A symlink that leaves the set folder is skipped and listed.

## Locked Sets {#locked-sets}

`lw assets lock` hashes the files of each locked set into `assets.lock` at the repository root.
It rewrites the entries of its sets and keeps the others. Commit the file, so a reviewer sees each
change of the data:

```toml
# Generated by `lw assets lock`. Each file pins its size and sha256.
version = 1

[[set]]
name = "seed-audio"
source = "assets:seed"
files = [
  { path = "seed/audio/intro.mp3", size = 48213, sha256 = "<64 hex>" },
]
```

The file uses the `weights.lock` format of the [Model Weights](../ai/model-weights.md) module, with
`source = "assets:<store>"`. Each path is a repository path. A blob sits at
`<prefix>/sha256/<hex>` in the store.

| Command | Locked behavior |
|---|---|
| push | Uploads each blob that the store lacks, with one `head` per blob. Never overwrites. Refuses when a local file differs from the lock. |
| pull | Writes each file whose local bytes differ from the lock, after a sha256 check. Refuses to replace a local file that differs from the lock without `--force`. Lists each file whose blob the store lacks, after the others land. Refuses a lock path that is no plain repository path, lies outside the set paths, or passes a symlink below its set folder: it writes nothing for that file and exits 1. |
| verify | Hashes every file. Exit 1 lists the files that differ or are missing. |

### The Blob Cache {#the-blob-cache}

A pulled blob lands in `<main checkout>/.lw/assets/blobs/sha256/<hex>` and reaches the set path as
a hard link. Across file systems it is a copy. Every worktree of the repository shares the cache,
so a new worktree pulls a locked set with no store read. An editor that writes a file in place
changes the cached blob too, so pull hashes a cached blob before it links it, and fetches a blob
with the wrong hash again.

### Fetching a Locked Set on a GPU Host {#fetching-a-locked-set-on-a-gpu-host}

A GPU host holds no assets key. `lw-weights fetch` reads `assets.lock` as a weights lock, and its
mirror reads the blobs where `lw assets push` put them. Give the store a `prefix`, and set
`weights.mirror.prefix` to the same value:

```bash
lw gpu weights --config lw.toml --lock assets.lock fetch training
```

The fetch goes through the broker when the broker mirror is the asset store, or through a mirror
config with a scoped read key. [Model Weights](../ai/model-weights.md#fetching-weights) describes
the cache and the sources.

## Testing {#testing}

A test runs the command with a `fake` or a `local` store, which need no key. The `local` root is
relative to the project root, so a test project keeps its store in its own `.lw/`:

```ts
assets: {
  stores: { team: { driver: 'local', root: '.lw/assets-store' } },
  sets: {
    'lab-runs': { paths: ['lab/*/runs'], store: 'team', mode: 'mirror' },
    seed: { paths: ['data/seed'], store: 'team', mode: 'locked' },
  },
},
```

The playground has this section. Its test `tests/integration/assets.test.mts` runs `lw assets
status`, `push --apply`, `pull --apply` and `verify` on a scratch copy of the project.

## Reference {#reference}

- [Module assets](../reference/modules/assets.md): every config key, export and command.
- [File Storage](file-storage.md): the drivers of a store.
- [Environment](../getting-started/environment.md#key-scope): the env key scope `tool`.
- [Model Weights](../ai/model-weights.md): the lock format and the GPU fetch.
- [Lab](lab.md#sharing-runs): sharing run outputs with a mirror set.
