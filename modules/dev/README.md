# dev

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `dev` module runs a project on the developer's machine. It gives the `lw dev` supervisor, the
local services through Docker Compose, a machine-wide port registry, an env slice per surface,
the pending-migration gate, tunnels, the dev tailnet commands, git config on start, WSL polling
detection and a sleep lock while renting. `lw dev` is the one entry of the dev loop: it starts the
services, the app processes, the module processes, the tunnels and the GPU fleet, and its
subcommands act on a running run. `lw dev` runs on Linux, on macOS, on native Windows and under
WSL (see Platforms).

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/dev` | `import { runDev, devCommands } from '@launchwrighthq/dev'` |

There is no Python side. A Python surface is a shell command such as `uv run my-api`.

## Commands

| Command | What it does |
|---|---|
| `lw dev [names...]` | Starts the run in the foreground: services, the migration gate, `dev.before`, ports, tunnels, env slices, surfaces and the fleet (see What a run starts). Ctrl-C drains the run. A name is a surface, an app or a module (each of its processes), a surface with copies (each copy), a group of `dev.groups` (each member), or a service. Without a name or flag, the flags of `dev.defaults` apply (see Groups and defaults). |
| `lw dev stop [-e <env>] [--all]` | Stops the run of this checkout (or every run with `--all`). It sends SIGTERM and waits up to 30 s. It never sends SIGKILL. A run in fleet mode `local` or `rent` first releases its hosts, so the stop waits up to 300 s for it. |
| `lw dev reload [-e <env>] [--timeout <s>]` | Drains the workers of the run of this checkout, applies the migrations and restarts the surfaces (see Reload). |
| `lw dev restart <names...> [-e <env>]` | Restarts surfaces of the running `lw dev` of this checkout: SIGTERM to the group, SIGKILL after `stopTimeoutMs`, then start. An app or module name stands for its processes, a surface with copies for each copy, and a group for each member that the run has. Without `-e`, the env is `dev.defaults.env`, else `local`. It exits after each named surface runs again. |
| `lw dev ps` | Lists every `lw dev` run on this machine, every project, with ports and pids, and the fleet hosts of each run. It runs outside a project too. |
| `lw dev status [-e <env>]` | The run of this checkout: each surface with its port, pid, restart count and tunnel URL, each service with its state, and each fleet host with its pool, provider and state. |
| `lw dev logs [names...] [-e <env>] [-f] [-n <lines>]` | Prints the last lines (default 100) of the log files of the surfaces, in time order (see Logs). `-f` follows. |
| `lw dev services up\|down\|status\|logs [services...]` | Writes `.lw/compose.yml` and runs `docker compose` on it. `down` keeps the volumes. `logs -f` follows. |
| `lw dev tunnel open <surface\|port>` | Opens a tunnel and holds it until Ctrl-C or `lw dev tunnel close`. The driver follows the driver rule of a consumer, with `--driver <name>` in the place of `--tunnel` (see The tunnel driver of a consumer). |
| `lw dev tunnel close [surface\|port]`, `lw dev tunnel status` | Closes the tunnels that `lw dev tunnel open` holds, or lists the open tunnels of the checkout and the orphan tool processes of the machine. |
| `lw dev tunnel close --orphans` | Stops the tunnel tool processes that `lw` started and no live run holds, the `tailscaled` of a dev tailnet instance included. It signals nothing else. |
| `lw dev tailnet setup [--local] [--retarget]` | The first run on a machine: the checks, the machine file, the tailnet policy, then `add` for the project and the record of the tailnet (see The dev tailnet). |
| `lw dev tailnet add [instances...]` | Joins dev tailnet instances and prints the DNS name of each. With no name, it takes each `tunnelInstance` of the project config. |
| `lw dev tailnet remove <instance>` | Logs the node of an instance out and deletes its state folder. |
| `lw dev tailnet status [instance] [--json]` | Prints the machine keys, local access, LAN access and each instance. |
| `lw dev tailnet doctor` | Checks the platform, both binaries, the machine file, the recorded tailnet, and the instances and key files of the project. Exit 1 when a check fails. |
| `lw dev tailnet local on\|off` | Installs or removes local access: this machine opens the address of each instance in its own browser. |
| `lw dev tailnet lan on <address> <allow...>`, `lw dev tailnet lan off` | Sets or clears LAN access for listed devices of the network. |
| `lw dev tailnet policy [--apply] [--json]` | Prints the dev policy and its difference to the live policy. `--apply` writes it when the live policy holds only dev items. |

The old names `lw ps`, `lw stop`, `lw services ...` and `lw tunnel ...` still run. They are
hidden: `lw --help` and shell completion list `lw dev` only. A subcommand word wins over a
surface or app of the same name: `lw dev logs` runs the subcommand, `lw dev --only logs` starts
the surface, and `lw dev` warns about each such name. `lw fleet` stays a top-level command,
because it acts on staging and production fleets.

`lw dev` options:

| Option | What it does |
|---|---|
| `--only <a,b>` | Runs only these surfaces, apps, modules or groups, such as `--only admin,reports.worker`. An app, a module or a group name runs each of its processes or members. A service name starts that optional service. |
| `-e, --env <name>` | The env file `envFiles.named` with `{name}`. The pid file is `.lw/run/dev-<name>.pid`. |
| `--with <a,b>`, `--without <a,b>` | Adds optional surfaces or services, or leaves surfaces or services out. An app, a module or a group name stands for its surfaces. |
| `--replace` | Stops this checkout's earlier run of the same env first (SIGTERM, wait up to 30 s, never SIGKILL). The fleet hosts of that run stay for this run (see The GPU fleet). |
| `--no-services` | Starts no Compose service. |
| `--tunnel <driver\|none>` | The tunnel driver of each consumer that names no `tunnelDriver` and no `tunnelInstance` (see The tunnel driver of a consumer). `none` turns tunnels off, and a surface with `tunnel: 'required'` then fails the run. |
| `--port api=8081,admin.serve=8001` | Fixed ports, by surface name. A fixed port is strict: the run fails when it is taken. |
| `--strict-ports` | Every preferred port is strict. |
| `--scale api.worker=3` | Copies of a surface for this run, from 1 to 16 (see Replicas). A name is a surface, an app or a module. It wins over `count`. |
| `--fleet <mode>` | The fleet mode: `off`, `serve`, `local` or `rent` (see The GPU fleet). |
| `--rent speech=1,chat=2` | Rents hosts of these pools, from 1 to 100 each. It gives fleet mode `rent`. |
| `--dry-run`, `--plan` | Prints one line per item of the run with its source (see What a run starts). Each tunnel line names its driver and its instance. Starts nothing and prints no value. |

## Test services

`TestServices` runs the services of `lw test services`: one machine-wide
Compose project `lw-test`, written to `<config dir>/lw-test/compose.yml`.

| Service | Image | Settings |
|---|---|---|
| `postgres` | `postgres:17` | `fsync=off`, `synchronous_commit=off`, `full_page_writes=off`, `max_connections=300`, `shm_size: 1g`, a volume |
| `rabbitmq` | `rabbitmq:4-management` | AMQP and the management API |
| `minio` | `pgsty/minio:RELEASE.2026-08-04T00-00-00Z` | the S3 API, user `lw-minio`, no volume, no console |
| `redis-<checkout>` | `redis:7-alpine` | one per checkout, container `lw-test-redis-<checkout>`, no persistence |

The port registry assigns each port once per machine: owners `lw-test#service#<name>` and
`lw-test#redis#<checkout path>`. A first claim checks the bind (`probe`). `up` waits 30 s for the
health checks and gives `LW_TEST_DATABASE_URL`, `LW_TEST_REDIS_URL`, `LW_TEST_RABBITMQ_URL`,
`LW_TEST_RABBITMQ_API_URL`, `LW_TEST_S3_URL` and `LW_TEST_S3_CREDENTIALS=static`. `down` removes
the containers and keeps the ports and the volume.

`LW_TEST_S3_URL` is `http://<access key>:<secret key>@127.0.0.1:<port>`: the S3 endpoint with the
root keys of the MinIO in the user part. It names no bucket. `lw test` creates the buckets of
`testing.buckets` on it after the start, through `createBuckets`. Another test makes its own
bucket, for example from `LW_TEST_RUN_ID`. MinIO publishes no official image any more, so the services use the
`pgsty/minio` fork at the release that the devbox client runs (`MINIO_IMAGE`).

## App processes

With an `apps` section in `launchwright.config.ts`, `lw dev` starts each
process of each app as a surface named `<app>.<process>`. The command is the `command` of the
process, and the folder is the `path` of the app. An app with no `processes` has one process named
after the app, so its surface is `<app>.<app>`, such as `api.api`. The app surfaces come first, in
config order, then the module processes, then the surfaces of `dev.surfaces`. A config with no
`apps` section has no app surfaces until `lw upgrade` writes the section.

- A process with `port: true` gets a port from the port registry. The preferred port of the first
  one is `dev.appPortBase` (default 4100), and each next one asks for the next port.
