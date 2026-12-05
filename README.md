# Launchwright

One framework for AI products: a TypeScript application and client side, and a Python AI
and GPU side, with shared contracts. A project starts with `lw new`, picks its modules, and
writes only product code.

| Path | Holds |
|---|---|
| `modules/<name>/` | one module: `module.toml`, `ts/`, `py/`, `stubs/`, `tests/` |
| `contracts/` | schemas that TS and Python both read |
| `cli/` | the `lw` CLI |
| `themes/` | UI themes; `default` ships with the framework |
| `skeleton/` | the base project for `lw new` |
| `playground/` | one project with every module; the integration gate |
| `docs/site/` | the docs site (`pnpm lw-docs dev` serves it) |
| `docs/upgrading/` | the upgrade note of each breaking release |

Work rules and gates: [AGENTS.md](AGENTS.md).

## License

MIT. See [LICENSE](LICENSE).
