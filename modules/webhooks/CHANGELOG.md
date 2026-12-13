# Changelog of `webhooks`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.26.0 (2026-12-13)

### Features
- add retry.scheduleMs, disableReasons, a patch disabledReason and a root payload envelope (29a4d46)

## 0.24.0 (2026-12-11)

### Breaking changes
- emit events in the change transaction (cbebc92)

## 0.18.0 (2026-12-06)

### Fixes
- refuse a whsec secret with extra base64 padding on every Python (88781c4)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