- `dev.processes.<app>.<process>` sets `cwd`, `port`, `tunnel`, `tunnelDriver`, `tunnelInstance`,
  `tunnelBroker`, `webhook`, `optional`, `foreground`, `count` and `stopTimeoutMs` of one app surface, and of each copy of it.
  An entry that names no app process and no module process fails with `dev.surface.unknown`.
- `cwd` is the folder of the process, relative to the project root, such as `cwd: '.'` for a
  command that runs from the root. Without it, the process runs in the folder of its app. A
  `cwd` that is absolute or outside the project root fails the config check with
  `dev.config.invalid`.
- A process with `count` over 1 (section `apps` of the kernel) runs as copies (see Replicas).
- A `dev.surfaces` entry with the name of an app or of a module with processes, and an app with
  the name of such a module, fail with `dev.surface.clash`. So `lw dev <name>` has one meaning.
- An app process with `lanes` is a worker: a reload drains it first, and the lane check counts
  its lanes as consumed.
- The env slice of an app surface has a key when a module of the app declares it in its env.toml,
  or when the key's `apps` list names the app or `<app>.<process>`. Every other key is absent.
  An app process with a `processes.<p>.modules` list gets the module keys of the modules of its
  own list only. A key whose `apps` list names the app or the process still reaches it.
  `lw dev` finds the env.toml of a module with `findModuleEnv` of `@launchwrighthq/env`, through
  `node_modules/@launchwrighthq/<module>`, from the app folder up to the project root. A release package carries the file, and a framework checkout has
  it beside the `ts/` folder.
- An app with no `modules` list starts each installed module with a package for its runtime
 . `lw dev` reads the `languages` of each module.toml, which it finds in the same way
  as the env.toml. A module whose module.toml no app folder finds has no package. So a Python app
  gets no key of a TS-only module such as `telegram`. The `appPackages` option of the context
  replaces this rule.
- Each process of a `node` app gets `LW_HTTP_FORWARD_TARGETS`, the setting `http.forward.targets`
  as JSON. It maps each app surface of the run that has a port to `http://127.0.0.1:<port>`, such
  as `{"admin.serve":"http://127.0.0.1:4101"}`. A deploy target gives its
  services the same variable. The project config reads it with `forwardTargets(process.env)` of
  `@launchwrighthq/http`.

## What a run starts

Every item of a run comes from a registration: an app process, a module process, a
`dev.surfaces` entry, a service or the fleet. `lw dev` with no name starts every item that is not
optional, in this order:

1. The git config of `dev.git`, the shared database guard and the run registry entry.
2. The services: the built-in kinds, then each image service of `dev.services`, then each service
   of a module manifest.
3. The named database and the migration gate.
4. The tunnels of each surface with `tunnel`.
5. The surfaces: app processes, module processes, then `dev.surfaces`. The copies of a surface
   start right after it.
6. The fleet work of the mode: the code watch in `local` and `rent` mode.

An optional surface or service starts only when a name or `--with` names it. A name in `--only`,
`--with` and `--without` is a surface, an app, a module (all its processes), a group of
`dev.groups` (all its members) or a service. A name in `--scale` is a surface, an app or a module.
A flag that the command line does not give takes its value from `dev.defaults` before the run
picks its surfaces (see Groups and defaults). At start, the run prints `dev.lane.unconsumed: lane <name> has no consumer in this run`
once for each lane of `queue.lanes` that no surface of the run consumes, and goes on. An app
process consumes its `lanes`. A module process consumes its `lanes`, and a module worker with no
`lanes` consumes `queue.worker.lanes`, else every lane. A `dev.surfaces` entry consumes none.

`--dry-run` prints the same items, one line each with its source, and the lane warnings:

```text
project shop (/home/dev/shop), env local, env file /home/dev/shop/.env.local
service postgres (dev.services.postgres, port 5432, image postgres:17)
service clickhouse (dev.services.clickhouse, ports http=8123 native=9000, image clickhouse/clickhouse-server:25.8)
database migrations apply
surface api.api (app api, port 4100, tunnel never, env slice api.api, cwd apps/api): tsx watch src/server.mts
surface gpu.broker (module gpu, port 4101, tunnel never): uv run --no-sync lw-gpu-broker --config {config} --port {port}
surface gpu.control (module gpu, tunnel never): uv run --no-sync lw-fleet --config {config} control
fleet serve (environment dev-laptop)
```

A service line names the container ports. The run takes the host ports from the port registry.
A consumer with a tunnel adds one line with the driver that the run resolves for it:
`tunnel client (tunnel always via tailscale, instance <instance>)`.

## Groups and defaults

`dev.groups` gives a name to a list of surfaces, apps and app processes. `dev.defaults` holds the
flags of a plain `lw dev`.

```ts
dev: {
  groups: { backend: ['api', 'reports.worker'], tools: ['admin'] },
  defaults: { with: ['tools'], without: ['reports.beat'], tunnel: 'none', env: 'staging' },
}
```

- A group name follows the surface name rule (`^[a-z][a-z0-9_-]*$`). A group with the name of a
  surface, an app or a module fails with `dev.group.clash`, which names both.
- A member is a surface, an app, a module, an app or module process, or a surface with copies. A
  member that names none of them fails with `dev.surface.unknown`. A group is not a member of a
  group.
- A group name works where a surface name works: `lw dev <group>`, `--only`, `--with`,
  `--without` and `lw dev restart`. It stands for the surfaces of its members, and an app member
  stands for each of its processes.
- `dev.defaults` takes `with`, `without` and `only` (lists of names, groups too), `tunnel` (the
  values of `--tunnel`) and `env` (the value of `--env`).
- A flag on the command line replaces the default of the same flag. A list replaces the default
  list as a whole, and the two lists never merge.
- Names after `lw dev`, or an `--only`, name the exact set: the run drops the `only`, `with` and
  `without` defaults. A `--with` or `--without` of the same command line still applies. `tunnel`
  and `env` keep their defaults.
- `lw dev restart` without `-e` uses `dev.defaults.env`. `--replace` stops the earlier run of the
  env that the defaults give.

## Module processes

A module manifest (`module.toml`) may add processes and services to a run in a `[dev]` table. A
process runs as the surface `<module>.<name>`. The `gpu` module declares its broker and its
control loop so:

```toml
[dev.processes.broker]
runtime = "python"
command = "lw-gpu-broker --config {config} --port {port}"
port = true
tunnel = "fleet"
tunnelDriver = "cloudflared"
when = "fleet != off"

[dev.processes.control]
runtime = "python"
command = "lw-fleet --config {config} control"
when = "fleet != off"
```

| Key | Default | What it does |
|---|---|---|
| `runtime` | required | `node` or `python`. A `python` command runs as `uv run --no-sync <command>` in the project root. |
| `command` | required | A shell command. `{port}`, `{envFile}` and `{config}` are replaced. |
| `port` | `false` | `true` gives a port from the port registry, from `dev.appPortBase` on. |
| `tunnel` | `never` | `always`, `required`, `never`, or `fleet`: `required` in fleet mode `rent`, else `never`. |
| `tunnelDriver` | none | The tunnel driver of the process when the project config names none and `--tunnel` names none. The `gpu` module sets `cloudflared` for `broker`. |
| `when` | `always` | `always`, `fleet != <mode>`, `fleet = <mode>`, or `<config key> is set`, such as `gpu.budget.daily is set`. A process whose `when` is false does not start. |
| `optional` | `false` | Starts only when named or given with `--with`. |
| `lanes` | none | The queue lanes that the process consumes. |
| `worker` | `false` | A queue worker. With no `lanes`, it consumes every lane. A reload drains a process with `lanes` or `worker = true` first. |

- `{config}` is a JSON file of the run, mode 0600 in a 0700 temp folder. It holds one top-level
  key per config section of the module and of each module it requires, and `stamp`. A `db`
  section without `url` gets the URL of the run: `db.url`, else `DATABASE_URL` of the env file.
- The env slice of a module process holds the keys that the env.toml of its module and of each
  module it requires declares.
- `dev.processes.<module>.<name>` sets `port`, `tunnel`, `tunnelDriver`, `tunnelInstance`,
  `tunnelBroker`, `webhook`, `optional`, `foreground`, `count` and `stopTimeoutMs`, as for an app process. It may name a process whose
  `when` is false. A `count` key in the `[dev.processes.<name>]` table of the manifest gives the
  copies of the process.
- The run finds a manifest through `node_modules/@launchwrighthq/<module>`, from the project root
  first, then from each app folder. A module of section `modules` without a manifest adds nothing.
- A bad `[dev]` table fails the run with `dev.module.manifest`, and the message names the file and
  each bad key. `lw module check` checks the same keys in a module of the framework.

## Services of any image

