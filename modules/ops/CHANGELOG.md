# Changelog of `ops`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.35.0 (2026-12-16)

### Features
- status messages with one emoji and sections one empty line apart (2c3279c)

## 0.32.0 (2026-12-15)

### Features
- structured status messages with severity emoji, hashtags and a mute key (2c7b3ab)

### Fixes
- status app boot, queue worker, resolve race, VictoriaLogs check, workers.dev subdomain (25b9ca1)

## 0.31.0 (2026-12-14)

### Fixes
- retention test without a clock jump, key-in-URL and edge build docs (d856eac)

## 0.29.0 (2026-12-14)

### Features
- status app commands, inbound routes, app template, discovery and docs (991d79c)
- status event router, 13 supplier probes, probe floors and the status Worker (7413583)

### Fixes
- status app gate fixes, Email Routing rule, env files of each app (36a22b6)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
