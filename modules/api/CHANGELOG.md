# Changelog of `api`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.41.0 (2026-12-23)

### Breaking changes
- uploads, rate lists, MCP prompts, unnumbered versions and plain decimals (942b4a8)

### Features
- share one key service that refuses the key of a closed account (9978368)

## 0.40.0 (2026-12-22)

### Breaking changes
- answer every error of an API route in the configured shape (5fe2f89)

## 0.31.0 (2026-12-14)

### Features
- let a module serve its own MCP server, OAuth issuer and idempotency length (72961a2)

## 0.28.0 (2026-12-13)

### Features
- add the options an app needs to keep its recorded API, OAuth and MCP answers (278d16d)
- add oauth.tokenPrefixes to mint and accept OAuth tokens of a set prefix (999cf0e)

## 0.26.0 (2026-12-13)

### Features
- add endpoint title, meta and gate, MCP tool annotations and resources (33b122c)

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
