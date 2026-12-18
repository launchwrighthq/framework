# Changelog of `tunnel`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.36.0 (2026-12-17)

### Fixes
- retry the Linux local access unit until the tailnet address exists (519a574)

## 0.35.0 (2026-12-16)

### Fixes
- retry a LAN address that the machine does not hold yet (517d970)

## 0.25.2 (2026-12-12)

### Features
- serve one port on a dev tailnet instance with lw-tailnet serve (a2f7ff0)

### Fixes
- run instance daemons on Windows, and see a daemon gone at exit (2d08cbc)

## 0.25.0 (2026-12-11)

### Breaking changes
- set up one dev tailnet per machine from any project (0f8be0b)

## 0.24.0 (2026-12-11)

### Breaking changes
- remove a released host from the tailnet and keep its key out of argv (95b03ab)

### Fixes
- bind the macOS local access sockets after the loopback alias (bcd03ee)

## 0.22.0 (2026-12-11)

### Breaking changes
- run the dev tailnet on Linux, macOS and Windows (bedf6aa)

## 0.17.0 (2026-12-04)

### Breaking changes
- open tailscale tunnels on a dev tailnet instance and remove caddy-tailscale

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
