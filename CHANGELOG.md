# Changelog

This file lists the releases of the framework. Each module keeps its own changelog in
`modules/<module>/CHANGELOG.md`. The upgrade notes of a release with a breaking change are in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Features
- tools: run playground QA rows on devbox and bring the evidence back (b400635)
- playground: add the message and bot user columns (11640e9)

### Fixes
- repo: give the changed time only to the files of the package itself (7e67699)
- repo: compare the sources of a package type check by content (9053433)
- repo: give the changed time only to the files of the package itself (adf16df)
- repo: compare the sources of a package type check by content (605b29e)
- playground: identify refund attempts and isolate lab history for Devbox (7a3dca1)
- playground: keep the world of a QA rows run out of the playground root (46f0686)
- tools: run QA rows on the built client and fail a row that never ran (6117456)

| Module | Version | Changelog |
|---|---|---|
| `api` | 0.41.0 | [CHANGELOG.md](modules/api/CHANGELOG.md) |
| `approvals` | 0.41.0 | [CHANGELOG.md](modules/approvals/CHANGELOG.md) |
| `auth` | 0.41.0 | [CHANGELOG.md](modules/auth/CHANGELOG.md) |
| `broadcasts` | 0.41.0 | [CHANGELOG.md](modules/broadcasts/CHANGELOG.md) |
| `build` | 0.41.0 | [CHANGELOG.md](modules/build/CHANGELOG.md) |
| `console` | 0.41.0 | [CHANGELOG.md](modules/console/CHANGELOG.md) |
| `gpu` | 0.41.0 | [CHANGELOG.md](modules/gpu/CHANGELOG.md) |
| `harness` | 0.41.0 | [CHANGELOG.md](modules/harness/CHANGELOG.md) |
| `http` | 0.41.0 | [CHANGELOG.md](modules/http/CHANGELOG.md) |
| `kernel` | 0.41.0 | [CHANGELOG.md](modules/kernel/CHANGELOG.md) |
| `lab` | 0.41.0 | [CHANGELOG.md](modules/lab/CHANGELOG.md) |
| `mail` | 0.41.0 | [CHANGELOG.md](modules/mail/CHANGELOG.md) |
| `notify` | 0.41.0 | [CHANGELOG.md](modules/notify/CHANGELOG.md) |
| `partners` | 0.41.0 | [CHANGELOG.md](modules/partners/CHANGELOG.md) |
| `payment-relay` | 0.41.0 | [CHANGELOG.md](modules/payment-relay/CHANGELOG.md) |
| `payments` | 0.41.0 | [CHANGELOG.md](modules/payments/CHANGELOG.md) |
| `ratelimit` | 0.41.0 | [CHANGELOG.md](modules/ratelimit/CHANGELOG.md) |
| `rbac` | 0.41.0 | [CHANGELOG.md](modules/rbac/CHANGELOG.md) |
| `referrals` | 0.41.0 | [CHANGELOG.md](modules/referrals/CHANGELOG.md) |
| `telegram` | 0.41.0 | [CHANGELOG.md](modules/telegram/CHANGELOG.md) |
| `testing` | 0.41.0 | [CHANGELOG.md](modules/testing/CHANGELOG.md) |
| `ui` | 0.41.0 | [CHANGELOG.md](modules/ui/CHANGELOG.md) |
| `webhooks` | 0.41.0 | [CHANGELOG.md](modules/webhooks/CHANGELOG.md) |

## 0.40.0 (2026-12-22)

### Breaking changes
- cli: evaluate the config with the env file of the environment (2acabae)
- cli: refuse a Dockerfile that installs after the source copy in lw check (3d55b6c)

### Features
- playground: run the userbots module on a fake Telegram (849d73b)
- tools: guard the bundle of a small app against foreign components and growth (91b2d74)
- cli: give lw fleet the config section, so it reads the live settings (46386d2)
- playground: run a fleet with three groups on the fake supplier (c56b706)

### Fixes
- tools: keep the private notes out of the gate (2dbac04)
- cli: check the default Dockerfile of an app also when a build entry names another (7d2320e)

