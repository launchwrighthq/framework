# Changelog of `gpu`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.28.1 (2026-12-14)

### Fixes
- release the hosts above a lowered max at once (35e97e7)

## 0.24.0 (2026-12-11)

### Breaking changes
- remove a released host from the tailnet and keep its key out of argv (95b03ab)

## 0.22.0 (2026-12-11)

### Features
- let a rented host join the tailnet of the broker (e1f99b7)

## 0.18.0 (2026-12-06)

### Features
- add a version per service and the plan from recipe tags (7991226)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
