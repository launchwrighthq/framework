# Changelog of `client`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.40.0 (2026-12-22)

### Breaking changes
- move the state page to its own entry (74fd0a7)

## 0.37.0 (2026-12-18)

### Features
- media library template app with platform chrome (6adf950)

## 0.36.0 (2026-12-17)

### Features
- add the demo host emulation and the client example adapter (f3acae9)

## 0.32.0 (2026-12-15)

### Features
- send the bot of a Mini App launch at sign-in (50f5a01)

## 0.21.0 (2026-12-10)

### Breaking changes
- keep the browser entries free of Node modules (99504dd)

## 0.19.1 (2026-12-07)

### Features
- let a module add a part to the public page settings (2138a7a)

## 0.19.0 (2026-12-07)

### Features
- let a module add a part to the public page settings (2138a7a)

## 0.17.0 (2026-12-04)

### Features
- render web and Mini App pages on the server

### Fixes
- let Telegram Web frame the Mini App documents
- paint the Telegram background and text colour on the Mini App page
- route the Mini App start parameter and keep one theme script
- render the auth screens and Mini App pages to match the hydrated page
- make the server rendering build pass its tests

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
