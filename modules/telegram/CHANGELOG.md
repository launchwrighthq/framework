# Changelog of `telegram`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Features
- add view options, wizard context, reader language and user facts (3a9495a)

### Fixes
- start lw env with the Node flags of this process (31c1e7b)

## 0.40.0 (2026-12-22)

### Features
- add app pairs, the phone sign-in, owner accounts and lw tg setup (4ee03a3)

### Fixes
- boot the providers of the project in lw tg (f4631c6)

## 0.32.0 (2026-12-15)

### Features
- set and remove a bot profile photo and give a leased bot its owner's picture (d9962cb)
- allow the active leased bots for Mini App sign-in and clear an old description on an automatic welcome (80c90e7)
- rerun the profile step after an owner change and hand the getMe sync to owner hooks (91e1f53)

### Fixes
- record a refused profile photo on the lease and keep the bot live (3e3b046)

## 0.31.0 (2026-12-14)

### Features
- add the managed bot manager with leases, activation steps and delivery through a leased bot (9c31f8b)

## 0.28.1 (2026-12-14)

### Features
- match a Telegram handle in the users search (89b59b0)

## 0.24.0 (2026-12-11)

### Breaking changes
- keep the session audience across a handoff and load peers once (6db6a02)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
