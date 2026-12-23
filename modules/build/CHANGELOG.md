# Changelog of `build`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Fixes
- read each recorded answer before the page navigates away (49083c9)
- start the console dev server on installed framework packages (2e98827)
- wait for the busy regions of a page before the recorder leaves it (b686784)
- read each answer before the example recorder leaves a page (439e2f1)
- ask again for a read whose answer the browser dropped (ec0c66f)
- keep the example recording when a repeated answer loses its body (ae62739)
- wait for the answers of a route before the next visit (dc5e90f)

## 0.37.0 (2026-12-18)

### Features
- recorded reads, row answers by list, and writes to paths that are no row (7122082)
- record example writes and seed showcase data (d660ace)

## 0.36.0 (2026-12-17)

### Features
- add lw example record, build and list for static example apps (4fa081e)

### Fixes
- replay recorded writes, check fixtures by call and shape, and save example screenshots (9498ae3)

## 0.21.0 (2026-12-10)

### Features
- read the page budget from config, and fix three lw check rules (d9ffe90)

## 0.19.1 (2026-12-07)

### Features
- copy the Partytown library into the client build (5fe8f74)

## 0.19.0 (2026-12-07)

### Features
- copy the Partytown library into the client build (1e5dbc9)

## 0.17.0 (2026-12-04)

### Fixes
- give an SSR-off app on generated entries its server bundle

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
