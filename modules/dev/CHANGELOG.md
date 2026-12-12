# Changelog of `dev`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.25.1 (2026-12-12)

### Features
- let a project mark its own process as the fleet broker (c174c1f)

## 0.24.0 (2026-12-11)

### Breaking changes
- quote surface paths for cmd.exe and resolve browser globals by scope (04090fd)

### Fixes
- write the absolute tailscale path into the local access config (c14ea23)
- put the node_modules/.bin folders of a surface on its PATH (e6cc2ec)

## 0.22.0 (2026-12-11)

### Features
- pick a tunnel driver per consumer and run on native Windows (723b1c7)

## 0.20.0 (2026-12-08)

### Features
- start Redis for a queue on bullmq (6e0171d)

## 0.17.0 (2026-12-04)

### Features
- pass dev.surfaces.<s>.tunnelInstance to each tunnel open

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