A `dev.services` entry with a name outside `postgres`, `redis`, `rabbitmq` and `minio` runs any
image as a Compose service:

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
}
```

- `image` is required. A built-in kind refuses `ports`, `env`, `containerEnv`, `volumes` and
  `health`, and an image service refuses `compose`, `migrate` and `port`.
- Each port of `ports` gets a host port on 127.0.0.1 from the port registry: the container port
  when it is free, else the next free one. The lease stays, so the service keeps its port.
- Each surface gets the keys of `env`. `{port.<name>}` is the host port. The env file wins when it
  sets the key to an address that is not on this machine. A `{port.<name>}` that names no port
  fails with `dev.services.port`.
- `containerEnv` is the env of the container. `{env.KEY}` names a key of the env file. The Compose
  file holds `${KEY}`, and Compose reads the value from a private env file (mode 0600) of one
  `docker compose` call. A key that the env file does not set, or a value with a single quote or a
  line break, fails with `dev.services.env`. The message names the key and no value.
- `volumes` gives the named volume `<service>-<volume>` per container path. `lw dev services down`
  keeps it.
- `health` is a shell command in the container. `up` waits for it as for the built-in kinds.
- `when` and `optional` work as for the built-in kinds. Every service also takes `optional`.

A module manifest may declare `[dev.services.<name>]` with the same keys. A module service with the
name of another service fails with `dev.services.clash`.

## The GPU fleet

A module with a fleet hook (`[contributes.dev_fleet]` in its manifest) runs fleet processes.
The hook names the `status` and `stop` commands, the `drain` process, and the `planner`: a package
export whose `fleetPlanner` (`FleetPlanner`) owns the config section of the module. `lw dev` loads
the planner from the project root and keeps the generic steps: the mode, the shared database
check, the host of this machine, the stop and the code watch. It names no module.

The `gpu` module is the fleet module of the framework. It runs its broker and its control loop as
the module processes `gpu.broker` and `gpu.control`, and its planner is
`@launchwrighthq/gpu/dev-fleet`. The fleet mode of the run decides what starts and what the run
rents:

| Mode | Starts | Rents | Default when |
|---|---|---|---|
| `off` | No fleet process. | Nothing. | No enabled module has a fleet hook. |
| `serve` | `gpu.broker` and `gpu.control`. Every pool has `min = 0`, `warm = 0` and `max = 0`. | Nothing. | An enabled module, such as `gpu`, has a fleet hook. |
| `local` | As `serve`, plus one `local-docker` host for this machine. Each shape takes only the supplier `local-docker`, and the GPU of this machine is one more card type. | Local containers only. | Never: `--fleet local` or `dev.fleet.mode`. |
| `rent` | As `local` when this machine has a GPU, else as `serve`. `gpu.broker` gets a tunnel. | The pools of `--rent` or `dev.fleet.rent`, at their counts. | Never: `--fleet rent`, `--rent` or `dev.fleet.mode`. |

`--rent` gives `rent` mode, and `--rent` with another `--fleet` fails with `dev.fleet.mode`. A mode
other than `off` in a project without a module with a fleet hook fails the same way. These checks
run before any service starts:

| Code | When |
|---|---|
| `gpu.fleet.budget` | The planner of `gpu`: `rent` mode, and section `gpu` sets no `budget.daily`. The run never invents a cap. |
| `dev.fleet.planner` | The `planner` of a fleet hook does not load, or exports no `fleetPlanner`. |
| `dev.fleet.pool` | `rent` mode with no pool, a pool that the plan does not name, or a count outside 1 to 100. |
| `dev.fleet.shared` | `local` or `rent` mode on an accepted shared database (`REMOTE_DB`). In `serve` mode the run starts no fleet process and prints one line. |
| `dev.fleet.gpu` | `local` mode without a GPU in `nvidia-smi`, or without the `nvidia` runtime of Docker. The message names the check that failed. |
| `dev.fleet.tailnet` | `rent` mode with the broker on `tailscale`: no `tunnelInstance`, no state folder of the instance, or an API credential file that is missing or readable by another account (see The broker on the tailnet). |

The `{config}` file of `gpu.broker` and `gpu.control` (and of each module process that requires
`gpu`) holds section `gpu` with these overrides of its planner:

| Key | Value in the run |
|---|---|
| `fleet.environment` | `dev-<machine>`: the host name in lower case, with letters, digits and `-` only. |
| `fleet.brokerUrl` | `rent`: the tunnel URL of `gpu.broker`. Else `http://127.0.0.1:<port>`. |
| `fleet.join` | `rent` with the broker on a dev tailnet instance: `default = "tailscale"` and `drivers.tailscale` with the `credentialFile`, `loginServer`, `tags` and `keyTtlSeconds` of the machine file. The control process only. Else as the project gives it. |
| `plan.pools.<pool>.min` | The count of `--rent` for each named pool, else 0. `max` rises to it when it is lower. A pool that `rent` mode does not name gets `max = 0`. |
| `plan.pools.<pool>.warm` | 0. |
| `plan.cards.local-docker` | `local` mode with card types in the plan: the GPU of this machine, at no cost. The planner adds it to the `cards` of each group whose smallest card needs no more VRAM, and a `cards` list of a pool becomes `local-docker` alone. A list that needs more VRAM stays, and its pool waits with `no_card`. A plan that names a card at `local-docker` itself stays as it is. |
| `fleet.drivers.local-docker.hosts` | `local` mode, and `rent` mode with a GPU: one host for this machine with `network = "host"`. The GPU name, count and VRAM come from `nvidia-smi`. |

- Ownership. Every host of the run carries the environment `dev-<machine>`. The run lists, reaps
  and releases only the hosts of that environment, so a staging or production host stays.
- Stop. In `local` and `rent` mode, Ctrl-C, SIGTERM and `lw dev stop` first stop `gpu.control`
  (up to 60 s), then run `lw-fleet down` on the run config and wait for it. Then the drain goes on.
  A failed release prints the host id, the provider and the error of each live host, and the run
  exits 1. The host watchdog then ends a host that stays.
- Handover. `--replace` marks the old run before its SIGTERM, so the old run releases nothing. The
  new `gpu.control` takes the owner lease and adopts the live hosts. `lw dev reload` keeps them too.
- Rent mark. `gpu.control` writes `$LW_RENT_MARK` while a rented host lives. The sleep lock then
  holds, and the drain never sends SIGKILL to it.
- `lw dev ps` and `lw dev status` list the hosts of each run through `lw-fleet status`.

In `local` and `rent` mode, the run watches the paths that the planner gives. The planner of `gpu`
gives the code paths (`gpu-image.code`) and the recipe folder of each `gpu-image` target that a
pool of the run uses. A pool uses a target when its image
(or the image of its shape) is in the repository of the target. After 10 s with no further change,
the run hashes both trees:

| Change | Action |
|---|---|
| The code paths | `lw-gpu update <target>` publishes the overlay. The pools of the target get its code, and the `gpu` surfaces restart with it. Each host takes it at its next beat. |
| The recipe folder | Prints `base changed for <target>: run lw gpu build <target>; hosts keep the old base`. No host action. |
| Nothing | Nothing. |

`dev.fleet.watch: false` turns the watch off. The watch never rents or releases a host. A failed
publish prints its error, and the next change tries again.

## The tunnel driver of a consumer

A consumer is a surface of `dev.surfaces`, or a process of `dev.processes` such as `gpu.broker`.
`lw dev` and `lw dev tunnel open` resolve its driver by the first step that names one
(`consumerDriver`):

1. The `tunnelDriver` of the consumer in the project config.
2. `tailscale`, when the project config gives the consumer a `tunnelInstance`.
3. `--tunnel <driver>` of `lw dev`, or `--driver <name>` of `lw dev tunnel open`.
4. The `tunnelDriver` of the `[dev.processes.<name>]` table of a module process.
   `modules/gpu/module.toml` sets `cloudflared` for `broker`.
5. `tunnel.default`.

`--tunnel none` turns each tunnel off. `lw dev --plan` prints the driver and the instance of each
tunnel. So a phone surface goes to the tailnet with one key, and the broker stays on `cloudflared`
until the project gives it an instance:

```ts
dev: {
  surfaces: { client: { cmd: 'vite apps/client --port {port}', port: 5173, tunnel: 'always', tunnelInstance: 'shop' } },
}
```

| Phone surface | Broker | Result |
|---|---|---|
| `tailscale` (instance) | `cloudflared` (the default) | Both open. The phone address is private. The broker address is public. |
| `tailscale` (instance) | `tailscale` (instance) | Both open on one tailnet. The rented hosts join it (see The broker on the tailnet). |
| `cloudflared` | `ngrok` | Both open, both public. |
| `ngrok` | `ngrok` | The run fails with `tunnel.ngrok.limit` before a tool starts, unless `tunnel.drivers.ngrok.maxTunnels` is 2 or more. |

The run reads the tunnels before it claims the checkout (`prepareTunnels`). It throws
`tunnel.ngrok.limit`, `tunnel.tailnet.config` for a bad machine file, and `dev.fleet.tailnet`
before a tool or a service starts. A consumer on its instance whose instance has no state folder
fails its open with `tunnel.tailscale.socket`, and no other driver opens for that consumer.

## The dev tailnet

