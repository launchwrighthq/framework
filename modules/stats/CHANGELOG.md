# Changelog of `stats`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.40.0 (2026-12-22)

### Fixes
- count rollups over a tenant table (babc016)

## 0.38.0 (2026-12-19)

### Features
- sources added in register, the trigger gate step, integration tests, docs and the guide page (43a70c0)
- engine, snapshots, account hooks, provider, jobs and lw stats (cdac892)
- postgres and fake storage drivers with the contract suite (f2bd0c6)
- declared rollups, custom sources and generated mark triggers (9b405c9)
- module skeleton, tables, shared types and the driver contract (f9b4b9e)

### Other changes
- import the shared types from services and add the contract cases file (a80aa12)
