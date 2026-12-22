# gpu

Role: `py` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)). TS has the dispatch surface: the config, the provider, the tables and the dev fleet planner.

The `gpu` module rents GPU machines, runs work on them and keeps their cost under a cap. A GPU host
talks only to the broker. It holds a broker token and nothing else of the project: no database
URL and no store key.

| Side | Package | Import |
|---|---|---|
| Python | `launchwright-gpu` | `from launchwright.gpu import Fleet, GpuModuleProvider, create_broker_app` |
| TS | `@launchwrighthq/gpu` | `import { gpuProvider } from '@launchwrighthq/gpu'`, the tables from `/schema`, the page from `/console` and `/console/react` |

The TS side holds the Drizzle tables (see Tables), the check of a live setting and the console page.
Each Python submodule is a subpackage: `launchwright.gpu.fleet`, `.broker`,
`.agent`, `.placement`, `.budget`, `.watchdog` and `.cost`.

## What it gives

| Submodule | Names | What it does |
|---|---|---|
| `fleet` | `GpuProvider`, `GpuFleetManager`, `Fleet`, `apply_env_policy`, `HostJoin`, `HostJoinManager`, `JoinKey`, `NoneHostJoin`, `TailscaleHostJoin`, `FakeHostJoin` | Rents and releases hosts through the provider drivers. Asks the host join for one key and applies the env policy before each `create`. |
| `broker` | `Broker`, `create_broker_app`, `mint`, `verify`, `GpuCalls`, `CallRequest`, `ObjectRef` | The FastAPI app of the hosts: register, beat, claim, renew, done, fail, weight URLs and weight write-back. Typed calls with an output check and digest reuse. |
| `agent` | `HostAgent`, `AgentSettings`, `HttpBrokerClient`, `SubprocessSpawner`, `VramReader`, `RestartPolicy`, `HttpProbe`, `replica_services` | The host side loop: beat with the running code and the VRAM, one replica per agent entry in its family interpreter (one entry may serve several services), drain, kill on stall, readiness probe, restart backoff, take the code of the pool. The submodule requires `gpu-image` for `running_code`. |
| `placement` | `FleetPlan`, `load_plan`, `plan_with_images`, `reconcile`, `PlacementRunner`, `PostgresLoads`, `LeaderPlacementLease`, `SuppressRules`, `QuarantineRules`, `Quarantine`, `quarantined` | Pools and shapes as TOML data. `reconcile` gives `Rent`, `Release` and `StopAll` actions; the runner applies them under the owner lease and holds the rents of a pool after repeated failed rents. `quarantined` gives the machines that a rent skips (see Machine quarantine). |
| `budget` | `Budget`, `BudgetState` | The spend of the UTC day, and the daily cap of the environment per currency in minor units. The limits of groups, card types and suppliers read the same spend. |
| `watchdog` | `HostWatchdog`, `BeatFile`, `reap_silent`, `reap_slow` | Host self destroy when the broker is silent; the control side reapers of a silent host and of a host that is not ready at its ready deadline. |
| `cost` | `CostMeter`, `CostLine` | Machine minutes times the hourly price, call rows, monthly cost lines with basis `metered`. |
| commands | `fleet_up`, `fleet_rent`, `fleet_release`, `fleet_down`, `fleet_status`, `fleet_shapes`, `fleet_control`, `fleet_quarantine`, `fleet_quarantine_add`, `fleet_quarantine_clear`, `lw-fleet` | `lw fleet up\|rent\|release\|down\|status\|config\|groups\|hold\|stop\|resume\|shapes\|control\|quarantine` (see The fleet commands). `status` shows the machine of each host, and the `base`, `code` and `release` that each host reports, `-` before its first report. |
| control | `FleetControl`, `ControlPass`, `RentMark` (`launchwright.gpu.services.control`) | The control loop of `lw-fleet control` and the rent mark (see Control console scripts). |
| broker command | `lw-gpu-broker` (`launchwright.gpu.commands.broker_command:main`) | Serves `create_broker_app` with uvicorn (see Control console scripts). |
| host commands | `agent_main`, `watchdog_main`, `run_agent`, `build_watchdog`, `host_provider`, `load_agent_settings` | The console scripts `lw-gpu-agent` and `lw-gpu-watchdog` of a host (see Host console scripts). |
| testing | `GPU_PROVIDER_CONTRACT`, `HOST_JOIN_CONTRACT`, `FakeSpawner`, `FakeBrokerClient` | The contract suites and fakes. |

## Drivers

Kind `GpuProvider` (config path `gpu.fleet`, spec version `1`): `env_policy`, `key_check`,
`offers(shape)`, `quote(shape)`, `create(shape, image, env, public_key, label=, offer=)`,
`status(id)`, `list(label_prefix)`, `destroy(id)`, `reap_dead(label_prefix)`, `logs(id, tail)`,
`registry_auth()`. Prices are integers in minor units per hour.

| Driver | Env policy | Capabilities | Config keys |
|---|---|---|---|
| `runpod` | `trusted` (`SECURE`), `untrusted` (`COMMUNITY`) | `logs`, `registryAuth`, `selfDestroy`; `pullCredential` with a credential source | `apiKey` (required), `cloudType`, `restUrl`, `graphqlUrl`, `logsUrl`, `timeoutSeconds`, `logsTimeoutSeconds` (10: a pause of the log stream this long ends `logs`), `registry` |
| `runpod-serverless` | as `runpod` | `serverless`, `registryAuth` | the `runpod` keys, `workersMax`, `idleTimeoutSeconds`, `executionTimeoutSeconds`, `flashboot` |
| `vast` | `untrusted` | `logs`, `selfDestroy`; `pullCredential` with a credential source | `apiKey` (required), `baseUrl`, `timeoutSeconds`, `registry` |
| `local-docker` | `trusted` | `logs`, `registryAuth` | `hosts` (required): `name`, `dockerHost`, `gpus`, `vramGb`, `gpuCount`, `gpuName`, `volumes`, `network`; `currency`, `registry` |
| `fake` | config `policy` | `logs`, `registryAuth`, `selfDestroy` | `policy`, `offers` |

- `runpod` reads prices from GraphQL and rents pods over REST v2 (`api.runpod.io/v2`). A pod gets
  no ports. A spot shape is refused. RunPod pulls an image by tag. It refuses a `repository@sha256`
  reference of a private ghcr image with `manifest unknown`.
- `runpod-serverless` makes one endpoint over REST v2 (`/v2/serverless`) with the image in its
  body, and no template. An endpoint takes GPU pools, not GPU types. The driver offers a type
  only when `GET /v2/catalog/gpus` names its pool, and excludes the other types of that pool.
- `vast` searches verified hosts only and checks `gpu_ram` against the VRAM floor. An offer that
  is gone between the search and the create is a capacity refusal.
- A create that a supplier refuses with HTTP 400 or 404 (`gpu.provider.refused`, not uncertain)
  ends that supplier for the rent, and the rent asks the next supplier. `tried` holds
  `<supplier>:<offer id> refused <status>`. When no supplier rents, the rent raises the last
  refusal with `pool` and `tried` in its context. Another status ends the rent at once.
- `local-docker` calls docker through the `DockerClient` driver kind of `gpu-image`
  (`run`, `ps`, `rm`, `logs`, `version`, `login`). Its `cli` driver sets `DOCKER_HOST` per host
  and passes each env value through the process env, never through argv.
- The `network` of a `local-docker` host is `bridge` (the default) or `host`. With `host`, the
  container runs with `--network host`, so it reaches a broker on the loopback of that machine.
  A `lw dev` run in `local` mode, or in `rent` mode on a machine with a GPU, gives its local host
  `network = "host"`. Another value fails
  the driver config.
- `registry` is `{ server, username, password, name }`. RunPod keeps the login as a registry login
  (`/v2/registries`), found by `name` and named in `registry` of the pod. vast gets it in
  `image_login` of each create. It never goes in the host env.
- A pull credential per machine: give `vast` or `runpod` a `PullCredentials` source
  (`VastGpuProvider(cfg, credentials=source)`, `RunpodGpuProvider(cfg, credentials=source)`, or
  `GpuFleetManager(..., credentials=source)` for both). The source has `server`, `issue(label)`
  and `revoke(label)`, for example short-lived GitHub App tokens with `packages: read`. Each
  create for an image under `server` gets its own credential, so a stranger's machine never holds
  the long-lived registry secret. vast gets it in `image_login`. RunPod gets a registry login
  named by the pod label (`POST /v2/registries`), and the pod names that login in `registry`. A create that surely failed revokes it at once; an uncertain create
  keeps it. The fleet calls `revoke_credential(label)` after it destroys a machine (a release or a
  reap). RunPod then deletes each registry login of the label. The source keeps what it issued, so
  a revoke after a restart works.
- Errors are `LaunchwrightError` with the codes `gpu.provider.key_invalid`, `unreachable`,
  `refused`, `capacity`, `no_credit`, `no_offer`, `bad_reply`, `unsupported` and `currency`.
  `no_credit` means that the supplier account cannot pay (vast `insufficient_credit`). It ends
  the rent at once, and the fleet asks no other supplier. The context has
  `uncertain` (the request may have taken effect) and a short excerpt with tokens redacted.

## The host join

Kind `HostJoin` (config path `gpu.fleet.join`, manager kind `gpu.fleet.join`, spec version `2`).
A host join gives a rented host a way into a private network, where the broker has no public
address. A driver never logs a key and never puts one in an error, and the repr of `JoinKey`
leaves the key out.

| Method | Does |
|---|---|
| `key(label)` | Gives a `JoinKey(key, server, id)` for one host, or `None` when a host joins nothing. Each call gives a key that no other call gave. `id` is the id of the key at the network, or `None`. |
| `discard(key)` | Deletes a key that no host used. A key that the network no longer holds, or a key with no `id`, is no error. |
| `remove(label)` | Removes the node of the host `label` from the network. The node name is `node_name(label)`: `lw-host-` and the last 12 hex digits of the host id. A host with no node is no error. |

| Driver | What it does | Config keys |
|---|---|---|
| `none` | Gives `None`, and `discard` and `remove` do nothing. The host env gets no join key. The default. | none |
| `tailscale` | Asks the tailnet API for one auth key per host, and deletes keys and devices through it. | `apiUrl`, `credentialFile` (required), `loginServer` (required), `tags` (required, 1 or more), `keyTtlSeconds`, `timeoutSeconds` |
| `fake` | Gives `<keyPrefix><n>` with the id `fake-key-id-<n>` from a counter. It records each label of `key` in `labels`, each key id of `discard` in `discarded` and each label of `remove` in `removed`. | `loginServer`, `keyPrefix`, `fail` (each `key` call raises `gpu.join.failed`), `failRemove` (each `remove` and `discard` call raises it) |

