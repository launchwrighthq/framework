---
title: Upgrade Guide
sources: []
synced:
  commit: 2f1370342
  hash: sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
---

# Upgrade Guide

- [Upgrading a Project](#upgrading-a-project)
  - [Codemods](#codemods)
  - [Data Backfills](#data-backfills)
- [The Page of a Release](#the-page-of-a-release)
- [Releases](#releases)

## Upgrading a Project {#upgrading-a-project}

`lw upgrade` moves a project to a new framework version. Run it in the project root, on a clean
git checkout, so you can read the diff of each codemod:

```bash
lw upgrade --to 0.2.0
git diff
```

The command runs these steps:

1. It sets every `@launchwrighthq/*` range in `package.json` to `^<version>`.
2. It runs the codemods of each version after the current one, up to the target, in version
   order. Inside one version, the files run in file name order.
3. It installs the packages.
4. It runs the data backfill of each installed module for each version in the same range.

Without `--to`, the target is the version of the `lw` CLI that runs the command.

| Option | What it does |
|---|---|
| `--to <version>` | The target version, such as `0.2.0` or `v0.2.0`. |
| `--no-install` | Runs no package install. |
| `--no-backfill` | Runs no backfill. Run the backfills later with `--backfills-from`. |
| `--backfills-from <version>` | Bumps nothing. Runs each backfill after `<version>`, up to the installed version, that the database has not run. |

Read the release page of each version between the current one and the target before you start.
A page lists the steps that no codemod can do.

### Codemods {#codemods}

A codemod changes the files of a project for one breaking change. It is the default export of a
file in `codemods/<version>/` of the framework. It gets `{ root, from, to, out }`, edits files
under `root`, and reports each change with `out`:

```js
/** @param {{ root: string, from: string, to: string, out: (line: string) => void }} ctx */
export default async function sample(ctx) {
  ctx.out(`0.1.0 sample: no change in ${ctx.root}`);
}
```

Each codemod must be safe to run twice.

### Data Backfills {#data-backfills}

A data backfill changes the rows of a module for one version. It is the file
`upgrades/<version>.mts` of a module package. `lw upgrade` boots the app of the module, runs the
backfill in one transaction, and records it in the table `db_upgrades`. So a backfill runs once
per database.

Each deployed environment has its own database. Run the backfills there after the deploy:

```bash
lw --env production upgrade --backfills-from 0.1.0
```

A backfill that ran before prints `backfill <module> <version> ran before; skipped`.

## The Page of a Release {#the-page-of-a-release}

Each release with a change that a project must act on has one page. The page starts with the
version and its date. Then it has one section per breaking change:

| Part | Content |
|---|---|
| What changed | The old behavior, the new behavior, and the modules it touches. |
| Codemod | The file in `codemods/<version>/`, or "none". |
| Manual steps | A numbered list of the steps that the codemod does not do. |
| Check | A command that shows the project is on the new behavior. |

## Releases {#releases}

| Version | Page |
|---|---|
| 0.17.0 | [Upgrade to 0.17.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.17.0.md) |
| 0.18.0 | [Upgrade to 0.18.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.18.0.md) |
| 0.20.0 | [Upgrade to 0.20.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.20.0.md) |
| 0.21.0 | [Upgrade to 0.21.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.21.0.md) |
| 0.22.0 | [Upgrade to 0.22.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.22.0.md) |
| 0.23.0 | [Upgrade to 0.23.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.23.0.md) |
| 0.24.0 | [Upgrade to 0.24.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.24.0.md) |
| 0.25.0 | [Upgrade to 0.25.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.25.0.md) |
| 0.28.0 | [Upgrade to 0.28.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.28.0.md) |
| 0.35.0 | [Upgrade to 0.35.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.35.0.md) |
| 0.37.0 | [Upgrade to 0.37.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.37.0.md) |
| 0.38.0 | [Upgrade to 0.38.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.38.0.md) |
| 0.40.0 | [Upgrade to 0.40.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.40.0.md) |
| 0.41.0 | [Upgrade to 0.41.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.41.0.md) |

The [Release Notes](release-notes.md) link the changelog of each module.
