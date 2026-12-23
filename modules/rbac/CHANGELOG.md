# Changelog of `rbac`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Breaking changes
- unique role slugs and assignments, and updateRole (440f6e0)

## 0.24.0 (2026-12-11)

### Breaking changes
- emit events in the change transaction (cbebc92)

## 0.17.0 (2026-12-04)

### Other changes
- read roles once per request, purge expired rows, and cache prompts

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
