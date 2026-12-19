# Changelog of `analytics`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.38.0 (2026-12-19)

### Breaking changes
- move the rollup engine to stats, with eventRollup in place of rollup() (77fa7ec)

## 0.32.0 (2026-12-15)

### Features
- give the user ids of each presence slot and keep the roster for a set time (bb5fcb0)

## 0.24.0 (2026-12-11)

### Breaking changes
- bound the GA4 collect route and close the CSP gaps (2d43f4e)

## 0.21.0 (2026-12-10)

### Fixes
- set no lw_cid cookie before an analytics grant (c7053e6)

## 0.19.1 (2026-12-07)

### Features
- add GA4 on the client and the server (12e9867)

### Fixes
- refuse a server send of an event that the page tag sends (78ed654)
- send the gtag js call inside the Partytown worker (e71b8f6)

## 0.19.0 (2026-12-07)

### Features
- add GA4 on the client and the server (079ab18)

### Fixes
- refuse a server send of an event that the page tag sends (25e846b)
- send the gtag js call inside the Partytown worker (5b282a7)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
