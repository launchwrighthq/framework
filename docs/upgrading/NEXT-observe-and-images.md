# Observe targets and node app images

## A Python process labels its logs and metrics with its target

What changed: the Python container provides the kernel `Target` (`app`, `process`, `host`, `name`,
`instance`). The `victorialogs` driver takes the app of the target as its default `service`, and
the `victoriametrics` driver adds the label `instance` with `<app>.<process>@<host>`. At its
close, `ObserveFlush` of the container also flushes each built log driver once, and a failed
flush writes `observe.logs.flush_failed`. Modules: `observe`, `kernel`.

Codemod: none.

Manual steps:

1. A dashboard or an alert that reads `service: app` of a Python process now reads the app name.
   Set `service` in the driver config to keep the old value.
2. A metrics series of a Python process gains the label `instance`. Set `labels.instance` in the
   driver config to give your own value.

Check: a log line of a Python process holds the app name in `service`.

## The `images` step refuses a node app image without its web build

What changed: a node app that renders the documents of none of its web apps mounts the build of
its first web app at `/`. Such an app has `ssr: false` and its own module script in `index.html`.
The `images` step of `lw deploy` now refuses the Dockerfile of that node app when it has no
`lw build` line for the web app and no `COPY` of `<app path>/dist` or `dist/<app>`, with
`deploy.images.web_build`. Before, the step accepted that image. Modules: `deploy`, `client`,
`http`.

Codemod: none.

Manual steps: add `RUN npx lw build <web>` to the Dockerfile of the node app after the install
step, or a `COPY` of the build folder of the web app.

Check: `lw deploy run <environment>` with no `--apply` plans the images step with no
`deploy.images.web_build` error.

## New keys

What changed: these keys are new. Each one keeps the behavior of 0.17 when you do not set it.
Modules: `monitoring`, `secrets`, `env`, `ai-media`, `db`.

| Key | Values | Effect |
|---|---|---|
| `monitoring.glitchtip.tls` | `'internal'` | The bundled Caddy serves `glitchtip.hostname` with a certificate of its own CA. It needs `hostname` and `proxy.mode: 'bundled'`. |
| `secrets.default` | `'none'` | No store. A store read throws `secrets.store.none` with the key name. |
| `LW_ENV_FILE` | `none` | The loader reads no env file, for a container that gets its values from its runtime environment. |
| `ai-media.served.<name>.family` (`ServedConfig.family`) | `vllm` (default) or `sglang` | The served engine runs `python -m sglang.launch_server` for `sglang`. |
| `loader` of the guard `local-classifier` | `pipeline` (default), `shieldgemma2` or `llamaguard` | The model code of the guard. A guard loader brings its own `model` and `blocked` defaults. |
| `speechUpload` of the talking `comfyui` driver (`ComfyTalkingConfig.speechUpload`) | a file name | The upload name of the audio clip, in place of `lw-speech.<suffix>`. |
| `runtimeDefault` of the db snapshot | `uuid4`, `{ "literal": value }` | `$defaultFn(uuid4)` and `$defaultFn(jsonDefault(value))` in a table file. `tables.py` gets `default=uuid4` and `default=json_default(value)`. |

Codemod: none.

Manual steps: none. A project that regenerates `tables.py` for a table with one of the two new
runtime defaults needs `launchwright-db` of this release in its Python app.

Check: `lw check` exits 0.
