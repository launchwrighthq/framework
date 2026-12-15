---
name: lw-deploy-ssh-nodes
description: Use to set up or run an `ssh-nodes` target, that is servers with no compose stack that run host scripts and take node files over SSH, such as mail gateways or tunnel servers. Covers the target settings, `nodesFrom` (nodes from an earlier output such as a Terraform output), step `targets`, the `host-script`, `compute` and `host-env` steps on such a target, and what `release`, `verify` and `migrate` do with it. Not for a compose stack, which is `lw-deploy-compose-ssh`, and not for reading what runs now, which is `lw-deploy-status`.
---

# Run steps on an ssh-nodes target

```bash
lw deploy run production            # plan every step of the environment
lw deploy run production --apply    # apply it
```

An `ssh-nodes` target has no release of its own. `lw deploy plan|apply|status|rollback` on it
fail with `deploy.target.no_stack`. Use `lw deploy run` with the steps of
`deploy/environments.toml`.

## What each step does on it

| Step | On an `ssh-nodes` target |
|---|---|
| `release`, `verify`, `migrate` | Not run. The plan prints `<target>: no compose stack`. |
| `prepare` | Checks SSH and `sudo -n true` on each node. It installs nothing. |
| `host-script` | Runs the scripts on each node. |
| `compute` | Writes the files that the command gives for the target. |
| `host-env` | Writes the chosen env keys to a file on each node, mode 0600. |

Put `targets = ["<name>"]` on a step entry to run it on some targets only. A name that is not a
target of the environment fails the load with `deploy.step.targets`.

## Setup

```toml
[targets.gateways]
driver = "ssh-nodes"
env = "production"
nodesFrom = { output = "infra.production.mail_gateways", name = "name", host = "ipv4s.0" }
user = "admin"
```

- Credentials sit in `deploy.target.drivers.ssh-nodes`: `privateKey`, `passphrase`, `user`,
  `hostKeys`, as for `compose-ssh`.
- Nodes come from `hosts` and `pools`, or from `nodesFrom`. `nodesFrom` reads a list of objects
  from an earlier step output. `name`, `host`, `port` and `user` are paths into each entry.
- Every node host needs a pinned key in `DEPLOY_HOST_KEYS`.

## Failures

1. `deploy.target.nodes_from`: the output is missing, is not a list of objects, or an entry has
   no name or host, or two entries share a name. Read the output of the step that gives it.
2. `deploy.node.check`: SSH or `sudo -n` fails on a node. Fix the SSH user or its sudo rule.
3. `deploy.step.host-script.output`: a script did not print a listed `lw-output` line.

## Product facts

Facts about one project sit in `deploy/targets/<target>.md` in the project's harness adapter
folder. No adapter means no product facts are known. Say that, and do not invent them.
