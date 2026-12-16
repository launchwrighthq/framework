# Changelog of `deploy`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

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