The join is `none` outside a dev run. Production runs with a public broker address, and no step
of this section runs there. A `lw dev` run in fleet mode `rent` selects `tailscale` when the
broker opens on a dev tailnet instance. It writes `credentialFile`, `loginServer`, `tags` and
`keyTtlSeconds` from the machine file of the developer (see the `dev` and `tunnel` READMEs). Only
the control process gets these keys. The broker gets no join config and no API credential.

The `tailscale` driver:

- The key request is `POST <apiUrl>/api/v2/tailnet/-/keys` with the body
  `{ capabilities: { devices: { create: { reusable: false, ephemeral: true, preauthorized: true, tags } } }, expirySeconds }`.
  So a key is single-use, its node is ephemeral and already authorized, and it carries the host
  tags. The tailnet `-` is the tailnet of the credential. A key lives `keyTtlSeconds` (900, about
  the boot time of a host).
- `discard` is `DELETE <apiUrl>/api/v2/tailnet/-/keys/<id>`, with the `id` of the key create
  reply.
- `remove` reads `GET <apiUrl>/api/v2/tailnet/-/devices` and deletes each device whose `hostname`
  is the node name of the host, with `DELETE <apiUrl>/api/v2/device/<nodeId>`.
- A 404 on a delete means that the key or the device is already gone. Each tailnet API request
  has the time limit `timeoutSeconds` (30).
- The credential file holds one line. An OAuth client secret (prefix `tskey-client-`) buys an
  access token at `POST <apiUrl>/api/v2/oauth/token` on each call. The client needs the scopes
  `auth_keys` and `devices:core`, and the host tags. Any other line is an API access token and
  goes as the bearer token.
- The driver reads the file at each call, so a new secret needs no restart. It refuses a file
  with a group or other mode bit, and the message names `chmod 600`. Windows has no such mode.
- The constructor is `TailscaleHostJoin(cfg, platform=, transport=)`, with keyword arguments
  after `cfg`. `GpuModuleProvider` builds the driver with `sys.platform`. A test gives a
  transport with recorded HTTP.

Before each `create`, the fleet calls `key(label)` of its join (`Fleet(..., join=...)`). A failed
call raises `gpu.join.failed` before the host row and before `create`, so no host starts. The
error context holds `driver`, and `status` and `what` for an API answer. It holds no key and no
credential.

The fleet ends the life of each key and each node:

- A `create` that fails without `uncertain` in its error context made no machine. The fleet calls
  `discard(key)` before it tries the next offer. A rent that walks 10 offers so leaves no live
  key. An `uncertain` create keeps its key, because a machine may run with it. Its host row stays
  live and counts under the limits. The reaper destroys the machine with its label and removes its
  node, or it ends the row at no cost after `fleet.orphanGraceSeconds`.
- After each destroy, by `release`, `reap` or a host released while its create ran, the fleet
  calls `remove(label)`. It runs before the pull credential goes back.
- The machine is already gone at that point, so a failed `remove` does not stop the release. It
  logs an error with the `label`, and the operator deletes the node in the tailnet admin console.
  A failed `discard` logs a warning, and the key expires after `keyTtlSeconds`.

A rented host is the machine of a stranger, who can keep `tailscaled` running after the destroy.
The tailnet ACL is the second line of defence. Give the host tags a reach to the broker address
and port only, and to nothing else of the tailnet. For example, with the host tag
`tag:example-host` and the broker on `tag:example-broker` port 8787:

```json
{
  "grants": [
    { "src": ["tag:example-host"], "dst": ["tag:example-broker"], "ip": ["tcp:8787"] }
  ]
}
```

A tailnet with the default allow-all policy lets a former host reach every service of the
tailnet. Replace that policy before the first rent.

## The env policy

Before each `create`, the fleet builds the host env: the pool `env`, plus `LW_BROKER_URL`,
`LW_BROKER_TOKEN` and `LW_HOST_ID`. With a host join that gives a key, it adds `LW_JOIN_KEY` and
`LW_JOIN_SERVER`. A pool `env` cannot set these two keys itself: the fleet drops them from it.
For an `untrusted` provider, `apply_env_policy` removes every key except those five
(`UNTRUSTED_ALLOWLIST`). A kept value with a connection string, or a broker URL that is not
https, raises `gpu.fleet.env_refused`. So a vast host never gets a database URL or a store key.
With join driver `none`, the host env has the three broker keys only.

## The broker

`create_broker_app(container)` gives a FastAPI app. Every `/v1` route takes
`Authorization: Bearer lwb.<host id>.<secret>`.

| Route | Body | Does |
|---|---|---|
| `POST /v1/hosts/register` | `{ code?, services? }` | Marks the host `running` and stores its code report. Returns the services of the token. |
| `POST /v1/hosts/beat` | `{ busy, code?, vram_total_mb?, vram_free_mb?, services? }` | Records the beat, the code report and the VRAM (MiB, 0 or more) in the host row. Returns `{ drain, code, services }`. `services` holds the live settings by service name. |
| `POST /v1/calls/claim` | `{ services?, limit }` | Claims jobs of the shared job table whose kind is a service of the host. For a service whose last `services` report names a `version`, it claims only the jobs whose `payload.version` reads that version. A typed call also has `digest`, `params`, `inputs` (presigned GETs) and `outputs` (8 presigned PUT slots). |
| `POST /v1/calls/{id}/renew` | `{}` | Moves the lease end. |
| `POST /v1/calls/{id}/done` | `{ service, seconds, outputs? }` | Checks each output (`{ key, sha256, size }`) in the store, completes the job and writes a `call` cost row. A missing or differing output answers 422 `gpu.call.output_invalid`, and the job stays running. |
| `POST /v1/calls/{id}/fail` | `{ error, retry }` | Fails the job; with `retry`, it runs again after `broker.retrySeconds`. |
| `POST /v1/weights/url` | `{ sha256 }` | A presigned GET for `<prefix>/sha256/<hex>` through `storage`: `{ url, expires_in, sha256, expires_at, signature }`. |
| `POST /v1/weights/upload` | `{ sha256, size, upload_id? }` | Upload URLs for a blob that the host fetched from its source: one PUT signed to the sha256, or the part URLs of a multipart upload above 5 GiB. 409 `gpu.broker.weight_stored` when the store holds it. 413 `gpu.broker.weight_too_large` when `size` is above `broker.weights.uploadMaxBytes`, before any store call. |
| `POST /v1/weights/commit` | `{ sha256, size, upload_id? }` | Completes the upload, checks size and sha256, and stores the blob at `<prefix>/sha256/<hex>`: `{ sha256, stored }`. 422 `gpu.broker.weight_upload` when it differs. |
| `POST /v1/weights/abort` | `{ sha256, upload_id }` | Drops a multipart upload that the host cannot finish, with its parts and its staged object. |
| `GET /v1/overlay?code=<C>&target=<T>` | none | A presigned GET of the overlay `<C>` that `lw-gpu update <T>` published on the base of the host, with the fields of its `target.json` pointer: `{ url, expires_in, expires_at, target, base, code, key, sha256, size, bytecode, cache_tag }`. The URL lives `broker.weights.expiresSeconds`. 409 `gpu.overlay.code` when `<C>` is not the code of the pool variant of the host, or the host reports no base of that variant. 404 `gpu.overlay.missing` when the pointer names another code. |

`services` is a list of `ServiceBeat` (at most 64): `name`, `state` (`starting`, `ready`,
`waiting` or `failed`), `ready`, `live`, `restarts` and an optional `version`. `service_fields`
gives the host row field `service_states` of a report, and a body without `services` keeps the
stored value. The bodies refuse unknown fields, so deploy the broker before the agents of a release
that sends `services`.

`code` is `running_code()` of `gpu-image`: `{ target, base, code, release }`, with `dev` for a field
the host cannot name. A bad value answers 422. The broker writes `base`, `code` and `release` into
the host row, so every broker replica, the placement runner and `lw-fleet status` read them. A
beat with no report keeps the stored values. The `code` of the beat reply is the code of the pool
variant of `host.trust` (`Pool.variant`) when the host runs another code on the base of that
variant. It is null when the host drains.

`GET /v1/overlay` serves `lw-gpu update --host` on a host with no store key (see the
`gpu-image` README). The broker reads the pointer and the tarball through `broker.overlay.driver`
and `broker.overlay.prefix`, which must match `gpu-image.overlay`.

The lease owner is the host id, so a host ends only its own calls (409 for others). Every token
refusal answers 401 with the same body. The store keeps only the sha256 of the secret, and
`verify` compares it with `safe_equal`. A released host has no valid token. A token of a host of
another environment gets 401 too.

With `broker.weights.signingKey` (the base64 32-byte Ed25519 seed, a secret), the broker signs
each weight URL. The signed message is the UTF-8 text
`lw-weights-url-v1\n<sha256>\n<expires_at>\n<url>`, with `expires_at` in Unix seconds. The
signature is standard base64. `WeightUrlSigner(seed).public_key` gives the base64 public key for
config `weights.broker.publicKeys` of the hosts. `lw-weights fetch --broker` refuses an unsigned
reply. A test vector in `py/tests/unit/broker/services/test_broker.py` pins the format, and `launchwright-weights`
checks the same vector.

### Typed calls

A caller submits a `CallRequest(service, version, inputs, params)` with
`GpuCalls(queue, broker.objects).submit(request)`. Each input is an `ObjectRef` with `key`, `sha256`
and `size`. The digest is the sha256 of the service, the version, the input sha256 values in order
and the canonical params. A new `version` gives a new digest, so a model change reuses nothing.

| Step | What happens |
|---|---|
| Submit | When `calls/<service>/digest/<digest>.json` names outputs that all still match, `submit` gives them back with `reused` true and enqueues nothing. A manifest with no output, or with a missing or changed one, is deleted. Otherwise it checks that each input exists with its size and enqueues the call with the digest as the dedupe key. |
| Claim | The broker writes `calls/records/<call id>.json` with the digest and the job kind, and gives the input GETs and the PUTs of `calls/<service>/<call id>/out/0` to `out/7`. The URLs live one hour, or one lease when that is longer. A payload with a `digest` that does not parse ends the job dead with `gpu.call.input_invalid`. |
| Done | The broker checks the lease first. It finds the record by the call id, and refuses a `service` other than the job kind of the record. A typed call needs one output at least. Then the broker checks the size and the sha256 of each output (`object_sha256`: the store checksum, else a hash of the stream). Only then does the job succeed, with the result `{ digest, outputs }`, and the broker writes the reuse manifest. Each refusal answers 422 `gpu.call.output_invalid` and the job stays `running`. |

