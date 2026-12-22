# Changelog of `release`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.40.0 (2026-12-22)

### Fixes
- keep the node: prefix of a built-in in packed packages (ab3ea8c)
- write the release date into the Date line of the framework upgrade note (0b5c593)

## 0.36.0 (2026-12-17)

### Features
- attach the npm tarballs and SHA256SUMS to the GitHub release (2ea02df)

## 0.28.1 (2026-12-14)

### Features
- keep npm manifests at 0.0.0 between releases (6d25a3f)

## 0.24.0 (2026-12-11)

### Fixes
- publish only a tag of main and refuse an unmarked breaking commit (21a3234)

## 0.19.2 (2026-12-07)

### Features
- publish from the workflow through npm trusted publishing (fff2b16)

## 0.19.1 (2026-12-07)

### Features
- publish the npm packages to npmjs.com (ebffd42)

## 0.18.0 (2026-12-06)

### Fixes
- list the unpacked framework packages in the test registry (0b37ee4)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
