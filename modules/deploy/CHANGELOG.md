# Changelog of `deploy`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.40.0 (2026-12-22)

### Features
- take image inputs from the Dockerfile and share the layer cache (fcf5f7e)

### Fixes
- read npm workspaces and package-lock.json in the image hash (b6fbdf5)

## 0.38.1 (2026-12-19)

### Fixes
- build every stamped image again when one image of the deploy builds (45798fe)

## 0.38.0 (2026-12-19)

### Other changes
- read the runs of an environment with one listing and one fetch (4f636fa)

## 0.37.0 (2026-12-18)

### Fixes
- run the migration container without the fixed address of its service (c6a05cf)
- write a milestone to the live record within 2 seconds (f3159f2)

## 0.36.0 (2026-12-17)

### Features
- run the migration of a release step once before the first switch (ddd4a30)
- run a command once in a one-off container of a Compose release (959fc7e)
- step start and end lines, titles and milestones (c3a807d)
- add the one-off run and the release migration to the target contract (521ffd9)

### Fixes
- prepare a kept migration node and refuse a migration on a stackless target (9052c66)
- seed an empty HCP primary through the API on restore (4c895fe)
- compare Terraform state copies by a canonical hash (97e0328)

## 0.35.0 (2026-12-16)

### Features
- lock a Spaces state with a lock file (3429595)
- keep a live run record and step logs in a run store (8510a4f)
- run Terraform on a state driver and add lw deploy state status and restore (2922f23)
- copy each Terraform state version to sealed mirrors (0a1b567)
- add the tfstate driver kind with aws, s3, digitalocean, hcp, local and fake drivers (1dddfd4)

### Fixes
- init a root again when another run deleted its backend cache (4976961)
- send the JSON:API content type on the HCP unlock (563d7b1)
- follow the HCP state download redirect to the object store (a51e0f9)
- keep the source lineage when a restore fills an empty primary (fa6818e)
- read Terraform's empty state of a missing store as no state (534de4d)
- regenerate the run store reference and pack the conditional put cases (480d24c)
- give state runs their env, clean secrets after a plan, and restore on stdin (f97944d)

## 0.34.0 (2026-12-15)

### Features
- try a refused SSH connection again (379290d)

## 0.33.0 (2026-12-15)

### Fixes
- check web builds in the app's own Dockerfile, and let an extra image serve a web app (9bfb64c)

## 0.32.0 (2026-12-15)

### Features
- let the prepare step leave Docker to the node (2ffde3c)
- run a compose target as root with sudo (5fb2c2a)

## 0.31.0 (2026-12-14)

### Features
- add script nodes, node sets from outputs, step values, compute and host env steps (61bd0f7)

### Fixes
- mask secret outputs, keep filled values intact and read computed keys from the node (30ada91)

## 0.30.0 (2026-12-14)

### Features
- render a production host the way its own compose file and Caddyfile do (4276de8)

## 0.29.0 (2026-12-14)

### Features
- build, route and run a compose fleet the way a product's own deploy does (c5567f6)

## 0.26.0 (2026-12-13)

### Fixes
- wait for the Caddy admin API and mount the Caddy folder (b8c7894)

## 0.25.2 (2026-12-12)

### Features
- leave out the keys that a release environment does not list (09e0c70)

## 0.24.0 (2026-12-11)

### Breaking changes
- withhold secrets from ComfyUI and refuse private presigned URLs (bdaca8d)

### Fixes
- keep no Terraform plan file on disk after an aws plan (0821f20)

## 0.23.0 (2026-12-11)

### Fixes
- leave operator keys out of the node key check (64000b3)

## 0.21.0 (2026-12-10)

### Breaking changes
- make the EC2 box reachable, closed and encrypted (e2f46f9)

## 0.19.2 (2026-12-07)

### Fixes
- read the image digests without the join template (2dd878e)

## 0.18.2 (2026-12-07)

### Fixes
- read the Contabo user from CONTABO_API_USER in the live test (e56f0f9)

## 0.17.0 (2026-12-04)

### Fixes
- refuse an image with no server bundle for every app the node renders

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