A dev tailnet instance is one user-space `tailscaled` with its own state folder (see the `tunnel`
README). `lw dev` starts the daemon when a tunnel opens and stops it when the tunnel closes.
`lw dev tailnet <verb>` sets the instances up. It is a wrapper: each verb calls the one
implementation of the `tunnel` package (`tailnetVerbs`), which the command `lw-tailnet` of that
package calls too. `lw dev tailnet` gives the verb the scope of the project: each
`tunnelInstance` of the project config, the driver entry `tunnel.drivers.tailscale` and
`dev.limits.tailnetLoginMs`. Each verb reads the machine file `<configDir>/tailnet.toml`, so every
project of the machine uses the one dev tailnet that the file names.

Outside a Launchwright project, every verb fails with exit 1 and `dev.tailnet.project`, and the
message names `lw-tailnet <verb>`. `lw-tailnet` runs the same verbs in any folder, on the
instances of the machine (see the `tunnel` README).

| Verb | Behavior |
|---|---|
| `setup [--local] [--retarget]` | Runs the machine checks of `doctor` and stops with exit 1 when one fails. When `tailnet.toml` is missing, it adopts the instances that already run on one tailnet, or writes each key as a comment (mode 0600). Prints the dev policy as JSON, with `autogroup:member` as the owner. A rented host gets each port of the `tailscale` driver key `httpsPorts` on the broker, because the broker takes the next free one. Then runs `add` for the project, and writes machine key `tailnet` when the file has none. `--retarget` moves a recorded `tailnet`. `--local` also runs `local on`. A second run changes nothing. |
| `add [instances...]` | With no name, it takes each `tunnelInstance` of `dev.surfaces` and `dev.processes`. For each: start the daemon, run `tailscale up` with the machine keys, print `<instance>` and its DNS name, stop the daemon that it started. The instance of a fleet broker process gets `fleet.brokerTags`, each other one `tags`. A fleet broker process is the broker that a fleet hook names, or a process with `tunnelBroker: true`. A node that already runs prints `already joined` and changes nothing. An instance on another tailnet than machine key `tailnet` fails with `tunnel.tailnet.other`. Then local access follows the new instances, and LAN access prints its records. |
| `remove <instance>` | Runs the DNS hook with `remove`, logs the node out, deletes the state folder, then syncs local access. |
| `status [instance] [--json]` | The machine file path, each machine key, local access, LAN access, then one line per instance: name, daemon (`ours`, `external` or `stopped`), backend state, DNS name, endpoint and tags. With LAN access on, one `<dns name> A <lan.address>` line per instance follows. It starts and stops nothing. |
| `doctor` | One `ok`, `warn`, `skip` or `fail` line per check: the platform, `tailscale version`, `tailscaled --version`, the machine file, the recorded tailnet, each instance of the project with its tailnet, the auth key file, and the API credential file when the broker has an instance. A failed line names its fix. A missing binary gets the install command of the platform. Exit 1 on a `fail` line. |
| `local on`, `local off` | Installs or removes local access through one administrator step. |
| `lan on <address> <allow...>`, `lan off` | Checks each value, runs one administrator step, then writes or clears `lan.address` and `lan.allow` in `tailnet.toml`. A failed step leaves the file as it was. |
| `policy [--apply] [--json]` | Prints the dev policy and its difference to the live policy of the tailnet. `--apply` validates and writes the dev policy when the live policy holds only dev items, and refuses another with `tunnel.tailnet.policy.foreign`. It reads the OAuth client secret of machine key `policyCredentialFile`. |

- An instance name matches `^[a-z0-9-]{1,30}$`. A bad name, a wrong argument count, and a `lan on`
  value that is no IPv4 address or CIDR exit 2 before any change.
- `add` passes the `authKeyFile` of the machine file as `--auth-key=file:<path>` when the file
  exists and is not empty. `tailscale` reads the key, so the key is in no argument list and no
  output line. Without the file, `tailscale up` prints a login link, and `add` waits
  `dev.limits.tailnetLoginMs` (default 10 minutes) for the login.
- On Linux and macOS, an auth key file or an API credential file with a group or other mode bit
  stops `add` with `dev.tailnet.mode`. The message holds the mode and the `chmod 600` command.
  Windows has no file mode, and `lw` reads no ACL: `doctor` prints `skip` for each key file
  there. Keep the key files under your user profile.
- `add`, `remove` and `local on` run one administrator step only when the hosts block or the
  service differs from what the instances need. The command prints each change first, as
  `administrator step: <change>`. With local access off, `add` and `remove` ask for nothing.
- `local on` refuses a held address and port with `tunnel.tailnet.local.held`, and a Linux machine
  without systemd with `tunnel.tailnet.local.unsupported`.
- `lan.dnsHook` is an executable file that runs with no shell: on Windows an `.exe`, never a
  `.cmd`, `.bat` or `.ps1` file.
- With `lan.dnsHook` set, `add` and `lan on` run `<hook> add <dns name> <address>`, and `remove`
  runs `<hook> remove <dns name>`. A hook that fails prints its output and the record. The verb
  still exits 0.
- `lan on` with local access off writes the keys and prints that nothing listens yet.

The `tunnel` README describes the recorded tailnet, adoption and the policy command. The skill
`lw-dev-tailnet` of the `tunnel` module gives an agent these steps for a new machine.

## The broker on the tailnet

In fleet mode `rent`, the broker of the fleet module gets a required tunnel. Its driver follows
the rule above, so it opens on `cloudflared` until the project gives it an instance:

```ts
dev: {
  processes: { 'gpu.broker': { tunnelInstance: 'shop-broker' } },
}
```

With the broker on a dev tailnet instance, each rented host of the run joins the tailnet before
its first broker call (the host join of the `gpu` README). The run then:

1. Checks the broker before any service starts (`brokerJoin`). A failure throws
   `dev.fleet.tailnet` with the fix.
2. Sets `fleet.brokerUrl` to the `https://` DNS name of the broker instance.
3. Gives the fleet planner the join input from the machine file: `fleet.credentialFile`,
   `loginServer`, `fleet.hostTags` and `fleet.keyTtlSeconds`. The planner of `gpu` writes them into
   `gpu.fleet.join.drivers.tailscale` and selects the join driver `tailscale`.

| `dev.fleet.tailnet` case | Fix in the message |
|---|---|
| The broker resolves to `tailscale` with no `tunnelInstance`. A rented host cannot reach the system `tailscaled`. | Set `dev.processes.<surface>.tunnelInstance` and run `lw dev tailnet add`, or give the broker a public `tunnelDriver`. |
| The broker instance has no state folder. | `lw dev tailnet add <instance>`. |
| The API credential file does not exist. | Make an OAuth client of the tailnet that creates keys for the host tags, and write its secret into the file with mode 0600. |
| The API credential file has a group or other mode bit (Linux and macOS). | `chmod 600 <file>`. |

The `{config}` file of the broker process never holds the join input. Only the control process
gets it, and it reads the credential file at each key call.

## Platforms

`lw dev` runs on Linux, on macOS and on native Windows. WSL counts as Linux. Each process call of
the module is a pure function with the platform name (`linux`, `darwin` or `win32`) as an
argument (`services/process-platform.mts`), so the tests on Linux check all three. A command reads
the platform once with `hostPlatform(c.host)` and passes it in.

| Need | Linux and macOS | Native Windows |
|---|---|---|
| Shell of a surface and of a `dev.before` command | `/bin/sh -c <cmd>` | `cmd.exe /d /s /c "<cmd>"`, with verbatim arguments |
| Stop of a surface or a tool | SIGTERM to the process group, SIGKILL after the stop timeout | `taskkill /PID <pid> /T`, then the same with `/F` after the stop timeout |
| Alive check | Signal 0 to the process group | The root pid, or one of its child processes, is in the process list |
| Start time and command line of a pid | `/proc`, else `ps` | One PowerShell query of `Win32_Process`, within `dev.limits.psTimeoutMs` |
| `lw dev stop`, `reload`, `restart` and `tunnel close` | A signal to the run: SIGTERM or SIGHUP | A request file `<configDir>/requests/<nonce>.<request>.<id>`. The run reads the folder every `dev.limits.requestPollMs` (default 500). |
| A surface that rents machines | Never gets SIGKILL | Gets `/F` only after the fleet stop hook ends |
| Run guard | Signals each process group when `lw dev` is gone | Runs `taskkill` on each process tree |
| Sleep lock | `systemd-inhibit`, or `caffeinate` | None. The run prints `no sleep lock on win32: keep this machine awake while <names> rents machines`. |
| A `dev.before` command at an abort of the run | SIGTERM to the process group | `taskkill /PID <pid> /T /F`, because nothing sends a second step |

A signal ends a Node process on Windows at once, with no drain. So a command there writes a
request file with the nonce of the run in its name and sends no signal. `askRun` writes it, and
`watchRunRequests` reads the folder in the run. On Linux and macOS the watch starts no timer.
`taskkill` without `/F` asks a process to close, and a console program can ignore it. Such a
surface ends at its stop timeout. Ctrl-C in the terminal drains the run on each platform.