A job without `digest` in its payload stays untyped: its claim and done work as before, and done
refuses outputs. `GpuModuleProvider` binds `GpuCalls` on the queue and the call objects of the
`Broker`, so a caller asks the container for it. `launchwright.gpu` exports `GpuCalls`,
`CallRequest`, `ObjectRef`, `Submitted`, `submit_call` and `submit_call_sync`.

`GpuCalls.submit` enqueues on the connection of the queue driver. To add a call in the
transaction that writes the caller's row, use `submit_call_sync(session, request, objects=...)`
or `await submit_call(session, request, objects=...)`. They take a `Session`, a `Connection`, an
`AsyncSession` or an `AsyncConnection`, and `tenant_id`, `max_attempts` (5), `table`
(`queue_jobs`) and `wake`. They run the steps of `submit` through `prepare_call(objects, request)`
and add the job with `enqueue_sync` or `enqueue` of `launchwright.queue`. A live job of the same
digest and tenant returns its id. Two tenants never share a job. A reused result adds no job. The
store reads run before the insert and hold no database lock. With `notify`, the end of the call resumes that wait event in the
transaction of the end. A reused result resumes it at once in the caller's transaction, and a
live job of the same digest keeps its first `notify`. `GpuCalls.submit(request, notify=...)`
takes it too. `objects` is `GpuCalls.objects` of the container, or
`CallObjects(driver, CallKeys())`.

A host that reports a `version` for a service in its `services` report claims only the calls of
that version. The broker passes `version_routes(kinds, host.service_states)` as `routes` to the
queue claim. A call of another version stays queued, and placement still counts it as load. An
untyped job has no `version`, so such a host never claims one of that kind. A host with no report,
or with no version for a service, claims every job of it.

A call can belong to a group: `GpuCalls.submit(request, group="livestream")`. The job then carries the
affinity `gpu.group:livestream`. Only a machine of that group claims it, and that group pays. A call
with no group goes to any pool that serves it and is not `own-jobs-only`. A group with no pool for the
service raises `gpu.group.no_pool`. A group with `queued = "fail"` at a limit raises
`gpu.limit.reached`, unless a live machine of the group serves the call or the state is stale. A
reused result is never refused. A live job of the same digest keeps its first group.

`submit_call` and `submit_call_sync` take `group` and `groups`. `groups` holds the plan and the fleet
state: `await calls.groups()` in async code, or `call_groups_sync(session, plan,
environment="prod")` on the connection of the transaction. `group` without `groups` raises
`gpu.call.groups`. `lora` takes `affinity=group_affinity("video")` in `submit_train_call`.

On the host, a replica runs a typed call with `HttpBrokerClient`:

```python
[call] = await client.claim(replica_services())  # the services of this replica
paths = await client.fetch_inputs(call, work_dir / "in")  # 0, 1, ... in input order
result = run_model(paths, call.params)  # the service code writes its result files
outputs = await client.put_outputs(call, [result])  # file n goes to slot n
await client.done(call.id, call.service, seconds, outputs=outputs)
```

| Method | Does |
|---|---|
| `fetch_input(input, path)`, `fetch_inputs(call, folder)` | Streams each presigned GET to a file and checks its size and sha256. A differing input raises `gpu.call.input_invalid` and deletes the file. |
| `put_output(slot, path)`, `put_outputs(call, paths)` | Hashes each file and streams it to the PUT of its slot with `Content-Length`. Gives the `ObjectRef` (`key`, `sha256`, `size`) of each. No file, or more files than slots, raises `gpu.call.output_invalid` before any PUT. |
| `done(call_id, service, seconds, outputs=)` | Sends the references. The broker refuses a typed call without them (`gpu.broker.refused`, status 422). |
| `get_object(url)`, `put_object(url, path)` | One presigned GET to bytes, and one PUT of a file. They fit the `get` and `put` of `run_typed_train_call` of `lora`. |

The presigned URLs go through a second HTTP client with no `Authorization` header, so the broker
token never reaches the store. Its `storage_transport` option takes an httpx transport for tests,
and `transfer_timeout` (600 seconds by default) bounds the wait for a byte. A failed GET or PUT
raises `gpu.call.transfer` with the method, the key and the HTTP status. No error holds a URL.

### Weight write-back

A host with no storage key that fetched a blob from its source puts it back through the broker.
It uploads to `<prefix>/staging/<host id>/<sha256>`, so each host has its own staging key. Two
hosts that commit one blob write the same bytes to the content key.

- A blob of one PUT: the commit checks the size and the sha256 of the staged object, then copies
  it to the content key with `driver.copy`.
- A multipart blob: S3 and R2 refuse a `CopyObject` above 5 GB. The commit completes the upload,
  then streams the staged object once into a new multipart upload at the content key and hashes
  it on the way (`copy_verified`). That upload completes only when the size and the sha256 match.
- The broker keeps a mark of each open multipart upload at
  `<prefix>/uploads/<host id>/<sha256>.json` in the store. With `upload_id`, `upload` gives fresh
  part URLs of the upload that the mark names, and refuses another id with 422.
- A failed commit, `POST /v1/weights/abort` and a new grant of the same blob abort the upload.
  Each grant also aborts every upload whose mark is older than `stale_seconds` (one day), so the
  parts of a host that died leave the bucket. A bucket lifecycle rule
  `AbortIncompleteMultipartUpload` is a second guard for a store with no more grants.

`Broker.upload_limits` (`UploadLimits`) sets the multipart size (5 GiB), the smallest part
(64 MiB) and `stale_seconds`. `lw-weights fetch --broker` with `--urls` or `--from-source` sends a
blob back when the store did not hold it.

## Placement and the budget

`reconcile(plan, loads, hosts, now, budget)` is a pure function. A pool needs
`ceil(calls / batch)` hosts, bounded by `warm`, `min` and `max`. A rent waits until the oldest
queued call waited `rentAfterSeconds`. A running host with no call and no work for
`idleSeconds` is released when the pool needs fewer hosts. A pool with more live hosts than
`max` releases the surplus that carries no call at once, with reason `max`: starting hosts
first, and no `idleSeconds` wait. A host with a call stays until it has none.

The `loads` come from the `LoadSource` of the container. `GpuModuleProvider` binds a
`PostgresLoads` on the job table of the default queue driver when it is `postgres` (its `url`
and `table`) or `rabbitmq` (its `dbUrl` and `table`). `queue_settings` fills both from `db.url`
and `db.tables.queue.jobs`. Any other driver gives `StaticLoads()` and logs `gpu.loads.static`
once with the driver name, so placement rents nothing. `PostgresLoads` connects through
`libpq_url`, so a SQLAlchemy URL such as `postgresql+psycopg://` works.

A pool may name the `gpu-image` halves `base` and `code` (12 hex each):

| Host report | Result |
|---|---|
| Another `base` than the pool | `reconcile` gives `Drain` (the runner sets `drain`, the next beat answers `drain`). The host no longer counts, and its replacement rents at once with reason `replace`. A drained host with `busy` 0 gets `Release` with reason `base`. |
| The pool `base` and another `code` | The beat reply names the pool `code`. The agent starts `updateCommand` once for it. |
| No report yet, or a pool with no `base` | Nothing changes. |

`Pool.untrusted` (`PoolVariant`: `image`, `base`, `code`, each optional) gives an untrusted
provider its own image and halves. `Pool.variant(trust)` gives the pool with them, and a missing
field keeps the value of the pool. `reconcile` compares the base of a host with the variant of
`host.trust`, and `Fleet.rent` picks the image by the env policy of each supplier.

`plan_with_images(plan, images, targets=None)` of `launchwright.gpu.placement` returns a copy of
`plan` whose pools name the repository and the halves of their `gpu-image` target. `images` is the
`GpuImages` of the project, and `targets` maps a pool name to a target name. A pool outside
`targets` takes the target of its own name, and a pool with no such target stays as it is.

| Target | Fields that the pool gets |
|---|---|
| No `variants` | `image` is the repository of the target, `base` is `B`, `code` is `C`. |
| `variants` | `image` is the `trusted` repository, `untrusted` is `{ image = <untrusted repository> }`, and `base` and `code` are set once, because both variants share them. |

The function replaces `image`, `base`, `code` and, for a target with variants, the whole
`untrusted` table of the pool. A target with one variant sets only the field of that variant. The
halves are those of the code tree at the call, so call it on the tree that `lw-gpu build` tagged.
With `images.resolve`, `pool_image` then rents `img-<B>-<C>`, else `base-<B>`, by digest.

```python
from launchwright.gpu.placement import load_plan, plan_with_images

plan = plan_with_images(load_plan("fleet.toml"), gpu_images, targets={"chat": "gpu-pool"})
```

`Shape.order` sets the rent order. `listed` (default) takes the suppliers in order and asks the
next one only when the one before gave no host. `price` asks every supplier, then tries the offers
cheapest first (`rank_offers`): an offer in another currency comes last, a tie keeps the supplier
order, and a supplier whose `offers` call fails is skipped with its code in `tried`.
`Pool.suppliers` replaces the suppliers of the shape for one pool. `Fleet.reap` lists the machines
of every shape and pool supplier (`Fleet.supplier_names`).

### Pass values

`PassSourceBinding(source)` gives the runner a `PassSource`, whose `values()` returns
`PassValues(plan, daily, broker_url, demand)`. `GpuModuleProvider` binds `PassSourceBinding()` with no
source. A project provider after it binds its own, as with `CopyHostsBinding`.
`PlacementRunner.run_once` reads the source first, and a value that is not None replaces
`Fleet.plan`, the caps of `Budget` or `fleet.brokerUrl` until the next read. A source error before
the first good read fails the pass. After a good read, the last values hold and the limits still
stop machines, but the pass rents, releases and drains nothing for the plan. With `store = "sql"`,
a runner with a source needs an environment name, also when the plan file has no pools. An error that is not a `LaunchwrightError` becomes
`gpu.placement.pass_source`.

The container `Broker` reads the same source for the target code of a beat and of
`GET /v1/overlay`, at most once per `placement.intervalSeconds` (`Broker.current_plan`). A plan
that is not None replaces `Broker.plan`. A source error logs `broker pass source failed` with its
code, and the last plan stays until the next interval. Each broker replica keeps only this copy,
which it reads again from the source.

