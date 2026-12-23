# Changelog of `auth`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Features
- Apple and device sign-in, a code with a link, sign-in facts and hard erasure (cfdf0c6)
- keep the visitor of a magic link and an email code for the sign-up (66bbeea)

## 0.40.0 (2026-12-22)

### Breaking changes
- refuse to move a sign-in identity to another user (5821b16)

### Fixes
- keep the lookups of each module inside the tenant of the request (234c647)

## 0.39.0 (2026-12-20)

### Features
- export the TOTP helpers and the TOTP sealing context (2c634ff)

## 0.32.0 (2026-12-15)

### Features
- sign in a Mini App of another bot through the Ed25519 signature when a resolver allows the bot (51b7127)

## 0.28.1 (2026-12-14)

### Features
- add console kinds, one-time console links and Log in as sessions (df2df40)
- record the landing page, user agent and start parameter on the first touch (20ee74e)

## 0.28.0 (2026-12-13)

### Features
- search users by id, name, email and handle, and emit user active (3bdbbbf)

## 0.27.0 (2026-12-13)

### Features
- run user created hooks in the transaction that writes the user (c49177a)

## 0.26.0 (2026-12-13)

### Features
- let a method mark the second factor checked, widen step-up proof, and match the acting account by email (3ad33e1)

## 0.24.0 (2026-12-11)

### Breaking changes
- keep the session audience across a handoff and load peers once (6db6a02)

## 0.21.0 (2026-12-10)

### Features
- add session audiences (209d539)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