Where this README names SIGTERM, SIGKILL, SIGHUP or a process group, native Windows uses the
row of this table.

## Replicas

`count: n` runs `n` copies of one surface, from 1 to 16. It goes on an app process (section
`apps` of the kernel), on `dev.processes.<surface>`, on the `[dev.processes.<name>]` table of a
module manifest, or on a `dev.surfaces` entry. `--scale <name>=<n>` sets the count for one run
and wins over `count`. Its name is a surface, an app or a module.

With a count over 1, the copies are the surfaces `<surface>-1` to `<surface>-<n>` in the logs, in
`lw dev status` and in `lw dev restart`. `<surface>` names them as a group. Each copy restarts
alone, gets `LW_REPLICA=<i>`, and shares the lanes and the env slice of the process. A port
surface gets one port per copy: the next registry port, or its fixed port plus `<i> - 1`. A
`--scale` name that is no surface, app or module fails with `dev.replicas.unknown`.

## Reload

`lw dev reload` writes a request into `<configDir>/reload/` and sends SIGHUP to the run, after
the same pid checks as `lw dev stop`. The run then:

1. Sends SIGTERM to each worker surface (an app process with `lanes`, or a module process with
   `lanes` or `worker = true`) and waits until each ends, or `--timeout` (default 300 s) passes.
2. On a timeout, starts the drained workers again on the code they find, prints each surface that
   did not end, and the reload exits 1. Nothing else changes.
3. Applies the pending migrations when `services.postgres.migrate` is set, else runs the gate. A
   failed migration starts the drained workers again, and the reload exits 1.
4. Restarts every other surface from the current code. A surface that rents keeps running.
   Services, tunnels, ports, env slices and fleet hosts stay.

`lw dev reload` prints each step and exits 0 when the run serves again. `lw dev restart` shares
the signal: on SIGHUP the run reads the restart file `.lw/run/dev-<env>.restart` first, then the
reload request. A SIGHUP with neither, such as a closed terminal, stops the run.

## Logs

Each surface writes its output to `.lw/run/logs/<env>/<surface>.log` (folder 0700, file 0600) as
well as to the terminal. A line is `<ISO time> <output line>`. At 10 MiB a file moves to
`<surface>.log.1`, and the older file goes. `lw` writes no env value into a log file. When
`git check-ignore .lw/run/logs` finds the folder not ignored, the run writes no log file and
prints `dev.logs.tracked` once. A file that cannot be written prints `dev.logs.write` once, and its
surface logs to the terminal only.

`lw dev logs` reads the files, so it needs no live run and works from a second shell or an agent.
A name picks a surface and its copies, or each surface of an app or a module. With no name, or
with more than one surface, each line starts with `[<surface>]`.

## Config keys

Section `dev` of `launchwright.config.ts`. `devProvider` checks the same section at `app.boot()`.
`lw dev`, `lw dev services` and `lw dev tunnel` merge each top-level section over
`modules.<name>`, as `projectSections` of the kernel does (`moduleSections`). So `dev`, `tunnel`
and `db` can also sit in the `modules` block, and a top-level key wins.

```ts
export default {
  dev: {
    project: 'shop',                                    // default: the folder of the main checkout
    envFiles: { local: '.env.local', named: '.env.local-{name}' },
    services: {
      postgres: { when: 'DATABASE_URL is loopback', migrate: true },
      redis: { when: 'REDIS_URL is loopback' },
    },
    surfaces: {
      api: { cmd: 'tsx watch apps/api/src/server.mts', port: 8080, envSlice: 'api', foreground: true },
      web: { cmd: 'vite apps/client --port {port}', port: 5173, envSlice: 'client', tunnel: 'always' },
      admin: { cmd: 'vite apps/console --port {port}', port: 5177, tunnel: 'required', optional: true },
    },
  },
};
```