`PassValues` also takes `demand`, a `PoolDemand(want, cap, idle_seconds, in_use)` per pool name.
`want` is a machine count that the project needs now, `cap` lowers the count, `idle_seconds` replaces
the idle time, and `in_use` names the hosts that work outside the queue. The demand holds for one
pass. The order is settings first, then demand, then limits, so demand never passes a limit. A live
setting wins over `plan` and `daily` of the source.

### The grace after a gap

`FleetControl` holds a `ResumeGrace` (`services/grace.py`). With `placement.resumeGraceSeconds`
above 0, a gap opens a grace until `now + resumeGraceSeconds`: two passes more than
`placement.gapSeconds` apart (default `max(120, 4 x intervalSeconds)`), a wall clock that moved
that much more than the monotonic clock, or, at the first pass, a newest live beat older than
`gapSeconds`. `FleetControl.hold_until(at)` opens one by hand. Inside it,
`run_once(hold=True)` drops every `Release` and `Drain`, and the pass runs no reaper. The limit
stops and the rents still run. `ControlPass.grace_until` names the end, and the loop logs
`gpu.control.grace` once per grace. The `lw dev` planner writes `resumeGraceSeconds` from
`dev.fleet.resumeGraceSeconds` (900) unless the project sets it.

At the daily cap of the environment, a pass gives one `StopAll` and no `Rent`. `StopAll` releases
each idle host of its own environment, and gives each busy one the grace of its group (see Limits).
`Fleet.rent` also raises `gpu.budget.over`, so no path rents at the cap. The spend is the cost of each host span inside the UTC day, so the
stop lifts at 00:00 UTC.

Gaps in the price never hide spend. A host of a provider in `budget.owned` costs nothing. Any
other host with a price of 0 is unpriced: it bills at the highest price of the day's priced hosts
in its currency, and with no such price one unpriced host puts its currency over the cap. A host
that never registered (silent) bills from its rent time. `BudgetState` counts `guessed`, `blind`
and `silent` hosts, and its `line()` names them.

### The owner lease

Two control replicas that both run placement would rent twice for one queue. With
`store = "sql"`, `GpuModuleProvider` gives the runner a `LeaderPlacementLease`: the leader lock of
the `queue` module (a Postgres advisory lock on one connection) named
`gpu.placement.<fleet.environment>`, or `gpu.placement.default`. `run_once` takes the lease
first. A runner without the lease plans nothing, applies nothing, gives `[]` and logs
`gpu.placement.owner_elsewhere` once. A crashed holder loses its connection and so the lease.
`PlacementRunner.close()` gives the lease back, so another replica takes over at its next pass.
The container close calls it for the runner of `GpuModuleProvider`. Without the lease,
`lw fleet up` prints `another placement runner holds the lease: this pass did nothing` and exits 0.
`MemoryLeases` serves the tests of one process. With `store = "memory"` there is no lease.

One job table belongs to one environment. The control process holds a second advisory lock on its
job table for its whole life. A control process of another environment on that table rents nothing
in a pass and reports `gpu.jobs.owned` with the `owner`. A second replica of the same environment
waits, and takes over when the first one ends. `lw fleet rent` stays allowed.

### Rent suppression

A failed rent is a host that ended before it registered: a create that the provider refused for
another reason than capacity, a machine that the provider reported dead, or a host that
`reap_silent` ended. A capacity refusal and a release on purpose do not count, and a host that
registered ends the run. When the newest `placement.rentFailures` (3) hosts of a pool in the last
`placement.rentFailureWindowSeconds` (3600) are failed rents, the pool rents nothing until
`placement.rentSuppressSeconds` (900) after the newest one. Each `Rent` of the pool then gives an
`Applied` with `gpu.placement.rent_suppressed` and the context `pool`, `failures` and `until`. The
runner logs that step once per suppression. The
next rent after the wait is one try: one more failure holds the pool again. The rule reads the host
rows, so every replica and every restart gives the same answer. `lw fleet rent` is not held.

### Machine quarantine

An offer names its physical machine and its owner in `Offer.machine` and `Offer.owner`. `vast`
fills both from `machine_id` and `host_id`; the other real drivers name no machine. `Fleet._create`
stores them in the host row as `provider_machine` and `provider_owner`.

`Fleet.release` and `Fleet._settle` write one strike row (`StrikeRecord`, table
`gpu_machine_strikes`) for a host with a machine name and no `ready_at` that ended as
`watchdog: no broker beat` (`no beat`), `provider dead` (`provider dead`) or `watchdog: slow start`
(`slow start`). Any other release reason gives none. The key of the row is the host id, so a second
write changes nothing. A write that fails raises `gpu.fleet.strike_failed` after the release.

`quarantined(strikes, now, rules)` is a pure function over the open strikes of the last
`placement.quarantine.windowSeconds`. One strike of a machine gives `steps[0]` (24 hours), two give
`steps[1]` (7 days), three or more give `steps[2]` (30 days), each from the newest strike. An
`operator` strike gives the last step from its own time when that end is later. `Fleet._offers`
drops each offer on a machine in quarantine, adds `<supplier>:<offer id> quarantined` to `tried`
and logs `rent skipped offers on machines in quarantine`. It never rents such a machine as a last
resort: the rent ends with `gpu.fleet.no_capacity`. Empty `steps` turn the skip off, and strikes
are still written.

`lw-fleet quarantine [--json]` lists the machines in quarantine. `quarantine add PROVIDER MACHINE
[--note TEXT]` writes one `operator` strike, and `quarantine clear PROVIDER MACHINE` clears every
open strike of the machine and prints the count. Both refuse a provider that is no supplier of the
plan, with `gpu.quarantine.provider`.

### The ready deadline

`Broker.beat` sets `ready_at` of the host row once, at the first beat whose `services` report has
every service in the state `ready`. `reap_slow` releases each live host with no `ready_at` whose
age from `created_at` is `watchdog.readyDeadlineSeconds` (2400) or more, with the reason
`watchdog: slow start`. The pool key `readyDeadlineSeconds` replaces the setting for one pool, and
0 turns the rule off. A registered host with no `services` report is left to `reap_silent`.
`rent_failed` counts a slow start as a failed rent of its pool.

### Image digest resolve

With `images.resolve`, a pool that names a `gpu-image` `base` and an image without a digest rents
by digest. The fleet asks the registry for `img-<base>-<code>` (with a pool `code`), else
`base-<base>`, through `resolve_image` of `gpu-image`, and sends `<repository>@<digest>` in the
create. A host on `base-<base>` takes the code of the pool as an overlay at its first beat. With
neither tag the rent fails with `gpu.fleet.image_unresolved`. An image with a digest and a pool
without a `base` are not looked up. `images.username` and `images.password` are the pull login of
the control side.

### Model-copy placement

`plan_copies(hosts, asks, now, rules)` is a pure function for hosts that hold copies of several
model services in their VRAM. A `HostRoom` gives the VRAM reading of one running host and its
`Copy` rows (`service`, `vram_mb`, `busy`, `last_used_at`). A `ServiceAsk` gives the VRAM of one
copy, the queued and running calls, `per_copy`, `max_copies`, `warm`, `priority` and
`load_seconds`. The result is a `CopyPlan` of `Load`, `Unload` and `Need` rows:

1. An idle copy (no running call for `idle_unload_seconds`) of a service with no queued call
   and more copies than `warm` unloads.
2. Each service with queued calls wants `ceil((queued + running) / per_copy)` copies, at most
   `max_copies`. A missing copy loads on the host with the tightest fit, and `floor_mb` of each
   host stays free.
3. With no free room, the planner evicts idle copies of services with no queued call and a lower
   or equal priority: copies idle past `idle_unload_seconds` first, then copies that load in under
   `cheap_load_seconds`, then the rest. It never evicts a copy that serves a call, and one host
   takes one eviction per pass.
4. A copy with no room even after eviction is a `Need`. `copy_rents(plan, needs)` turns the needs
   into `Rent` actions per pool, by the VRAM of one host of the pool shape. So a host rents only
   when no running host has room.

The placement runner runs it in each pass. A plan table `[models."<service>"]` turns a service
into model copies: `vram-mb` (required), `per-copy`, `max-copies`, `warm`, `priority` and
`load-seconds` (`ModelSpec`). A model must be a service of a pool. Each group with calls gets its own
copies on its own machines, `max-copies` at most per group. The `cap` of a `PoolDemand` also bounds
the rents for copies. Give the runner a `CopyHosts`
(`PlacementRunner(..., copies=, copy_rules=)`): `rooms(hosts)` reads the VRAM and the copies of
the running hosts, and `load(host_id, service)` and `unload(host_id, service)` run on a host.
Without `copies`, or with no `models`, the runner works as before. With both, one pass:

1. `reconcile` runs on the load of the services without a model, so the pool rules of `warm`,
   `min`, `max` and `idleSeconds` stay. At the budget cap the pass ends with `StopAll`.
2. `plan_copies` runs on the running hosts that the pass does not release. Its unloads apply
   first, then its loads.
3. A copy with no room rents a host only after its oldest queued call waited
   `rentAfterSeconds` of its pool. The VRAM of a rented host that does not run yet counts as
   room, and the pool `max` caps the rents.

`GpuModuleProvider` builds the runner with the `CopyHosts` of the `CopyHostsBinding` binding and
the `CopyRules` of config `gpu.placement`. Its own binding is `CopyHostsBinding(hosts=None)`, so
the runner places no copies, and a plan with `models` logs a warning. The framework has no
host-side `CopyHosts` yet. A project supplies one that talks to its hosts, from a provider after
`GpuModuleProvider` in the provider list:

```python
class ProjectProvider(dishka.Provider):
    scope = Scope.APP

    @provide
    def copy_hosts(self, plan: FleetPlan) -> CopyHostsBinding:
        return CopyHostsBinding(MyCopyHosts(plan))
```

`FakeCopyHosts(plan, clock)` of `launchwright.gpu.testing` keeps the copies in memory.

### Ownership and the destroy cap

With `fleet.environment` set (for example `prod`, or `dev-<machine>` for a `lw dev` run), a host
label is `<labelPrefix><environment>-<pool>-<id>`, and the fleet lists, reaps and destroys only
labels under that prefix. `reap` takes a label only when the rest after the prefix is a pool of
the plan and the last 12 hex digits of a host id (`Fleet.owns`). So environment `dev` never reaps
a machine of environment `dev-laptop`. A host row also names its `environment`. The planner, the
watchdog, the budget, `Fleet.down` and `Fleet.status` take only the rows of their own environment, so two environments can share one database and one supplier account. Before
`release` destroys a machine, it reads the machine label again: a machine with another label is never destroyed, the
host goes to `dead`, and the call raises `gpu.fleet.label_mismatch`.

