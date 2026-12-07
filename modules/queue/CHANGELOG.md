# Changelog of `queue`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.19.2 (2026-12-07)

### Fixes
- stop a handler past the drain when the process ignores SIGINT (678ab39)

## 0.19.1 (2026-12-07)

### Fixes
- give each app its own scheduler lock (497470e)

## 0.19.0 (2026-12-07)

### Fixes
- give each app its own scheduler lock (497470e)

## 0.17.0 (2026-12-04)

### Features
- wait for locks without a connection, load broker SDKs lazily, and add job-end events

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
