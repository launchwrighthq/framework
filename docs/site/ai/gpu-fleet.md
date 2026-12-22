---
title: GPU Fleet
sources:
  - modules/gpu/README.md
  - modules/gpu/module.toml
  - modules/gpu/env.toml
  - modules/gpu/ts/src/config.mts
  - modules/gpu/ts/src/services/dev-fleet.mts
  - modules/gpu/py/pyproject.toml
  - modules/gpu/py/src/launchwright/gpu/settings.py
  - modules/gpu/py/src/launchwright/gpu/provider.py
  - modules/gpu/py/src/launchwright/gpu/commands/fleet_command.py
  - modules/gpu/py/src/launchwright/gpu/commands/host_command.py
  - modules/gpu/py/src/launchwright/gpu/commands/broker_command.py
  - modules/gpu/py/src/launchwright/gpu/services/control.py
  - modules/gpu/py/src/launchwright/gpu/services/grace.py
  - modules/gpu/py/src/launchwright/gpu/services/store.py
  - modules/gpu/py/src/launchwright/gpu/services/sql_store.py
  - modules/gpu/py/src/launchwright/gpu/services/events.py
  - contracts/events/gpu.json
  - modules/gpu/py/src/launchwright/gpu/placement/services/passes.py
  - modules/gpu/py/src/launchwright/gpu/agent/services/agent.py
  - modules/gpu/py/src/launchwright/gpu/agent/services/process.py
  - modules/gpu/py/src/launchwright/gpu/agent/services/orphans.py
  - modules/gpu/py/src/launchwright/gpu/broker/services/app.py
  - modules/gpu/py/src/launchwright/gpu/broker/services/broker.py
  - modules/gpu/py/src/launchwright/gpu/broker/services/overlay.py
  - modules/gpu/py/src/launchwright/gpu/placement/services/loads.py
  - modules/gpu/py/src/launchwright/gpu/fleet/services/fleet.py
  - modules/gpu/py/src/launchwright/gpu/fleet/drivers/gpu_provider/contract.py
  - modules/gpu/py/src/launchwright/gpu/fleet/drivers/gpu_provider/fake.py
  - modules/gpu/py/src/launchwright/gpu/fleet/drivers/host_join/contract.py
  - modules/gpu/py/src/launchwright/gpu/fleet/drivers/host_join/tailscale.py
  - modules/gpu/py/src/launchwright/gpu/fleet/services/env.py
  - modules/gpu/py/src/launchwright/gpu/agent/services/join.py
  - modules/gpu/py/src/launchwright/gpu/placement/services/plan.py
  - modules/gpu/py/src/launchwright/gpu/placement/services/quarantine.py
  - modules/gpu/py/src/launchwright/gpu/watchdog/services/watchdog.py
  - modules/gpu/py/src/launchwright/gpu/budget/services/budget.py
  - modules/gpu/py/src/launchwright/gpu/__init__.py
  - cli/src/commands/python.mts
synced:
  commit: a9a640c22
  hash: sha256:91ec4491c881d1efc37010a21d7aa4105b37f414484068a8aec435e131c45c9b
---