| Key | Type | Default | What it does |
|---|---|---|---|
| `project` | name | main checkout folder | The Compose project name and the name in `lw dev ps`. Worktrees share it. |
| `envFiles.local` | path | `.env.local` | The env file without `--env`. A missing local file gives no values. |
| `envFiles.named` | path with `{name}` | `.env.local-{name}` | The env file of `--env <name>`. A missing named file fails the run. |
| `services.<name>` | object | `{}` | A local service: a built-in kind (`postgres`, `redis`, `rabbitmq`, `minio`) or a service of any image (keys below). |
| `services.<name>.when` | `always` or `<KEY> is loopback` | `always` | Starts the service only when that env file value points at this machine. |
| `services.<name>.optional` | boolean | `false` | Starts only when `--only`, `--with` or a name of `lw dev` names it. |
| `services.<name>.compose` | name | the kind | Built-in kinds only: the Compose service name. |
| `services.<name>.migrate` | boolean | `false` | Postgres only: apply the pending migrations after the service is up. |
| `services.<name>.port` | int | per kind | Built-in kinds only: the host port (5432, 6379, 5672, 9000). |
| `services.<kind>.user`, `.password` | string | `lw`, `lw` (minio: `MINIO_LOCAL`) | Built-in kinds only: the user and password of postgres, rabbitmq and minio. A local dev value, not a secret. |
| `services.postgres.database` | name | the project name with `_` for `-` | The database of the postgres service. |
| `services.rabbitmq.vhost` | string | `/` | The default virtual host of rabbitmq. |
| `services.<kind>.volume` | name | `<compose name>-data` | Built-in kinds only: the compose volume of the data. Set it to keep the volume of an earlier setup. |
| `services.minio.buckets` | list of bucket names | none | The buckets that `up` creates when MinIO is healthy. A bucket that exists stays. |
| `services.postgres.shmSize` | size | the Docker default | `shm_size` of the postgres container, such as `256m` or `1g`. |
| `services.<name>.image` | string | kind | The image. Required for a name outside the built-in kinds. |
| `services.<name>.ports` | name to port | none | Image services: container ports by name. Each gets a host port from the port registry. |
| `services.<name>.env` | key to text | none | Image services: keys that each surface gets. `{port.<name>}` is the host port. |
| `services.<name>.containerEnv` | key to text | none | Image services: the env of the container. `{env.KEY}` names a key of the env file. |
| `services.<name>.volumes` | name to path | none | Image services: named volumes by absolute container path. |
| `services.<name>.health` | `{ cmd }` | none | Image services: a shell command in the container that `up` waits for. |
| `services.<name>.extra` | key to value | none | Compose service keys that `.lw/compose.yml` takes as they are, such as `ulimits`. A key that lw writes itself fails with `dev.services.extra`. |
| `surfaces.<name>` | object | `{}` | The long-running commands of the project, by name (keys below). |
| `surfaces.<name>.cmd` | string | required | A shell command. `{port}` and `{envFile}` are replaced. |
| `surfaces.<name>.cwd` | path | `.` | The folder of the command, relative to the project root. |
| `surfaces.<name>.port` | int | none | The preferred port. The registry gives the next free one. |
| `surfaces.<name>.envSlice` | app name | none | Only the env.toml keys of this app. Without it, every value of the env file. |
| `surfaces.<name>.tunnel` | `always`, `required`, `never` | `never` | `always` opens a tunnel and warns on failure. `required` fails the run without one. |
| `surfaces.<name>.tunnelDriver` | driver name | none | The tunnel driver of this surface: the first step of the driver rule. It overrides `tunnelInstance`, `--tunnel <driver>` and `tunnel.default`. `--tunnel none` still turns it off. `lw dev tunnel open <surface>` uses it too, and `--driver` does not replace it. |
| `surfaces.<name>.tunnelInstance` | instance name | none | The dev tailnet instance of the surface tunnel (`^[a-z0-9-]{1,30}$`). Without a `tunnelDriver`, the surface then opens on `tailscale`. `lw dev` passes the instance to `open()` on the first open and on each reopen, and `lw dev tunnel open <surface>` passes it too. The `tailscale` driver starts the `tailscaled` of the instance, serves the surface on port 443 of that instance, and fails with `tunnel.tailscale.socket` when the instance has no state folder. No other driver opens for that surface. The other drivers ignore the key. |
| `surfaces.<name>.webhook` | boolean | `false` | A Telegram webhook surface. Its tunnel URL must use port 443, 80, 88 or 8443, else `lw dev` fails with `tunnel.webhook.port`. |
| `surfaces.<name>.optional` | boolean | `false` | Starts only when named or given with `--with`. |
| `surfaces.<name>.foreground` | boolean | `false` | Output without a prefix. Its exit ends the run with its exit code. |
| `surfaces.<name>.count` | int | `1` | The copies of the surface, 1 to 16 (see Replicas). |
| `surfaces.<name>.stopTimeoutMs` | int | `10000` | The time from SIGTERM to SIGKILL on a restart and in the drain. |
| `processes.<name>` | object | `{}` | `<name>` is `<app>.<process>` or `<module>.<name>`. The keys `cwd`, `port`, `tunnel`, `tunnelDriver`, `tunnelInstance`, `webhook`, `optional`, `foreground`, `count` and `stopTimeoutMs` of an app or module process surface. |
| `processes.<name>.cwd` | path | app folder | The folder of the process, relative to the project root. Default: the `path` of the app, or the root for a module process. A path that is absolute or outside the root fails the config check. |
| `before` | list | `[]` | Commands `{ name, cmd, cwd?, env? }` that run in order after the services and the database steps, before any surface. `cwd` is relative to the project root (default the root). `env` names an app of env.toml: the command gets that env slice, else every value of the env file. It also gets `LW_ENV` and the variable of `env.selector`, both set to the env name. A command that fails stops the run with `dev.before.failed`. |
| `groups.<name>` | list | `{}` | The surfaces, apps and processes that the group name stands for (see Groups and defaults). |
| `defaults.with` | list | none | The `--with` of a plain `lw dev`. A `--with` on the command line replaces the list; names or `--only` drop it. |
| `defaults.without` | list | none | The `--without` of a plain `lw dev`. A `--without` on the command line replaces the list; names or `--only` drop it. |
| `defaults.only` | list | none | The `--only` of a plain `lw dev`. An `--only` or a name on the command line replaces the list. |
| `defaults.tunnel` | driver or `none` | none | The `--tunnel` of a plain `lw dev`. |
| `defaults.env` | env name | none | The `--env` of a plain `lw dev`, and of `lw dev restart`. |
| `failFast` | `{ crashes, withinMs }` | off | A surface that exits `crashes` times within `withinMs` stops the run with `dev.surface.crashloop`. Without the key, a crashing surface restarts with backoff for ever. A stop for a reload is no crash. |
| `fleet.mode` | `off`, `serve`, `local`, `rent` | `serve` with module `gpu`, else `off` | The fleet mode of a run without `--fleet` and `--rent` (see The GPU fleet). |
| `fleet.rent.<name>` | int | none | The host count of pool `<name>` in `rent` mode without `--rent`, 1 to 100. |
| `fleet.watch` | boolean | `true` | The code watch of the GPU targets in `local` and `rent` mode. |
| `fleet.watchDebounceMs` | int | `10000` | The quiet time after a code change before the code watch publishes the overlay. |
| `fleet.resumeGraceSeconds` | int | `900` | The `gpu.placement.resumeGraceSeconds` of a run when section `gpu` does not set it. |
| `fleet.commandTimeoutMs` | int | `600000` | The time limit of one fleet hook call: `status`, `stop` and the publish of the code watch. |
| `fleet.controlStopMs` | int | `60000` | The time the `drain` process of a fleet hook gets to end its pass on a stop before the release starts. |
| `fleet.releaseWaitMs` | int | `240000` | The time `lw dev stop` gives the `stop` command of a fleet hook to release the hosts. `lw dev stop` waits `controlStopMs` plus this for a run in `local` or `rent` mode. |
| `appPortBase` | int | `4100` | The preferred port of the first app process with `port: true`. |
| `git.<key>` | string | `{}` | A key of the local git config that `lw dev` sets on start, for example `'core.hooksPath': '.githooks'`. A boolean or number becomes text. |
| `watch.polling` | `auto`, `on`, `off` | `auto` | `auto` makes file watchers poll only under WSL with the checkout on a Windows drive. |
| `sleepLock` | boolean | `true` | Keeps the machine awake while a surface rents machines. |
| `remoteDbKey` | env key | `REMOTE_DB` | The env file key that allows a run on a database that is not on this machine. Without `<key>=true` (or `1`, `yes`, `on`), such a run fails with `dev.db.shared`. |
| `createDatabase` | boolean | `true` | Creates the database that a loopback `DATABASE_URL` (or `db.url`) names when the local Postgres lacks it. |
| `restartOnEnvChange` | boolean | `true` | A change of the env file restarts each surface whose values change. |
| `limits.tunnelCloseMs` | int | `10000` | The time `lw dev tunnel close` waits for a holder to remove its tunnel. |
| `limits.composeTimeoutMs` | int | `900000` | The time limit of one `docker compose` call of `lw dev` and `lw dev services`. `logs --follow` has none. |
| `limits.beforeTimeoutMs` | int | `1800000` | The time limit of each `before` command. A longer command fails the run with `dev.before.timeout`. |
| `limits.logRotateBytes` | int | `10485760` | A surface log file moves to `<surface>.log.1` when it passes this size. 1024 at least. |
| `limits.gitTimeoutMs` | int | `60000` | The time limit of one git call of `lw dev`. |
| `limits.killAfterMs` | int | `10000` | The time from SIGTERM to SIGKILL of the surface process groups of a run that ended without a teardown. |
| `limits.reloadTimeoutMs` | int | `300000` | The drain time of `lw dev reload` without `--timeout`. |
| `limits.reloadSlackMs` | int | `600000` | The time beyond the drain that `lw dev reload` waits for the migrations and the restarts. |
| `limits.runStopWaitMs` | int | `30000` | The time `lw dev stop` waits for a run that releases no host. |
| `limits.requestPollMs` | int | `500` | How often a run on native Windows reads its request folder for `lw dev stop`, `reload`, `restart` and `tunnel close`. Linux and macOS get a signal and do not poll. |
| `limits.tailnetLoginMs` | int | `600000` | The time `lw dev tailnet add` and `setup` give one `tailscale up`, which waits for a login in a browser when no auth key file exists. |
| `limits.psTimeoutMs` | int | `10000` | The time limit of one `ps` call where `/proc` is missing (macOS), and of one PowerShell query of `Win32_Process` on native Windows. `ps` reads the start time or the command line of a pid for the run registry, the port registry, the lock files and the tunnels of `lw dev`, `lw dev tunnel open`, `lw dev tunnel close` and `lw dev reload`. |

`lw dev services` picks a service for each `dev.services` entry, for a `db` section with driver `pg`,
and for any section whose `default` or `driver` is `redis` or `rabbitmq`. A section whose
`default` or `driver` is `bullmq` gets the `redis` service. MinIO starts only from a
`dev.services.minio` entry. It serves the S3 API on the port (default 9000) and its console on the
next port, with the user `lw-minio` and the password `lw-minio-local` (`MINIO_LOCAL`). Set
`S3_ENDPOINT=http://127.0.0.1:9000` and these keys in the local env file, and
`when: 'S3_ENDPOINT is loopback'` to skip the service for a remote store. With `buckets`, `up`
creates each bucket after the health check with a SigV4 `PUT /<bucket>` in region `us-east-1`
(`createBuckets(url, buckets)`). A bucket that the user owns counts as created. Another answer
fails with `dev.services.bucket`.

## How a run works

Before step 1, the run reads the config, fills each flag that the command line does not give from
`dev.defaults`, and expands each group name to its surfaces.

1. The run first adds itself to the run registry `<configDir>/runs.json` with a random nonce, then
   writes the pid file `.lw/run/dev-<env>.pid` with the same nonce. A second run of the same
   checkout and env fails with `dev.run.exists`. A pid file is stale, and is replaced, when the
   registry has no entry with its pid, nonce, checkout and env, or when that process ended.
2. The services start with `docker compose up -d --wait`. Each service port is held in the
   registry, so another project cannot take it. A built-in kind holds its port strictly. A port of
   an image service takes the next free one.
3. The shared database guard runs before step 1, so a refused run starts nothing. The Postgres URL is `db.url` of a
   `pg` section, else `DATABASE_URL` of the env file. When its host is not loopback, the env file
   must set `<dev.remoteDbKey>=true` (default `REMOTE_DB`), else the run fails with
   `dev.db.shared`. The message names the env file, the host and the key, and no value. A run on
   an accepted shared database applies no migration and creates no database, and each surface
   gets `LW_REMOTE_DB=1`, so the project can keep the laptop off scheduled jobs.
4. After the services start, `lw dev` creates the named database when the URL is loopback, the
   local Postgres runs, and the database does not exist (`dev.createDatabase`). It connects to the
   `postgres` maintenance database and runs `CREATE DATABASE`. A name outside letters, digits,
   `_`, `-` and `$` fails with `dev.db.name`.
5. The migration gate opens the `db` section through `@launchwrighthq/db`. A `pg` section without
   `url` takes `DATABASE_URL` from the env file. A pending migration fails the run with
   `dev.db.pending` before any surface starts. Without a `db` section the gate does nothing.
   With a drizzle-kit `db.adopt`, the gate reads the history (its folder relative to the project).
   A missing baseline counts as pending, and `services.postgres.migrate` adopts the history first,
   as `lw db migrate` does. With a `baseline` `db.adopt` (`from: 'baseline'`, `through`), the
   baseline files count as pending until they are recorded. With `services.postgres.migrate`, the
   gate refuses a database that has tables but no baseline with `db.adopt.baseline`. Run
   `lw db adopt --baseline` on that database first. On an empty database the baseline runs as usual.
   Then each command of `dev.before` runs in order with `/bin/sh -c`. Its output lines get the
   prefix `[before <name>]`. A command that exits with a code other than 0 stops the run with
   `dev.before.failed` and its name, and no surface starts. `--replace` runs them again.
