# Changelog of `partners`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Breaking changes
- correct the money, the payment visibility and the access of partners (d1dabf4)

### Features
- repair link addresses, landing offers, deliveries and pixel identity (77d4e66)

### Fixes
- keep the link and delivery queries inside their tenant (7362752)
- keep the hidden earnings out of the shared time chart (fb91260)

## 0.37.0 (2026-12-18)

### Features
- partner and operator pages on the grouped navigation (f6e6792)

### Fixes
- the operator partner list counts links, users, integrations, offers and revenue (5e8f76c)

## 0.33.0 (2026-12-15)

### Features
- read realtime through the partner API and audit OAuth consent and app revokes (ce6b7c1)

## 0.32.0 (2026-12-15)

### Features
- set the partner bot avatar from its art and count refunds from refund facts for every partner (c5437e9)
- add offer caps, refuse duplicate widgets and pages, draw the bot card, add the refunded figure and use the kit world map (7c73c22)
- add realtime and its widgets, keep bot requests open, attribute bot launches, serve links on their domain, and close the landing gaps (a75c490)

### Fixes
- send the bot avatar as a square JPEG and show a photo error on the bot sheet (cae60aa)

## 0.31.0 (2026-12-14)

### Features
- add link domains through a domains driver kind, landings with placements and variants, landing requests and the AI landing builder (acfa7d7)
- add partner bots with requests, leases and pages, and partner broadcasts with terms and a daily cap (7c136fb)
- give link offers, gate prompts on usage counters, write the checkout fact, add app pixels, client hooks, the link page, the documentation command and cross-partner totals (b10e07b)
- serve the OCR files, make OCR and sheets optional, add the campaigns switch and the campaigns leaf (b0a8446)
- add campaigns with spend in any currency, attribution, figures, spend import and the campaign pages (7ec5a97)
- tags on links, fact kinds in the terms, the partner API switch, pixel targets, the partner host and route examples (a275a68)
- add integrations, pixel drivers, deliveries, tags and the partner API with keys, OAuth and MCP (03a68d1)

## 0.28.1 (2026-12-14)

### Features
- add the partners module with organisations, members, sign-in and operator pages (4bcfdd2)

### Fixes
- hold version 0.0.0, as the release pack writes the version (530c14a)
