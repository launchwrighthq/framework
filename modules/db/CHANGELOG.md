# Changelog of `db`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.40.0 (2026-12-22)

### Breaking changes
- let lw db reset run in each environment after a typed DELETE (7c6a67a)

### Features
- keep the rows of a tenant table apart under the hood (0e1b408)

## 0.36.0 (2026-12-17)

### Features
- print a line before and after each migration (56168d0)

## 0.28.1 (2026-12-14)

### Features
- add the user search hook token (0510013)

## 0.28.0 (2026-12-13)

### Features
- add searchWhere for id, name, email and handle search (ebf84f9)

## 0.27.0 (2026-12-13)

### Fixes
- give test templates the table map and renameBy of the app (f5885a9)
- accept one default name for two tables under renameBy identity when the map tells them apart (d9836b5)
- keep NULLS NOT DISTINCT and compare defaults by value in the first diff after adoption (20212be)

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
