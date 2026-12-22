# Changelog of `storage`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.40.0 (2026-12-22)

### Fixes
- never reuse an upload id and give an etag in the local driver (7eddb82)

## 0.35.0 (2026-12-16)

### Features
- add a conditional put that refuses an existing key (808347e)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
