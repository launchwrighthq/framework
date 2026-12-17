# Changelog of `assets`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.36.0 (2026-12-17)

### Fixes
- refuse a file that looks like a secret (a8c6925)

## 0.34.0 (2026-12-15)

### Features
- add lw assets to sync shared project data with a store (efe617f)

### Fixes
- skip tracked files, guard lock paths and symlinks, push to bunny, status without keys (20d3cbd)
