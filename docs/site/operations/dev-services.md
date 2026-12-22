---
title: Dev Services
sources:
  - modules/dev/README.md
  - modules/dev/ts/src/config.mts
  - modules/dev/ts/src/index.mts
  - modules/dev/ts/src/commands/dev.command.mts
  - modules/dev/ts/src/commands/services.command.mts
  - modules/dev/ts/src/commands/ps.command.mts
  - modules/dev/ts/src/commands/tailnet.command.mts
  - modules/dev/ts/src/services/tailnet.mts
  - modules/dev/ts/src/services/tunnel-driver.mts
  - modules/dev/ts/src/services/run-tunnels.mts
  - modules/dev/ts/src/services/fleet-tailnet.mts
  - modules/dev/ts/src/services/process-platform.mts
  - modules/dev/ts/src/services/run-requests.mts
  - modules/dev/ts/src/services/compose.mts
  - modules/dev/ts/src/services/image-services.mts
  - modules/dev/ts/src/services/dev.mts
  - modules/dev/ts/src/services/prepare.mts
  - modules/dev/ts/src/services/app-surfaces.mts
  - modules/dev/ts/src/services/restart.mts
  - modules/dev/ts/src/services/run-plan.mts
  - modules/dev/ts/src/services/module-processes.mts
  - modules/dev/ts/src/services/fleet.mts
  - modules/dev/ts/src/services/fleet-planner.mts
  - modules/dev/ts/src/services/before.mts
  - modules/dev/ts/src/services/replicas.mts
  - modules/dev/ts/src/services/reload.mts
  - modules/dev/ts/src/services/surface-logs.mts
  - modules/dev/ts/src/services/lanes.mts
  - modules/dev/ts/src/services/database.mts
  - modules/dev/ts/src/services/envfiles.mts
  - modules/dev/ts/src/services/test-services.mts
synced:
  commit: da0b620ad
  hash: sha256:6be02fb67bac5b5b52f7f94a360b2a4bbfc5fb6ca5472553b38c58ec331eb562
---