6. The port registry `ports.json` gives each surface a port. A port is free only when this
   process can bind it on every interface and on 127.0.0.1. An advisory lock file serializes the
   writers. A lease stays after the run as a hint, so the same surface gets the same port next time.
7. Tunnels open before the surfaces, so each surface gets `LW_TUNNEL_URL`. Each consumer uses the
   driver of the driver rule and gets its `tunnelInstance` (see The tunnel driver of a consumer). A tool driver resolves only after the URL
   answers over HTTPS (see the `tunnel` README). The registry records the pid, the start time and
   the command line of each tool process, and of the `tailscaled` that the driver started for an
   instance. Every surface also gets `LW_TUNNEL_URL_<SURFACE>` for
   each surface with a tunnel (upper case, each character outside `[A-Z0-9_]` as `_`, so
   `reports.broker` gives `LW_TUNNEL_URL_REPORTS_BROKER`), so the API surface learns the
   public host of the console, and `LW_TUNNEL_HOSTS`, the tunnel hosts as a comma list for a dev
   server allow list such as Vite `server.allowedHosts`.
   When a tunnel closes while the run is up (its tool exited), `lw dev` opens it again after 1 s,
   and doubles the wait after each failed try, up to 30 s. It prints one line for the drop and one
   for the reopen. A new URL updates `LW_TUNNEL_URL`, `LW_TUNNEL_URL_<SURFACE>` and
   `LW_TUNNEL_HOSTS`, and each surface whose env changes restarts.
8. Each surface gets an env file (mode 0600, in a 0700 temp folder) with its slice. An env file
   key outside the slice is removed from the inherited env too. The surface env also has `PORT`,
   `LW_SURFACE`, `LW_ENV`, the variable of `env.selector` when it is not `LW_ENV` (with the same
   value), `LW_ENV_FILE`, `LW_REPLICA` (a copy only), `LW_RENT_MARK` and the `env` keys of the
   image services. For each built-in service that the run started, it has
   `LW_SERVICE_POSTGRES_URL`, `LW_SERVICE_REDIS_URL`, `LW_SERVICE_RABBITMQ_URL` or
   `LW_SERVICE_MINIO_URL`, with the configured user, password, database and vhost. With MinIO,
   lw dev also gives `LW_SERVICE_MINIO_CREDENTIALS=static` for
   `storage.drivers.<name>.credentials`. When
   `<root>/.venv/bin` exists, it comes first on `PATH`, so a Python command runs without
   `uv run`. A module process gets its `{config}` file in the same folder. When the env file
   changes, `lw dev` reads it again after 300 ms without a further change. Each surface whose
   env changes gets its new env file and restarts at once, with no backoff and no restart count.
   A surface that rents machines keeps running and gets the new env at its next start. A changed
   file that names a shared database without the key keeps the old values, and the run logs
   `dev.db.shared`.
9. Each surface runs in its own process group. A crash restarts it after 1 s, doubled to 30 s at
   most, and back to 1 s after 60 s of healthy run. With `dev.failFast`, a surface that exits
   `crashes` times within `withinMs` stops the run with `dev.surface.crashloop`. Its output goes
   to the terminal and to its log file.
10. `lw dev restart <names...>` finds the run of this checkout and env in the run registry. It
   writes the surface names to `.lw/run/dev-<env>.restart` and sends SIGHUP to the run. The run
   takes the file and restarts each named surface: SIGTERM to its group, SIGKILL after its
   `stopTimeoutMs`, then a start once the group is gone. One SIGHUP serves `lw dev restart` and
   `lw dev reload`: the run reads the restart file first, then the reload request. A SIGHUP with
   neither stops the run.
11. Ctrl-C or SIGTERM drains the run. In fleet mode `local` or `rent`, the run first releases its
   hosts (see The GPU fleet). Then each group gets SIGTERM, and SIGKILL after the
   `stopTimeoutMs` of the surface (default 10 s). A surface that rents machines writes the file
   `$LW_RENT_MARK`. It never gets SIGKILL, and the drain waits for it.
12. The teardown closes the tunnels, removes the env slices, closes the log files, releases the
   ports, leaves `lw dev ps` and removes the pid file last.
13. A run guard process holds the process group of each surface and tunnel tool. When `lw dev`
   ends without a teardown (SIGKILL, a crash), the guard sends SIGTERM to each group, and SIGKILL
   10 s later. So the broker and its tunnel end with the run, and a rented host ends by its
   watchdog. The teardown ends the guard, which then signals nothing.

## Git config, WSL polling and the sleep lock

- Git config on start. Before the services start, `lw dev` reads each key of `dev.git` with
  `git config --local --get` and sets the keys whose value differs. It logs each key that it
  changes. A key that git refuses fails the run with `dev.git.config`.
- WSL polling detection. Under WSL (a kernel release with `microsoft`), inotify gets no events for
  files on a Windows drive (`9p` or `drvfs` in `/proc/mounts`). With `watch.polling: 'auto'`, a
  checkout on such a drive makes `lw dev` warn once and give each surface `CHOKIDAR_USEPOLLING=1`,
  `CHOKIDAR_INTERVAL=1000`, `WATCHPACK_POLLING=true`, `TSC_WATCHFILE`, `TSC_WATCHDIRECTORY` and
  `LW_WATCH_POLLING=1`. Vite, tsx, webpack and `tsc --watch` then poll. A checkout in the Linux file
  system does not poll.
- Sleep lock while renting. Every 2 s the run reads the rent marks (`$LW_RENT_MARK`). While a surface
  rents, a child process keeps the machine awake: `systemd-inhibit --what=sleep:idle` on Linux,
  `caffeinate -i -s` on macOS, and `powershell.exe` with `SetThreadExecutionState` on the Windows
  host under WSL. The lock goes when the last surface removes its mark (the handover of its rentals)
  or the run ends. When the command cannot start, the run logs one warning and goes on.

## Which pids `lw` signals

A file under `.lw/run/` can arrive with a git checkout or be edited. Thus `lw dev stop`,
`lw dev --replace`, `lw dev reload` and `lw dev tunnel close` never signal a pid that comes only
from the checkout. A pid gets SIGTERM (or SIGHUP for a reload) only when all of these are true. On native Windows, the same checks come
before a request file:

- The run registry in `configDir` has an entry with the same pid and the same nonce as the checkout
  file, for the same checkout (and env, or tunnel port).
- The process runs and its start time equals the stored start time. Linux reads field 22 of
  `/proc/<pid>/stat`. macOS reads `ps -o lstart= -p <pid>`. Native Windows reads the creation
  time of `Win32_Process`. A missing start time means not live.
- The command line of the process holds `lw` or the entry script that the run recorded.

`lw dev ps` lists a pid file of the current folder that the registry does not confirm as `stale`.
`lw dev tunnel status` and `lw dev tunnel close` ignore an entry of `tunnels.json` that the
registry does not confirm.

`lw dev tunnel close --orphans` reads the registry only, never a checkout file. A tool process is
an orphan when its registry entry names a holder that no longer runs. Its process group gets
SIGTERM only when all of these are true, checked again right before the signal:

- The pid runs and its start time equals the start time that the registry recorded.
- Its command line equals the recorded command line, argument by argument.
- `verifiedProcess` passes with the recorded binary as the entry script.

A registry entry stays while its holder or its tool runs, so an orphan stays listed until it stops.

No function and no command of this module prints or logs an env value.

## State files

| File | What it holds |
|---|---|
| `<checkout>/.lw/run/dev-<env>.pid` | The run of this checkout: pid, start time, nonce, surfaces with ports and pids. Mode 0600. |
| `<checkout>/.lw/run/dev-<env>.restart` | The surface names of a `lw dev restart` request, one per line. The run removes it when it takes it. Mode 0600. |
| `<checkout>/.lw/run/tunnels.json` | The open tunnels of this checkout, the process that holds each and its nonce. |
| `<checkout>/.lw/compose.yml` | The Compose file that `lw dev services` writes. |
| `<configDir>/ports.json` | The machine-wide port leases. Mode 0600. |
| `<checkout>/.lw/run/logs/<env>/<surface>.log` | The output of one surface, and `<surface>.log.1` after a rotation. Mode 0600. |
| `<checkout>/.lw/run/rent-<env>/<surface>.renting` | The rent mark of a surface (`LW_RENT_MARK`). |
| `<configDir>/runs.json` | The run registry: each run and tunnel holder with pid, start time, nonce and entry script, the tool process of each tunnel (pid, start time, command line, driver, URL), and the fleet mode, environment and `lw-fleet` config file of a run. `lw dev ps` lists its runs. Mode 0600. |
| `<configDir>/reload/<nonce>.json`, `<nonce>.result.json` | The request of `lw dev reload` and the answer of the run. Mode 0600. |
| `<configDir>/handover/<nonce>` | The mark that `--replace` leaves for the old run, so it keeps its fleet hosts. Mode 0600. |
| `<configDir>/requests/<nonce>.<request>.<id>` | Native Windows only: a `stop` or `hangup` request to the run or the tunnel holder with that nonce. The holder removes the file when it takes it. |
| `<configDir>/tailnet.toml` | The machine file of the dev tailnet (see the `tunnel` README for its keys). `lw dev tailnet setup` or `lw-tailnet setup` writes it, adopted from the instances that run or with each key as a comment. Mode 0600. |
| `<configDir>/tailnet-authkey`, `<configDir>/tailnet-api-credential`, `<configDir>/tailnet-policy-credential` | The optional auth key file of `lw dev tailnet add`, the API credential file of the host join and the OAuth client secret of `lw dev tailnet policy`, at their default paths. The developer writes each with mode 0600. `lw` never prints their content. |
| `<configDir>/local-access.mjs`, `local-access.json`, `local-access-certs/`, `local-access.log` | The program copy, the config, the certificates and the log of local access. `lw dev tailnet local off` deletes them. |

