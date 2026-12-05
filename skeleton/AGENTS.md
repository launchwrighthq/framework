# __NAME__: working on this project

This is a Launchwright project. `launchwright.config.ts` lists its modules and drivers.
`lw --help` lists every command.

## Rules

- **Project anatomy.** Each file sits in its folder with its suffix. `lw check`
  names every file that does not, with the folder where it belongs. Make new files with
  `lw make:endpoint`, `make:page`, `make:job`, `make:command`, `make:table` or `make:feature`.
- **Tests.** A test sits in `<app>/tests/<tier>/` at the mirror path of its source. `lw make:test
  <source>` writes it, `lw check` names a test in the wrong place, and `lw test` runs the tests.
- **Modules.** Add a module with `lw add <module>` and remove it with `lw remove <module>`.
  Stub files land at their real paths, and the project owns them from then on.
- **Config.** Module config goes in `launchwright.config.ts`. Env keys go in `env.toml`, never
  a secret value.
- **Errors.** No empty `catch`. Wrap an error with a cause.
- **Prose.** Docs and comments use Simplified Technical English. No em dashes.

## Gates

```bash
lw check
lw verify
npm run lint    # eslint.config.mjs: no empty block, safeEqual for secrets; ruff.toml for Python
```