| Module | Version | Changelog |
|---|---|---|
| `api` | 0.40.0 | [CHANGELOG.md](modules/api/CHANGELOG.md) |
| `auth` | 0.40.0 | [CHANGELOG.md](modules/auth/CHANGELOG.md) |
| `cache` | 0.40.0 | [CHANGELOG.md](modules/cache/CHANGELOG.md) |
| `ci` | 0.40.0 | [CHANGELOG.md](modules/ci/CHANGELOG.md) |
| `client` | 0.40.0 | [CHANGELOG.md](modules/client/CHANGELOG.md) |
| `config` | 0.40.0 | [CHANGELOG.md](modules/config/CHANGELOG.md) |
| `console` | 0.40.0 | [CHANGELOG.md](modules/console/CHANGELOG.md) |
| `db` | 0.40.0 | [CHANGELOG.md](modules/db/CHANGELOG.md) |
| `deploy` | 0.40.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `edge` | 0.40.0 | [CHANGELOG.md](modules/edge/CHANGELOG.md) |
| `gpu` | 0.40.0 | [CHANGELOG.md](modules/gpu/CHANGELOG.md) |
| `http` | 0.40.0 | [CHANGELOG.md](modules/http/CHANGELOG.md) |
| `kernel` | 0.40.0 | [CHANGELOG.md](modules/kernel/CHANGELOG.md) |
| `lab` | 0.40.0 | [CHANGELOG.md](modules/lab/CHANGELOG.md) |
| `llm` | 0.40.0 | [CHANGELOG.md](modules/llm/CHANGELOG.md) |
| `lora` | 0.40.0 | [CHANGELOG.md](modules/lora/CHANGELOG.md) |
| `mail` | 0.40.0 | [CHANGELOG.md](modules/mail/CHANGELOG.md) |
| `observe` | 0.40.0 | [CHANGELOG.md](modules/observe/CHANGELOG.md) |
| `payments` | 0.40.0 | [CHANGELOG.md](modules/payments/CHANGELOG.md) |
| `qa` | 0.40.0 | [CHANGELOG.md](modules/qa/CHANGELOG.md) |
| `queue` | 0.40.0 | [CHANGELOG.md](modules/queue/CHANGELOG.md) |
| `release` | 0.40.0 | [CHANGELOG.md](modules/release/CHANGELOG.md) |
| `stats` | 0.40.0 | [CHANGELOG.md](modules/stats/CHANGELOG.md) |
| `storage` | 0.40.0 | [CHANGELOG.md](modules/storage/CHANGELOG.md) |
| `telegram` | 0.40.0 | [CHANGELOG.md](modules/telegram/CHANGELOG.md) |
| `tenancy` | 0.40.0 | [CHANGELOG.md](modules/tenancy/CHANGELOG.md) |
| `testing` | 0.40.0 | [CHANGELOG.md](modules/testing/CHANGELOG.md) |
| `ui` | 0.40.0 | [CHANGELOG.md](modules/ui/CHANGELOG.md) |
| `userbots` | 0.40.0 | [CHANGELOG.md](modules/userbots/CHANGELOG.md) |

## 0.39.1 (2026-12-20)

### Fixes
- playground: keep each seeded showcase time inside its own UTC day (c6d4e16)

| Module | Version | Changelog |
|---|---|---|
| `qa` | 0.39.1 | [CHANGELOG.md](modules/qa/CHANGELOG.md) |

## 0.39.0 (2026-12-20)

| Module | Version | Changelog |
|---|---|---|
| `auth` | 0.39.0 | [CHANGELOG.md](modules/auth/CHANGELOG.md) |
| `console` | 0.39.0 | [CHANGELOG.md](modules/console/CHANGELOG.md) |
| `http` | 0.39.0 | [CHANGELOG.md](modules/http/CHANGELOG.md) |
| `ratelimit` | 0.39.0 | [CHANGELOG.md](modules/ratelimit/CHANGELOG.md) |
| `secrets` | 0.39.0 | [CHANGELOG.md](modules/secrets/CHANGELOG.md) |
| `ui` | 0.39.0 | [CHANGELOG.md](modules/ui/CHANGELOG.md) |
| `webhooks` | 0.39.0 | [CHANGELOG.md](modules/webhooks/CHANGELOG.md) |

## 0.38.1 (2026-12-19)

| Module | Version | Changelog |
|---|---|---|
| `deploy` | 0.38.1 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |

## 0.38.0 (2026-12-19)

### Features
- cli: dependents field for module commands, shutdown in register mode and after a failed boot (c68bf2b)

| Module | Version | Changelog |
|---|---|---|
| `analytics` | 0.38.0 | [CHANGELOG.md](modules/analytics/CHANGELOG.md) |
| `console` | 0.38.0 | [CHANGELOG.md](modules/console/CHANGELOG.md) |
| `deploy` | 0.38.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `stats` | 0.38.0 | [CHANGELOG.md](modules/stats/CHANGELOG.md) |
| `ui` | 0.38.0 | [CHANGELOG.md](modules/ui/CHANGELOG.md) |

