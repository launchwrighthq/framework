# Changelog of `approvals`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Features
- reject an approved open request, and show its detail and input (5a8d2ee)

## 0.32.0 (2026-12-15)

### Features
- keep a request open after approval until its owner closes it (45ba30f)

## 0.31.0 (2026-12-14)

### Features
- send a notice of a new request to each holder of its operator leaf, once (68376a3)

## 0.24.0 (2026-12-11)

### Breaking changes
- emit events in the change transaction (cbebc92)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
