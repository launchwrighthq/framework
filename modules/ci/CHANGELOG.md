# Changelog of `ci`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.40.0 (2026-12-22)

### Features
- install the dependencies before the source copy in the image templates (eeceed0)

## 0.27.0 (2026-12-13)

### Features
- leave the lw test step on a devbox target to the devbox watchdog (7ce77c4)

## 0.24.0 (2026-12-11)

### Fixes
- write a .dockerignore beside the image stubs (c8ee614)
- publish only a tag of main and refuse an unmarked breaking commit (21a3234)

## 0.20.0 (2026-12-08)

### Features
- run lw check and lw contract --check in the project gate (d7da6f2)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