`Fleet.reap()` destroys own machines that the provider reports dead, and orphans: own machines
with no live host. An orphan goes only after `fleet.orphanGraceSeconds` (default 900) from its
first sighting, so a create in flight is safe. The reaper lists every configured provider and every
supplier of the plan file, also one that a live setting removed. One placement pass (`PlacementRunner.run_once`) or
one `reap` destroys at most `fleet.maxDestroys` machines (default 20); the next destroy raises
`gpu.fleet.destroy_cap` and waits for the next pass.

With no `fleet.environment`, the environment of the run gives the name, for example `production`.
With `store = "sql"` and a plan with pools, a process with neither name fails boot with
`gpu.environment.missing`.

A row of an older version has no environment. The first pass of the control process claims each such
row by its label. A label with no environment goes to the process that owns the job table.
`lw fleet status` prints the count of the rows that are left.

`lw fleet rent` marks its host with the purpose `manual`. The planner never releases such a host for
demand, idle time or `max`. The limits count it and stop it.

Without any environment name (`store = "memory"`) the labels have no environment part. The bare `labelPrefix` then also
matches the machines of every other environment on the supplier account. So `reap` destroys
only a machine whose label is in the host records of this fleet (`tables.hosts`), dead or
orphan. It never destroys a machine that this fleet did not create.

## Groups, card types and limits

A group is a part of the project that pays for its own machines, for example `chat` or `video`. A
pool belongs to one group, by default to the built-in group `default`. The plan holds these tables
beside `shapes`, `pools` and `models`:

| Table | Holds |
|---|---|
| `[defaults]` | The values that each group inherits. It takes no `cards`. |
| `[cards.<name>]` | One card type: `vram-gb`, `max-price-minor` for one GPU hour, and `names`, its names per supplier. Optional limits. |
| `[card-sets]` | A short name for several card types. |
| `[groups.<name>]` | `cards` (required), the values of the defaults, the limits, `share-daily` and `share-gpus`. |
| `[suppliers.<driver name>]` | The limits of one supplier. |

```toml
[defaults]
suppliers = ["runpod", "vast"]
idle-seconds = 300
image = "ghcr.io/acme/gpu@sha256:..."
command = "serve --pool {pool}"   # {pool} becomes the name of the pool

[cards.rtx-4090]
vram-gb = 24
max-price-minor = 60
names = { runpod = ["NVIDIA GeForce RTX 4090"], vast = ["RTX 4090"] }

[groups.chat]
cards = ["rtx-4090"]
daily = { USD = 4000 }
max-gpus = 4
share-daily = { USD = 3000 }

[pools.chat]
group = "chat"
services = ["text.chat"]
max = 2
```

- A pool needs no `shape`. The resolver makes one from the cards, the group and the defaults. With
  a `shape`, the values of the shape stand between the group and the pool.
- `cards` of a group is an allow list. `cards` of a pool can only narrow it. A group with no card
  fails with `gpu.group.no_cards`.
- A card matches an offer by its name at the supplier and by its VRAM, 10 % apart at most. A machine
  that matches no card counts as the card `other`. Two cards that one offer can match fail the plan.
- `gpus` of a pool is the GPU count of one machine. `max-price-minor` of a card, a pool, a group and
  the defaults is for one GPU hour. `max-price-minor` of a shape is for the whole machine.
- `own-jobs-only` makes a pool take only the jobs of its own group.
- The price cap of a pool never goes above the caps of its cards.
- To write a plan back to TOML or JSON, use `plan.model_dump(exclude_unset=True)`. A full dump sets
  every value, so nothing inherits.

### How a value resolves

The levels, from general to specific, are built in, defaults, group, shape and pool. The nearest
level that sets a value wins. At one level, a live value wins over the file. `grace-seconds` and
`queued` also have an environment level (`gpu.limit`) between built in and defaults. An empty
`suppliers` list counts as not set. An empty `geolocation` list means any country.

`resolve(plan, file, live)` is a pure function. Its `Resolved` holds the effective plan, the
`LimitSet`, each value with its level and its source, the notes and the unused live keys.

### Limits

A limit has a `mode`, a `daily` amount per currency and `max-gpus`. It applies at four levels: the
environment, a group, a card type and a supplier. A machine counts at each of its levels, so every
one of them must have room.

| Field | Values | Effect |
|---|---|---|
| `mode` | `run`, `hold`, `stop` | `hold` rents nothing new. `stop` also ends the machines. The strictest mode of all levels wins. A pool takes a mode too. |
| `daily` | minor units per currency, or `"none"` | The most spend since 00:00 UTC. |
| `max-gpus` | a count, or `"none"` | The most GPUs at one time. |

- No value means no limit. `"none"` removes a limit that a group inherits from the defaults. A limit
  in the defaults applies to each group on its own. Each group has the whole amount.
- A rent needs room for its first hour. With 30 minor units left, no machine of 40 an hour starts.
  A rent also counts the rest of the first hour of each live machine. A stop counts the real spend only.
- At a used-up `daily` or at `stop`, an idle machine goes in that pass. A busy one gets `stop_at`,
  the time when the stop began. It takes no new call, and ends with its last call or at the end of
  `grace-seconds` (600). The host gets no `drain`. Each pass uses the `grace-seconds` in force, so a
  changed value reaches a machine that already stops, and 0 destroys at once. When the limit goes
  away before the grace ends, the machine serves again.
- A reached `max-gpus` ends no machine. When you lower it below the use, idle machines go first,
  then the newest busy ones with their grace.
- `queued` says what the waiting jobs of a stopped group do. `wait` keeps them. `fail` ends them with
  `gpu.limit.reached` and refuses a new submit, unless a live machine still serves the call. A limit
  of a card type or a supplier stops a group when it leaves the group no machine to rent.
- A machine whose card left the list of its pool or group goes when it has no call. A machine whose
  row names another group than its pool drains, and its replacement rents without the wait.
- An owned machine (`budget.owned`) counts under no limit.
- Limit stops run before the plan of the pass. They run in the grace after a gap too.

### Shares

`share-daily` and `share-gpus` keep a part of the environment limit for one group. Another group
can rent only when the spend of all groups, the first hour of the new machine and the unused shares
of the other groups fit in the environment limit. So a busy group never takes the share of a quiet
one. A share needs an environment limit of the same kind.

The shares together cannot pass the environment limit, and one share cannot pass the limit of its
group. The console refuses a save that makes such an excess, or a larger one, with
`gpu.limit.shares`. An excess of the plan can go down in steps. When the file or a `PassSource`
lowers the environment limit below the shares, the fleet cuts each share in proportion and adds a
note to the state.

### Limit events

`gpu.limit_warning` (`LIMIT_WARNING`) comes at `warnPercent` (80) of a daily limit, and
`gpu.limit_reached` (`LIMIT_REACHED`) when it is used up. The payload of both is
`{environment, level, name, currency, spent, limit, day}`, with the amounts in minor units. The
table `gpu_limit_events` keeps one row per limit, day and kind, so each event comes once also with two
control processes.

### Why a pool rents nothing

The fleet state names one reason per pool, with a text and the time since which it holds:

| Reason | Meaning |
|---|---|
| `hold`, `stop` | A mode at one level of the pool. |
| `limit` | A daily limit or a GPU limit has no room. |
| `share` | The rest of the environment limit is the share of other groups. |
| `no_card` | No allowed card is left for the pool. |
| `no_credit` | The supplier account cannot pay. |
| `no_capacity` | No supplier had an offer that fits. |
| `suppressed` | Too many failed rents in a row (see Rent suppression). |

### Errors of groups and limits

| Code | When |
|---|---|
| `gpu.limit.reached` | A rent or a submit that a limit refuses. The context has `level`, `name` and `limit`. |
| `gpu.budget.over` | A rent when the daily limit of the environment is used up. |
| `gpu.limit.shares` | Shares above the environment limit, above the limit of the group, or with no environment limit. |
| `gpu.environment.unknown` | A save for an environment with no fleet, while a fleet runs in another one. |
| `gpu.group.no_cards` | A group, or a pool in it, with an empty card list. |
| `gpu.group.no_pool` | A submit for a group that has no pool for the service. |
| `gpu.call.groups` | `submit_call` with `group` and without `groups`. |
| `gpu.environment.missing` | Boot: `store = "sql"`, pools in the plan, and no environment name. |
| `gpu.environment.mismatch` | Boot: `config.environment` and `fleet.environment` differ, or a fleet gets the store of another environment. |
| `gpu.jobs.owned` | A pass of an environment whose job table another environment places. The context has `owner`. |
| `gpu.live.config` | Boot: `live` is true with no `config` section or without the extra `launchwright-gpu[config]`. |
| `gpu.live.off` | `lw-fleet hold`, `stop` or `resume` in a fleet that reads no live settings. |
| `gpu.group.unknown`, `gpu.card.unknown`, `gpu.supplier.unknown` | A name that the plan does not hold. |
| `gpu.control.database` | A pass that the database did not answer. |
| `gpu.plan.unresolved` | Code that asks a pool of the file for its shape before the plan is resolved. |

## Live settings

With module `config`, an operator changes the fleet without a deploy. Install the Python extra
`launchwright-gpu[config]` and give the container a `config` section that is not empty. The control
process reads the values at the start of each pass.

| Key | Fields |
|---|---|
| `gpu.limit.<field>` | `mode`, `daily`, `max_gpus`, `grace_seconds`, `queued`, `warn_percent` |
| `gpu.defaults.<field>` | the shared fields, `daily`, `max_gpus`, `grace_seconds`, `queued` |
| `gpu.group.{group}.<field>` | `cards`, the shared fields, `mode`, `daily`, `max_gpus`, `grace_seconds`, `queued`, `share_daily`, `share_gpus` |
| `gpu.pool.{pool}.<field>` | `cards`, the shared fields, `mode`, `min`, `max`, `warm`, `batch` |
| `gpu.card.{card}.<field>` | `mode`, `daily`, `max_gpus`, `max_price_minor` |
| `gpu.supplier.{supplier}.<field>` | `mode`, `daily`, `max_gpus` |
| `gpu.service.{service}.<field>` | `copies` (16 at most), `ready_seconds`, `stall_seconds` |

The shared fields are `suppliers`, `order`, `max_price_minor`, `idle_seconds`, `rent_after_seconds`,
`ready_deadline_seconds`, `geolocation`, `min_reliability`, `min_inet_down_mbps` and `spot`. A service
name takes dashes in place of dots, so `text.chat` is `text-chat`.

