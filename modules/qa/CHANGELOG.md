# Changelog of `qa`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.39.1 (2026-12-20)

### Fixes
- install the QA library from npm, not from a git tag (4b24eae)

## 0.17.0 (2026-12-04)

### Features
- pin the QA library v0.4.0 and run a project extension in the playground

### Fixes
- read the locale resolver through the two app methods the QA world app has
- sync the QA library v0.4.0 skill, config rows and playground boot

### Other changes
- publish the framework module as qa-adapter, build the CLI once, and match spec statuses

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
