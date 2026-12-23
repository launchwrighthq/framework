# Changelog of `ratelimit`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Features
- a limit per call, a closed policy and refunds of committed quotas (8a911a6)

## 0.39.0 (2026-12-20)

### Features
- take inside the caller's transaction, and a limit per subject (44c5129)

## 0.24.0 (2026-12-11)

### Breaking changes
- emit events in the change transaction (cbebc92)

## 0.18.0 (2026-12-06)

### Fixes
- count a waiting take into the open anchored window (ef0830f)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