- A row has the scope `environment`, or `global` for every environment. The environment row wins.
- The TS registry gets the keys from Python: set `config.pythonKeys` to
  `['launchwright.gpu.services.keys']` and run `lw contract`.
- `gpu.live` turns the live settings on or off. With no value, they are on when a `config` section
  exists and the store is `sql`.
- When the database does not answer, the last values stay in force, and the process logs
  `gpu.live.stale` once. A process that has read nothing yet rents nothing.
- A value that breaks a rule of the plan is left out with a note. A value whose name left the plan
  is listed as unused.
- The TS provider `gpuProvider` binds a write guard on the `gpu.` keys. It checks each save of the
  console and of `DYNAMIC_CONFIG` against the state of the environment. `lw config set` and a Python
  write do not run it, so the resolver checks again.
- The guard refuses a value for an environment with no state with `gpu.environment.unknown`, while a
  fleet runs in another environment. The Settings page writes to `config.environment`, so set it to
  the environment of the fleet. A global value is checked against each environment whose last pass
  is less than 24 hours old.
- A service setting reaches a host in the answer to its next beat. A new `copies` sends SIGTERM to
  every replica of the service, and the new count starts when the last one ended. The two
  time limits apply at once. An agent of an older image keeps the values of its file, and the state
  marks the machine as waiting for a new image.

## The console page

`gpuConsole` of `@launchwrighthq/gpu/console` adds three endpoints, and `GPU_PAGES` of
`@launchwrighthq/gpu/console/react` adds the page `/gpu` under Operations. The app needs
`gpuProvider` for both.

```ts
import { gpuProvider } from '@launchwrighthq/gpu';
import { gpuConsole } from '@launchwrighthq/gpu/console';

consoleRoutes(app, { extensions: [gpuConsole] });
```

| Endpoint | Permission | Does |
|---|---|---|
| `GET /v1/console/gpu/state?environment=` | `gpu.read` | The state of the last pass, and who saved each live value with which reason. |
| `POST /v1/console/gpu/preview` | `gpu.read` | The machines that a change stops, each with its time. |
| `POST /v1/console/gpu/changes` | `gpu.read` and `console.settings.write` | Saves all changes or none, with one audit row per key. |

The fleet serves every tenant, so both permissions must come from a global role. A role of one tenant
gets 403 `gpu.read.global` or `console.settings.write.global`. The page shows the limits, the groups, the card types, the suppliers, the pools
with the reason that they wait, and the machines. It warns when the last pass is older than three
intervals.

The preview follows the rules of the fleet on the state of the last pass:

- `stop` on a pool also ends the machines of the project in it. A limit does not.
- A machine whose card left the list of its group or pool goes when it is idle.
- A lower idle time, `min` or `warm` releases a machine that was already idle for the new time.
- A machine with no known price makes the daily limit of its currency used up.

## The watchdog

- Host side: the agent touches a beat file after each beat that the broker answered.
  `HostWatchdog.check` destroys the machine through the provider's `destroy` of its own id when
  the next check would come after `deadlineSeconds`. So the host ends within the deadline.
- Control side: `reap_silent` releases each live host whose last beat is older than the deadline.
  A host that never beat counts from its rent time plus `bootGraceSeconds`. `reap_slow` releases
  each live host that is not ready at its ready deadline (see The ready deadline).

## Host console scripts

The image of a GPU host starts two processes. Each is a console script of `launchwright-gpu`.

| Script | Runs | Exit codes |
|---|---|---|
| `lw-gpu-agent [--config FILE] [--once]` | `HostAgent`: register, beat every `beatSeconds`, one replica per service. SIGTERM starts a drain; the script exits when every replica ended. | 0 drained, 1 failure, 2 bad config or env |
| `lw-gpu-watchdog [--config FILE] [--once]` | `HostWatchdog` over the beat file of the agent. It destroys this machine when the broker is silent past `watchdog.deadlineSeconds`. | 0 stopped, 1 failure, 2 bad config or env, 3 destroyed |

Both read the agent config: `--config`, else `LW_AGENT_CONFIG`, else
`<LW_RELEASE_ROOT or /opt/lw>/current/gpu-agent.toml`. A `.json` file is JSON, any other file TOML.
The file ships with the code release, so an untrusted host needs no env for it.

```toml
# gpu-agent.toml, in the code paths of the gpu-image target
beatSeconds = 30
drainSeconds = 300
stateDir = "/tmp/lw-gpu-host"   # the beat file of the watchdog is here
releaseRoot = "/opt/lw"         # gpu-image host.root
updateCommand = ["lw-gpu", "--config", "/etc/lw/gpu.toml", "update", "--host"]   # optional
updateTimeoutSeconds = 1800   # a run of updateCommand past this is killed
probeTimeoutSeconds = 5       # the time limit of one readiness probe
vramTimeoutSeconds = 10       # the time limit of one nvidia-smi or torch VRAM reading
vramTorchTtlSeconds = 60      # a torch VRAM reading stays this long
reapGraceSeconds = 10         # SIGTERM to SIGKILL for a replica of an earlier agent run

[families]
speech = "/opt/svc/speech/bin/python"

[[services]]
name = "speech.transcribe"
family = "speech"
entry = "app.speech:serve"
replicas = 1
stallSeconds = 600
readyUrl = "http://127.0.0.1:8100/health"   # optional
readySeconds = 600
probeFailures = 3

[restart]
backoffSeconds = 5
backoffMaxSeconds = 300
maxRestarts = 5
stableSeconds = 600

[watchdog]
deadlineSeconds = 900   # the same as gpu.watchdog.deadlineSeconds of the control side
checkSeconds = 60

[join]                  # the binaries of the host join; the agent runs them only with LW_JOIN_KEY
tailscale = "tailscale"
tailscaled = "tailscaled"
timeoutSeconds = 60     # the daemon start, and one tailscale call
daemonStopSeconds = 10  # the longest wait for tailscaled to end after its stop signal
```

- The agent join. With `LW_JOIN_KEY` in its env, `run_agent` joins the network of the broker
  before its first broker call (`TailnetJoin`). It starts
  `tailscaled --tun=userspace-networking --state=mem: --socket=<temp folder>/tailscaled.sock --outbound-http-proxy-listen=127.0.0.1:<free port>`,
  then runs `tailscale --socket=<path> up --auth-key=file:<temp folder>/auth-key --login-server=<LW_JOIN_SERVER> --hostname=lw-host-<id>`.
  `<id>` is the last 12 letters and digits of `LW_HOST_ID`. The state is in memory, so the host
  keeps no node key.
- The key file has mode 0600 in the temp folder, and the agent deletes it when `up` ends. So the
  process list of the host never shows the key.
- Each broker call then goes through that HTTP proxy (`HttpBrokerClient(..., proxy=...)`). A
  download or an upload at a presigned URL of the object store goes direct.
- A join that fails ends the agent with exit code 1 and one line, with the key as `<redacted>`.
  At stop, the agent runs `tailscale --socket=<path> logout`, ends the daemon and deletes the
  temp folder. A daemon that runs `daemonStopSeconds` after its stop signal is killed. A host that dies leaves an ephemeral node, which the tailnet removes by itself.
- The two binaries get the env without `LW_JOIN_KEY` and `LW_BROKER_TOKEN`. A replica and the
  update command never get `LW_JOIN_KEY`. A replica gets `LW_BROKER_PROXY`, the URL of the proxy,
  and passes it as `proxy` to its own `HttpBrokerClient`. Without a host join, the key is absent
  and the agent starts no `tailscaled`.
- The image of a host that joins must hold the `tailscale` and `tailscaled` binaries, on `PATH`
  or at the paths of the `join` table. A `copy` entry of the target in `gpu/images.toml` adds
  both from the Tailscale image, pinned by digest (see Files from another image in the README of
  `gpu-image`).
- The agent reads `LW_BROKER_URL` and `LW_BROKER_TOKEN`, the values of the env policy. A replica
  gets the env of the agent and `LW_RELEASE_ROOT`, then the `env` of its service, then
  `LW_GPU_AGENT`, `LW_GPU_AGENT_RUN`, `LW_REPLICA_SERVICES`, `LW_REPLICA_SERVICE` and
  `LW_REPLICA_PROGRESS`.
- An entry takes `name` (one service) or `services` (1 to 64 names, each once, no comma). An
  entry with `services` runs one replica process for every listed service, so one model server
  serves them. The process gets `LW_REPLICA_SERVICES` (the names joined with commas) and no
  `LW_REPLICA_SERVICE`; `replica_services()` reads the list, and each claimed call names its
  `service`. The process claims only the listed services that the host token allows. A service
  name in two entries fails the file with `gpu.host.config` and the path. The replicas, the
  progress file and `TickResult` take the first listed name, as `gpu.image#0`. An entry with
  `name` gets both keys with its one name.
- A service takes `env` (a table), `args` (strings after `entry` in the argv) and `version`
  (`^[A-Za-z0-9._-]{1,64}$`). An `env` name matches `^[A-Z][A-Z0-9_]{0,63}$` and does not start
  with `LW_`, and a value with a connection string fails at load. The file ships in the image, so
  an untrusted host gets it as it is: never put a secret in it.
- An entry with `services` also takes `versions`, a table from a service of the entry to its
  version, for example `versions = { "gpu.video" = "v3", "gpu.talking" = "t1" }`. The beat reports
  `versions[<service>]` for a service with a key and `version` for each other one. A key that is
  no service of the entry, a `versions` table on an entry with `name`, or a value outside the
  `version` pattern fails the file with `gpu.host.config`.
- The register and each beat carry `services`, one `ServiceBeat` per service of the file
  (`HostAgent.service_beats`): `failed` when a replica passed `maxRestarts`, `waiting` when one
  waits for its restart, `starting` when one is not ready or not spawned yet, else `ready`. Each
  service of an entry with `services` reports the state of the shared process.
- The watchdog destroys its machine with the credential that the platform gives it: RunPod sets
  `RUNPOD_POD_ID` and a pod-scoped `RUNPOD_API_KEY`, vast sets `CONTAINER_ID` and a per-instance
  `CONTAINER_API_KEY`. `LW_GPU_PROVIDER` (`runpod` or `vast`) and `LW_MACHINE_ID` override the
  detection. A provider without `selfDestroy` fails with `gpu.host.provider`.
