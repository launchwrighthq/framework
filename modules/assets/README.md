# assets

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `assets` module shares project data that git must not hold, such as experiment run outputs,
seed media and training sets. A set is a list of repository folders. `lw assets` moves a set
between the checkout and a store, which is a `storage` driver.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/assets` | `import { assetsConfig, renderLock } from '@launchwrighthq/assets'` |

## Commands

| Command | Does |
|---|---|
| `lw assets status [set ...]` | For each set: new, changed, same and conflicting files, both ways, with byte counts. Reads only. A locked set is checked against `assets.lock` with no store read, so it needs no credentials. |
| `lw assets pull [set ...] [--apply] [--force]` | Downloads what the checkout lacks or holds older. |
| `lw assets push [set ...] [--apply] [--force]` | Uploads what the store lacks or holds older. |
| `lw assets lock [set ...]` | Locked sets only: hashes the files on disk into `assets.lock`. |
| `lw assets verify [set ...]` | Locked sets only: hashes each local file against the lock. |

No set name means every set. `pull` and `push` are a dry run without `--apply`, and the report
ends with the count of files to move. No command deletes an object or a file. An unknown set name
exits 2 and lists the sets. A conflict, a missing credential, a missing blob, a refused key or
file, or a failed transfer exits 1.

## Config

```ts
modules: {
  assets: {
    stores: {
      exp:  { driver: 's3', endpoint: 'https://<account>.eu.r2.cloudflarestorage.com', bucket: 'team-exp', region: 'auto' },
      seed: { driver: 's3', endpoint: 'https://<account>.eu.r2.cloudflarestorage.com', bucket: 'team-seed', prefix: 'seed' },
      nas:  { driver: 'local', root: '/mnt/team/assets' },
    },
    sets: {
      'lab-runs': { paths: ['lab/*/runs'], store: 'exp', mode: 'mirror' },
      'training': { paths: ['apps/ml/data/training'], store: 'seed', mode: 'locked' },
    },
  },
},
```

- A store takes the options of its `storage` driver (`s3`, `local`, `bunny`, `fake`) without the
  credentials, plus an optional key `prefix`. A store name is lower case letters and digits.
- A set name is lower case letters, digits and `-`. `paths` are repository folder globs with `*`
  and `?`. A path that leaves the repository fails the config check.
- A file or folder whose name starts with `.` is never part of a set, and neither is a file that
  git tracks. The set syncs its other files. Each command reads the tracked files with one
  `git ls-files` call. A store object at a tracked path is skipped and listed.
- A file whose name looks like a key or a secret is never part of a set either: `.env` and
  `.env.*` (not a `.env*.example` template), `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.secret`,
  `id_rsa`, `id_ed25519`, `id_ecdsa`, `.netrc`, `.npmrc`, `.git-credentials` and
  `credentials.json` (`looksSecret` of `@launchwrighthq/kernel/fs`). `status`, `push` and `lock`
  list each one as refused, and `push` and `lock` exit 1. A pull never writes over one.

| Key | Default | Meaning |
|---|---|---|
| `stores.<name>` | `{}` | One store: `driver` (`s3`, `local`, `bunny` or `fake`), the options of that storage driver without the credentials, and an optional key `prefix`. |
| `sets.<name>` | `{}` | One set: `paths` (repository folder globs), `store` (a name of `stores`) and `mode` (`mirror` or `locked`). |

## Credentials

| Store driver | Env keys |
|---|---|
| `s3` | `ASSETS_<STORE>_ACCESS_KEY_ID`, `ASSETS_<STORE>_SECRET_ACCESS_KEY` |
| `bunny` | `ASSETS_<STORE>_SECRET_ACCESS_KEY`, the storage zone password |
| `local`, `fake` | none |

`<STORE>` is the store name in upper case. The keys have the env scope `tool`: a developer keeps
them in `.env.local`, CI in `.env.ci`, and no app or deploy gets them. The command reads the env
file of `lw --env <name>`, `.env.local` by default. In a worktree, a key that its env file leaves
empty comes from the same env file of the main checkout. A missing key stops the command before
any transfer. The message names the keys, the env file and `lw env pull`, and never a value.

## Mirror mode

The object key is `<prefix>/<repository path>`. Each push writes the user metadata `sha256`. A
`bunny` store keeps no user metadata: a push sends none, and the store version and the SHA-256 of
an object are the checksum that the store lists. Each checkout keeps its sync state in
`.lw/assets/state.json`: per key, the SHA-256 and the store version (the ETag, else the `sha256`
metadata) at the last pull or push.

| Case | Push | Pull |
|---|---|---|
| Only local | upload | nothing |
| Only in the store | nothing (listed as kept) | download |
| Both, same bytes | nothing | nothing |
| Local changed since last sync, store unchanged | upload | refuse: conflict |
| Store changed since last sync, local unchanged | refuse: conflict | download |
| Both changed, or no sync record and bytes differ | refuse: conflict | refuse: conflict |

`--force` turns each refused case of that command into its transfer, and the report lists each file
that it overwrites. A relative symlink whose target stays inside its set folder travels as the
object `<link>.symlink`, which holds the target, and pull makes the symlink again. A symlink that
leaves the set folder is skipped and listed. Pull refuses a key that is no plain repository path,
and a write where a folder below the set folder on the way to the file is a symlink. It writes
nothing for a refused file, lists it and exits 1.

## Locked mode

`assets.lock` sits at the repository root, in git, in the `weights.lock` format: `version = 1`,
then one `[[set]]` per locked set with `name`, `source = "assets:<store>"` and `files`, each with
`path`, `size` and `sha256`. `lw assets lock` rewrites the entries of its sets and keeps the
others. Blobs sit at `<prefix>/sha256/<hex>`, the layout of the weights mirror, so
`lw-weights fetch --lock assets.lock <set>` fetches a set on a GPU host.

| Command | Locked behavior |
|---|---|
| push | Uploads each blob that the store lacks, one `head` per blob. Never overwrites. Refuses when a local file differs from the lock. |
| pull | Writes each file whose local bytes differ from the lock, after a SHA-256 check. Refuses to replace a local file that differs from the lock without `--force`. Lists each file whose blob the store lacks, after the others land. Refuses a lock path that is no plain repository path, lies outside the set paths, or passes a symlink below its set folder: it writes nothing for that file and exits 1. |
| verify | Hashes every file. Exit 1 lists the files that differ or are missing. |

A pulled blob lands in `<main checkout>/.lw/assets/blobs/sha256/<hex>` and reaches the set path as
a hard link, or as a copy across file systems. Every worktree shares the cache, so a new worktree
pulls a locked set with no store read. Pull hashes a cached blob before it links it, and fetches a
blob with the wrong hash again.

## Transfers

Hashing and transfers stream, so no file is read whole into memory. A file upload is a stream, and
the `s3` driver sends a stream larger than its part size in parts. At most 8 transfers run at once.
A download goes to `<file>.part` and is renamed into place after its hash check, so an interrupted
download leaves no file at the set path.

## Setup

`lw add assets` adds the module, an empty `assets` section, and `.lw/` to `.gitignore` when the file
lacks the line.
