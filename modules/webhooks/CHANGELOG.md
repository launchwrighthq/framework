# Changelog of `webhooks`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Features
- send with no signer and accept a customer key (498afe1)

### Fixes
- keep an answer with a NUL byte out of the attempt record (9ed9b34)

## 0.39.0 (2026-12-20)

### Features
- an HMAC-SHA256 inbound verifier with a base64 or hex digest (c8f6874)

## 0.31.0 (2026-12-14)

### Features
- sign a GET over its query and give the caller the attempt response (87c2b14)

## 0.28.0 (2026-12-13)

### Features
- add the secret prefix, test sends, held attempts, a delivery gate and retry on any failure (6607676)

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