- A replica outlives an agent that dies by SIGKILL, an OOM kill or a crash, and it keeps its
  GPU memory. Two things end it. On Linux, each replica that the agent spawns on its main thread
  gets SIGTERM when the agent dies (`PR_SET_PDEATHSIG`). The signal reaches the replica process
  only, not its engine children. And each replica gets `LW_GPU_AGENT` (the absolute `stateDir`)
  and `LW_GPU_AGENT_RUN` (an id new at each agent start) in its env. Before its first spawn, the
  agent sends SIGTERM to the process group of each process of its user that has its own
  `LW_GPU_AGENT` and another run id. It sends SIGKILL to what is left after `reapGraceSeconds`
  (10). It logs one line per group, with the pid and the service, and skips a process that it
  cannot read. Two agents on one host need two `stateDir` folders, so one never ends the
  replicas of the other. The reap runs with `SubprocessSpawner` on Linux only.
- `--once` makes one pass: the agent registers and ticks once; the watchdog checks once. Its
  replicas get SIGTERM when the agent exits.
- Each beat carries the VRAM of every GPU of the host, summed, as `vram_total_mb` and
  `vram_free_mb` (MiB). One unreadable `nvidia-smi` row gives no reading.
  `VramReader` asks `nvidia-smi` first. Without it, `torch.cuda.mem_get_info` answers in a child
  interpreter, so the agent opens no CUDA context, and that reading stays for 60 seconds. A host
  where no tool sees a GPU sends no VRAM fields. The reader runs in a worker thread
  (`asyncio.to_thread`), so a slow tool does not stop the probes or the stop event.
- A service with `readyUrl` is ready once the URL answers 2xx (`{index}` in it names the
  replica). A replica with no answer within `readySeconds` (600), or a ready replica that fails
  `probeFailures` (3) probes in a row, is killed and spawned again. A service without `readyUrl`
  is ready when it starts. `TickResult.ready` and `unready` name the replicas.
- A replica that exits, stalls or fails its probe restarts after a backoff (`[restart]`): the
  first restart runs at once, then the wait doubles from `backoffSeconds` (5) up to
  `backoffMaxSeconds` (300). A replica ready for `stableSeconds` (600) starts over at the first
  restart. After `maxRestarts` (5) restarts it stays down until the agent starts again, and
  `TickResult.failed` names it. A restart for a new release does not wait and does not count.
- The agent sends `running_code(releaseRoot)` of `gpu-image` on register and on each beat. When a
  beat names another code, the agent starts `updateCommand` once for that code with
  `LW_TARGET_CODE` set, and does not wait for it. With no `updateCommand`, it logs a warning. A
  command that does not start raises `gpu.host.update`.

### Releases under `/opt/lw`

`releaseRoot` is the release folder of `gpu-image` (`gpu-image.host.root`, default `/opt/lw`). The
image holds `/opt/lw/releases/<C>` and the link `/opt/lw/current`. The replicas start in
`/opt/lw/current`, and the image puts the code paths on `PYTHONPATH` under it.

`lw-gpu update --host` installs an overlay release beside the others and moves `current`. At its
next tick the agent reads a new code from `running_code`, sends SIGTERM to each replica, and
spawns each one again on the new code when it exits. `TickResult.released` names that code. No
restart hook is needed for the agent.

`/opt/lw` is a folder of the container, not a mounted volume. A restarted container keeps its
releases. A new container starts at the release of its image; run `lw-gpu update --host` before
`lw-gpu-agent` to take the newest overlay. Do not mount a named volume on `/opt/lw`: Docker fills
it from the first image only, so it hides the release of every later image.

## Control console scripts

A project runs two processes for its fleet: the broker and the control loop. `lw dev` starts
both as the module processes `gpu.broker` and `gpu.control` (the `[dev]` table of `module.toml`).
The fleet mode of the run (`off`, `serve`, `local`, `rent`) decides what they rent, and the run
writes the environment `dev-<machine>` into their config (see "The GPU fleet" in the `dev` README).
The export `@launchwrighthq/gpu/dev-fleet` gives the `fleetPlanner` of the run: it reads the plan
of section `gpu` (`readPlan`, `checkBudget`), writes the section of the run (`fleetSection`), and
gives the code watch of the `gpu-image` targets (`imageCodeWatch`, `publishOverlay`).

| Script | Runs | Exit codes |
|---|---|---|
| `lw-gpu-broker --config FILE --port N [--host 127.0.0.1]` | `create_broker_app` of the config, served with uvicorn. The host is `127.0.0.1` by default. uvicorn stops on SIGTERM and SIGINT. | 0 stopped, 2 bad config |
| `lw-fleet --config FILE control` | `FleetControl`: every `placement.intervalSeconds` (30), one placement pass (`PlacementRunner.run_once`), then `Fleet.reap`, `reap_silent` and `reap_slow`. SIGTERM or SIGINT ends the current pass, and the script exits. | 0 stopped, 2 bad config |

- `--config` of both is JSON when the file name ends in `.json`, else TOML. The top-level keys
  are the config sections: `gpu`, `queue`, `storage`, `db`, and `config` for the live settings. A file that is not a table exits 2.
- `control` holds the placement owner lease as `lw fleet up` does. A pass without the lease
  plans nothing and reaps nothing, and prints
  `another placement runner holds the lease: this pass did nothing`.
- A step that fails with a `LaunchwrightError` prints `failed <code>: <message>`, and the next
  step and the next pass run. Each pass ends with the line
  `pass: <n> actions, <n> reaped, <n> silent, <n> slow, renting yes|no`.

### The rent mark

When `LW_RENT_MARK` names a file, `lw-fleet control` writes that file while the store holds a live
host of its environment from a provider outside `budget.owned`. The file holds one line per
rented host: the host id and the provider. The script removes the file when no such host remains,
and on exit. `lw dev` gives each surface `LW_RENT_MARK`. While the file exists, the sleep lock
holds and the drain of the run sends no SIGKILL to `gpu.control`. A file that cannot be written
fails the pass with `gpu.control.rent_mark`.

### The fleet commands

| Command | Does |
|---|---|
| `up` | One placement pass. |
| `rent POOL [--count N]`, `release HOST_ID`, `down` | Rents hosts for a pool, releases one host, releases every live host of the environment. |
| `status [--json]` | The hosts, the `budget:` line, one `limit` line per limit, and one line per pool that waits, with the reason. |
| `config [--group G]` | Each value in force as `key  value  (origin)`, for example `(group video, live)`. A saved key that names nothing prints `unused: ...`. |
| `groups` | Per group: the spend, the share with its kept part, the GPUs, the cards and the state. |
| `hold`, `stop`, `resume` | Saves `mode` as a live setting of the environment, or of one `--group`, `--card` or `--supplier NAME`. `--reason TEXT` is required, and `--actor` is `cli:<os user>` by default. |
| `shapes [--quote]`, `control`, `quarantine` | The shapes, the control loop, and the machines in quarantine. |

- `hold`, `stop` and `resume` need the live settings, else they fail with `gpu.live.off`. The next
  pass uses the mode. A `resume` of one group under a held environment says that the group waits.
- `status --json` has `hosts`, `budget`, `reportedAt`, `fresh`, `limits`, `pools`, `notes`,
  `pending`, `unclaimedRows` and `valuesError`. When the live values cannot be read, `status` goes on
  with the values of the file and says so.

## Cost

A host costs its rented hourly price for each second it lives. `Fleet.release` writes one
`machine` row. `Broker.done` writes one `call` row with the machine time of the call.
`CostMeter.monthly_summary(year, month)` gives one `CostLine` per provider, shape and currency,
with the unit `machine-minute` and the basis `metered`, for the `ops` cost report.

## Config keys

Config section `gpu`. `GpuModuleProvider` needs `QueueProvider` and `StorageProvider`.
The TS schema of `gpu` declares no key. The Python side reads every key below, so the table
is headed `Python key`.