# Dev Services

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Choosing the Local Services](#choosing-the-local-services)
  - [Starting and Stopping Services](#starting-and-stopping-services)
  - [Services That the Project Does Not Need](#services-not-needed)
  - [Services of Any Image](#services-of-any-image)
- [Describing the Surfaces](#describing-the-surfaces)
  - [App Processes](#app-processes)
  - [Module Processes](#module-processes)
  - [Replicas](#replicas)
- [Running the Project](#running-the-project)
  - [Groups and Defaults](#groups-and-defaults)
  - [Commands Before the Surfaces](#commands-before-the-surfaces)
  - [Restarting Surfaces](#restarting-surfaces)
  - [Env Files and Env Slices](#env-files-and-env-slices)
  - [Ports](#ports)
  - [Migrations and the Shared Database Guard](#migrations-and-the-shared-database-guard)
  - [Tunnels](#tunnels)
  - [The Dev Tailnet](#the-dev-tailnet)
  - [Stopping Runs](#stopping-runs)
  - [Reloading a Run](#reloading-a-run)
  - [Reading the Logs](#reading-the-logs)
- [Running the GPU Fleet](#gpu-fleet)
  - [The Broker on the Tailnet](#broker-on-the-tailnet)
  - [Code Changes of GPU Targets](#gpu-code-watch)
- [Platforms](#platforms)
- [Git Config, WSL and the Sleep Lock](#git-config-wsl-sleep-lock)
- [Test Services](#test-services)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `dev` module runs a project on your machine: Linux, macOS, native Windows or WSL. `lw dev` is
the one entry of the dev loop. It
starts the local services, checks that the database has no pending migration, gives each process
a port and an env file, and keeps the processes alive. It also starts the processes of your
modules, such as the GPU broker, and the GPU fleet. Its subcommands, such as `lw dev stop` and
`lw dev logs`, act on a running run. A machine-wide port registry keeps two projects on one
machine from taking the same port. This page sets up the `podcasts` project: a Postgres and a
Redis service, an API, a web app and an optional console.

## Adding the Module {#adding-the-module}

The `podcasts` project of [Installation](../getting-started/installation.md) lists `dev` in the
`--modules` of `lw new`, so it has the module. In another project, run:

```bash
lw add dev
```

The module requires `kernel`, `env`, `db` and `tunnel`. It has no Python side. A Python process is
a shell command such as `uv run podcasts-api`. The config section is `dev`. It holds the services,
the surfaces and a few options for the local run.

## Choosing the Local Services {#choosing-the-local-services}

`lw dev services` knows four built-in kinds of service: `postgres`, `redis`, `rabbitmq` and
`minio`. Any other image runs too (see [Services of Any Image](#services-of-any-image)). A project
gets a service for each kind that it names in `dev.services`. It also gets a service for a `db`
section with the driver `pg`, and for any config section whose `default` or `driver` is `redis` or
`rabbitmq`. A section whose `default` or `driver` is `bullmq` gets the `redis` service. MinIO
starts only from a `dev.services.minio` entry.
`podcasts` uses Postgres for its data and its job rows, and Redis for the wake messages of the
`bullmq` driver:

```ts
modules: {
  // ...
  db: {},
  queue: { default: 'bullmq' },
  dev: {
    services: {
      postgres: { migrate: true },
      redis: { when: 'REDIS_URL is loopback' },
    },
  },
},
```

A built-in service takes these keys:

| Key | What it does |
|---|---|
| `compose` | The Compose service name. The default is the kind. |
| `when` | `always` (the default) or `<KEY> is loopback`. The service starts only when that env file value points at this machine. |
| `migrate` | Postgres only. Applies the pending migrations after the service is up. |
| `image` | The image. The defaults are `postgres:17`, `redis:7`, `rabbitmq:4-management` and `MINIO_IMAGE` (`pgsty/minio:RELEASE.2026-08-04T00-00-00Z`). |
| `port` | The host port. The defaults are 5432, 6379, 5672 and 9000. MinIO also takes the next port for its console. |
| `optional` | The service starts only when `--only`, `--with` or a name of `lw dev` names it. |
| `user`, `password` | The user and password of Postgres, RabbitMQ and MinIO. The defaults are `lw` and `lw`, and `lw-minio` and `lw-minio-local` for MinIO. |
| `database` | Postgres only. The database. The default is the project name with `_` for `-`. |
| `vhost` | RabbitMQ only. The default virtual host. The default is `/`. |
| `volume` | The Compose volume of the data. The default is `<compose name>-data`. |
| `shmSize` | Postgres only. The shared memory size of the container, such as `256m`. |
| `buckets` | MinIO only. The buckets that `up` creates after the health check, such as `['podcasts-audio']`. A bucket that the user owns stays. Another answer fails with `dev.services.bucket`. |
| `extra` | Compose service keys that the file takes as they are, such as `ulimits: { nofile: 65536 }`. A key that lw writes itself, such as `ports`, fails with `dev.services.extra`. |

A project that moves to Launchwright keeps its local data with these keys. Say the old Compose
file of `podcasts` used the user `podcasts` and the volume `pgdata`:

```ts
postgres: { user: 'podcasts', password: 'podcasts', database: 'podcasts', volume: 'pgdata', shmSize: '256m' },
```

`lw dev services up` writes `.lw/compose.yml`. For `podcasts` the file reads:

```yaml
# Written by lw services. Do not edit: change dev.services in launchwright.config.ts.
name: podcasts
services:
  postgres:
    image: postgres:17
    environment:
      POSTGRES_USER: lw
      POSTGRES_PASSWORD: lw
      POSTGRES_DB: podcasts
    ports:
      - "127.0.0.1:5432:5432"
    volumes:
      - postgres-data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U lw"]
      interval: 2s
      timeout: 5s
      retries: 30
  redis:
    image: redis:7
    ports:
      - "127.0.0.1:6379:6379"
    volumes:
      - redis-data:/data
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 2s
      timeout: 5s
      retries: 30
volumes:
  postgres-data:
  redis-data:
```

The user and the password `lw` are defaults for a service on `127.0.0.1`. They are no secret. The
Compose project name is the project name, so every worktree of the project shares one set of
services. `lw dev services up` prints the address of each service.

### Starting and Stopping Services {#starting-and-stopping-services}

```bash
lw dev services up
lw dev services status
lw dev services logs -f redis
lw dev services down
```

`up` waits for the health checks and prints each service with its address, for example
`services up: postgres on 127.0.0.1:5432, redis on 127.0.0.1:6379`. Each command takes service
names, and without a name it takes every service of the project. `logs` prints the last 200 lines,
and `-f` follows. `down` stops and removes the containers and keeps the volumes, so the data stays.
A project with no local service prints `this project has no local services` and exits 0.

Each `docker compose` call has 15 minutes, so `up` can pull its images. A call that runs longer
gets SIGTERM and fails with `dev.command.timeout`. `logs -f` has no limit, because it runs until you
stop it.

### Services That the Project Does Not Need {#services-not-needed}

A developer sometimes points `REDIS_URL` at a shared Redis. With `when: 'REDIS_URL is loopback'`,
`lw dev` starts the Redis service only when `REDIS_URL` of the env file points at `localhost`,
`127.x.x.x`, `::1` or `0.0.0.0`. An empty or missing value counts as local. `lw dev --no-services`
starts no service at all, and `lw dev --without redis` leaves one service out.

### Services of Any Image {#services-of-any-image}

A `dev.services` entry with a name outside the built-in kinds runs any image. `podcasts` keeps
its listen statistics in a local ClickHouse:

```ts
dev: {
  services: {
    clickhouse: {
      image: 'clickhouse/clickhouse-server:25.8',
      ports: { http: 8123, native: 9000 },
      env: { CLICKHOUSE_URL: 'http://127.0.0.1:{port.http}' },
      containerEnv: { CLICKHOUSE_PASSWORD: '{env.CLICKHOUSE_PASSWORD}' },
      volumes: { data: '/var/lib/clickhouse' },
      health: { cmd: 'wget -qO- http://127.0.0.1:8123/ping' },
      when: 'CLICKHOUSE_URL is loopback',
    },
  },
},
```

| Key | What it does |
|---|---|
| `image` | The image, by tag or digest. Required. |
| `ports` | Container ports by name. Each gets a host port on `127.0.0.1` from the port registry: the container port when it is free, else the next free one. |
| `env` | Keys that each process of the run gets. `{port.<name>}` is the host port. The env file wins when it sets the key to an address on another machine. |
| `containerEnv` | The env of the container. `{env.KEY}` names a key of the env file. The Compose file holds only the key name, and Compose reads the value from a private env file (mode 0600). |
| `volumes` | Named volumes by container path. `lw dev services down` keeps them. |
| `health` | A command in the container. `up` waits until it succeeds. |
| `when`, `optional` | As for the built-in kinds. |

A built-in kind refuses these image keys, and an image service refuses `compose`, `migrate` and
`port`. A key of `containerEnv` that the env file does not set fails with `dev.services.env`. The
message names the key, never the value. A module can declare a service with the same keys in the
`[dev.services.<name>]` table of its manifest.

## Describing the Surfaces {#describing-the-surfaces}

A surface is a long-running command of the project. `lw dev` runs each surface in its own process
group, prefixes its output with its name and restarts it after a crash. The `podcasts` project has
three:

```ts
dev: {
  surfaces: {
    api: { cmd: 'tsx watch apps/api/src/server.mts', port: 3000, envSlice: 'api', foreground: true },
    web: { cmd: 'vite apps/web --port {port}', port: 5173, tunnel: 'always' },
    admin: { cmd: 'vite apps/console --port {port}', port: 5177, optional: true },
  },
},
```

| Key | What it does |
|---|---|
| `cmd` | The shell command. `{port}` and `{envFile}` are replaced before it starts. Required. |
| `cwd` | The folder of the command, relative to the project root. The default is `.`. |
| `port` | The preferred port. The registry gives the next free port when it is taken. |
| `envSlice` | An app name of `env.toml`. The surface gets only the keys of that app. |
| `tunnel` | `never` (the default), `always` or `required`. |
| `tunnelDriver` | The tunnel driver of this surface. It wins over each other step of the driver rule (see [Tunnels](#tunnels)). |
| `tunnelInstance` | The dev tailnet instance of the surface tunnel. Without a `tunnelDriver`, the surface then opens on `tailscale` (see [The Dev Tailnet](#the-dev-tailnet)). |
| `webhook` | `true` for a Telegram webhook surface. |
| `optional` | The surface starts only when you name it or pass `--with`. |
| `foreground` | The output has no prefix, and the exit of this surface ends the run with its exit code. |
| `count` | The copies of the surface, from 1 to 16 (see [Replicas](#replicas)). |
| `stopTimeoutMs` | The time from SIGTERM to SIGKILL on a restart and in the drain. The default is 10 000. |

A crashed surface restarts after 1 second. The wait doubles up to 30 seconds and goes back to 1 second
after 60 seconds of healthy run. A broken config then restarts for ever. Set `failFast` to stop the
run instead:

```ts
dev: {
  failFast: { crashes: 5, withinMs: 30_000 },
},
```

A surface that exits 5 times within 30 seconds then stops the run with `dev.surface.crashloop`.
Without the key, `lw dev` keeps the backoff.

### App Processes {#app-processes}

With an `apps` section in `launchwright.config.ts`, `lw dev` starts each process of each app as a
surface named `<app>.<process>`. The command is the `command` of the process, and the folder is the
`path` of the app. An app with no `processes` has one process named after the app, so its surface
is `<app>.<app>`, such as `api.api`. The app surfaces come first, in config order, then the module
processes, then the surfaces of `dev.surfaces`. A config with no `apps` section has no app surfaces
until `lw upgrade` writes the section.

`dev.processes` sets the surface keys of one app process:

```ts
dev: {
  appPortBase: 4100,
  processes: { 'api.api': { foreground: true, tunnel: 'always' }, 'ai.worker': { cwd: '.' } },
},
```

| Rule | Behavior |
|---|---|
| Ports | A process with `port: true` gets a port from the registry. The first one asks for `dev.appPortBase` (4100), and each next one asks for the next port. |
| Count | A process with `count: 3` runs as `<app>.<process>-1` to `<app>.<process>-3` (see [Replicas](#replicas)). `contracts/apps.json` carries the count. |
| Keys | `dev.processes.<app>.<process>` takes `cwd`, `port`, `tunnel`, `tunnelDriver`, `tunnelInstance`, `webhook`, `optional`, `foreground`, `count` and `stopTimeoutMs`. An entry that names no app or module process fails with `dev.surface.unknown`. |
| Folder | A process runs in the `path` of its app. `cwd` sets another folder, relative to the project root, such as `'.'` for a command that runs from the root. A `cwd` that is absolute or outside the root fails the config check with `dev.config.invalid`. |
| Names | A `dev.surfaces` entry with the name of an app or of a module with processes fails with `dev.surface.clash`, so `lw dev <name>` has one meaning. An app with the name of such a module fails the same way. |
| Workers | A process with `lanes` is a worker. A reload drains it first, and the lane check counts its lanes as consumed. |
| Env slice | A key reaches the process when a module of the process declares it, or when the `apps` list of the key names the app or `<app>.<process>`. The modules of a process are its `apps.<app>.processes.<p>.modules` list, else the modules of its app. Every other key is absent. |
| Forward targets | Each process of a `node` app gets `LW_HTTP_FORWARD_TARGETS`: JSON that maps each app process with a port to `http://127.0.0.1:<port>`, for `http.forward.targets`. The project config reads it with `forwardTargets(process.env)` of `@launchwrighthq/http`. |
| Dev flag | Each app process gets `LW_DEV=1`. The kernel reads it as config `kernel.dev`, so the app knows that it runs under `lw dev`. |

A web app with SSR on, or with `ssr: false` on the generated entries, gets no surface for its
default process (`vite --configLoader runner`). The
node app of its `servedBy` renders it instead: Vite runs in middleware mode inside that node
process, serves the modules and the hot updates, and the node app renders each document. An edited
page shows on the next request with no restart. The group of the web app names the surfaces of the
node app, so `lw dev client` starts `api.api`. A web app with `ssr: false` and its own module
script in `index.html` keeps its own surface, and so does a web app whose `servedBy` names no
`node` app of the project.
[Builds](../clients-ui/builds.md#the-dev-server) explains the Vite side.

### Module Processes {#module-processes}

A module can add processes to every run of a project that enables it. Its manifest
(`module.toml`) declares them in a `[dev]` table, and each one runs as the surface
`<module>.<name>`. The `gpu` module declares its broker and its control loop:

```toml
[dev.processes.broker]
runtime = "python"
command = "lw-gpu-broker --config {config} --port {port}"
port = true
tunnel = "fleet"
tunnelDriver = "cloudflared"
when = "fleet != off"
```

| Key | What it does |
|---|---|
| `runtime` | `node` or `python`. A `python` command runs as `uv run --no-sync <command>` in the project root. |
| `command` | A shell command. `{port}`, `{envFile}` and `{config}` are replaced. |
| `port` | `true` gives a port from the port registry. |
| `tunnel` | `always`, `required`, `never`, or `fleet`: `required` in fleet mode `rent`, else `never`. |
| `tunnelDriver` | The tunnel driver of the process when the project config and `--tunnel` name none. The `gpu` module sets `cloudflared` for `broker`. |
| `when` | `always`, `fleet != <mode>`, `fleet = <mode>`, or `<config key> is set`. A process whose `when` is false does not start. |
| `optional` | The process starts only when you name it or pass `--with`. |
| `lanes`, `worker` | The queue lanes that the process consumes. A worker with no `lanes` consumes every lane. |

`{config}` is a private JSON file of the run (mode 0600). It holds the config sections of the
module and of each module it requires. The process also gets the env keys that the env.toml of
those modules declares, and no other key. The scope of a key in the project `env.toml` wins over
the scope in the module file, so a key that the project gives scope `tool` is not in the slice.
`dev.processes.<module>.<name>` sets the same surface
keys as for an app process, such as `{ 'gpu.broker': { port: 4300 } }`. A bad `[dev]` table fails
the run with `dev.module.manifest`, which names the file and each bad key.

### Replicas {#replicas}

A process can run several copies, so you can test the lanes of `podcasts` under load on one
machine:

```bash
lw dev --scale api.worker=3
```

`count` sets the copies in the config: on an app process, on `dev.processes.<surface>`, on the
`[dev.processes.<name>]` table of a module manifest, or on a `dev.surfaces` entry. `--scale` sets
the count for one run and wins over `count`. Its name is a surface, an app or a module. A count is
from 1 to 16.

The copies are the surfaces `api.worker-1`, `api.worker-2` and `api.worker-3`, and `api.worker`
names the three. Each copy restarts alone, gets `LW_REPLICA` (1, 2, 3), and shares the lanes of
the process. A port surface gets one port per copy. A `--scale` name that is no surface, app or
module fails with `dev.replicas.unknown`.

## Running the Project {#running-the-project}

`lw dev` runs the surfaces. With no names it runs every surface that is not optional. Names run
alone, and `--with` adds an optional surface:

```bash
lw dev
lw dev --with admin
lw dev api web
lw dev --only api,ai.worker
```

A name can be an app or a module. It stands for each of its processes. A name can be a group of
`dev.groups` (see [Groups and Defaults](#groups-and-defaults)). A name can also be a service, so
`--with` starts an optional service and `--without` leaves a service out.

`--dry-run` prints one line per item of the run, with its source, and starts nothing. The items
come in the order in which a run starts them: services, migrations, tunnels, surfaces, then the
fleet. In a checkout at `/home/dev/podcasts`, `lw dev --with admin --dry-run` prints:

```text
project podcasts (/home/dev/podcasts), env local, env file /home/dev/podcasts/.env.local
service postgres (dev.services.postgres, port 5432, image postgres:17)
service redis (dev.services.redis, port 6379, image redis:7)
database migrations apply
tunnel web (tunnel always)
surface api (dev.surfaces.api, port 3000, tunnel never, env slice api): tsx watch apps/api/src/server.mts
surface web (dev.surfaces.web, port 5173, tunnel always): vite apps/web --port {port}
surface admin (dev.surfaces.admin, port 5177, tunnel never): vite apps/console --port {port}
fleet off
```

The plan prints no env value. `--plan` is the same as `--dry-run`. When a step of the driver rule
names a driver, the tunnel line holds the driver and the instance, such as
`tunnel web (tunnel always via tailscale, instance podcasts)`. These options change a run:

| Option | What it does |
|---|---|
| `-e, --env <name>` | Reads the env file `envFiles.named` with `{name}`, for example `.env.local-staging`. A missing named file fails the run. |
| `--only <a,b>` | Runs only these apps, modules, groups or surfaces. An app, a module or a group name runs each of its processes or members. |
| `--with <a,b>`, `--without <a,b>` | Adds optional surfaces or services, or leaves surfaces or services out. An app, a module or a group name stands for its surfaces. |
| `--replace` | Stops the earlier run of this checkout and env first. It sends SIGTERM and never SIGKILL. The fleet hosts of that run stay for the new run. |
| `--no-services` | Starts no Compose service. |
| `--tunnel <driver\|none>` | The tunnel driver of each consumer that names no `tunnelDriver` and no `tunnelInstance`. `none` turns tunnels off. |
| `--port api=8081,ai.serve=8001` | Fixed ports, by surface name. A fixed port is strict: the run fails when it is taken. |
| `--strict-ports` | Every preferred port is strict. |
| `--scale api.worker=3` | Copies of a surface, an app or a module for this run (see [Replicas](#replicas)). |
| `--fleet <mode>`, `--rent speech=1` | The fleet mode and the hosts to rent (see [Running the GPU Fleet](#gpu-fleet)). |

At start, the run checks the lanes of `queue.lanes`. For each lane that no process of the run
consumes, it prints `dev.lane.unconsumed: lane <name> has no consumer in this run` once, and goes
on. A job in such a lane would wait with no message.

Ctrl-C drains the run. Each process group gets SIGTERM, and SIGKILL follows after the
`stopTimeoutMs` of the surface (10 seconds by default). The teardown closes the tunnels, removes the
env slices and releases the ports. A second `lw dev` in the same checkout and env fails with
`dev.run.exists`.

A run guard process holds the process group of each surface and tunnel tool. When `lw dev` ends
without a teardown, for example after `kill -9`, the guard sends SIGTERM to each group and SIGKILL
10 seconds later. The broker and its tunnel therefore end with the run, and a rented host ends by
its watchdog.

### Groups and Defaults {#groups-and-defaults}

`dev.groups` gives a name to a list of surfaces, apps and app processes. `dev.defaults` holds the
flags of a plain `lw dev`. `podcasts` runs its API and worker together, and adds the admin console
to each run:

```ts
dev: {
  groups: { backend: ['api', 'ai.worker'], tools: ['admin'] },
  defaults: { with: ['tools'], tunnel: 'none' },
},
```

Then `lw dev backend` runs the API and the worker, and `lw dev --without backend` runs the rest.
A plain `lw dev` adds `admin` and opens no tunnel.

| Rule | Behavior |
|---|---|
| Group names | A group name follows the surface name rule (`^[a-z][a-z0-9_-]*$`). A group with the name of a surface, an app or a module fails with `dev.group.clash`, which names both. |
| Members | A member is a surface, an app, a module, an app or module process, or a surface with copies. A member that names none of them fails with `dev.surface.unknown`. A group is not a member of a group. |
| Where a group works | `lw dev <group>`, `--only`, `--with`, `--without` and `lw dev restart`. A group stands for the surfaces of its members, and an app member for each of its processes. |
| Default keys | `with`, `without` and `only` take lists of names, groups too. `tunnel` takes the values of `--tunnel`, and `env` the value of `--env`. |
| Command line | A flag on the command line replaces the default of the same flag. A list replaces the default list as a whole, and the two lists never merge. Names after `lw dev`, or an `--only`, name the exact set: the run drops the `only`, `with` and `without` defaults, and keeps a `--with` or `--without` of the same command line. |
| Env | `lw dev restart` without `-e` uses `dev.defaults.env`. `--replace` stops the earlier run of the env that the defaults give. |

### Commands Before the Surfaces {#commands-before-the-surfaces}

`dev.before` lists commands that run after the services and the migration gate, and before any
surface. `podcasts` loads its seed data there:

```ts
dev: {
  before: [{ name: 'seed', cmd: 'pnpm db:seed', env: 'api' }],
},
```

Each command runs in order with `/bin/sh -c`, in the project root or in its `cwd`. `env` names an
app of `env.toml`, and the command gets that env slice. Without `env`, it gets every value of the env
file. It also gets `LW_ENV` and the variable of `env.selector`, both set to the env name, as a
surface does. A command that fails stops the run with `dev.before.failed` and its name, and no surface
starts. A command that runs longer than `dev.limits.beforeTimeoutMs` (default 30 minutes) gets
SIGTERM, and the run stops with `dev.before.timeout`. `lw dev --replace` runs the commands again.

### Restarting Surfaces {#restarting-surfaces}

`lw dev restart` restarts surfaces of the running `lw dev` of this checkout, and leaves the others
and the tunnels as they are:

```bash
lw dev restart api
lw dev restart ai -e staging
```

Each named surface gets SIGTERM, SIGKILL after its `stopTimeoutMs`, and a start once its process
group is gone. An app or module name stands for its processes, a surface with copies for each
copy, and a group for each member that the run has. Without `-e`, the command picks the run of
`dev.defaults.env`, else of `local`. An unknown name fails with `dev.surface.unknown` before the run gets a signal. The
command exits after each named surface runs again. The run gets the request through the file
`.lw/run/dev-<env>.restart` and SIGHUP. `lw dev reload` uses the same signal: the run reads the
restart file first, then the reload request. A SIGHUP with neither stops the run.

### Env Files and Env Slices {#env-files-and-env-slices}

A run reads one env file: `.env.local` (`envFiles.local`), or `.env.local-<name>` with `--env`. A
missing local file gives no values. A surface with `envSlice` gets only the keys of that app in
`env.toml`, and the run removes every other key of the env file from the environment that the surface
inherits. A surface without `envSlice` gets every value. The API of `podcasts` therefore never sees
the keys of the web app. A key of scope `tool` is in no slice.

Each surface gets its slice as an env file in a private temporary folder (mode 0600), and the
variables `PORT`, `LW_SURFACE`, `LW_ENV`, `LW_ENV_FILE`, `LW_REPLICA` (a copy only) and
`LW_RENT_MARK`. An app process also gets `LW_DEV=1`. A project with
`env.selector` also gets that variable, with the value of `LW_ENV`. For each service that
the run started, it also gets `LW_SERVICE_POSTGRES_URL`, `LW_SERVICE_REDIS_URL`,
`LW_SERVICE_RABBITMQ_URL` or `LW_SERVICE_MINIO_URL` with the configured user, password, database
and vhost. With MinIO, it also gets `LW_SERVICE_MINIO_CREDENTIALS=static`, the value for
`storage.drivers.<name>.credentials` (see
[File Storage](../digging-deeper/file-storage.md#choosing-a-driver)).

The run puts the tool folders of the project first on `PATH`, each one only when it exists:
`node_modules/.bin` of the surface folder, `node_modules/.bin` of the project root, then
`.venv/bin` (`.venv\Scripts` on Windows). So a command such as `vite` runs without `pnpm exec` or
`uv run`. On Windows, the run keeps the name that the variable has, such as `Path`. A change of the env file restarts each surface whose values
change, after 300 ms without a further change. Set
`restartOnEnvChange: false` to turn this off. [Environment](../getting-started/environment.md#env-slices)
describes env slices.

### Ports {#ports}

The registry file `ports.json` in the config folder (`LW_CONFIG_DIR`, else
`$XDG_CONFIG_HOME/launchwright`, else `%LOCALAPPDATA%\launchwright` on Windows and `~/.config/launchwright`
elsewhere) holds a lease for each port. A port is
free when the process can bind it on every interface and on `127.0.0.1`. A lease stays after the run,
so a surface gets the same port next time. When the preferred port is taken, the registry gives
the next free port from it. A strict port fails the run with `dev.port.taken`, and a run that finds no
free port among 64 fails with `dev.port.exhausted`. `lw dev ps` shows the ports that each run holds.

### Migrations and the Shared Database Guard {#migrations-and-the-shared-database-guard}

Before any surface starts, `lw dev` opens the `db` section through `@launchwrighthq/db`. A pending
migration fails the run with `dev.db.pending`. With `migrate: true` on the Postgres service, `lw dev`
applies the pending migrations itself. With `db.adopt`, a missing drizzle-kit baseline counts as
pending, and `migrate: true` adopts the history first (see
[Adopting a drizzle-kit History](../database/migrations.md#adopting-a-drizzle-kit-history)). With a
`baseline` adopt, the baseline files count as pending until they are recorded, and `migrate: true`
refuses a database that has tables but no baseline with `db.adopt.baseline`. Run
`lw db adopt --baseline` on that database first. With a
loopback `DATABASE_URL`, the run also creates the named database when the local Postgres lacks it.
`createDatabase: false` turns that off.

The guard protects a database that belongs to someone else. When the host of `DATABASE_URL` is not
loopback, the run fails unless the env file sets the key `REMOTE_DB` (the config key `remoteDbKey`) to
`true`, `1`, `yes` or `on`. Say the `.env.local` of `podcasts` points at `db.podcasts.example.com`.
`lw dev` fails and prints this, with no value of the URL:

```text
lw dev: dev.db.shared: The database of this run is on db.podcasts.example.com, a database this checkout does not own. Set REMOTE_DB=true in /home/dev/podcasts/.env.local to run on it: lw dev then applies no migration and creates no database. Or use a local database.
```

With `REMOTE_DB=true`, the run applies no migration and creates no database. Each surface gets
`LW_REMOTE_DB=1`, so the project can keep a laptop off its scheduled jobs.

### Tunnels {#tunnels}

A surface with `tunnel: 'always'` gets a public URL. `lw dev` opens the tunnel before the surface
starts, so the surface reads it from `LW_TUNNEL_URL`. Every surface also gets
`LW_TUNNEL_URL_<SURFACE>` for each surface with a tunnel (upper case, each character outside
`[A-Z0-9_]` as `_`, so `ai.broker` gives `LW_TUNNEL_URL_AI_BROKER`), and `LW_TUNNEL_HOSTS`, a comma
list of the tunnel hosts for a dev server allow list. `always` warns when the tunnel fails.
`required` fails the run. When a tunnel tool exits while the run is up, `lw dev` opens the tunnel
again after 1 second, and doubles the wait after each failed try up to 30 seconds. A new URL
updates the tunnel variables, and each surface whose env changes restarts. A webhook surface needs a tunnel URL on port 443, 80, 88
or 8443, else the run fails with `tunnel.webhook.port`. [Tunnels](../digging-deeper/tunnels.md)
describes the drivers and `lw dev tunnel open`.

A consumer of a tunnel is a surface, or a process of `dev.processes` such as `gpu.broker`. The run
resolves the driver of each consumer by the first step that names one:

1. The `tunnelDriver` of the consumer in the project config.
2. `tailscale`, when the project config gives the consumer a `tunnelInstance`.
3. `--tunnel <driver>` of the command line.
4. The `tunnelDriver` of the module table of a module process. The `gpu` module sets `cloudflared`
   for `broker`.
5. `tunnel.default`.

So the web app of `podcasts` can open on its dev tailnet instance while the API keeps a public
`cloudflared` URL for its webhook. A run that resolves more tunnels to `ngrok` than
`tunnel.drivers.ngrok.maxTunnels` (default 1) fails with `tunnel.ngrok.limit` before a tool
starts. [The Driver of Each Consumer](../digging-deeper/tunnels.md#driver-of-each-consumer) has
the table of combinations.

### The Dev Tailnet {#the-dev-tailnet}

A dev tailnet instance gives a surface a private `https://` address that only your devices reach.
Give the web app of `podcasts` an instance, then set the machine up once:

```ts
dev: {
  surfaces: {
    web: { cmd: 'vite apps/web --port {port}', port: 5173, tunnel: 'always', tunnelInstance: 'podcasts' },
  },
},
```

```bash
lw dev tailnet setup
```

`lw dev` then starts the `tailscaled` of the instance when the tunnel opens and stops it when the
tunnel closes. An instance that the machine does not have fails the open with
`tunnel.tailscale.socket`, and the message names `lw dev tailnet add <instance>`. No public driver
opens in its place.

| Command | What it does |
|---|---|
| `lw dev tailnet setup [--local] [--retarget]` | The first run on a machine: the checks, the machine file `tailnet.toml` (adopted from the instances that already run), the dev policy, `add` for the project, then the record of the tailnet. `--local` also turns local access on. `--retarget` moves a recorded tailnet. |
| `lw dev tailnet add [instances...]` | Joins instances and prints the DNS name of each. With no name, it takes each `tunnelInstance` of the project config. An instance on another tailnet fails with `tunnel.tailnet.other`. |
| `lw dev tailnet remove <instance>` | Logs the node out and deletes the state folder. |
| `lw dev tailnet status [instance] [--json]` | The machine keys, local access, LAN access and each instance. |
| `lw dev tailnet doctor` | Checks the platform, both binaries, the machine file, the recorded tailnet and the instances of the project. A failed line names its fix. Exit 1 on a failure. |
| `lw dev tailnet local on\|off` | Lets the browser of this machine open the address of each instance. |
| `lw dev tailnet lan on <address> <allow...>`, `lan off` | Lets listed devices of the network open the address with no Tailscale app. |
| `lw dev tailnet policy [--apply] [--json]` | Prints the dev policy and its difference to the live policy. `--apply` writes it when the live policy holds only dev items. |

`lw dev tailnet` gives each verb the instances of the project config, and calls the same verb as
the command `lw-tailnet` of the `tunnel` package. A machine has one dev tailnet, so a second
project on the machine only runs `add`. Outside a project, each verb fails with
`dev.tailnet.project` and names `lw-tailnet <verb>`, which runs in any folder. A wrong command
line exits 2 before any change. `add` passes the auth key file of the machine file to
`tailscale up` as `--auth-key=file:<path>`, so the key is in no argument list and no output line.
Without that file, `add` waits `dev.limits.tailnetLoginMs` (default 10 minutes) for a login in the
browser. [The Dev Tailnet](../digging-deeper/tunnels.md#the-dev-tailnet) describes `lw-tailnet`,
the recorded tailnet, the policy command, the skill install, the machine file, local access, LAN
access and the administrator step.

### Stopping Runs {#stopping-runs}

```bash
lw dev ps
lw dev status
lw dev stop
lw dev stop --all
```

`lw dev ps` lists every `lw dev` run on this machine, in every project, with its ports and pids. It
runs outside a project too. `lw dev status` shows the run of this checkout: each surface with its
port, pid, restart count and tunnel URL, the state of each service, and the fleet hosts.
`lw dev stop` stops the run of this checkout, and `--all` stops every run. It sends SIGTERM, waits
up to 30 seconds (`dev.limits.runStopWaitMs`) and never sends SIGKILL. A run in fleet mode `local`
or `rent` gets up to 300 seconds (`dev.fleet.controlStopMs` plus `dev.fleet.releaseWaitMs`),
because it releases its hosts first.
`lw` signals a pid only when the run registry confirms it: the same pid, nonce and checkout, the
same start time and the expected command line. A pid file that arrives with a git checkout cannot
make `lw` signal a stranger. Each `ps` call of these checks gets `dev.limits.psTimeoutMs` (default
10000), which `lw dev`, `lw dev tunnel open`, `lw dev tunnel close` and `lw dev reload` read from the
project config.
`lw dev ps`, `lw dev status` and `lw dev stop` load no project config, so they use the default.

The old names `lw ps`, `lw stop`, `lw services` and `lw tunnel` still run, but `lw --help` lists
`lw dev` only. A subcommand wins over a surface of the same name: when `podcasts` has a surface
`logs`, `lw dev logs` reads the logs, and `lw dev --only logs` starts the surface.

### Reloading a Run {#reloading-a-run}

After a code change, reload the run in place:

```bash
lw dev reload
```

The reload keeps the services, the tunnels with their URLs, the ports and the fleet hosts. It
runs these steps and prints each one:

1. Each worker (a process with `lanes`) gets SIGTERM, and the reload waits until each ends. A queue
   worker drains on SIGTERM (`queue.drainSeconds`). `--timeout <seconds>` sets the wait (default
   `dev.limits.reloadTimeoutMs`, 300 seconds). The reload waits 10 minutes more for its result
   (`dev.limits.reloadSlackMs`).
2. When a worker does not end in time, the drained workers start again on the code they find, and
   the reload exits 1. The run keeps serving.
3. The pending migrations apply when `services.postgres.migrate` is set, else the gate checks them.
   A failed migration starts the old workers again, and the reload exits 1.
4. Every other surface restarts from the current code.

### Reading the Logs {#reading-the-logs}

Each surface writes its output to `.lw/run/logs/<env>/<surface>.log` as well as to the terminal.
The file has mode 0600 and moves to `<surface>.log.1` at 10 MiB (`dev.limits.logRotateBytes`). A second shell or an agent reads
it, with no access to the terminal of the run:

```bash
lw dev logs api -n 50
lw dev logs -f
```

A name picks a surface and its copies, or each surface of an app or a module. With no name, the
lines of every surface come in time order, each with its surface name in front. `-f` follows new
lines. When git does not ignore `.lw/run/logs`, the run writes no log file and prints
`dev.logs.tracked` once, so a log line never lands in a commit.

## Running the GPU Fleet {#gpu-fleet}

A module with a fleet hook runs fleet processes. The hook is the table `[contributes.dev_fleet]` of
the module manifest. It names the `status` and `stop` commands, the `drain` process and the
`planner`, a package export whose `fleetPlanner` plans the config section of the module. `lw dev`
keeps the mode, the shared database check, the host of this machine, the stop and the code watch.

The `gpu` module is the fleet module of the framework, and its planner is
`@launchwrighthq/gpu/dev-fleet`. When a project enables `gpu`, `lw dev` also runs its fleet: the
broker `gpu.broker` and the control loop `gpu.control`. The fleet mode decides what the run rents:

| Mode | What runs | Rents | Default |
|---|---|---|---|
| `off` | No fleet process. | Nothing. | No enabled module has a fleet hook. |
| `serve` | The broker and the control loop. Every pool stays at 0 hosts. | Nothing. | An enabled module, such as `gpu`, has a fleet hook. |
| `local` | As `serve`, plus a `local-docker` host on this machine. | Local containers only, at no cost. | Never. |
| `rent` | As `local` when this machine has a GPU, else as `serve`. The broker gets a tunnel. | The pools of `--rent` or `dev.fleet.rent`. | Never. |

`podcasts` transcribes episodes on a `speech` pool. A run with one rented host reads:

```bash
lw dev --rent speech=1
```

`--rent` gives `rent` mode. `--fleet local` uses the GPU of this machine. In a plan with card types,
that GPU is one more card, and each group whose smallest card needs no more VRAM can use it. In the config,
`dev.fleet.mode` sets the mode of a run without `--fleet`, and `dev.fleet.rent` gives the pools of
`rent` mode without `--rent`:

```ts
dev: {
  fleet: { mode: 'local', watch: true },
},
```

The run gives the fleet processes the environment `dev-<machine>`, such as `dev-laptop`, so it
lists, reaps and releases only its own hosts. A staging or production host has another
environment, and the run never touches it.

These checks run before any service starts:

| Code | When |
|---|---|
| `gpu.fleet.budget` | The planner of `gpu`: `rent` mode, and section `gpu` sets no `budget.daily`. Set an amount, or `'none'` for no limit. The run never invents a cap. |
| `dev.fleet.planner` | The `planner` of a fleet hook does not load, or exports no `fleetPlanner`. |
| `dev.fleet.pool` | A pool that the fleet plan does not name, no pool in `rent` mode, or a count outside 1 to 100. |
| `dev.fleet.shared` | `local` or `rent` mode on a shared database (`REMOTE_DB`). A dev broker there would claim the jobs of that database. In `serve` mode the run starts no fleet process. |
| `dev.fleet.gpu` | `local` mode without an NVIDIA GPU or without the NVIDIA runtime of Docker. The message names the check that failed. |
| `dev.fleet.tailnet` | `rent` mode with the broker on `tailscale`, and a rented host cannot join (see [The Broker on the Tailnet](#broker-on-the-tailnet)). |

> [!WARNING]
> A rented host costs money. Only `--rent`, `--fleet rent` or `dev.fleet.mode` rents, and the
> daily budget of the `gpu` module caps the spend.

Ctrl-C, SIGTERM and `lw dev stop` first stop the `drain` process of each fleet hook (for `gpu`, the
control loop). Then the `stop` command of each hook releases every host of `dev-<machine>`, and
the run waits for the provider. A release that fails prints the host id, the provider and the
error, and the run exits 1. The host watchdog then ends the host at its deadline.
`--replace` and `lw dev reload` release nothing: the new control loop adopts the live hosts.
`lw dev ps` and `lw dev status` list the hosts of each run through the `status` command of each
hook. A run that an older `lw` started shows `unknown` until you restart it.

### The Broker on the Tailnet {#broker-on-the-tailnet}

In `rent` mode the broker gets a required tunnel, so a rented host reaches it. Its driver follows
the driver rule of [Tunnels](#tunnels). The manifest of `gpu` names `cloudflared`, so the broker
has a public address until you give it a dev tailnet instance:

```ts
dev: {
  processes: { 'gpu.broker': { tunnelInstance: 'podcasts-broker' } },
},
```

With the instance, the run sets `fleet.brokerUrl` to the DNS name of the broker instance. It
also gives the control loop the host join of the machine file: the API credential file, the
login server, the host tags and the life of a join key. Each rented host then gets a single-use
key and joins the tailnet before its first broker call. The broker process gets no join config.

`dev.fleet.tailnet` fails the run before any service starts in these cases:

| Case | Fix |
|---|---|
| The broker is on `tailscale` with no `tunnelInstance`. A rented host cannot reach the system `tailscaled`. | Set `dev.processes.<surface>.tunnelInstance` and run `lw dev tailnet add`, or give the broker a public `tunnelDriver`. |
| The broker instance has no state folder. | Run `lw dev tailnet add <instance>`. |
| The API credential file does not exist. | Make an OAuth client of the tailnet that creates keys for the host tags, and write its secret into the file with mode 0600. |
| Another account can read the API credential file (Linux and macOS). | Run `chmod 600 <file>`. |

[The Broker on the Tailnet](../digging-deeper/tunnels.md#broker-on-the-tailnet) lists the setup
steps, and [GPU Fleet](../ai/gpu-fleet.md#the-host-join) describes the host join.

### Code Changes of GPU Targets {#gpu-code-watch}

In `local` and `rent` mode, the run watches the paths that the planner gives. The planner of `gpu`
gives the code of each [GPU image](../ai/gpu-images.md) target that a pool of the run uses. After 10
seconds with no further change (`dev.fleet.watchDebounceMs`), the run acts:

| Change | Action |
|---|---|
| Code paths of `gpu-image` | Publishes the code overlay, as `lw gpu update <target>` does. Each host takes it at its next beat. |
| Recipe folder | Prints `base changed for <target>: run lw gpu build <target>; hosts keep the old base`. |

`dev.fleet.watch: false` turns the watch off. The watch never rents or releases a host.

## Platforms {#platforms}

`lw dev` runs on Linux, on macOS and on native Windows. Under WSL it runs as on Linux. The
supervisor is the same on each platform, and only these calls differ:

| Need | Linux and macOS | Native Windows |
|---|---|---|
| Shell of a surface and of a `dev.before` command | `/bin/sh -c <cmd>` | `cmd.exe /d /s /c "<cmd>"` |
| The paths of `{envFile}` and `{config}` in a command | Single quotes | Double quotes. A path with `"`, `%` or a line break fails the run with `dev.surface.path`. |
| Stop of a surface or a tunnel tool | SIGTERM to the process group, SIGKILL after the stop timeout | `taskkill /PID <pid> /T`, then the same with `/F` after the stop timeout |
| Alive check | Signal 0 to the process group | The root pid, or one of its child processes, is in the process list |
| Start time and command line of a pid | `/proc`, else `ps` | One PowerShell query of `Win32_Process`, within `dev.limits.psTimeoutMs` |
| `lw dev stop`, `reload`, `restart` and `tunnel close` | A signal to the run | A request file with the run nonce in its name. The run reads its request folder every `dev.limits.requestPollMs` (default 500). |
| A surface that rents machines | Never gets SIGKILL | Gets `/F` only after the fleet stop hook ends |
| Run guard | Signals each process group when `lw dev` is gone | Runs `taskkill` on each process tree |
| Sleep lock | `systemd-inhibit`, or `caffeinate` | None. The run prints one line that asks you to keep the machine awake. |

A signal ends a Node process on Windows at once, with no drain. So a command there writes a
request file into the private config folder and sends no signal. Where this page names SIGTERM,
SIGKILL, SIGHUP or a process group, native Windows uses the row of this table. Ctrl-C in the
terminal drains the run on each platform. A run guard step that fails for a process that still
runs writes one line to the terminal of the run, and the guard keeps that process.

> [!NOTE]
> `taskkill` without `/F` asks a process to close, and a console program can ignore it. Such a
> surface ends at its `stopTimeoutMs`.

Set the poll interval in the config when a stop must arrive faster:

```ts
dev: {
  limits: { requestPollMs: 250 },
},
```

## Git Config, WSL and the Sleep Lock {#git-config-wsl-sleep-lock}

Three options handle machine details:

```ts
dev: {
  git: { 'core.hooksPath': '.githooks' },
  watch: { polling: 'auto' },
  sleepLock: true,
},
```

`git` lists keys of the local git config of the checkout. Before the services start, `lw dev` sets
each key whose value differs and logs the change. A key that git refuses fails the run with
`dev.git.config`. `watch.polling` is `auto`, `on` or `off`. Under WSL, file watchers get no events
for a checkout on a Windows drive. With `auto`, `lw dev` warns once and gives each surface the
variables that make Vite, tsx, webpack and `tsc --watch` poll, for example `CHOKIDAR_USEPOLLING=1`.
`sleepLock` keeps the machine awake while a surface rents machines, which a surface signals by
writing the file `$LW_RENT_MARK`. The GPU control loop writes it while a rented host lives.

## Test Services {#test-services}

`lw test` starts its own services for the `integration` tier: Postgres, Redis, RabbitMQ and MinIO
in one machine-wide Compose project `lw-test`. They do not touch the services of `lw dev`. Postgres
runs with `fsync=off` for speed. Each checkout gets its own Redis. The port registry gives each port
once per machine. `lw test` reads the connection URLs from the variables `LW_TEST_DATABASE_URL`,
`LW_TEST_REDIS_URL`, `LW_TEST_RABBITMQ_URL`, `LW_TEST_RABBITMQ_API_URL` and `LW_TEST_S3_URL`. You
rarely start them yourself: `lw test` starts them when the plan has an `integration` test.
`testing.servicesWaitSeconds` (default 30) sets how long the start waits for the health checks,
and `testing.servicesLockWaitMs` (default 120000) how long a second checkout waits for the start lock.

The kernel holds the list of known kinds, `SERVICE_KINDS`, and `dev.services` and
`testing.services` both read it. An entry of `testing.services` with an image runs in a Compose
project of the checkout, `lw-test-<checkout>`, with ports from the same registry.
[Test Tiers](../testing/test-tiers.md#integration-services) shows the entry.

`LW_TEST_S3_URL` is `http://<access key>:<secret key>@127.0.0.1:<port>`. It names no bucket.
`LW_TEST_S3_CREDENTIALS=static` comes with it, the value for `storage.drivers.<name>.credentials`.
`lw test` creates the buckets of `testing.buckets` on it after the start. Another test makes its
own bucket, for example from `LW_TEST_RUN_ID`.

## Testing {#testing}

The service planner is a set of pure functions, so a test needs no Docker. This test checks that
`podcasts` gets Postgres and Redis, and that a shared Redis keeps the Redis service off:

```ts
import { devConfig, isLoopback, pickServices, wanted } from '@launchwrighthq/dev';
import { describe, expect, it } from 'vitest';

describe('podcasts dev services', () => {
  const dev = devConfig.parse({ services: { postgres: { migrate: true }, redis: { when: 'REDIS_URL is loopback' } } });
  const services = pickServices({ db: {}, queue: { default: 'bullmq' } }, dev);

  it('picks postgres and redis from the config', () => {
    expect(services.map((s) => s.name)).toEqual(['postgres', 'redis']);
  });

  it('skips redis when REDIS_URL points at another machine', () => {
    const redis = services.find((s) => s.name === 'redis');
    if (redis === undefined) throw new Error('the redis service is missing');

    expect(wanted(redis, { REDIS_URL: 'redis://cache.podcasts.example.com:6379' })).toBe(false);
    expect(wanted(redis, { REDIS_URL: 'redis://127.0.0.1:6379' })).toBe(true);
    expect(isLoopback('redis://localhost:6379')).toBe(true);
  });
});
```

The module has no contract suite and no driver kind. Its own tests spawn small Node scripts as
surfaces, use a fake `docker compose` runner, the `fake` tunnel driver and PGlite. They start no
container and open no real tunnel. The fleet tests give a fake runner for `lw-fleet` and
`lw-gpu`, so no test rents a host. Each platform call is a function with the platform name as an
argument, so the tests on Linux also check the macOS and Windows behavior.

## Reference {#reference}

- [Module dev](../reference/modules/dev.md): the config keys and the commands of the module.
- [Tunnels](../digging-deeper/tunnels.md): the tunnel drivers that `lw dev` opens.
- [Environment](../getting-started/environment.md): env files and env slices.
- [Migrations](../database/migrations.md): the migrations that the gate of `lw dev` checks.
- [GPU Fleet](../ai/gpu-fleet.md): the broker, the control loop and the pools that a fleet run uses.
- [Deployment](../getting-started/deployment.md): the same project on servers.
