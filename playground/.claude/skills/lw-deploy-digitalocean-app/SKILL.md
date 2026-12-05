---
name: lw-deploy-digitalocean-app
description: Use to deploy, plan, roll back or read a `digitalocean-app` target, that is a DigitalOcean App Platform app whose components run the build by digest. Covers `lw deploy plan|apply|rollback|status` for such a target, the component choice, the key check against the app spec, and a failed App Platform deployment. Not for droplets run as compose nodes, which is `lw-deploy-digitalocean`, and not for pruning the container registry, which is `lw ci prune`.
---

# Deploy to a digitalocean-app target

```bash
lw deploy plan app --image registry.digitalocean.com/org/app:<sha> --digest sha256:<64 hex>
lw deploy apply app --image registry.digitalocean.com/org/app:<sha> --digest sha256:<64 hex>
lw deploy status app
```

## What the target does

1. It reads the app spec (`GET /v2/apps/<appId>`). Each service, worker and job with an image is
   one node, or only the ones `components` names.
2. The plan compares the digest that the active deployment runs with the build digest. A
   component on the build digest, with no deployment in progress, is `keep`.
3. Before any change, the key check: each required key must be in the `envs` of the app spec
   or of a component. Apply never writes the release env into the spec, so a key that only the
   release env holds counts as missing. A missing key stops with `deploy.rollout.keys`.
4. Apply sets `image.digest` of each component to the build digest, drops `image.tag`, and
   writes the spec (`PUT /v2/apps/<appId>`). A component whose image is another repository than
   the release is refused with `deploy.target.config`.
5. It reads the new deployment every `wait.intervalMs` until it is `ACTIVE`, or `ERROR`,
   `CANCELED` or `SUPERSEDED`. A failed deployment stops with `deploy.rollout.unhealthy`, and
   App Platform keeps the active deployment serving: the components read `reverted`.
6. Status reads the digest of the active deployment per component. It is healthy when that
   deployment is `ACTIVE`. A deployment in progress shows in the detail.

The release env does not go into the spec: App Platform keeps its own env values.

## Setup

- Credentials sit in `deploy.target.drivers.digitalocean-app`: `token` (app read and write).
- Settings sit in `[targets.<name>]` with `driver = "digitalocean-app"`: `appId`, `components`,
  `wait.attempts` (90), `wait.intervalMs` (10000).

## Product facts

Facts about one project sit in `deploy/targets/<target>.md` in the project's harness adapter
folder. No adapter means no product facts are known. Say that, and do not invent them.
