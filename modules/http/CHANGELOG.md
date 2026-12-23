# Changelog of `http`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Features
- route limits by route id, a public URL check and uploads under the origin check (783e678)

## 0.40.0 (2026-12-22)

### Features
- open a tenant frame of the app for each request (7b74b82)

## 0.39.0 (2026-12-20)

### Features
- block the NAT64 prefixes, a global unicast check for IPv6, and a connect timeout for safe fetch (adbe23c)
- client address header from trusted peers, CORS path rules and error grants, origin check options and the body limit refusal (c08dc03)

## 0.36.0 (2026-12-17)

### Features
- add demoFetch, an in-browser fetch that answers from recorded fixtures (4fff611)

## 0.29.0 (2026-12-14)

### Features
- let a project answer refused requests and run the body limit after group middleware (2d55e97)

## 0.24.0 (2026-12-11)

### Breaking changes
- bound the GA4 collect route and close the CSP gaps (2d43f4e)

## 0.21.0 (2026-12-10)

### Breaking changes
- refuse one input key with two values, and keep platform globals on request (eeb8b6e)

## 0.19.1 (2026-12-07)

### Features
- add script and worker sources to documentCsp (6616ed1)

## 0.19.0 (2026-12-07)

### Features
- add script and worker sources to documentCsp (6616ed1)

## 0.18.0 (2026-12-06)

### Features
- add the document headers of a client build (9809d91)

## 0.17.0 (2026-12-04)

### Features
- carry the request id and trace context through logs, events and jobs
- register every inline rate, send security headers, and open forward auth and app metric drivers

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
