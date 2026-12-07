---
title: Launchwright
---

# Launchwright

Launchwright is one TypeScript and Python framework for AI products.
A project enables the modules it needs. Each module has drivers, and a fake driver runs the tests.

## First commands

Give npm access to the package registry, install the CLI, and create a project:

```bash
npm config set @launchwrighthq:registry https://npm.pkg.github.com
npm config set //npm.pkg.github.com/:_authToken '${LW_PACKAGES_TOKEN}'
npm install --global @launchwrighthq/cli
lw new podcasts --modules http,queue,cache,dev,ci,harness
```

The packages are on GitHub Packages. npm needs a classic token with the `read:packages` scope for
every install, also for a public package. The Python wheels are assets of each
[GitHub release](https://github.com/launchwrighthq/framework/releases).

## Where to go next

Read [Installation](getting-started/installation.md) to set up a project and run its API.
Read [Request Lifecycle](architecture/request-lifecycle.md) to see how a request moves through the kernel.
Read [Framework Roles](getting-started/project-structure.md#framework-roles) to see which language runs each module.