## 0.37.0 (2026-12-18)

| Module | Version | Changelog |
|---|---|---|
| `broadcasts` | 0.37.0 | [CHANGELOG.md](modules/broadcasts/CHANGELOG.md) |
| `build` | 0.37.0 | [CHANGELOG.md](modules/build/CHANGELOG.md) |
| `client` | 0.37.0 | [CHANGELOG.md](modules/client/CHANGELOG.md) |
| `console` | 0.37.0 | [CHANGELOG.md](modules/console/CHANGELOG.md) |
| `deploy` | 0.37.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `partners` | 0.37.0 | [CHANGELOG.md](modules/partners/CHANGELOG.md) |
| `ui` | 0.37.0 | [CHANGELOG.md](modules/ui/CHANGELOG.md) |

## 0.36.0 (2026-12-17)

### Features
- docs: generate the example pages and screenshots with lw-docs gen (299f561)
- playground: add the Admin and Client examples, their fixtures and the Pages build (31b981a)
- docs: generate a page per component story for the React and Solid kits (ed82dbb)

| Module | Version | Changelog |
|---|---|---|
| `assets` | 0.36.0 | [CHANGELOG.md](modules/assets/CHANGELOG.md) |
| `build` | 0.36.0 | [CHANGELOG.md](modules/build/CHANGELOG.md) |
| `client` | 0.36.0 | [CHANGELOG.md](modules/client/CHANGELOG.md) |
| `console` | 0.36.0 | [CHANGELOG.md](modules/console/CHANGELOG.md) |
| `db` | 0.36.0 | [CHANGELOG.md](modules/db/CHANGELOG.md) |
| `deploy` | 0.36.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `http` | 0.36.0 | [CHANGELOG.md](modules/http/CHANGELOG.md) |
| `kernel` | 0.36.0 | [CHANGELOG.md](modules/kernel/CHANGELOG.md) |
| `lab` | 0.36.0 | [CHANGELOG.md](modules/lab/CHANGELOG.md) |
| `lora` | 0.36.0 | [CHANGELOG.md](modules/lora/CHANGELOG.md) |
| `release` | 0.36.0 | [CHANGELOG.md](modules/release/CHANGELOG.md) |
| `tunnel` | 0.36.0 | [CHANGELOG.md](modules/tunnel/CHANGELOG.md) |
| `ui` | 0.36.0 | [CHANGELOG.md](modules/ui/CHANGELOG.md) |

## 0.35.0 (2026-12-16)

| Module | Version | Changelog |
|---|---|---|
| `deploy` | 0.35.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `harness` | 0.35.0 | [CHANGELOG.md](modules/harness/CHANGELOG.md) |
| `ops` | 0.35.0 | [CHANGELOG.md](modules/ops/CHANGELOG.md) |
| `storage` | 0.35.0 | [CHANGELOG.md](modules/storage/CHANGELOG.md) |
| `tunnel` | 0.35.0 | [CHANGELOG.md](modules/tunnel/CHANGELOG.md) |

## 0.34.0 (2026-12-15)

| Module | Version | Changelog |
|---|---|---|
| `assets` | 0.34.0 | [CHANGELOG.md](modules/assets/CHANGELOG.md) |
| `deploy` | 0.34.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `env` | 0.34.0 | [CHANGELOG.md](modules/env/CHANGELOG.md) |
| `monitoring` | 0.34.0 | [CHANGELOG.md](modules/monitoring/CHANGELOG.md) |

## 0.33.0 (2026-12-15)

| Module | Version | Changelog |
|---|---|---|
| `deploy` | 0.33.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `partners` | 0.33.0 | [CHANGELOG.md](modules/partners/CHANGELOG.md) |

## 0.32.0 (2026-12-15)

### Features
- playground: migrate the partner offer caps (4817a53)
- playground: add a content now source, brand arts, realtime and bot seeds, and browser tests for realtime, bots and landing links (655a006)

