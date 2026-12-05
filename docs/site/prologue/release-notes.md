---
title: Release Notes
sources: []
synced:
  commit: d465f4b0
  hash: sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
---

# Release Notes

- [Versioning Scheme](#versioning-scheme)
- [Version 0.1.0](#version-0-1-0)
- [Unreleased Changes](#unreleased-changes)
- [Module Changelogs](#module-changelogs)

## Versioning Scheme {#versioning-scheme}

All packages of the framework share one version. A release puts the same version on each
`@launchwrighthq/*` npm package and each `launchwright-<module>` Python package. A project
therefore upgrades every module in one step with `lw upgrade`.

| Side | Where it installs from | Range that `lw new` writes |
|---|---|---|
| TypeScript | GitHub Packages, scope `@launchwrighthq` | `^0.1.0` |
| Python | The framework git repository at the tag `v0.1.0`, folder `modules/<module>/py` | `~=0.1.0` |

Each release has one changelog per module. A breaking change names its codemod in
`codemods/<version>/` and its manual steps on the release page of the
[Upgrade Guide](upgrade-guide.md).

## Version 0.1.0 {#version-0-1-0}

0.1.0 is the first version of the framework. It is not released yet. It holds the 52 modules
below (`kernel` among them), the `lw` CLI, the project skeleton and the playground project.

0.1.0 has no breaking change. The codemod folder `codemods/0.1.0/` holds one sample codemod that
changes nothing. It shows the shape of a codemod that `lw upgrade` runs.

> [!NOTE]
> A project that ran a build of the framework from git before 0.1.0 has one change to act on.
> The `webhooks` signature now signs the delivery id. The [Upgrade Guide](upgrade-guide.md#releases)
> links the page with the steps.

## Unreleased Changes {#unreleased-changes}

Some module changelogs have a section above 0.1.0, named `0.2.0 (not released)` or
`Unreleased`. These sections list the changes that the next release carries. Read the changelog
of each module that your project uses before you upgrade. A section can name a step for the
project, such as a new migration.

## Module Changelogs {#module-changelogs}

Each module keeps its changelog in `modules/<module>/CHANGELOG.md`, newest version first. An entry
names a change that a project sees.

| Module | Changelog |
|---|---|
| `abtests` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/abtests/CHANGELOG.md) |
| `abuse` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/abuse/CHANGELOG.md) |
| `ai-media` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/ai-media/CHANGELOG.md) |
| `analytics` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/analytics/CHANGELOG.md) |
| `api` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/api/CHANGELOG.md) |
| `approvals` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/approvals/CHANGELOG.md) |
| `audit` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/audit/CHANGELOG.md) |
| `auth` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/auth/CHANGELOG.md) |
| `brand` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/brand/CHANGELOG.md) |
| `broadcasts` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/broadcasts/CHANGELOG.md) |
| `build` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/build/CHANGELOG.md) |
| `cache` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/cache/CHANGELOG.md) |
| `ci` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/ci/CHANGELOG.md) |
| `client` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/client/CHANGELOG.md) |
| `config` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/config/CHANGELOG.md) |
| `console` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/console/CHANGELOG.md) |
| `db` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/db/CHANGELOG.md) |
| `deploy` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/deploy/CHANGELOG.md) |
| `dev` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/dev/CHANGELOG.md) |
| `edge` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/edge/CHANGELOG.md) |
| `env` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/env/CHANGELOG.md) |
| `gpu` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/gpu/CHANGELOG.md) |
| `gpu-image` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/gpu-image/CHANGELOG.md) |
| `harness` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/harness/CHANGELOG.md) |
| `http` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/http/CHANGELOG.md) |
| `i18n` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/i18n/CHANGELOG.md) |
| `kernel` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/kernel/CHANGELOG.md) |
| `llm` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/llm/CHANGELOG.md) |
| `lora` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/lora/CHANGELOG.md) |
| `mail` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/mail/CHANGELOG.md) |
| `modals` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/modals/CHANGELOG.md) |
| `monitoring` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/monitoring/CHANGELOG.md) |
| `notify` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/notify/CHANGELOG.md) |
| `observe` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/observe/CHANGELOG.md) |
| `ops` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/ops/CHANGELOG.md) |
| `payments` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/payments/CHANGELOG.md) |
| `proxy` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/proxy/CHANGELOG.md) |
| `qa` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/qa/CHANGELOG.md) |
| `queue` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/queue/CHANGELOG.md) |
| `ratelimit` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/ratelimit/CHANGELOG.md) |
| `rbac` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/rbac/CHANGELOG.md) |
| `renderer` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/renderer/CHANGELOG.md) |
| `secrets` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/secrets/CHANGELOG.md) |
| `seo` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/seo/CHANGELOG.md) |
| `storage` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/storage/CHANGELOG.md) |
| `telegram` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/telegram/CHANGELOG.md) |
| `tenancy` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/tenancy/CHANGELOG.md) |
| `testing` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/testing/CHANGELOG.md) |
| `tunnel` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/tunnel/CHANGELOG.md) |
| `ui` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/ui/CHANGELOG.md) |
| `webhooks` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/webhooks/CHANGELOG.md) |
| `weights` | [CHANGELOG.md](https://github.com/launchwrighthq/framework/blob/main/modules/weights/CHANGELOG.md) |
