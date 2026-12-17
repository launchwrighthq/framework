---
name: lw-deploy-compose-ssh
description: Use to deploy, plan, roll back or set up a `compose-ssh` target, that is Docker Compose with Caddy on any VPS reached over SSH or a tailnet. Covers `lw deploy plan|apply|rollback` for such a target, adding a node, the host key setup, and what to do when a rollout stops on a digest mismatch or an unhealthy node. Not for reading what runs now, which is `lw-deploy-status`.
---

# Deploy to a compose-ssh target

```bash
lw deploy plan production --image ghcr.io/org/app:v42 --digest sha256:<64 hex>
lw deploy apply production --image ghcr.io/org/app:v42 --digest sha256:<64 hex>
lw deploy rollback production                 # the release before the current one
lw deploy rollback production --to v41
```

The digest is the one the image build reported. Never a digest read back from a registry tag:
a tag can move after the build.

## What apply does

1. Each node gets `<dir>/releases/<id>/compose.yaml`, `.env` (mode 0600, through stdin) and
   `release.json`, and the shared `<dir>/caddy/Caddyfile`. Caddy mounts the folder `<dir>/caddy`.
   Then `docker compose pull`. Nothing stops.
2. Each node's pulled digest must equal the build digest. One mismatch stops the rollout here.
   No node changed.
3. One node at a time: `docker compose up -d`, then the Caddy reload, then the health gate. The
   reload tries for 30 s while the Caddy admin API refuses the connection, and stops at once on
   a Caddyfile error. The health gate checks that each service container runs and that its
   `health` path answers 2xx on 127.0.0.1. Then comes the running digest check. The
   first node that fails goes back to its earlier release, and the rollout stops. The nodes
   after it are not touched.

Exit 0 means every node runs the release. Exit 1 means the rollout stopped: read the `STOPPED`
line and the per-node outcomes.

## Migrations on the node

When the database admits only the app host, use the `migrate` table of the `release` step in
`deploy/environments.toml`, not the `migrate` step: `service`, `command`, optional `node` and
`timeoutMs` (default 1800000). Between steps 2 and 3, one node runs `docker compose run --rm
--no-deps -T --name lw-migrate-<id> <service> <command>` from the new release's Compose file, so
the container has every env file and `environment` key of the service. A nonzero exit stops the
rollout with `deploy.release.migrate`, and a timeout with `deploy.release.migrate-timeout`. No
node changed. The command must be safe to run twice. Read the masked output in the step log
(`lw deploy runs <env> --run <run id> --log <step>`).

## Procedure for a stopped rollout

1. `deploy.rollout.digest`: the registry served another image than the build pushed. Check the
   build output and the registry. Do not retry with another digest to "make it pass".
2. `deploy.rollout.unhealthy`: run `lw deploy status` and read the failed node's containers.
   The node is back on its earlier release. Fix the cause, then deploy a new build.
3. `deploy.rollout.prepare`: a pull failed (registry login, disk, network). Nothing changed.
4. `deploy.ssh.host-key`: the node's host key is not in `hostKeys`. Get it from the node
   itself (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) over a channel you trust, and add
   it under `deploy.target.drivers.compose-ssh.hostKeys`.

## Setup

- Credentials sit in the project config section `deploy.target.drivers.compose-ssh`:
  `privateKey`, `passphrase`, `user`, `hostKeys`. Settings sit in `deploy/targets.toml` under
  `[targets.<name>]`: `hosts` or `pools`, `services`, `dir`, `caddy`, `health`.
- A tailnet host is a plain SSH host: put its tailnet name in `[servers.<name>] host`.
- Each node needs Docker with the compose plugin, `curl`, and a login for the registry.

## Product facts

Facts about one project sit in `deploy/targets/<target>.md` in the project's harness adapter
folder. No adapter means no product facts are known. Say that, and do not invent them.
