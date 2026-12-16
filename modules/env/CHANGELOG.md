# Changelog of `env`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.34.0 (2026-12-15)

### Features
- add the tool key scope that no app and no deploy receives (ac7ff2d)

### Fixes
- keep the deploy scope exports and let the project scope win in dev slices (e24bdfd)

## 0.25.2 (2026-12-12)

### Features
- keys per environment, operator example comments, misplaced files (2a7aee9)

## 0.24.0 (2026-12-11)

### Breaking changes
- emit events in the change transaction (cbebc92)

## 0.23.0 (2026-12-11)

### Features
- add the example and launcher key fields (b007769)

## 0.18.0 (2026-12-06)

### Features
- leave a setting unset when its optional key is empty (00963ff)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