| Module | Version | Changelog |
|---|---|---|
| `analytics` | 0.32.0 | [CHANGELOG.md](modules/analytics/CHANGELOG.md) |
| `approvals` | 0.32.0 | [CHANGELOG.md](modules/approvals/CHANGELOG.md) |
| `auth` | 0.32.0 | [CHANGELOG.md](modules/auth/CHANGELOG.md) |
| `client` | 0.32.0 | [CHANGELOG.md](modules/client/CHANGELOG.md) |
| `console` | 0.32.0 | [CHANGELOG.md](modules/console/CHANGELOG.md) |
| `deploy` | 0.32.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `kernel` | 0.32.0 | [CHANGELOG.md](modules/kernel/CHANGELOG.md) |
| `ops` | 0.32.0 | [CHANGELOG.md](modules/ops/CHANGELOG.md) |
| `partners` | 0.32.0 | [CHANGELOG.md](modules/partners/CHANGELOG.md) |
| `referrals` | 0.32.0 | [CHANGELOG.md](modules/referrals/CHANGELOG.md) |
| `renderer` | 0.32.0 | [CHANGELOG.md](modules/renderer/CHANGELOG.md) |
| `telegram` | 0.32.0 | [CHANGELOG.md](modules/telegram/CHANGELOG.md) |

## 0.31.0 (2026-12-14)

### Features
- playground: add a podcast episode source, fake domains, landing seeds and end-to-end landing tests (e5a3609)
- playground: enable the managed bot manager, migrate the bot and broadcast tables and test partner bots end to end (6338a0e)
- playground: register a podcast product in the partner registries and test offers and the link page (de663e1)
- playground: seed partner campaigns and exchange rates and test them end to end (b4bea2f)
- playground: seed partner integrations and test deliveries and the partner API (ee2011a)

| Module | Version | Changelog |
|---|---|---|
| `api` | 0.31.0 | [CHANGELOG.md](modules/api/CHANGELOG.md) |
| `approvals` | 0.31.0 | [CHANGELOG.md](modules/approvals/CHANGELOG.md) |
| `broadcasts` | 0.31.0 | [CHANGELOG.md](modules/broadcasts/CHANGELOG.md) |
| `console` | 0.31.0 | [CHANGELOG.md](modules/console/CHANGELOG.md) |
| `deploy` | 0.31.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `notify` | 0.31.0 | [CHANGELOG.md](modules/notify/CHANGELOG.md) |
| `ops` | 0.31.0 | [CHANGELOG.md](modules/ops/CHANGELOG.md) |
| `partners` | 0.31.0 | [CHANGELOG.md](modules/partners/CHANGELOG.md) |
| `payments` | 0.31.0 | [CHANGELOG.md](modules/payments/CHANGELOG.md) |
| `referrals` | 0.31.0 | [CHANGELOG.md](modules/referrals/CHANGELOG.md) |
| `telegram` | 0.31.0 | [CHANGELOG.md](modules/telegram/CHANGELOG.md) |
| `webhooks` | 0.31.0 | [CHANGELOG.md](modules/webhooks/CHANGELOG.md) |

## 0.30.0 (2026-12-14)

| Module | Version | Changelog |
|---|---|---|
| `deploy` | 0.30.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |

## 0.29.0 (2026-12-14)

| Module | Version | Changelog |
|---|---|---|
| `deploy` | 0.29.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `edge` | 0.29.0 | [CHANGELOG.md](modules/edge/CHANGELOG.md) |
| `http` | 0.29.0 | [CHANGELOG.md](modules/http/CHANGELOG.md) |
| `ops` | 0.29.0 | [CHANGELOG.md](modules/ops/CHANGELOG.md) |

## 0.28.1 (2026-12-14)

### Features
- playground: turn on partners with a partner console host (129a0fe)
- gate: give the playground step a floor of 4 workers (86735b9)

### Fixes
- playground: renumber the partners migration after main's 0025 and match the partners version (a264c38)
- tests: warm the release install store tarballs in the devbox setup (39687b0)
- tests: share the store tarballs of the release install across checkouts (14e5305)

| Module | Version | Changelog |
|---|---|---|
| `audience` | 0.28.1 | [CHANGELOG.md](modules/audience/CHANGELOG.md) |
| `auth` | 0.28.1 | [CHANGELOG.md](modules/auth/CHANGELOG.md) |
| `console` | 0.28.1 | [CHANGELOG.md](modules/console/CHANGELOG.md) |
| `db` | 0.28.1 | [CHANGELOG.md](modules/db/CHANGELOG.md) |
| `gpu` | 0.28.1 | [CHANGELOG.md](modules/gpu/CHANGELOG.md) |
| `partners` | 0.28.1 | [CHANGELOG.md](modules/partners/CHANGELOG.md) |
| `release` | 0.28.1 | [CHANGELOG.md](modules/release/CHANGELOG.md) |
| `telegram` | 0.28.1 | [CHANGELOG.md](modules/telegram/CHANGELOG.md) |
| `ui` | 0.28.1 | [CHANGELOG.md](modules/ui/CHANGELOG.md) |