| Python key | Default | Meaning |
|---|---|---|
| `fleet.default` | `fake` | The driver of a shape that names no supplier. |
| `fleet.drivers.<name>` | `{ fake: {} }` | The config of each driver (see Drivers). |
| `fleet.labelPrefix` | `lw-` | Every host label starts with it. |
| `fleet.environment` | the environment of the run | The environment in each label and host row: lower-case letters, digits and `-`, 40 characters at most. Required with `store = "sql"` and pools when the run has no valid name. |
| `fleet.orphanGraceSeconds` | 900 | How long an orphan machine stays before `reap` destroys it. |
| `fleet.maxDestroys` | 20 | The most destroys in one placement pass or one `reap`. |
| `fleet.brokerUrl` | none | The broker URL of the hosts. Required to rent. |
| `fleet.publicKey` | none | An SSH public key for the hosts. |
| `fleet.join.default` | `none` | The host join driver: `none`, `tailscale` or `fake` (see The host join). A dev run with the broker on a dev tailnet instance sets `tailscale`. |
| `fleet.join.drivers.tailscale.apiUrl` | `https://api.tailscale.com` | The API of the tailnet. |
| `fleet.join.drivers.tailscale.credentialFile` | none (required) | The API credential file. A dev run sets it from the machine file. |
| `fleet.join.drivers.tailscale.loginServer` | none (required) | The control server that a host joins. A dev run sets it from the machine file. |
| `fleet.join.drivers.tailscale.tags` | none (required) | The tags of a host that joins, 1 or more. A dev run sets them from the machine file. |
| `fleet.join.drivers.tailscale.keyTtlSeconds` | 900 | The life of a join key. A dev run sets it from the machine file. |
| `fleet.join.drivers.tailscale.timeoutSeconds` | 30 | The time limit of one tailnet API request. |
| `fleet.join.drivers.fake.loginServer`, `.keyPrefix`, `.fail`, `.failRemove` | `https://join.example.test`, `fake-join-key-`, `false`, `false` | The server, the key prefix and the two failure switches of the `fake` join. |
| `plan` | `{}` | The tables of `planFile` inline. An entry replaces the one of the same name. |
| `planFile` | none | A TOML file with `[defaults]`, `[cards.<name>]`, `[card-sets]`, `[groups.<name>]`, `[suppliers.<name>]`, `[shapes.<name>]`, `[pools.<name>]` and `[models."<service>"]`. |
| `placement.intervalSeconds` | 30 | The time between two passes of `lw-fleet control`. |
| `placement.floorMb` | 1024 | The VRAM in MB that model copies leave free on each host. |
| `placement.idleUnloadSeconds` | 600 | A copy idle this long unloads, or goes first in an eviction. |
| `placement.cheapLoadSeconds` | 60 | A copy that loads faster than this goes next in an eviction. |
| `placement.rentFailures` | 3 | Failed rents of a pool in a row that hold its rents. 0 turns it off. |
| `placement.rentFailureWindowSeconds` | 3600 | Only hosts created in this window count. |
| `placement.rentSuppressSeconds` | 900 | The rents of the pool wait this long after its newest failed rent. |
| `placement.resumeGraceSeconds` | 0 | After a gap, passes release, drain and reap nothing for this long. 0 turns it off. `lw dev` writes `dev.fleet.resumeGraceSeconds` (900). |
| `placement.gapSeconds` | `max(120, 4 x intervalSeconds)` | A pause between two passes longer than this is a gap. |
| `placement.quarantine.windowSeconds` | 2592000 | Only the strikes of this window count for a quarantine. |
| `placement.quarantine.steps` | `[86400, 604800, 2592000]` | The quarantine in seconds for 1, 2 and 3 or more strikes. An empty list turns the quarantine off. |
| `images.resolve` | `false` | Rent a pool with a `base` by the digest of its image (see Image digest resolve). |
| `images.username`, `images.password` | none | The pull login of the registry lookups. The password is a secret. |
| `images.registryTimeoutSeconds` | 30 | The time limit of one registry request of a digest lookup. |
| `broker.leaseMs`, `broker.maxClaim`, `broker.retrySeconds` | 60000, 4, 30 | Claim lease, calls per claim, retry delay. |
| `broker.callUrlSeconds` | 3600 | The shortest life of the input and output URLs of a typed call. A longer `leaseMs` wins. 60 at least. |
| `broker.weights.driver`, `.prefix`, `.expiresSeconds` | storage default, `weights`, 3600 | Weight URLs. |
| `broker.weights.uploadMaxBytes` | none | The largest blob in bytes that a host may write back. None: no limit. A larger blob gets 413 `gpu.broker.weight_too_large`. |
| `broker.weights.signingKey` | none | The base64 Ed25519 seed that signs each weight URL. A secret. A key that is not 32 bytes fails boot. |
| `broker.overlay.driver`, `.prefix` | storage default, `gpu-overlays` | The overlays of `GET /v1/overlay`: the values of `gpu-image.overlay`. |
| `budget.daily.<currency>` | none | The daily cap of the environment in minor units. No cap, or `budget.daily = "none"`, means no limit. `lw dev` in `rent` mode needs one of the two. |
| `budget.owned` | `["local-docker"]` | Providers of owned machines. Their hosts cost nothing. |
| `limit.mode` | `run` | `run`, `hold` or `stop` for the whole environment. |
| `limit.maxGpus` | none | The most GPUs of the environment at one time. |
| `limit.graceSeconds` | 600 | How long a busy machine may finish at a limit. |
| `limit.queued` | `wait` | `wait` or `fail` for the waiting jobs of a group at a limit. |
| `limit.warnPercent` | 80 | The part of a daily limit that sends `gpu.limit_warning`. |
| `live` | on with a `config` section and `store = "sql"` | Read the live settings (see Live settings). |
| `watchdog.deadlineSeconds`, `watchdog.bootGraceSeconds` | 900, 1200 | The silence that ends a host. |
| `watchdog.readyDeadlineSeconds` | 2400 | A live host with no `ready_at` this long after its rent is released. 0 turns it off. |
| `store` | `sql` | `sql` uses `db.url`; `memory` is for tests. |
| `tables.hosts`, `tables.ledger`, `tables.strikes`, `tables.fleetState`, `tables.limitEvents` | `gpu_hosts`, `gpu_cost_ledger`, `gpu_machine_strikes`, `gpu_fleet_state`, `gpu_limit_events` | The table names. |

A bad key fails boot with `BootError` that names it, for example `gpu.budget.daily.USD`. Boot
checks the name of each configured provider driver and each supplier that a shape names, and
builds no driver. An unknown supplier fails with `kernel.driver.unknown` and the key
`gpu.plan.shapes`. The first resolve of `Fleet` builds each driver, so a missing supplier key,
for example `gpu.fleet.drivers.vast.apiKey`, fails there. A process that resolves only the broker
needs no supplier key. `store = "sql"` without `db.url` fails with the key `db.url`.

Shape keys: `vramGb`, `gpus`, `gpuNames`, `diskGb`, `maxPriceMinor` (required, also for
`local-docker`: write `0`), `currency`, `suppliers`, `order` (`listed` or `price`),
`image`, `command`, `cudaVersions`, `minDriver`, `minReliability`, `minInetDownMbps`,
`geolocation`, `minRamPerGpuGb`, `spot`. Pool keys: `shape` (optional), `group`, `cards`, `gpus`,
`ownJobsOnly`, `mode`, the machine values of the defaults, `services`, `min`, `max`, `warm`,
`batch`, `rentAfterSeconds`, `idleSeconds`, `image`, `env`, `base`, `code`, `suppliers`,
`untrusted` (`{ image?, base?, code? }`), `readyDeadlineSeconds`. A TOML file may use dashes (`vram-gb`).

## Tables

Drizzle owns the schema. `@launchwrighthq/gpu/schema` exports one table per row, so `lw db schema` and
`lw db migrate` create them:

| Export | Table | Holds |
|---|---|---|
| `gpuHosts` | `gpu_hosts` | One row per host. |
| `gpuCostLedger` | `gpu_cost_ledger` | The `machine` and `call` cost rows, with `environment`, `group` and `card`. |
| `gpuMachineStrikes` | `gpu_machine_strikes` | The strikes of the quarantine. |
| `gpuFleetState` | `gpu_fleet_state` | One row per environment: the state of the last pass as JSON, and the job table that it owns. |
| `gpuLimitEvents` | `gpu_limit_events` | One row per limit, day and kind that sent an event. |

`gpu_tables()` gives the same tables in SQLAlchemy for the Python code. `fixtures/schema/snapshot.json`
is the `db` module snapshot of the Drizzle tables. A TS test checks that the Drizzle tables give
this snapshot, and `py/tests/unit/test_tables.py` checks each column name, type, NOT NULL, primary key,
default and index of `gpu_tables()` against it. Change both sides and the fixture together.

`gpu_hosts` has the nullable columns `base`, `code` and `release` of the code report, and
`vram_total_mb` and `vram_free_mb` (integer, MiB) of the last beat with a VRAM reading, and the
nullable JSON column `service_states`, the last `services` report of the agent. It also has the
nullable columns `provider_machine` and `provider_owner` of the rented offer, and `ready_at`, the
time of the first beat with every service ready. For the limits it has the nullable columns
`environment`, `group`, `card`, `gpus`, `purpose`, `stop_at` and `agent`, and an index on
`(environment, released_at)`. `gpu_machine_strikes` has `id` (the id of the
failed host, or `operator-<uuid7>`), `provider`, `machine`, `owner`, `reason`, `note`, `at` and
`cleared_at`, and one index on `(provider, machine)`. In a
project, `lw db schema` and `lw db diff <name>` give the migration: `ALTER TABLE "gpu_hosts" ADD
COLUMN` statements, and no drop.

## Example

```toml
# fleet.toml
[shapes.a100-80]
vram-gb = 80
gpu-names = ["NVIDIA A100 80GB PCIe"]
max-price-minor = 250
suppliers = ["runpod", "vast"]
image = "ghcr.io/acme/gpu@sha256:..."

[pools.speech]
shape = "a100-80"
services = ["speech.transcribe"]
max = 2
rent-after-seconds = 30
idle-seconds = 600
```

```python
from launchwright.db import DbProvider
from launchwright.gpu import GpuModuleProvider, PlacementRunner, create_broker_app
from launchwright.kernel import make_container
from launchwright.queue import QueueProvider
from launchwright.storage import StorageProvider

container = make_container(
    [DbProvider(), QueueProvider(), StorageProvider(), GpuModuleProvider()],
    {
        "db": {"url": database_url},
        "gpu": {
            "planFile": "fleet.toml",
            "fleet": {
                "brokerUrl": "https://broker.example.com",
                "drivers": {"runpod": {"apiKey": runpod_key}, "vast": {"apiKey": vast_key}},
            },
            "budget": {"daily": {"USD": 5000}},
        },
    },
)
broker_app = create_broker_app(container)  # serve with uvicorn
await (await container.get(PlacementRunner)).run_once()  # each minute in the control loop
```

```bash
lw-fleet --config lw.toml shapes --quote
lw-fleet --config lw.toml rent speech --count 1
lw-fleet --config lw.toml status
lw-fleet --config lw.toml down
```

In a project, `lw fleet <subcommand>` runs `uv run lw-fleet`. It writes the `gpu`, `queue`,
`storage`, `db`, `config` and `stamp` sections of `launchwright.config.ts` to a private temp file and passes it
as `--config`. An explicit `--config` wins. With a `config` section in the project,
`lw fleet` reads the live settings.

```bash
lw fleet status
lw --env production fleet shapes --quote
```

## Tests

```bash
pnpm lw-test gpu
```

`respx` answers every provider URL from `fixtures/routes`. Each host join driver runs the contract
suite `HOST_JOIN_CONTRACT` (`fixtures/contract/fleet.join.cases.json`), and the `tailscale` join
runs on the recorded routes `fixtures/routes/tailscale.json` and `tailscale-refused.json`. The
agent join tests run stub binaries, so no test starts a real `tailscaled`. `local-docker` runs on
`FakeDockerClient` of `launchwright.gpu_image` and the agent on `FakeSpawner` and `FakeClock`. The host client tests run the
broker app in process: `broker_client(broker, token, urls)` of `launchwright.gpu.testing` gives an
`HttpBrokerClient` on the ASGI transport, and `FakeStorageUrls(store)` answers the presigned URLs
from a `FakeStorageDriver`. The SQL store and
`PostgresLoads` tests are `integration` tests: `lw test` starts the test Postgres, and each test
gets its worker database from the `db_url` fixture of `launchwright-db`.

The live check is `py/tests/live/commands/test_fleet_command.py`. It runs only on
request, rents one real host per provider, and costs a few US cents:

```bash
LW_TEST_LIVE=runpod,vast LW_TEST_LIVE_CONFIG=<config.json> uv run pytest -s modules/gpu/py/tests/live
```

`config.json` is `{ "envFile": "<file with RUNPOD_KEY and VASTAI_KEY>", "evidenceDir": "<folder>" }`.
The hosts that the test may reach are in `module.toml [testing.live]`.

## Links

- Reference: [gpu](../../docs/site/reference/modules/gpu.md).
- Guide: [GPU Fleet](../../docs/site/ai/gpu-fleet.md).
