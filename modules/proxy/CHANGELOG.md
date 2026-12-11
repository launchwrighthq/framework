# Changelog of `proxy`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.24.0 (2026-12-11)

### Fixes
- read the probe body through a structural reader and wrap a long test line (b858841)
- type the capped probe body for the browser and Node stream types (3079b67)

## 0.18.0 (2026-12-06)

### Features
- return the token and the status of a probe (2ac4c40)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