## 0.28.0 (2026-12-13)

### Features
- playground: mount the audit console part and add a widget with a range (5fa84df)
- playground: turn on the audience module with a sample extension (3f96ce6)

| Module | Version | Changelog |
|---|---|---|
| `api` | 0.28.0 | [CHANGELOG.md](modules/api/CHANGELOG.md) |
| `audience` | 0.28.0 | [CHANGELOG.md](modules/audience/CHANGELOG.md) |
| `audit` | 0.28.0 | [CHANGELOG.md](modules/audit/CHANGELOG.md) |
| `auth` | 0.28.0 | [CHANGELOG.md](modules/auth/CHANGELOG.md) |
| `console` | 0.28.0 | [CHANGELOG.md](modules/console/CHANGELOG.md) |
| `db` | 0.28.0 | [CHANGELOG.md](modules/db/CHANGELOG.md) |
| `mail` | 0.28.0 | [CHANGELOG.md](modules/mail/CHANGELOG.md) |
| `notify` | 0.28.0 | [CHANGELOG.md](modules/notify/CHANGELOG.md) |
| `queue` | 0.28.0 | [CHANGELOG.md](modules/queue/CHANGELOG.md) |
| `referrals` | 0.28.0 | [CHANGELOG.md](modules/referrals/CHANGELOG.md) |
| `ui` | 0.28.0 | [CHANGELOG.md](modules/ui/CHANGELOG.md) |
| `webhooks` | 0.28.0 | [CHANGELOG.md](modules/webhooks/CHANGELOG.md) |

## 0.27.0 (2026-12-13)

### Features
- gate: run the playground suite as a devbox runner step (e904b7c)
- playground: turn on referrals with a product reward kind (c0df59c)

### Fixes
- gate: give the preset the absolute path of the runner's reporter (4d43882)
- tests: wait for child processes before the temp folder cleanup (93c2a49)

| Module | Version | Changelog |
|---|---|---|
| `auth` | 0.27.0 | [CHANGELOG.md](modules/auth/CHANGELOG.md) |
| `ci` | 0.27.0 | [CHANGELOG.md](modules/ci/CHANGELOG.md) |
| `console` | 0.27.0 | [CHANGELOG.md](modules/console/CHANGELOG.md) |
| `db` | 0.27.0 | [CHANGELOG.md](modules/db/CHANGELOG.md) |
| `referrals` | 0.27.0 | [CHANGELOG.md](modules/referrals/CHANGELOG.md) |
| `testing` | 0.27.0 | [CHANGELOG.md](modules/testing/CHANGELOG.md) |

## 0.26.0 (2026-12-13)

### Features
- cli: skip the paths of check.ignore in lw check (2972f6e)

| Module | Version | Changelog |
|---|---|---|
| `api` | 0.26.0 | [CHANGELOG.md](modules/api/CHANGELOG.md) |
| `audit` | 0.26.0 | [CHANGELOG.md](modules/audit/CHANGELOG.md) |
| `auth` | 0.26.0 | [CHANGELOG.md](modules/auth/CHANGELOG.md) |
| `console` | 0.26.0 | [CHANGELOG.md](modules/console/CHANGELOG.md) |
| `db` | 0.26.0 | [CHANGELOG.md](modules/db/CHANGELOG.md) |
| `deploy` | 0.26.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `kernel` | 0.26.0 | [CHANGELOG.md](modules/kernel/CHANGELOG.md) |
| `tenancy` | 0.26.0 | [CHANGELOG.md](modules/tenancy/CHANGELOG.md) |
| `testing` | 0.26.0 | [CHANGELOG.md](modules/testing/CHANGELOG.md) |
| `webhooks` | 0.26.0 | [CHANGELOG.md](modules/webhooks/CHANGELOG.md) |

## 0.25.3 (2026-12-13)

No feature, fix or breaking change.

## 0.25.2 (2026-12-12)

| Module | Version | Changelog |
|---|---|---|
| `deploy` | 0.25.2 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `env` | 0.25.2 | [CHANGELOG.md](modules/env/CHANGELOG.md) |
| `tunnel` | 0.25.2 | [CHANGELOG.md](modules/tunnel/CHANGELOG.md) |

## 0.25.1 (2026-12-12)

