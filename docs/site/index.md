---
title: Launchwright
---

# Launchwright

Launchwright is one TypeScript and Python framework for AI products.
A project enables the modules it needs. Each module has drivers, and a fake driver runs the tests.

## First commands

Install the CLI from npmjs.com and create a project:

```bash
npm install --global @launchwrighthq/cli
lw new podcasts --modules http,queue,cache,dev,ci,harness
```

The Python wheels are assets of each
[GitHub release](https://github.com/launchwrighthq/framework/releases).

## Where to go next

Read [Installation](getting-started/installation.md) to set up a project and run its API.
Read [Request Lifecycle](architecture/request-lifecycle.md) to see how a request moves through the kernel.
Read [Framework Roles](getting-started/project-structure.md#framework-roles) to see which language runs each module.