# GPU Fleet

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Describing Shapes and Pools](#describing-shapes-and-pools)
  - [Shapes](#shapes)
  - [Pools](#pools)
- [Configuring the Fleet](#configuring-the-fleet)
  - [Providers](#providers)
  - [The Env Policy](#the-env-policy)
  - [The Host Join](#the-host-join)
- [Renting and Releasing](#renting-and-releasing)
  - [Host Events](#host-events)
- [Placement](#placement)
  - [The Control Loop](#the-control-loop)
  - [Pass Values](#pass-values)
  - [The Grace After a Gap](#the-grace-after-a-gap)
  - [Model Copies](#model-copies)
  - [The Owner Lease](#the-owner-lease)
  - [Rent Suppression](#rent-suppression)
  - [Machine Quarantine](#machine-quarantine)
  - [The Ready Deadline](#the-ready-deadline)
  - [Image Digest Resolve](#image-digest-resolve)
- [The Broker](#the-broker)
  - [Overlays Without a Store Key](#overlays-without-a-store-key)
  - [Typed Calls](#typed-calls)
  - [Weight Write-Back](#weight-write-back)
- [Running a Host](#running-a-host)
  - [Several Services in One Process](#shared-process)
- [The Fleet in lw dev](#fleet-in-lw-dev)
- [The Daily Budget](#the-daily-budget)
- [Safety Nets](#safety-nets)
- [Cost](#cost)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `gpu` module rents GPU machines, runs work on them and keeps the cost under a cap. A shape
describes a machine. A pool says which services run on machines of one shape and how many machines
it may use. A provider driver rents the machines from a supplier such as RunPod or vast.ai. The
module is Python code, and it uses the job table of the `queue` module as its work list. This page
gives the `podcasts` project a pool of A100 machines that transcribe episodes, and keeps their cost
under 50 US dollars a day.

## Adding the Module {#adding-the-module}

Add the module to the `podcasts` project:

```bash
lw add gpu
```

`lw add` also adds the modules that `gpu` requires: `db`, `queue`, `storage`, and `gpu-image` for
the default submodules `fleet` and `agent`. It merges three
optional env keys into `env.toml`: `RUNPOD_API_KEY`, `VAST_API_KEY` and `GPU_REGISTRY_PASSWORD`.
Keep the key of each supplier that you use. [Environment](../getting-started/environment.md#removing-unused-keys)
shows how to remove the others.

The module has a TypeScript side and a Python side. The TypeScript side holds the Drizzle tables
`gpuHosts`, `gpuCostLedger` and `gpuMachineStrikes`, exported from `@launchwrighthq/gpu/schema`.
Run the migration of the `db` module to create `gpu_hosts`, `gpu_cost_ledger` and
`gpu_machine_strikes`. The TypeScript config schema of `gpu` declares no key. The Python side reads every key and checks it at boot. Add `launchwright-gpu` to
the dependencies of the Python worker.

Boot checks the name of each provider driver and each supplier of a shape, and builds no driver.
The first resolve of `Fleet` builds them, so a missing supplier key such as
`gpu.fleet.drivers.vast.apiKey` fails there. The broker resolves `Broker` only, so a broker process
needs no supplier key in its env slice. `lw-fleet` and a control process still fail at start
without the key, because they resolve `Fleet` at once.

A broker process of your own builds its container in the FastAPI lifespan, on the server loop.
`make_container(..., app=)` keeps the providers of that process, and `load_settings` gives its env
slice. Resolve `Broker` before the app serves, so a boot error still stops the start:

```python
from contextlib import asynccontextmanager

from fastapi import FastAPI
from launchwright.env import load_settings
from launchwright.gpu import Broker, GpuModuleProvider, create_broker_app
from launchwright.kernel import make_container
from launchwright.queue import QueueProvider
from launchwright.storage import StorageProvider

PROCESS = "ai.broker"


@asynccontextmanager
async def lifespan(app: FastAPI):
    providers = [QueueProvider(), StorageProvider(), GpuModuleProvider()]
    container = make_container(providers, load_settings(PROCESS).settings, app=PROCESS)
    await container.get(Broker)
    create_broker_app(container, app=app)
    yield
    await container.close()


app = FastAPI(lifespan=lifespan)
```

## Describing Shapes and Pools {#describing-shapes-and-pools}

The plan is data. Put it in `deploy/fleet.toml` and point the `planFile` key at it. A TOML file may
write a key with dashes (`vram-gb`).

### Shapes {#shapes}

A shape is one kind of machine. It has a price cap and a list of suppliers in the order that
placement tries them:

```toml
[shapes.a100-80]
vram-gb = 80
gpu-names = ["NVIDIA A100 80GB PCIe"]
max-price-minor = 250
suppliers = ["runpod", "vast"]
image = "ghcr.io/podcasts/gpu@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
```

Prices are integers in minor units for each hour, so `250` is 2.50 USD an hour. The shape keys are
`vramGb`, `gpus`, `gpuNames`, `diskGb`, `maxPriceMinor`, `currency`, `suppliers`, `order`, `image`,
`command`, `cudaVersions`, `minDriver`, `minReliability`, `minInetDownMbps`, `geolocation`,
`minRamPerGpuGb` and `spot`. `vramGb` and `maxPriceMinor` are required. The `image` is an image
digest. [GPU Images](gpu-images.md) builds it.

`order` sets how a rent picks an offer:

| `order` | Rent order |
|---|---|
| `listed` (default) | The suppliers in list order, and the offers of one supplier cheapest first. The fleet asks the next supplier only when the one before gave no host. |
| `price` | The fleet asks every supplier for offers, then tries them cheapest first. An offer in another currency than the shape comes after every offer in the shape currency. A tie keeps the supplier order. A supplier whose `offers` call fails is skipped with a warning, and its error code goes into `tried` of `gpu.fleet.no_capacity`. |

In both orders, a capacity refusal moves to the next offer. Price order asks every supplier at each
rent, so one slow supplier slows each rent.

A supplier that refuses the create with HTTP 400 or 404 made no machine. The rent then skips
the other offers of that supplier and asks the next supplier, and `tried` holds
`<supplier>:<offer id> refused <status>`. When no supplier rents after a refusal, the rent
raises the last `gpu.provider.refused` with `pool` and `tried` in its context. A supplier
account that cannot pay gives `gpu.provider.no_credit`, which ends the rent at once. A refusal with
another status, and an error that may have made a machine, end the rent at once. Each refused
create leaves a failed host row, so it counts as a failed rent of the pool.

### Pools {#pools}

A pool ties services to a shape and sets the size limits:

```toml
[pools.speech]
shape = "a100-80"
services = ["speech.transcribe"]
max = 2
rent-after-seconds = 30
idle-seconds = 600
```

A service name is the kind of a job in the queue. The pool keys are `shape`, `services`, `min`,
`max`, `warm`, `batch`, `rentAfterSeconds`, `idleSeconds`, `image`, `env`, `base`, `code`,
`suppliers`, `untrusted` and `readyDeadlineSeconds`
([The Ready Deadline](#the-ready-deadline)). `suppliers` replaces the supplier list of the shape for this pool, and
an empty list keeps the list of the shape. A pool needs
`ceil(calls / batch)` machines, bounded by `warm`, `min` and `max`. A rent waits until the oldest
queued call has waited `rentAfterSeconds`. A machine with no call for `idleSeconds` is released
when the pool needs fewer machines. When you lower `max` below the live machines, the surplus
that carries no call is released at the next pass, also a machine that still starts. A machine
with a call stays until it has none.

A pool may also name the image halves `base` and `code` of [GPU Images](gpu-images.md), 12 hex
each. A host on another `base` drains, and its replacement rents at once. A host on the pool `base`
with another `code` takes the overlay of the pool code.

`untrusted` gives an untrusted provider its own `image`, `base` and `code`, for example the
bytecode image of a target. A missing field takes the value of the pool:

```toml
[pools.speech]
shape = "a100-80"
services = ["speech.transcribe"]
base = "0123456789ab"
code = "ba9876543210"
untrusted = { image = "ghcr.io/podcasts/gpu-bytecode", base = "abcdefabcdef", code = "fedcbafedcba" }
```

The fleet picks the image inside the supplier loop, by the env policy of each supplier. A trusted
supplier rents the pool image, and an untrusted one rents the `untrusted` image. The image resolve
and the drain rule read the variant of the host trust (`Pool.variant(trust)`), so a host on the
untrusted base does not drain. A pool without `untrusted` rents one image from every supplier.

`plan_with_images(plan, images, targets=None)` of `launchwright.gpu.placement` fills these fields
from the recipes of [GPU Images](gpu-images.md), so the plan file names no hash. `images` is the
`GpuImages` of the project, and `targets` maps a pool name to a target name. A pool outside
`targets` takes the target of its own name, and a pool with no such target stays as it is:

```python
from launchwright.gpu.placement import load_plan, plan_with_images

plan = plan_with_images(load_plan("deploy/fleet.toml"), gpu_images, targets={"speech": "gpu"})
```

| Target | Fields that the pool gets |
|---|---|
| No `variants` | `image` is the repository of the target, `base` is `B`, `code` is `C`. |
| `variants` | `image` is the `trusted` repository, `untrusted` is `{ image = <untrusted repository> }`, and `base` and `code` are set once. The function replaces the whole `untrusted` table. A target with one variant sets only the field of that variant. |

The halves are those of the code tree at the call, so call the function on the tree that
`lw-gpu build` tagged.

## Configuring the Fleet {#configuring-the-fleet}

The `gpu` section of `launchwright.config.ts` holds the plan file, the suppliers and the budget:

```ts
modules: {
  // ...
  gpu: {
    planFile: 'deploy/fleet.toml',
    fleet: {
      environment: 'prod',
      brokerUrl: 'https://broker.podcasts.example.com',
      default: 'runpod',
      drivers: {
        runpod: { apiKey: process.env['RUNPOD_API_KEY'] },
        vast: { apiKey: process.env['VAST_API_KEY'] },
      },
    },
    budget: { daily: { USD: 5000 } },
  },
},
```

`fleet.brokerUrl` is the address that a host dials. It is required to rent, and an untrusted host
needs an `https` URL. `fleet.environment` puts the environment in each host label, as
`<labelPrefix><environment>-<pool>-<id>`. The fleet lists, reaps and destroys only labels under
its own prefix, so two environments can share one supplier account. `status` and `down` also
take only the hosts with an own label, so two environments can share one database. Boot builds every supplier
that a shape names, and a missing key fails with the key named, for example
`gpu.fleet.drivers.vast.apiKey`.

The key `store` belongs to the `gpu` section, not to `fleet`. It says where hosts and cost rows
live. `store: "sql"` is the default and needs `db.url`. `store: "memory"` is for tests.

### Providers {#providers}

| Driver | Env policy | Notes |
|---|---|---|
| `runpod` | `trusted` (`SECURE`) or `untrusted` (`COMMUNITY`) | Rents pods over REST v2 (`api.runpod.io/v2`). A pod gets no ports. A spot shape is refused. Takes a pull credential source. `logsTimeoutSeconds` (default 10) is the pause of the log stream that ends a `logs` read. |
| `runpod-serverless` | as `runpod` | Serverless endpoints. Extra keys: `workersMax`, `idleTimeoutSeconds`, `executionTimeoutSeconds`, `flashboot`, `restUrl`. Makes one endpoint over REST v2 (`/v2/serverless`). It offers a GPU type only when the type is in a serverless pool. |
| `vast` | `untrusted` | Searches verified hosts. An offer that is gone between the search and the create is a capacity refusal. Takes a pull credential source. |
| `local-docker` | `trusted` | Docker hosts that you own. Needs `hosts`. Its machines cost nothing. A host with `network = "host"` runs its container on the host network, so it reaches a broker on `127.0.0.1`. |
| `fake` | set by `policy` | Machines in memory, for tests and local runs. |

Each driver reports its errors as `LaunchwrightError` with a code such as `gpu.provider.capacity`
or `gpu.provider.no_offer`. The context has `uncertain`, which is true when the request may have
taken effect. `gpu.provider.no_credit` means that the supplier account cannot pay, for example a
vast `insufficient_credit` reply. It ends the rent at once, and the fleet asks no other supplier.

A private image needs a pull login. Give `vast` or `runpod` a `PullCredentials` source, for example
`GpuFleetManager(..., credentials=source)`. The source has `server`, `issue(label)` and
`revoke(label)`. Each machine gets its own short-lived credential, so a stranger's machine never
holds the long-lived registry secret. RunPod gets a registry login (`/v2/registries`) named by the
pod label, and the pod names it in `registry`. The fleet revokes the credential after it destroys
the machine.

> [!WARNING]
> RunPod pulls an image by tag. A `repository@sha256` reference of a private image can fail with
> `manifest unknown`.

### The Env Policy {#the-env-policy}

Before each rent, the fleet builds the env of the host: the `env` of the pool, plus `LW_BROKER_URL`,
`LW_BROKER_TOKEN` and `LW_HOST_ID`. With a [host join](#the-host-join), it adds `LW_JOIN_KEY` and
`LW_JOIN_SERVER`, and a pool `env` cannot set these two keys itself. For an `untrusted` provider,
the fleet removes every key except those five.

> [!WARNING]
> An untrusted host is a stranger's machine. It never gets a database URL or a store key. A kept
> value with a connection string, or a broker URL that is not `https`, fails with
> `gpu.fleet.env_refused`.

### The Host Join {#the-host-join}

A host join gives a rented host a way into a private network, where the broker has no public
address. It is the driver kind `HostJoin` at the config path `fleet.join`, with three methods.
`key(label)` gives one key for one host. `discard(key)` deletes a key that no host used.
`remove(label)` removes the node of a host from the network.

| Driver | What it does |
|---|---|
| `none` | The default. A host joins nothing, and its env gets no join key. |
| `tailscale` | Asks the tailnet API for one auth key per host: single-use, ephemeral, already authorized, with the host tags and a life of `keyTtlSeconds`. It deletes keys and devices through the same API. |
| `fake` | Gives keys from a counter, and records each discard and each removal, for tests. |

The join stays `none` outside a dev run, so `podcasts` in production needs no key of this
section. A `lw dev` run in `rent` mode selects `tailscale` when the broker opens on a dev tailnet
instance, and fills the keys from the machine file of the developer.
[The Broker on the Tailnet](../digging-deeper/tunnels.md#broker-on-the-tailnet) shows the setup.

| Key of `fleet.join.drivers.tailscale` | Default | What it does |
|---|---|---|
| `apiUrl` | `https://api.tailscale.com` | The API of the tailnet. |
| `credentialFile` | none (required) | The API credential file: one line with an OAuth client secret or an API access token. |
| `loginServer` | none (required) | The control server that a host joins. |
| `tags` | none (required) | The tags of a host that joins, 1 or more. |
| `keyTtlSeconds` | `900` | The life of a join key, about the boot time of a host. |
| `timeoutSeconds` | `30` | The time limit of one tailnet API request. |

An OAuth client in the credential file needs the scopes `auth_keys` and `devices:core`, and the
host tags.

The steps of one rent with a join:

1. The fleet control process calls `key(label)` before the `create` of the host. A failed call
   fails the rent of that host with `gpu.join.failed`, and no host starts.
2. The host env gets `LW_JOIN_KEY` and `LW_JOIN_SERVER`.
3. A `create` that fails with no `uncertain` flag made no machine, so the fleet discards its key
   and tries the next offer. An uncertain create keeps its key: the reaper finds the machine.
4. With `LW_JOIN_KEY` set, the agent starts a user-space `tailscaled` with its state in memory
   and an HTTP proxy on a free loopback port. It writes the key to a 0600 file and runs
   `tailscale up --auth-key=file:<path>` before its first broker call. The file goes when `up`
   ends, so the process list never shows the key. A join that fails ends the agent with exit
   code 1.
5. Each broker call goes through that proxy. A transfer at a presigned URL of the object store
   goes direct.
6. At stop, the agent logs the node out. A host that dies leaves an ephemeral node, which the
   tailnet removes by itself.
7. After each destroy, by a release or the reaper, the fleet removes the node of the host. A
   failed removal logs an error with the host label, and the release still ends.

The owner of a rented host can keep `tailscaled` running after the destroy. So the tailnet ACL
gives the host tags a reach to the broker address and port only. With the host tag
`tag:podcasts-host` and the broker on `tag:podcasts-broker` port 8787:

```json
{
  "grants": [
    { "src": ["tag:podcasts-host"], "dst": ["tag:podcasts-broker"], "ip": ["tcp:8787"] }
  ]
}
```

A tailnet with the default allow-all policy lets a former host reach every service of the
tailnet. Replace that policy before the first rent.

The driver reads the credential file at each call and refuses a file that another account can
read. No log line of the fleet or the agent holds a join key. The broker process gets no join
config and no API credential. A replica never gets `LW_JOIN_KEY`. It gets `LW_BROKER_PROXY`, the
URL of the proxy, for its own broker client. The host image must hold the `tailscale` and
`tailscaled` binaries. The `join` table of `gpu-agent.toml` names them (`tailscale`,
`tailscaled`), the time limit `timeoutSeconds` (default 60) and `daemonStopSeconds` (default
10), the longest wait for `tailscaled` to end after its stop signal.

A `copy` entry of the target adds both binaries to the image. Take the digest from the registry
page of the Tailscale image, and see [Files from Another Image](./gpu-images.md#files-from-another-image).

```toml
# gpu/images.toml
[[target.gpu.copy]]
from = "tailscale/tailscale@sha256:<64 hex>"   # a digest is required
paths = ["/usr/local/bin/tailscale", "/usr/local/bin/tailscaled"]
```

> [!WARNING]
> The operator of a rented host can read the join key. The key is single-use and tagged, so it
> gives one node, and the tailnet policy decides what that node reaches.

## Renting and Releasing {#renting-and-releasing}

`lw fleet` runs the Python script `lw-fleet` through `uv run`. It writes the `gpu`, `queue`,
`storage` and `db` sections of `launchwright.config.ts` to a private temp file and passes it as
`--config`. An explicit `--config` wins. The subcommands are `up`, `rent`, `release`, `down`,
`status`, `shapes`, `control` and `quarantine`.

Ask each supplier for the price of each shape:

```bash
lw fleet shapes --quote
```

A line has the shape, the supplier, and the price of the cheapest offer. The line below comes from
a plan whose only supplier is the `fake` driver, so the price is the cheapest of its two default
offers. A real supplier gives its own price and count:

```text
a100-80          fake               90/USD/h (2 offers)
```

Rent one machine for the `speech` pool, look at the fleet, and release everything:

```bash
lw fleet rent speech --count 1
lw fleet status
lw fleet down
```

`status` prints one line for each live host and ends with a `budget:` line. Each host line names
the physical machine of the host after `machine`, and `-` when the supplier names none. It ends
with the `base`, `code` and `release` that the host reports, and `-` before its first report.
`status --json` prints one JSON object instead: `{"hosts": [...], "budget": "<budget line>"}`, where
each host has `id`, `pool`, `shape`, `provider`, `providerMachine`, `providerOwner`, `state`,
`priceMinor`, `currency`, `beat`, `base`, `code` and `release`. `release <host id>`
destroys one host. `down` releases every live host of the environment and prints the count. `up` runs one placement
pass. The exit code is 0 for success, 1 when an action fails and 2 for bad input.

### Host Events {#host-events}

The fleet store emits an event on the kernel `EventBus` after each host change, so a consumer
does not poll the hosts table. `contracts/events/gpu.json` lists the names and the payload
schemas:

| Event | Python constant | When |
|---|---|---|
| `gpu.host_added` | `HOST_ADDED` | The store holds a new host, before the provider creates its machine. The payload has `hostId`, `label`, `pool`, `shape`, `provider` and `state`. |
| `gpu.host_state_changed` | `HOST_STATE_CHANGED` | A host moved to another state, such as `running` after its first beat or `released`. The payload has `hostId`, `pool`, `provider`, `previous`, `state` and `releaseReason`. |

A beat that changes only the beat time, `busy`, the code report or the service report emits
nothing. `GpuModuleProvider` gives both stores the bus of the container:

```python
from launchwright.gpu import HOST_STATE_CHANGED
from launchwright.kernel import EventBus

bus = await container.get(EventBus)
bus.on(HOST_STATE_CHANGED, lambda e: print(e["hostId"], e["previous"], "->", e["state"]))
```

`SqlFleetStore.add_host`, `update_host` and `update_host_if` take `conn=`, the SQLAlchemy
`AsyncConnection` of the caller's transaction. The write then runs in a savepoint of that
transaction, and a rollback of the caller removes the host row.

## Placement {#placement}

`lw fleet up` is one pass of the placement runner. A control loop runs the passes (see
[The Control Loop](#the-control-loop)). A pass reads the queue load, then calls `reconcile`, a pure
function. It returns `Rent`, `Release` and `StopAll` actions, and the runner applies them:

```python
from launchwright.gpu import PlacementRunner

runner = await container.get(PlacementRunner)
applied = await runner.run_once()
```

At the daily cap, `reconcile` returns one `StopAll` and no `Rent`. The runner applies `StopAll`
with `Fleet.down`, which releases the live hosts of its own environment. `Fleet.rent` also raises
`gpu.budget.over`, so no path rents at the cap.

The queue load comes from the job table of the default queue driver. With `queue.default` set to
`postgres` or `rabbitmq`, the container binds a `PostgresLoads` on the `url` or `dbUrl` and the
`table` of that driver, which `queue_settings` fills from `db.url`. A SQLAlchemy URL such as
`postgresql+psycopg://` works. Any other driver gives `StaticLoads()` and logs `gpu.loads.static`
once with the driver name, so placement sees no queued call and rents nothing.

### The Control Loop {#the-control-loop}

`lw-fleet control` is the control loop of a fleet. Run it as one long-lived process:

```bash
lw-fleet --config fleet.toml control
```

Every `placement.intervalSeconds` (default 30) it runs one placement pass under the owner lease,
then `Fleet.reap`, `reap_silent` and `reap_slow`. A pass without the lease does nothing and says
so. A step that fails prints its code and message, and the next pass runs. SIGTERM or SIGINT ends
the current pass, and the script exits 0.

A pass prints one line for each action, each reaped machine and each released host, for example
`released silent host <id> <label>` and `released slow host <id> <label>`. Its last line is the
summary. `ControlPass` holds the same facts in `applied`, `reaped`, `silent`, `slow` and `renting`:

```text
pass: 1 actions, 0 reaped, 0 silent, 1 slow, renting yes
```

When `LW_RENT_MARK` names a file, the loop writes that file while a rented
host lives, and removes it when none is left.

A pass reads the queued and running calls of each service from the provided `LoadSource`. By
default it counts the job table of the queue. A project provider after `GpuModuleProvider`
provides its own `LoadSource` to replace it. `PostgresLoads` takes an injected `connect`, for
example a pool, in place of one connection per count.

### Pass Values {#pass-values}

The plan, the daily cap and the broker URL come from the config at boot. To change them without a
restart, bind a `PassSource` through `PassSourceBinding`, from a provider that comes after
`GpuModuleProvider`:

```python
from dishka import Provider, Scope, provide
from launchwright.gpu import PassSourceBinding, PassValues

class SettingsPasses:
    async def values(self) -> PassValues:
        row = await read_fleet_settings()  # your table
        return PassValues(plan=row.plan, daily={"USD": row.cap}, broker_url=row.broker_url)

class FleetPasses(Provider):
    scope = Scope.APP

    @provide
    def passes(self) -> PassSourceBinding:
        return PassSourceBinding(SettingsPasses())
```

`PlacementRunner.run_once` reads the source first. A value that is not None replaces the plan of
the fleet, the caps of the budget or `fleet.brokerUrl` of the next host env, until the next read.
`Fleet.reap` and `reap_silent` of the same pass use the same values. A source error fails the pass
with `gpu.control.pass_failed`, and the last values stay. An error that is not a
`LaunchwrightError` gets the code `gpu.placement.pass_source`. Read the values from the database,
so every replica of the control process sees the same values.

The broker reads the same source for the code that a beat names, at most once per
`placement.intervalSeconds`. A new `code` in the plan therefore reaches the hosts within one
interval. A source error in the broker logs `broker pass source failed`, and the last plan stays.

### The Grace After a Gap {#the-grace-after-a-gap}

A laptop that suspends, or a broker that was away, leaves every host with an old beat. Without a
grace, the first pass after the gap releases every host as silent. `placement.resumeGraceSeconds`
(default 0, off) opens a grace after a gap:

| Gap | Detection |
|---|---|
| The control process slept | The wall time between two passes is more than `placement.gapSeconds`, or the wall clock moved that much more than the monotonic clock. |
| Control or the broker was away | At the first pass of a process, the newest beat of the live hosts is older than `gapSeconds`. |
| A project rule | `FleetControl.hold_until(at)`, for example after a broker start. |

`gapSeconds` defaults to four intervals, and at least 120 seconds. Inside the grace, a pass applies
no `Release` and no `Drain`, and runs no `Fleet.reap`, no `reap_silent` and no `reap_slow`. A
budget `StopAll` still destroys, and rents still run. The loop logs `gpu.control.grace` once with the end of the grace,
and `ControlPass.grace_until` holds it. One gap opens one grace, so a host that stays silent is
reaped at the first pass after it. The host watchdog does not change: a host still ends itself
after its own deadline. `lw dev` sets the grace to `dev.fleet.resumeGraceSeconds`, 900 seconds
([The Fleet in lw dev](#fleet-in-lw-dev)).

### Model Copies {#model-copies}

A host can hold copies of several models in its VRAM. A `[models."<service>"]` table of the plan
turns a service into model copies. It takes `vram-mb` (required), `per-copy`, `max-copies`, `warm`,
`priority` and `load-seconds`. `plan_copies` decides which copy loads or unloads, and it evicts
idle copies when room is short. A copy with no room rents a host only after its oldest queued call
waited `rentAfterSeconds`.

The framework has no host-side loader. A project gives the runner a `CopyHosts` through the
`CopyHostsBinding` binding, from a provider that comes after `GpuModuleProvider`. Without one, the
runner places no copies, and a plan with `models` logs a warning.

### The Owner Lease {#the-owner-lease}

Two control replicas that both run placement would rent twice for one queue. With `store: "sql"`,
the runner takes the leader lock of the `queue` module, named `gpu.placement.<fleet.environment>`,
before each pass. A runner without the lease plans nothing, applies nothing and logs
`gpu.placement.owner_elsewhere` once. A crashed holder loses its connection and so the lease.
Without the lease, `lw fleet up` prints `another placement runner holds the lease: this pass did
nothing` and exits 0.

### Rent Suppression {#rent-suppression}

A failed rent is a host that ended before it registered, other than for a capacity refusal or a
release on purpose. A host that the ready deadline ended is a failed rent too, also after it
registered. When the newest `placement.rentFailures` (3) hosts of a pool in the last
`placement.rentFailureWindowSeconds` (3600) failed, the pool rents nothing for
`placement.rentSuppressSeconds` (900). Each `Rent` of the pool then gives an `Applied` with
`gpu.placement.rent_suppressed`. The runner logs that step once per suppression. The rule reads the host rows, so every replica gives the same
answer. `lw fleet rent` is not held.

### Machine Quarantine {#machine-quarantine}

A supplier such as vast.ai rents physical machines of many owners, and one of them can be broken.
The cheapest offer is first at each rent, so without a memory the fleet rents the same broken
machine again. The fleet therefore gives a machine a strike when a host on it fails before it
serves, and rents no offer on a machine in quarantine.

A driver names the machine and the owner of each offer in `Offer.machine` and `Offer.owner`. The
`vast` driver fills both. The fleet stores them in the host row as `provider_machine` and
`provider_owner` before the create. `runpod`, `runpod-serverless` and `local-docker` name no
machine, so their hosts never get a strike and their offers are never skipped.

A strike is one row of `gpu_machine_strikes`, written when the host ends. Its key is the host id,
so a release that runs twice, or on two replicas, leaves one row. Only a host with a machine name
that never became ready gives a strike:

| Release reason | Strike reason |
|---|---|
| `watchdog: no broker beat` | `no beat` |
| `provider dead` | `provider dead` |
| `watchdog: slow start` | `slow start` |
| Any other reason, such as `lw fleet release`, `lw fleet down`, a budget stop or a failed create | none |

The open strikes of a machine in the last `placement.quarantine.windowSeconds` set its quarantine.
The quarantine starts at the newest strike:

| Open strikes in the window | Quarantine | Default |
|---|---|---|
| 1 | `steps[0]` | 86,400 seconds, 24 hours |
| 2 | `steps[1]` | 604,800 seconds, 7 days |
| 3 or more | `steps[2]` | 2,592,000 seconds, 30 days |
| An operator strike | The last step from that strike, when that end is later | 30 days |

Each rent reads the quarantine once and skips each offer on a machine in it, in both rent orders.
A skipped offer adds `<supplier>:<offer id> quarantined` to the `tried` list of the rent, and the
fleet logs the warning `rent skipped offers on machines in quarantine` with the pool and the count.
When every offer is skipped, the rent fails with `gpu.fleet.no_capacity`, and the next pass asks
again.

> [!WARNING]
> The fleet never rents a machine in quarantine, also when a pool is under its `min` and no other
> offer exists. The pool waits for a new machine or for the end of a quarantine. Read the list
> below when a pool rents nothing.

The fleet writes the strike after it destroys the machine and before it ends the host row. A
strike write that fails raises `gpu.fleet.strike_failed` with the host and the machine. The host
stays live, so the next control pass ends it again and writes the strike.

`lw fleet quarantine` lists the machines in quarantine, and an operator adds or clears one:

```bash
lw fleet quarantine
lw fleet quarantine --json
lw fleet quarantine add vast 12 --note "pulls at 0.5 MB per second"
lw fleet quarantine clear vast 12
```

| Command | Prints |
|---|---|
| `quarantine` | One line for each machine: the provider, the machine, `owner <owner>`, `<n> strikes`, the newest reason and `until <end time>`. |
| `quarantine --json` | `{"machines": [...]}`, where each machine has `provider`, `machine`, `owner`, `strikes`, `reason` and `until`. |
| `quarantine add PROVIDER MACHINE [--note TEXT]` | `<provider> <machine> in quarantine until <end time>`. It writes one strike with the reason `operator`, which gives the last step. |
| `quarantine clear PROVIDER MACHINE` | `<n> strikes cleared`. It clears every open strike of the machine. With no open strike it prints 0 and exits 0. |

`add` and `clear` refuse a provider that is no supplier of the plan, with `gpu.quarantine.provider`.
The machine name of a host is in `lw fleet status`.

The keys of section `gpu.placement.quarantine`:

| Key | Default | Meaning |
|---|---|---|
| `windowSeconds` | 2,592,000 | Only the strikes of this window count. |
| `steps` | `[86400, 604800, 2592000]` | The quarantine in seconds for 1, 2 and 3 or more strikes. An empty list turns the quarantine off: the fleet still writes strikes, and skips no offer. |

`tables.strikes` names the strike table, and its default is `gpu_machine_strikes`.

### The Ready Deadline {#the-ready-deadline}

A slow machine beats on time, so `reap_silent` never ends it. The broker sets `ready_at` of a host
at the first beat in which every service of the host in its `services` report has the state
`ready`. A service of the image that the pool does not list does not count. A later
beat does not move it. `reap_slow` runs in each control pass. It releases each live host with no
`ready_at` after `watchdog.readyDeadlineSeconds` (default 2400) from its rent, with the reason
`watchdog: slow start`. The machine of that host gets a strike.

A project that runs its own pass in place of `lw-fleet control` calls `reap_slow` in that pass,
after `reap_silent`. Without the call the ready deadline does nothing:

```python
await reap_slow(fleet, deadline_seconds=settings.watchdog.ready_deadline_seconds)
```

A pool with large weights needs a longer deadline. The pool key `readyDeadlineSeconds` replaces the
setting for one pool:

```toml
[pools.speech]
shape = "a100-80"
services = ["speech.transcribe"]
ready-deadline-seconds = 5400
```

A value of 0 turns the rule off, in the setting and in the pool. A registered host whose agent
sends no `services` report has no ready time to read, so `reap_slow` leaves it to `reap_silent`.

> [!NOTE]
> The default of 2400 seconds is above `watchdog.bootGraceSeconds` plus `watchdog.deadlineSeconds`
> (2100 seconds). A host with no beat therefore ends as `no beat`, not as `slow start`.

### Image Digest Resolve {#image-digest-resolve}

With `images.resolve: true`, a pool that names a `base` and an image without a digest rents by
digest. The fleet asks the registry for `img-<base>-<code>`, else `base-<base>`, and sends
`<repository>@<digest>` in the create. A host on `base-<base>` takes the pool code as an overlay at
its first beat. With neither tag, the rent fails with `gpu.fleet.image_unresolved`.
`images.username` and `images.password` are the pull login of the lookups, and
`images.registryTimeoutSeconds` (30) is the time limit of one lookup request.

## The Broker {#the-broker}

A host talks only to the broker. `create_broker_app(container)` gives a FastAPI app. Every `/v1`
route takes `Authorization: Bearer lwb.<host id>.<secret>`. The store keeps only the sha256 of the
secret, and `verify` compares it with `safe_equal`. A released host has no valid token.

`lw-gpu-broker` serves the app with uvicorn on `127.0.0.1`, so a project needs no server code of
its own:

```bash
lw-gpu-broker --config fleet.toml --port 4101
```

| Route | Does |
|---|---|
| `POST /v1/hosts/register` | Marks the host `running`, stores its code report and returns its services. |
| `POST /v1/hosts/beat` | Records the beat, the code report and the VRAM in MiB, and returns `{ drain, code }`. |
| `POST /v1/calls/claim` | Claims jobs of the shared job table for the services of the host, of the version that the host reports. A typed call also gets its input and output URLs, which live `broker.callUrlSeconds` (3600) or the claim lease, the longer one. |
| `POST /v1/calls/{id}/renew` | Moves the lease end. |
| `POST /v1/calls/{id}/done` | Checks the outputs of a typed call, completes the job and writes a `call` cost row. |
| `POST /v1/calls/{id}/fail` | Fails the job. With `retry`, it runs again after `broker.retrySeconds`. |
| `POST /v1/weights/url` | Gives a presigned URL for one weight file. [Model Weights](model-weights.md) uses it. |
| `POST /v1/weights/upload`, `commit`, `abort` | Write a weight blob that the host fetched from its source back to the store. |
| `GET /v1/overlay?code=<C>&target=<T>` | Gives a presigned URL of the code overlay `<C>` and the size and sha256 of its pointer. It refuses a code that is not the target code of the host with 409 `gpu.overlay.code`, and a code with no published pointer with 404 `gpu.overlay.missing`. |

The lease owner is the host id, so a host ends only its own calls. Every token refusal answers 401
with the same body.

The code report is `running_code()` of `gpu-image`: `{ target, base, code, release }`. The broker
writes `base`, `code` and `release` into the host row in the database, so every broker replica and
`lw fleet status` read them. A beat with no report keeps the stored values. The `code` of the beat
reply names the code of the pool when the host runs another code on the pool base. An untrusted
host gets the `code` of `untrusted` and is compared with its `base`.

### Overlays Without a Store Key {#overlays-without-a-store-key}

A rented untrusted host gets no store key, so it cannot read the overlay from storage. It asks the
broker instead: `lw-gpu update --host` with a `[gpu-image.broker]` table and no `[storage]` table
calls `GET /v1/overlay` (see [GPU Images](gpu-images.md#updating-code)). The broker
signs a GET of the tarball for `broker.weights.expiresSeconds`, and reads the store through
`broker.overlay.driver` and `broker.overlay.prefix`. Give them the values of `gpu-image.overlay`:

```ts
gpu: {
  // ...
  broker: { overlay: { prefix: 'gpu-overlays' } }, // the default, as gpu-image.overlay.prefix
},
```

### Typed Calls {#typed-calls}

A typed call carries files in the store and gives files back. Submit a `CallRequest` through
`GpuCalls`. Each input is an `ObjectRef` with `key`, `sha256` and `size`:

```python
from launchwright.gpu import CallRequest, GpuCalls, ObjectRef

calls = await container.get(GpuCalls)
audio = ObjectRef(key="episodes/12.wav", sha256=episode_sha256, size=episode_size)
request = CallRequest(service="speech.transcribe", version="v3", inputs=(audio,), params={"language": "en"})
submitted = await calls.submit(request)
```

The digest is the sha256 of the service, the version, the input hashes and the params. When the
store holds outputs of the same digest that still match, `submit` gives them back with `reused`
true and enqueues nothing. A new `version` gives a new digest. At claim, the host gets presigned
GETs of the inputs and 8 presigned PUT slots. At done, the broker checks the size and the sha256 of
each output. A missing or differing output answers 422 `gpu.call.output_invalid`, and the job stays
`running`. `GpuModuleProvider` binds `GpuCalls` on the queue and the call objects of the
`Broker`, so ask the container for it. `launchwright.gpu` exports `GpuCalls`, `CallRequest`,
`ObjectRef`, `Submitted`, `submit_call` and `submit_call_sync`.

`GpuCalls.submit` enqueues on the connection of the queue driver. With `notify`, the end of the
call resumes that wait event, so the task that waits for its calls wakes with no poll. A reused
result resumes the event at once. A task that writes its own row and its calls in one transaction
uses `submit_call_sync` with a `Session` or a `Connection`, or
`await submit_call` with an `AsyncSession` or an `AsyncConnection`. The job then commits or rolls
back with the row:

```python
from launchwright.gpu import GpuCalls, submit_call_sync

objects = (await container.get(GpuCalls)).objects
with session.begin():
    session.add(episode)
    submitted = submit_call_sync(session, request, objects=objects)
```

Both run the reuse and input checks of `submit` first, and these store reads hold no database
lock. A live job of the same digest and tenant returns its id, and a reused result adds no job.
Two tenants never share a job. The options
are `tenant_id`, `max_attempts` (5), `table` (`queue_jobs`) and `wake`, as in
[Writing in the Caller's Transaction](../digging-deeper/queues.md#writing-in-the-callers-transaction).

The claim matches the call version. A host whose agent file gives a service a `version` reports it
in each beat, and it then claims only the calls of that version. A call of another version stays
queued, and placement still counts it, so a host on the new code takes it. A host that reports no
version claims every call, as an old agent does.

On the host, a replica runs a typed call with `HttpBrokerClient`:

```python
[call] = await client.claim(["speech.transcribe"])
paths = await client.fetch_inputs(call, work_dir / "in")
transcript = transcribe(paths[0], call.params)
outputs = await client.put_outputs(call, [transcript])
await client.done(call.id, call.service, seconds, outputs=outputs)
```

| Method | What it does |
|---|---|
| `fetch_input(input, path)`, `fetch_inputs(call, folder)` | Streams each presigned GET to a file and checks its size and sha256. A differing input raises `gpu.call.input_invalid` and deletes the file. `fetch_inputs` names the files `0`, `1` and on, in input order. |
| `put_output(slot, path)`, `put_outputs(call, paths)` | Hashes each file and streams it to the PUT of its slot. File `n` goes to slot `n`. Each gives the `ObjectRef` of the file. No file, or more files than slots, raises `gpu.call.output_invalid` before any PUT. |
| `done(call_id, service, seconds, outputs=)` | Sends the references. The broker refuses a typed call without them with `gpu.broker.refused` (status 422). |
| `get_object(url)`, `put_object(url, path)` | One presigned GET to bytes, and one PUT of a file. They fit the `get` and `put` of `run_typed_train_call` of [LoRA Training](lora-training.md). |

The presigned URLs go through a second HTTP client with no `Authorization` header, so the broker
token never reaches the store. `transfer_timeout` (600 seconds by default) limits the wait for a
byte. A failed GET or PUT raises `gpu.call.transfer` with the method, the key and the HTTP status.
No error holds a URL.

### Weight Write-Back {#weight-write-back}

A host with no store key that fetched a weight blob from its source puts it back through the
broker. It uploads to a staging key of its own, and `commit` checks the size and the sha256 before
the blob moves to `<prefix>/sha256/<hex>`. A blob above 5 GiB goes up in parts. A failed commit,
`abort` and a new grant of the same blob drop the upload, and each grant also drops uploads older
than one day. `lw-weights fetch --broker` with `--urls` or `--from-source` sends a blob back when
the store did not hold it.

`broker.weights.uploadMaxBytes` limits the size of a blob that a host may put back. It has no
default, so every size passes. With a value, `POST /v1/weights/upload` for a larger blob answers
413 `gpu.broker.weight_too_large` before any store call. The host keeps the blob from its
source and starts, and the store gets no copy. Set it when the store sits behind a slow line:

```toml
[gpu.broker.weights]
uploadMaxBytes = 1073741824
```

## Running a Host {#running-a-host}

The image of a host starts two console scripts of `launchwright-gpu`. `lw-gpu-agent` registers the
host, beats every `beatSeconds`, and runs one replica for each `[[services]]` entry in its own
interpreter. An entry serves one service, or several in one process
([Several Services in One Process](#shared-process)). A
SIGTERM starts a drain. `lw-gpu-watchdog` destroys the machine when the broker is silent. Both
read `gpu-agent.toml`, which ships with the code release of the image:

```toml
beatSeconds = 30
drainSeconds = 300
stateDir = "/tmp/lw-gpu-host"
releaseRoot = "/opt/lw"

[families]
speech = "/opt/svc/speech/bin/python"

[[services]]
name = "speech.transcribe"
family = "speech"
entry = "app.speech:serve"
replicas = 1
stallSeconds = 600

[watchdog]
deadlineSeconds = 900
checkSeconds = 60
```

When a beat names another code, the agent starts `updateCommand` once for that code, with
`LW_TARGET_CODE` set, for example `["lw-gpu", "--config", "/etc/lw/gpu.toml", "update", "--host"]`.
With no `updateCommand`, it logs a warning. The agent does not wait for the run. A run that takes
longer than `updateTimeoutSeconds` (1800) is killed, so a stuck update does not block the next one.
More keys of the file set the time limits of the host: `probeTimeoutSeconds` (5) for one readiness
probe, `vramTimeoutSeconds` (10) for one `nvidia-smi` or torch VRAM reading, and
`vramTorchTtlSeconds` (60) for the life of a torch reading.

A service with `readyUrl` is ready once the URL answers 2xx. A replica with no answer within
`readySeconds` (600), or one that fails `probeFailures` (3) probes in a row, is killed and spawned
again. A replica that exits, stalls or fails its probe restarts after a backoff from the
`[restart]` table:

```toml
[[services]]
name = "speech.transcribe"
family = "speech"
entry = "app.speech:serve"
readyUrl = "http://127.0.0.1:8100/health"

[restart]
backoffSeconds = 5
backoffMaxSeconds = 300
maxRestarts = 5
stableSeconds = 600
```

The wait doubles from `backoffSeconds` up to `backoffMaxSeconds`. After `maxRestarts` restarts, the
replica stays down until the agent starts again.

A replica can outlive its agent, for example after an OOM kill of the agent, and keep its GPU
memory. On Linux, a replica gets SIGTERM when its agent dies. Its engine children do not get it.
So at each start, before its first spawn, the agent ends what an earlier run of it left. Each
replica carries `LW_GPU_AGENT` (the `stateDir` of its agent) and `LW_GPU_AGENT_RUN` (an id of the
agent start) in its env. The agent sends SIGTERM to the process group of each process of its user
with its own `stateDir` and another run id. After `reapGraceSeconds` (10) it sends SIGKILL, and it
logs one line for each group. Two agents on one host need two `stateDir` folders. Each beat also carries the VRAM of the host in
MiB, from `nvidia-smi` or else `torch.cuda.mem_get_info` in a child interpreter.

Two services of one family can run with other settings. A service takes `env`, `args` and
`version`:

```toml
[[services]]
name = "gpu.chat"
family = "vllm"
entry = "app.engines:serve"
args = ["--port", "8200"]
version = "chat-7"
env = { MODEL_ROLE = "chat", MAX_MODEL_LEN = "8192" }
```

| Key | Rule |
|---|---|
| `env` | Each replica gets the `replica_env` of the agent, then this `env`, then the keys of the agent (`LW_REPLICA_SERVICES`, `LW_REPLICA_SERVICE` and `LW_REPLICA_PROGRESS`). A name matches `^[A-Z][A-Z0-9_]{0,63}$` and does not start with `LW_`. A value that holds a connection string fails at load. |
| `args` | Strings after `entry` in the replica argv. The replica reads them as `sys.argv[2:]`. |
| `version` | The service version that the register and each beat report, pattern `^[A-Za-z0-9._-]{1,64}$`. `service_version` of `gpu-image` gives the value when you write the file. |

> [!WARNING]
> `gpu-agent.toml` ships in the image, so an untrusted host gets it as it is. It is code, not host
> env, and the env policy does not filter it. Never put a secret in it.

The register and each beat carry `services`: one entry for each service of the file, at most 64,
with `name`, `state`, `ready` (replicas past their readiness probe), `live` (replicas alive),
`restarts` and `version`. The state is `failed` when a replica passed `maxRestarts`, `waiting` when
one waits for its restart, `starting` when one is not ready yet, else `ready`. The host row keeps the
last report in the nullable JSON column `service_states` (`HostRecord.service_states`). A beat
without `services` keeps the stored value. The beat body refuses an unknown field, so deploy the
broker before the agents of a release that sends `services`.

### Several Services in One Process {#shared-process}

Two ComfyUI services on one card need one ComfyUI server, not two. An entry with `services` in
place of `name` runs one replica process for every listed service:

```toml
[[services]]
services = ["gpu.image", "gpu.image_edit"]
family = "comfyui"
entry = "app.comfy:serve"
```

The process gets `LW_REPLICA_SERVICES` (the names joined with commas) and no
`LW_REPLICA_SERVICE`. `replica_services()` of `launchwright.gpu.agent` reads the list. The process
claims the calls of each service, and each call names its service, so the handler picks the engine
by `call.service`:

```python
from launchwright.gpu.agent import replica_services

services = replica_services()  # ["gpu.image", "gpu.image_edit"]
for call in await client.claim(services, limit=4):
    engine = engines[call.service]  # one model server serves both
```

| Rule | Behavior |
|---|---|
| One form | An entry takes `name` or `services`, not both. `services` holds 1 to 64 names, each once, and a name holds no comma. |
| One entry per name | A service name in two entries fails the agent file: `gpu.host.config` with the path of the file. |
| Registration | The process claims only the listed services that the host token allows. An entry with no allowed service starts no process. |
| Beat | Each listed service reports the state of the shared process: the same `state`, `ready`, `live` and `restarts`. |
| Versions | A service reports `version` of the entry, or its own value of `versions`, for example `versions = { "gpu.image" = "v3", "gpu.image_edit" = "e1" }`. A key that is no service of the entry fails the agent file with `gpu.host.config`. |
| Names | The replicas, the progress file and `TickResult` take the first listed service, as `gpu.image#0`. |

An entry with `name` keeps one service per process. Its replica gets `LW_REPLICA_SERVICE` and
`LW_REPLICA_SERVICES`, both with that one name.

The agent reads `LW_BROKER_URL` and `LW_BROKER_TOKEN` from the env of the host. With `LW_JOIN_KEY`
set, it first joins the network of the broker (see [The Host Join](#the-host-join)). `--once` makes one
pass. The exit codes of the agent are 0 (drained), 1 (failure) and 2 (bad config or env). The
watchdog adds 3 (destroyed). [GPU Images](gpu-images.md) shows how the image gets the agent, the
family interpreters and `/opt/lw`.

## The Fleet in lw dev {#fleet-in-lw-dev}

A project that enables `gpu` gets the broker and the control loop in every `lw dev` run, as the
surfaces `gpu.broker` and `gpu.control`. The default fleet mode `serve` rents nothing.
`lw dev --fleet local` adds a `local-docker` host on the GPU of your machine, and
`lw dev --rent speech=1` rents one host of the `speech` pool:

```bash
lw dev --rent speech=1
```

The run writes the environment `dev-<machine>` into the config of both processes, so it lists and
releases only its own hosts. It also writes `placement.resumeGraceSeconds` from
`dev.fleet.resumeGraceSeconds` (900), unless the project sets it, so a laptop that wakes from a suspend does not release its hosts as silent. `rent` mode needs `budget.daily`, and fails with `gpu.fleet.budget`
without it. Ctrl-C releases the hosts of the run. [Dev Services](../operations/dev-services.md#gpu-fleet)
describes the modes, the checks and the code watch.

In `rent` mode the broker gets a tunnel, on `cloudflared` unless the project names another
driver. With a `tunnelInstance` on `gpu.broker`, the broker opens on the dev tailnet, and the run
gives the planner the join values of the machine file. The planner then writes `fleet.join` with
the driver `tailscale` into the config of the control process.

The `dev` module names no `gpu` config. It reads the fleet hook that `gpu` declares in
`[contributes.dev_fleet]` of its manifest. The hook runs `lw-fleet status --json` and
`lw-fleet down` for the hosts of the run, drains `control` first, and loads the planner
`@launchwrighthq/gpu/dev-fleet`. The planner writes section `gpu` of the run and gives the code
watch of the `gpu-image` targets.

## The Daily Budget {#the-daily-budget}

`budget.daily` sets the cap for each currency in minor units, so `{ USD: 5000 }` is 50 dollars. The
spend is the cost of each host span inside the UTC day, so a stop lifts at 00:00 UTC. A gap in the
price never hides spend. A host of a provider in `budget.owned` costs nothing, and the default is
`["local-docker"]`. Any other host with a price of 0 bills at the highest price of the day. The
`budget:` line of `lw fleet status` says how many hosts were guessed or never registered.

## Safety Nets {#safety-nets}

Three rules keep a bad reading from ending the fleet or leaking cost:

- Before `release` destroys a machine, it reads the label again. A machine with another label is
  never destroyed, and the call raises `gpu.fleet.label_mismatch`.
- `Fleet.reap` destroys machines that the provider reports dead, and orphans after
  `fleet.orphanGraceSeconds` (default 900). One pass destroys at most `fleet.maxDestroys` machines
  (default 20). The next destroy raises `gpu.fleet.destroy_cap`.
- The watchdog has two sides. The host side destroys its own machine when the broker is silent for
  `watchdog.deadlineSeconds` (default 900). The control side, `reap_silent`, releases each live
  host whose last beat is older than the deadline. `reap_slow` releases a host that beats and is
  not ready at its [ready deadline](#the-ready-deadline).
- The host side finds its provider from `LW_GPU_PROVIDER`. Without it, the first provider class
  whose `host_keys` machine id key is set wins: `RUNPOD_POD_ID` for `runpod`, `CONTAINER_ID` for
  `vast`. A provider driver of your own takes part when it declares
  `host_keys = HostKeys(machine_id, api_key)` and supports `selfDestroy`.

> [!NOTE]
> Without `fleet.environment`, `reap` destroys only a machine whose label is in the host records of
> this fleet. Set `environment` when two fleets share one supplier account. A `lw dev` run sets
> `dev-<machine>`, so it never touches a staging or production host.

## Cost {#cost}

A host costs its hourly price for each second that it lives. `Fleet.release` writes one `machine`
row to `gpu_cost_ledger`. `Broker.done` writes one `call` row with the machine time of the call.
`CostMeter.monthly_summary(year, month)` gives one `CostLine` for each provider, shape and
currency, with the basis `metered`. The `ops` module reads these lines for its cost report.

## Testing {#testing}

The `fake` driver rents machines in memory. Its default offers cost 90 and 150 minor units. A test
builds the container with `store: "memory"` and rents a host without a network call:

```python
from launchwright.gpu import Fleet, GpuModuleProvider
from launchwright.kernel import make_container
from launchwright.queue import QueueProvider
from launchwright.storage import StorageProvider

DIGEST = "ghcr.io/podcasts/gpu@sha256:" + "b" * 64
SETTINGS = {
    "queue": {"default": "fake"},
    "storage": {"default": "fake"},
    "gpu": {
        "store": "memory",
        "fleet": {"brokerUrl": "https://broker.example.com", "drivers": {"fake": {}}},
        "plan": {
            "shapes": {"a100-80": {"vram-gb": 80, "max-price-minor": 250, "suppliers": ["fake"], "image": DIGEST}},
            "pools": {"speech": {"shape": "a100-80", "services": ["speech.transcribe"], "max": 2}},
        },
    },
}


async def test_rent_takes_the_cheapest_fake_offer() -> None:
    container = make_container([QueueProvider(), StorageProvider(), GpuModuleProvider()], SETTINGS)
    try:
        fleet = await container.get(Fleet)

        hosts = await fleet.rent("speech")

        assert [(h.provider, h.price_minor) for h in hosts] == [("fake", 90)]
    finally:
        await container.close()
```

`launchwright.gpu.testing` also has `GPU_PROVIDER_CONTRACT` for a provider driver of your own,
`FakeSpawner`, `FakeBrokerClient` and `FakeCopyHosts`. The fake Docker driver of `local-docker` is
`FakeDockerClient` of `launchwright.gpu_image`. A test of the host
client runs the broker app in process: `broker_client(broker, token, urls)` gives an
`HttpBrokerClient` on the ASGI transport, and `FakeStorageUrls(store)` answers the presigned URLs
from a `FakeStorageDriver`. The real drivers replay
recorded HTTP routes, so no test rents a live machine. A live check of one real host for each
supplier runs only on request, with `LW_TEST_LIVE=runpod,vast`, and costs a few US cents.

## Reference {#reference}

- [Module gpu](../reference/modules/gpu.md): the config keys, the tables and the `lw fleet` commands.
- [Driver kind gpu-provider](../reference/drivers/gpu-gpu-provider.md): the provider contract.
- [GPU Images](gpu-images.md): the image that a host runs.
- [Model Weights](model-weights.md): the signed weight URLs of the broker.
- [Queue](../digging-deeper/queues.md): the job table that the broker claims from.
- [Dev Services](../operations/dev-services.md#gpu-fleet): the fleet modes of `lw dev`.
