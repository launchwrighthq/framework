# Changelog of `payments`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Features
- add selectable storefront drivers and merchant relay (ffb4a99)
- carry the fee and each reversal of a payment, and list settled payments for recovery (583e32f)

### Fixes
- order migrations after messages and regenerate the reference (294e3a1)
- reconcile refund callbacks and release rejected reservations (459ec3e)
- isolate merchant recovery and deduplicate storefront writes (b8d9ff3)
- accept a proven late deposit after a failed charge (c5ba963)

## 0.40.0 (2026-12-22)

### Breaking changes
- start a second one-time purchase when the first one ends (8322c23)

## 0.31.0 (2026-12-14)

### Features
- emit a checkout started event when an order starts (dfb6698)
- fetch only the missing past days of a rate before a conversion (6b15d4b)
- add the fx driver kind with dated rates and the nearest earlier day (aec5251)

## 0.24.0 (2026-12-11)

### Breaking changes
- settle late fills of closed payments and lock credit per transaction (22d8a17)

## 0.21.0 (2026-12-10)

### Breaking changes
- quote Relay through /quote/v3 and settle a fill after a refund (9f4b322)

## 0.17.0 (2026-12-04)

### Other changes
- split the large services, share one copy of each helper, and throw only framework errors

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
