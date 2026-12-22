# Changelog of `llm`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.40.0 (2026-12-22)

### Breaking changes
- resolve a relative prompt folder from the project root and take one folder per app (f9245ce)

## 0.24.0 (2026-12-11)

### Fixes
- read the probe body through a structural reader and wrap a long test line (b858841)
- log no price warning for a model of the fake driver (02a68cd)
- price 1-hour cache writes and long prompts, and share the model data with Python (f049ee4)

## 0.18.2 (2026-12-07)

### Fixes
- send the block binding beta header on the anthropic driver (efef31b)

## 0.18.0 (2026-12-06)

### Features
- fail cut-off answers and add a default effort per task (946f264)

### Fixes
- bill every anthropic row at its current and cache rates (d8f11df)

## 0.17.0 (2026-12-04)

### Features
- add the Python policy twins and pass the caller's transaction to more writers
- open policy tokens and pass the caller's transaction to every writer

### Other changes
- split the TS llm manager and move driver name maps into their managers

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
