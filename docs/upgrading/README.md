# Upgrade notes

Each release with a change that a project must act on has one page here: `<version>.md`. The page
lists each breaking change, the codemod that `lw upgrade` runs for it, and the steps that no codemod
can do.

## How an upgrade runs

1. `lw upgrade --to <version>` sets every `@launchwrighthq/*` range in `package.json` to
   `^<version>`.
2. It runs the codemods of each version after the current one, up to the target, in version order.
   Inside one version, the files run in file name order.
3. It installs the packages. `--no-install` skips this step.

A codemod is the default export of a file in `codemods/<version>/`. It gets
`{ root, from, to, out }`, edits files under `root`, and reports each change with `out`. A codemod
must be safe to run twice. A data backfill of a module is
`modules/<m>/ts/upgrades/<version>.mts`.

## A page for a release

Start each page with the version and the line `Date: not released yet.` The release commit
writes the release date into that line. Then write one section per breaking change:

| Part | Content |
|---|---|
| What changed | The old behavior, the new behavior, and the modules it touches. |
| Codemod | The file in `codemods/<version>/`, or "none". |
| Manual steps | A numbered list of the steps that the codemod does not do. |
| Check | A command that shows the project is on the new behavior. |

`pnpm lw-release` of the framework refuses a release with a breaking commit until
`docs/upgrading/<version>.md` exists, with `release.upgrade.missing`. The dry run refuses it too.
Write and commit the page before you run the release.

## Releases

| Version | Page |
|---|---|
| 0.17.0 | [0.17.0.md](0.17.0.md) |
| 0.18.0 | [0.18.0.md](0.18.0.md) |
| 0.20.0 | [0.20.0.md](0.20.0.md) |
| 0.21.0 | [0.21.0.md](0.21.0.md) |
| 0.22.0 | [0.22.0.md](0.22.0.md) |
| 0.23.0 | [0.23.0.md](0.23.0.md) |
| 0.24.0 | [0.24.0.md](0.24.0.md) |
| 0.25.0 | [0.25.0.md](0.25.0.md) |
| 0.28.0 | [0.28.0.md](0.28.0.md) |
| 0.35.0 | [0.35.0.md](0.35.0.md) |
| 0.37.0 | [0.37.0.md](0.37.0.md) |
| 0.38.0 | [0.38.0.md](0.38.0.md) |
| 0.40.0 | [0.40.0.md](0.40.0.md) |
| 0.41.0 | [0.41.0.md](0.41.0.md) |
