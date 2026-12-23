# Changelog of `mail`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Features
- name a refused recipient in the error of a transport (203425e)

## 0.40.0 (2026-12-22)

### Fixes
- keep the subject out of the log transport on a server (5f4af9c)

## 0.28.0 (2026-12-13)

### Features
- give the send tx to the hooks and add an onFailed hook (b0f989d)

## 0.24.0 (2026-12-11)

### Breaking changes
- keep the session audience across a handoff and load peers once (6db6a02)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