| Module | Version | Changelog |
|---|---|---|
| `dev` | 0.25.1 | [CHANGELOG.md](modules/dev/CHANGELOG.md) |

## 0.25.0 (2026-12-11)

| Module | Version | Changelog |
|---|---|---|
| `tunnel` | 0.25.0 | [CHANGELOG.md](modules/tunnel/CHANGELOG.md) |

## 0.24.0 (2026-12-11)

### Breaking changes
- dev,cli: quote surface paths for cmd.exe and resolve browser globals by scope (04090fd)

### Fixes
- playground: listen on 127.0.0.1 at the port of lw dev in Vite (aff7f83)

### Other changes
- Revert "docs: regenerate the module reference pages after the merge" (3539708)

| Module | Version | Changelog |
|---|---|---|
| `abuse` | 0.24.0 | [CHANGELOG.md](modules/abuse/CHANGELOG.md) |
| `ai-media` | 0.24.0 | [CHANGELOG.md](modules/ai-media/CHANGELOG.md) |
| `analytics` | 0.24.0 | [CHANGELOG.md](modules/analytics/CHANGELOG.md) |
| `approvals` | 0.24.0 | [CHANGELOG.md](modules/approvals/CHANGELOG.md) |
| `auth` | 0.24.0 | [CHANGELOG.md](modules/auth/CHANGELOG.md) |
| `ci` | 0.24.0 | [CHANGELOG.md](modules/ci/CHANGELOG.md) |
| `db` | 0.24.0 | [CHANGELOG.md](modules/db/CHANGELOG.md) |
| `deploy` | 0.24.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `dev` | 0.24.0 | [CHANGELOG.md](modules/dev/CHANGELOG.md) |
| `env` | 0.24.0 | [CHANGELOG.md](modules/env/CHANGELOG.md) |
| `gpu` | 0.24.0 | [CHANGELOG.md](modules/gpu/CHANGELOG.md) |
| `gpu-image` | 0.24.0 | [CHANGELOG.md](modules/gpu-image/CHANGELOG.md) |
| `http` | 0.24.0 | [CHANGELOG.md](modules/http/CHANGELOG.md) |
| `kernel` | 0.24.0 | [CHANGELOG.md](modules/kernel/CHANGELOG.md) |
| `llm` | 0.24.0 | [CHANGELOG.md](modules/llm/CHANGELOG.md) |
| `lora` | 0.24.0 | [CHANGELOG.md](modules/lora/CHANGELOG.md) |
| `mail` | 0.24.0 | [CHANGELOG.md](modules/mail/CHANGELOG.md) |
| `payments` | 0.24.0 | [CHANGELOG.md](modules/payments/CHANGELOG.md) |
| `perf` | 0.24.0 | [CHANGELOG.md](modules/perf/CHANGELOG.md) |
| `proxy` | 0.24.0 | [CHANGELOG.md](modules/proxy/CHANGELOG.md) |
| `queue` | 0.24.0 | [CHANGELOG.md](modules/queue/CHANGELOG.md) |
| `ratelimit` | 0.24.0 | [CHANGELOG.md](modules/ratelimit/CHANGELOG.md) |
| `rbac` | 0.24.0 | [CHANGELOG.md](modules/rbac/CHANGELOG.md) |
| `release` | 0.24.0 | [CHANGELOG.md](modules/release/CHANGELOG.md) |
| `secrets` | 0.24.0 | [CHANGELOG.md](modules/secrets/CHANGELOG.md) |
| `telegram` | 0.24.0 | [CHANGELOG.md](modules/telegram/CHANGELOG.md) |
| `tunnel` | 0.24.0 | [CHANGELOG.md](modules/tunnel/CHANGELOG.md) |
| `webhooks` | 0.24.0 | [CHANGELOG.md](modules/webhooks/CHANGELOG.md) |

## 0.23.0 (2026-12-11)

| Module | Version | Changelog |
|---|---|---|
| `db` | 0.23.0 | [CHANGELOG.md](modules/db/CHANGELOG.md) |
| `deploy` | 0.23.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `env` | 0.23.0 | [CHANGELOG.md](modules/env/CHANGELOG.md) |
| `gpu-image` | 0.23.0 | [CHANGELOG.md](modules/gpu-image/CHANGELOG.md) |
| `secrets` | 0.23.0 | [CHANGELOG.md](modules/secrets/CHANGELOG.md) |

## 0.22.0 (2026-12-11)

