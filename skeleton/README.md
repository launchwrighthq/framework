# __NAME__

A Launchwright project.

```bash
lw dev             # start the services, processes and fleet of this checkout
lw check           # the project anatomy and the version check
lw verify          # the gate
lw version         # the version and the release id of this checkout
lw release         # a new version: VERSION, CHANGELOG.md, a commit and the tag vX.Y.Z
```

`VERSION` holds the product version. Every `package.json` with a `version` field and every
`pyproject.toml` holds a copy, and `lw check` fails when one differs.

`AGENTS.md` holds the rules. `docs/` holds the product docs.
The framework guide is the docs site: `docs/site/index.md` in the framework repository, served by
`pnpm lw-docs dev`.
