---
name: lw-deploy-digitalocean
description: Use to deploy, plan, roll back or set up a `digitalocean` target, that is the droplets with one tag run as compose-over-SSH nodes, with the managed Postgres cluster in its status. Covers `lw deploy plan|apply|rollback` for such a target, the droplet tag, the address choice (public, private or tailnet name) and the database line in status. Not for renting or releasing droplets, which the autoscaler and the `digitalocean` server provider do, and not for reading what runs now, which is `lw-deploy-status`.
---

# Deploy to a digitalocean target

```bash
lw deploy plan do --image ghcr.io/org/app:v42 --digest sha256:<64 hex>
lw deploy apply do --image ghcr.io/org/app:v42 --digest sha256:<64 hex>
lw deploy status do
```

## What the target does

1. It lists the active droplets with its tag (`tag`, default the project name) through the
   DigitalOcean API, in name order. Each droplet is one node.
2. It reaches a node by its public IPv4, its private IPv4, or its name plus `hostSuffix` (a
   tailnet name), as `address` says.
3. The rollout is the `compose-ssh` rollout: pull on every node, digest check, then one node
   at a time behind the health gate. See `lw-deploy-compose-ssh` for a stopped rollout.
4. With `database` (a cluster id), status adds a `database:<name>` line. It is healthy when the
   cluster reads `online`.

A managed database that admits only the droplets needs the `migrate` table of the `release` step
(`service`, `command`, optional `node` and `timeoutMs`), not the `migrate` step. One droplet runs
the command once in a Compose one-off container of the new release, after the digest check and
before the first switch. A failure stops the rollout with `deploy.release.migrate` or
`deploy.release.migrate-timeout`, and no droplet changes. See `lw-deploy-compose-ssh`.

An App Platform app is the `digitalocean-app` target: see `lw-deploy-digitalocean-app`. Spaces
buckets belong to the `storage` module.

## Setup

- Credentials sit in `deploy.target.drivers.digitalocean`: `token` (droplet and database read)
  and the SSH keys of `compose-ssh` (`privateKey`, `hostKeys`, `user`).
- Settings sit in `[targets.<name>]` with `driver = "digitalocean"`: `tag`, `address`,
  `hostSuffix`, `database`, `services`, `dir`, `health`.

## Product facts

Facts about one project sit in `deploy/targets/<target>.md` in the project's harness adapter
folder. No adapter means no product facts are known. Say that, and do not invent them.
