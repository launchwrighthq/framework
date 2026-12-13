# Changelog of `db`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.26.0 (2026-12-13)

### Features
- add db.renameBy identity, which renames only the tables of table() (83d999b)

## 0.24.0 (2026-12-11)

### Breaking changes
- claim nothing for an empty kind list and never drop a schedule run (9bb5cda)

## 0.23.0 (2026-12-11)

### Breaking changes
- refuse two tables with one default name (9f7f13e)

## 0.21.0 (2026-12-10)

### Features
- give an empty first diff after an adopt and type table names (0f8ddd9)

## 0.18.0 (2026-12-06)

### Features
- add the json column type and the unixSeconds runtime default (1a9b27c)

## 0.17.0 (2026-12-04)

### Features
- add soft delete, personal columns, user export and erasure, and backup restore

### Fixes
- create the missing parent folders of a PGlite data folder

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