| Module | Version | Changelog |
|---|---|---|
| `dev` | 0.22.0 | [CHANGELOG.md](modules/dev/CHANGELOG.md) |
| `gpu` | 0.22.0 | [CHANGELOG.md](modules/gpu/CHANGELOG.md) |
| `tunnel` | 0.22.0 | [CHANGELOG.md](modules/tunnel/CHANGELOG.md) |

## 0.21.0 (2026-12-10)

### Features
- tools: add the consumer-types gate step and allow ESLint 9 (48f37af)

### Fixes
- cli: try the server export of a module before its default submodules (b0a565a)

### Other changes
- typecheck every package root without its optional peers (29ff05a)
- pass the type check with exactOptionalPropertyTypes on (3918d7d)

| Module | Version | Changelog |
|---|---|---|
| `analytics` | 0.21.0 | [CHANGELOG.md](modules/analytics/CHANGELOG.md) |
| `auth` | 0.21.0 | [CHANGELOG.md](modules/auth/CHANGELOG.md) |
| `broadcasts` | 0.21.0 | [CHANGELOG.md](modules/broadcasts/CHANGELOG.md) |
| `build` | 0.21.0 | [CHANGELOG.md](modules/build/CHANGELOG.md) |
| `client` | 0.21.0 | [CHANGELOG.md](modules/client/CHANGELOG.md) |
| `db` | 0.21.0 | [CHANGELOG.md](modules/db/CHANGELOG.md) |
| `deploy` | 0.21.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `http` | 0.21.0 | [CHANGELOG.md](modules/http/CHANGELOG.md) |
| `payments` | 0.21.0 | [CHANGELOG.md](modules/payments/CHANGELOG.md) |
| `queue` | 0.21.0 | [CHANGELOG.md](modules/queue/CHANGELOG.md) |

## 0.20.0 (2026-12-08)

### Fixes
- repo: link workspace packages when pnpm resolves a peer (ac3579f)

### Other changes
- playground: inline the root stylesheet of the client (f8fd3a4)

| Module | Version | Changelog |
|---|---|---|
| `ci` | 0.20.0 | [CHANGELOG.md](modules/ci/CHANGELOG.md) |
| `dev` | 0.20.0 | [CHANGELOG.md](modules/dev/CHANGELOG.md) |
| `queue` | 0.20.0 | [CHANGELOG.md](modules/queue/CHANGELOG.md) |

## 0.19.2 (2026-12-07)

| Module | Version | Changelog |
|---|---|---|
| `deploy` | 0.19.2 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `queue` | 0.19.2 | [CHANGELOG.md](modules/queue/CHANGELOG.md) |
| `release` | 0.19.2 | [CHANGELOG.md](modules/release/CHANGELOG.md) |

## 0.19.1 (2026-12-07)

### Features
- docs: publish the docs site to GitHub Pages under /framework/ (8390c7f)
- docs: write the module table of the README from the module manifests (712dc19)

| Module | Version | Changelog |
|---|---|---|
| `analytics` | 0.19.1 | [CHANGELOG.md](modules/analytics/CHANGELOG.md) |
| `build` | 0.19.1 | [CHANGELOG.md](modules/build/CHANGELOG.md) |
| `client` | 0.19.1 | [CHANGELOG.md](modules/client/CHANGELOG.md) |
| `http` | 0.19.1 | [CHANGELOG.md](modules/http/CHANGELOG.md) |
| `kernel` | 0.19.1 | [CHANGELOG.md](modules/kernel/CHANGELOG.md) |
| `perf` | 0.19.1 | [CHANGELOG.md](modules/perf/CHANGELOG.md) |
| `queue` | 0.19.1 | [CHANGELOG.md](modules/queue/CHANGELOG.md) |
| `release` | 0.19.1 | [CHANGELOG.md](modules/release/CHANGELOG.md) |

## 0.19.0 (2026-12-07)

| Module | Version | Changelog |
|---|---|---|
| `analytics` | 0.19.0 | [CHANGELOG.md](modules/analytics/CHANGELOG.md) |
| `build` | 0.19.0 | [CHANGELOG.md](modules/build/CHANGELOG.md) |
| `client` | 0.19.0 | [CHANGELOG.md](modules/client/CHANGELOG.md) |
| `http` | 0.19.0 | [CHANGELOG.md](modules/http/CHANGELOG.md) |
| `perf` | 0.19.0 | [CHANGELOG.md](modules/perf/CHANGELOG.md) |
| `queue` | 0.19.0 | [CHANGELOG.md](modules/queue/CHANGELOG.md) |

