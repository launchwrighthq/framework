# Changelog of `kernel`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Fixes
- let tmpDir run in a hook after another test (d6d90fb)
- treat the Vite stub of an absent optional peer as not installed (b37b4c2)

## 0.40.0 (2026-12-22)

### Features
- read the layer order and the copied paths of a Dockerfile (4bb6eac)

### Fixes
- name the secret URL parameters once and find a missing optional peer of a bundler (fea01e9)

## 0.36.0 (2026-12-17)

### Fixes
- move looksSecret to kernel/fs and widen it (db0afe9)

## 0.32.0 (2026-12-15)

### Other changes
- hold the one Ed25519 initData check and call it from auth (ade336c)

## 0.26.0 (2026-12-13)

### Features
- type the check.ignore key of the project config (90f13eb)

## 0.24.0 (2026-12-11)

### Breaking changes
- emit events in the change transaction (cbebc92)

### Features
- add the ip and driver subpaths and move the IP parser out of http (90a0a3e)

## 0.19.1 (2026-12-07)

### Fixes
- set zod jitless in a page before any schema is built (29e5f3a)

## 0.17.0 (2026-12-04)

### Features
- make every driver config schema strict and turn more policy constants into config keys
- stream and post forms through the provider request helper and move llm onto it
- list the shared operations, share drift vectors and send provider calls through one helper
- make every config section strict and register the policy constants as config keys
- add decorate, open test service kinds, and give Python the provider and signature helpers

### Fixes
- keep the trace store out of edge and browser bundles

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