`configDir` has mode 0700. A `configDir` that another user owns fails with `dev.dir.unsafe`.
`configDir` is `LW_CONFIG_DIR`, else `$XDG_CONFIG_HOME/launchwright`, else `%LOCALAPPDATA%\launchwright` on Windows and `~/.config/launchwright` on Linux and macOS.
The CLI gives it; the module reads no env variable.

## Errors

Each error is a `LaunchwrightError`. `lw` prints `lw <command>: <code>: <message>` and exits 1.

| Code | When |
|---|---|
| `dev.config.load`, `dev.config.invalid` | `launchwright.config.ts` does not load, or section `dev` has a bad key. The message names each key. |
| `dev.surface.unknown`, `dev.surface.none` | A named surface, app or module does not exist, a `dev.processes` entry or a `dev.groups` member names no app or module process, or the selection is empty. |
| `dev.surface.clash` | A `dev.surfaces` entry has the name of an app or of a module with processes, or an app has the name of such a module. |
| `dev.surface.path` | On Windows, a `{envFile}` or `{config}` path of a surface command holds a double quote, a `%`, a CR or an LF, which `cmd.exe` cannot quote. |
| `dev.group.clash` | A group of `dev.groups` has the name of a surface, an app or a module. |
| `dev.surface.crashloop` | With `dev.failFast`, a surface exited `crashes` times within `withinMs`. The run stops. |
| `dev.before.failed` | A command of `dev.before` failed. The message names it, and no surface started. |
| `dev.run.none`, `dev.restart.failed`, `dev.restart.timeout` | `lw dev restart` found no run of the env, the run ended first, or a named surface did not start again in time (a renting surface restarts only at its next start). |
| `dev.module.manifest` | The `[dev]` table of a module manifest is invalid. The message names the file and each key. |
| `dev.config.write` | The `{config}` file of a module process cannot be written. `gpu.config.write` is the same failure for the `lw-gpu` config of the code watch. |
| `dev.services.clash`, `dev.services.port`, `dev.services.env` | A module service has a taken name, an `env` value names a port that the service lacks, or a `{env.KEY}` of `containerEnv` is not set or holds a quote or a line break. |
| `dev.fleet.mode` | `--fleet` is not a mode, `--rent` comes with another `--fleet`, or a mode other than `off` runs without module `gpu`. |
| `gpu.fleet.budget`, `dev.fleet.pool`, `dev.fleet.shared`, `dev.fleet.gpu` | See The GPU fleet. Each fails before any service starts. |
| `dev.fleet.tailnet` | The broker of a `rent` run is on `tailscale` and a rented host cannot join: no instance, no state folder, or a credential file that is missing or wider than 0600. It fails before any service starts. |
| `tunnel.ngrok.limit` | More consumers of the run open on `ngrok` than `tunnel.drivers.ngrok.maxTunnels`. `context` holds `consumers` and `maxTunnels`. No tool starts. |
| `tunnel.tailnet.config` | The machine file `tailnet.toml` has an unknown key or a bad value. The message holds the key and the line. |
| `dev.tailnet.project` | `lw dev tailnet <verb>` ran in a folder with no `launchwright.config.ts`. The message names `lw-tailnet <verb>`. `context.root` holds the folder. |
| `tunnel.tailnet.other`, `tunnel.tailnet.adopt` | An instance sits on another tailnet than the machine file names, or `setup` found instances on two tailnets (see the `tunnel` README). |
| `dev.tailnet.mode`, `dev.tailnet.file` | An auth key file or an API credential file has a group or other mode bit (`context` holds `file` and `mode`), or its mode cannot be read. |
| `dev.tailnet.admin`, `dev.tailnet.probe` | The administrator command does not start, or the lookup of the program on a held port does not run. |
| `dev.request.nonce`, `dev.request.read`, `dev.request.watch` | Native Windows: the nonce of a request is no hex value, the request folder cannot be read, or the wait of the request watch failed. |
| `gpu.fleet.plan`, `gpu.fleet.images` | `gpu.planFile` or `gpu/images.toml` cannot be read. |
| `dev.fleet.uv`, `dev.fleet.status`, `gpu.fleet.publish` | uv is not on PATH, `lw-fleet status` failed, or `lw-gpu update` failed. |
| `dev.replicas.option`, `dev.replicas.unknown`, `dev.replicas.count` | A `--scale` item is not `<name>=<n>` (1 to 16), a `--scale` name is no surface, app or module of the project, or a `count` is over 16. |
| `dev.reload.run`, `dev.reload.ended`, `dev.reload.wait` | The run of `lw dev reload` is not a live registered run, ended during the reload, or gave no result within the timeout plus 10 minutes. |
| `dev.logs.unknown`, `dev.logs.read` | `lw dev logs` names a surface with no log file, or a log file cannot be read. |
| `dev.option.count` | `--timeout` or `--lines` is not a whole number of 1 or more. |
| `dev.env.missing`, `dev.env.registry` | The env file of `--env` does not exist, or a surface has `envSlice` and the project has no env.toml. |
| `dev.run.exists`, `dev.run.stop.timeout` | The checkout already runs, or a run did not stop after SIGTERM. |
| `dev.dir.unsafe` | Another user owns `configDir`. |
| `dev.port.taken`, `dev.port.exhausted` | A strict port is in use, or 64 ports from the preferred one are in use. |
| `dev.db.pending`, `dev.db.config`, `dev.db.missing` | A migration is pending, section `db` is invalid, or `@launchwrighthq/db` does not load. |
| `dev.tunnel.required`, `dev.tunnel.port`, `dev.tunnel.config` | A required tunnel is off, a tunnel surface has no port, or section `tunnel` is invalid. |
| `tunnel.webhook.port` | A webhook surface got a tunnel URL on a port other than 443, 80, 88 or 8443. |
| `tunnel.not-ready` | A required tunnel did not answer over HTTPS in time. An `always` tunnel only warns. |
| `dev.tunnel.orphan` | `lw dev tunnel close --orphans` cannot signal an orphan process group. |
| `dev.git.config`, `dev.git.missing` | git refused a key of `dev.git`, or git is not on PATH. |
| `dev.services.failed`, `dev.services.unknown`, `dev.docker.missing` | `docker compose` failed (the message has its last stderr lines), a service name is unknown, or Docker is not installed. |

## Example

```ts
import { runDev } from '@launchwrighthq/dev';

const controller = new AbortController();
process.once('SIGINT', () => controller.abort());
const code = await runDev(
  {
    root: process.cwd(),
    commonDir: `${process.cwd()}/.git`,
    configDir: `${process.env.HOME}/.config/launchwright`,
    env: process.env,
    out: console.log,
    err: console.error,
    signal: controller.signal,
  },
  { with: ['admin'], tunnel: 'cloudflared' },
);
process.exitCode = code;
```

## Tests

```bash
pnpm --filter @launchwrighthq/dev test
pnpm --filter @launchwrighthq/dev typecheck
```

The tests spawn the Node scripts in `fixtures/project/surfaces/` as surfaces. They use a fake
`docker compose` runner, the `fake` tunnel driver and PGlite. They start no container and open no
real tunnel. The tailnet tests copy the stub `tailscale` and `tailscaled` of the `tunnel` module
into the temp folder of the worker and give a fake administrator runner, so no test asks for a
password. A recording implementation of `tailnetVerbs` checks that each `lw dev tailnet` verb
passes its input and the project scope, and that each one fails with `dev.tailnet.project`
outside a project. The `tunnel` module tests the verbs themselves. The platform tests call each function of `process-platform.mts` for `linux`, `darwin`
and `win32`. The WSL test gives host facts with a `9p` mount, and a fake git runner and a fake
sleep lock spawner, so no test changes a git config or the power state of the machine. The
manifests of `fixtures/modules/` stand in for module `[dev]` tables. The fleet tests give a fake
`fleetRunner` for `lw-fleet` and `lw-gpu`, a fake `gpuProbe` and a fake `watchTree`, so no test
runs uv, nvidia-smi or Docker, and none rents a host.

## Links

- Reference: [dev](../../docs/site/reference/modules/dev.md).
- Guide: [Dev Services](../../docs/site/operations/dev-services.md).