## 0.18.2 (2026-12-07)

| Module | Version | Changelog |
|---|---|---|
| `deploy` | 0.18.2 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `llm` | 0.18.2 | [CHANGELOG.md](modules/llm/CHANGELOG.md) |

## 0.18.1 (2026-12-07)

No feature, fix or breaking change.

## 0.18.0 (2026-12-06)

### Features
- carry the framework work from v0.17.0 to 0.18.0 (8670847)

| Module | Version | Changelog |
|---|---|---|
| `ai-media` | 0.18.0 | [CHANGELOG.md](modules/ai-media/CHANGELOG.md) |
| `console` | 0.18.0 | [CHANGELOG.md](modules/console/CHANGELOG.md) |
| `db` | 0.18.0 | [CHANGELOG.md](modules/db/CHANGELOG.md) |
| `env` | 0.18.0 | [CHANGELOG.md](modules/env/CHANGELOG.md) |
| `gpu` | 0.18.0 | [CHANGELOG.md](modules/gpu/CHANGELOG.md) |
| `gpu-image` | 0.18.0 | [CHANGELOG.md](modules/gpu-image/CHANGELOG.md) |
| `http` | 0.18.0 | [CHANGELOG.md](modules/http/CHANGELOG.md) |
| `llm` | 0.18.0 | [CHANGELOG.md](modules/llm/CHANGELOG.md) |
| `observe` | 0.18.0 | [CHANGELOG.md](modules/observe/CHANGELOG.md) |
| `proxy` | 0.18.0 | [CHANGELOG.md](modules/proxy/CHANGELOG.md) |
| `ratelimit` | 0.18.0 | [CHANGELOG.md](modules/ratelimit/CHANGELOG.md) |
| `release` | 0.18.0 | [CHANGELOG.md](modules/release/CHANGELOG.md) |
| `ui` | 0.18.0 | [CHANGELOG.md](modules/ui/CHANGELOG.md) |
| `webhooks` | 0.18.0 | [CHANGELOG.md](modules/webhooks/CHANGELOG.md) |
| `weights` | 0.18.0 | [CHANGELOG.md](modules/weights/CHANGELOG.md) |

## 0.17.0 (2026-12-04)

### Features
- events: emit registered events from mail, notify, telegram, lora and llm state changes
- events: emit a registered event after each state change

### Fixes
- repo: write the upgrade notes of the release
- playground: record the two new llm_calls indexes in the db contract

### Other changes
- repo: type check with project references, move heavy SDK drivers to subpaths, and load test schemas from a snapshot

| Module | Version | Changelog |
|---|---|---|
| `build` | 0.17.0 | [CHANGELOG.md](modules/build/CHANGELOG.md) |
| `client` | 0.17.0 | [CHANGELOG.md](modules/client/CHANGELOG.md) |
| `console` | 0.17.0 | [CHANGELOG.md](modules/console/CHANGELOG.md) |
| `db` | 0.17.0 | [CHANGELOG.md](modules/db/CHANGELOG.md) |
| `deploy` | 0.17.0 | [CHANGELOG.md](modules/deploy/CHANGELOG.md) |
| `dev` | 0.17.0 | [CHANGELOG.md](modules/dev/CHANGELOG.md) |
| `http` | 0.17.0 | [CHANGELOG.md](modules/http/CHANGELOG.md) |
| `kernel` | 0.17.0 | [CHANGELOG.md](modules/kernel/CHANGELOG.md) |
| `llm` | 0.17.0 | [CHANGELOG.md](modules/llm/CHANGELOG.md) |
| `observe` | 0.17.0 | [CHANGELOG.md](modules/observe/CHANGELOG.md) |
| `payments` | 0.17.0 | [CHANGELOG.md](modules/payments/CHANGELOG.md) |
| `qa` | 0.17.0 | [CHANGELOG.md](modules/qa/CHANGELOG.md) |
| `queue` | 0.17.0 | [CHANGELOG.md](modules/queue/CHANGELOG.md) |
| `rbac` | 0.17.0 | [CHANGELOG.md](modules/rbac/CHANGELOG.md) |
| `secrets` | 0.17.0 | [CHANGELOG.md](modules/secrets/CHANGELOG.md) |
| `tunnel` | 0.17.0 | [CHANGELOG.md](modules/tunnel/CHANGELOG.md) |
| `ui` | 0.17.0 | [CHANGELOG.md](modules/ui/CHANGELOG.md) |

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
