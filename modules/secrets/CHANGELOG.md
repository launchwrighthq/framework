# Changelog of `secrets`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.39.0 (2026-12-20)

### Features
- reseal with the env file of the run, sealed columns in config, and an open that accepts a legacy reader (d79ec48)

## 0.24.0 (2026-12-11)

### Breaking changes
- emit events in the change transaction (cbebc92)

## 0.23.0 (2026-12-11)

### Features
- reseal values sealed with a fixed AAD (3fcea2f)

## 0.17.0 (2026-12-04)

### Features
- read the secret store from Python and pin wheel siblings to the release

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
