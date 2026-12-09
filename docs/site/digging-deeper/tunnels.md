---
title: Tunnels
sources:
  - modules/tunnel/README.md
  - modules/tunnel/module.toml
  - modules/tunnel/env.toml
  - modules/tunnel/ts/src/config.mts
  - modules/tunnel/ts/src/index.mts
  - modules/tunnel/ts/src/tokens.mts
  - modules/tunnel/ts/src/provider.mts
  - modules/tunnel/ts/src/services/manager.mts
  - modules/tunnel/ts/src/services/readiness.mts
  - modules/tunnel/ts/src/services/process.mts
  - modules/tunnel/ts/src/drivers/tunnel/contract.mts
  - modules/tunnel/ts/src/drivers/tunnel/fake.mts
  - modules/tunnel/ts/src/testing/index.mts
  - modules/tunnel/ts/src/testing/contract.mts
  - modules/tunnel/ts/tests/contract/tunnel.test.mts
  - modules/dev/ts/src/commands/tunnel.command.mts
  - modules/dev/ts/src/config.mts
synced:
  commit: 3918d7d8d
  hash: sha256:b55a21c0a0666d5082cb8b122e3575f9192e19f12379ba14941cac8593b165fe
---

# Tunnels

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
  - [Choosing a Driver](#choosing-a-driver)
  - [Driver Settings](#driver-settings)
  - [Dev Tailnet Instances](#dev-tailnet-instances)
- [Tunnels in lw dev](#tunnels-in-lw-dev)
- [Opening a Tunnel by Hand](#opening-a-tunnel-by-hand)
- [Opening a Tunnel in Code](#opening-a-tunnel-in-code)
- [Readiness](#readiness)
- [Orphan Processes](#orphan-processes)
- [Errors](#errors)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `tunnel` module opens a public HTTPS URL to a port on your machine. A development run uses it
for a Telegram webhook, for a Mini App, and for a phone on another network. This page gives the
`podcasts` API a public URL, so the Telegram bot of the [Telegram](telegram.md) page receives its
updates on a laptop. The module is TypeScript only.

## Adding the Module {#adding-the-module}

```bash
lw add tunnel
```

The module requires `kernel`. The only env
key is `NGROK_AUTHTOKEN`, for the `ngrok` driver. `lw dev` reads it, and no app gets it.

## Configuration {#configuration}

The config section is `tunnel`. `default` names the driver that `driver()` gives, and `drivers` holds
the settings of each driver:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    // ...
    tunnel: { default: 'cloudflared' },
  },
});
```

| Key | Default | What it does |
|---|---|---|
| `default` | `cloudflared` | The default driver: `cloudflared`, `ngrok`, `tailscale` or `fake`. |
| `drivers.<name>` | `{}` | The settings of each driver. Boot builds each driver and stops on a bad key. |
| `readiness` | none | The [readiness check](#readiness) of each tool driver that sets none of its own. |

### Choosing a Driver {#choosing-a-driver}

| You need | Driver | Why |
|---|---|---|
| A dev server that only your devices reach | `tailscale` with a `tunnelInstance` per surface | Serve is tailnet only. Each instance has its own name on port 443. |
| A public URL with no account | `cloudflared` | A quick tunnel gives a random `*.trycloudflare.com` name on each run. |
| A stable name across runs | `tailscale`, or `ngrok` with a static domain | These keep the same host name between runs. |
| A Telegram webhook | `cloudflared`, `ngrok`, or `tailscale` with `funnel: true` on port 443 or 8443 | Telegram accepts the ports 443, 80, 88 and 8443, and a public name. |
| A phone on another network | `tailscale` with the phone on the tailnet, `cloudflared`, `ngrok` | `tailscale` serve needs the phone on the tailnet. The other two make the dev server public. |

The `podcasts` project uses `cloudflared` for its webhook because it needs no account.
`cloudflared` and `ngrok` print one line at each open: the local server on the port is public at
the URL. Anyone with the URL reaches your dev server.

### Driver Settings {#driver-settings}

Every tool driver takes these keys. The defaults below are those of `cloudflared` and `ngrok`:

| Key | Default | What it does |
|---|---|---|
| `binary` | the tool name | The path of the binary. |
| `timeoutMs` | `30000` | The time that `open()` waits for the URL, or that one `tailscale` run takes. |
| `killGraceMs` | `3000` | The time that the tool gets after SIGTERM before SIGKILL. |
| `exitDrainMs` | `250` | The time that the last output lines get to arrive after the tool exits. |
| `env` | `{}` | Env vars added to the env of the tool. |
| `readiness` | the section, else the defaults | The readiness check of this driver, or `'off'`. |

| Driver | Extra keys | What they do |
|---|---|---|
| `cloudflared` | none | Any other key, such as `hostname`, fails the boot. |
| `ngrok` | `authtoken`, `hostname` | The authtoken (from `NGROK_AUTHTOKEN`) and a fixed hostname. |
| `tailscale` | `httpsPorts`, `funnel` | The HTTPS ports per `tailscaled` (default `[443, 8443, 10000]`). `funnel: true` makes the URL public. |
| `tailscale` | `tailnetDir` | The folder of the dev tailnet instances. Default: `DEV_TAILNET_DIR`, else `${XDG_STATE_HOME:-~/.local/state}/dev-tailscale`. |
| `fake` | `domain` | The domain of the fake URLs (default `tunnel.test`). |

### Dev Tailnet Instances {#dev-tailnet-instances}

A dev tailnet is a separate tailnet that holds only your own devices. Each instance is one
user-space `tailscaled` with its own state folder and socket, and an instance serves one surface
on port 443 of `<instance>-<machine>.<tailnet>.ts.net`. Start the instance `podcasts` once per
machine, and the same for `podcasts-console`:

```bash
root="${DEV_TAILNET_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/dev-tailscale}"
tailscaled --tun=userspace-networking --port=0 --statedir="$root/podcasts" \
  --socket="$root/podcasts/tailscaled.sock" &
tailscale --socket="$root/podcasts/tailscaled.sock" up --hostname="podcasts-$(hostname -s)"
```

`open(port, { instance })` on the `tailscale` driver finds the socket at
`<root>/<instance>/tailscaled.sock`, and every `tailscale` call of the tunnel carries
`--socket <path>`. The root is `tailnetDir`, else `DEV_TAILNET_DIR`, else
`${XDG_STATE_HOME:-~/.local/state}/dev-tailscale`. When the socket is missing, `open()` fails with
`tunnel.tailscale.socket` and names the instance. No other driver opens in its place,
so the dev server never becomes public by accident.

> [!NOTE]
> A config that names a driver that a release removed fails boot with
> `tunnel.driver.unknown`. [Upgrade to 0.17.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.17.0.md) lists the steps.

## Tunnels in lw dev {#tunnels-in-lw-dev}

`lw dev` opens the tunnel of each surface that asks for one. Mark the `podcasts` API as a Telegram
webhook surface:

```ts
dev: {
  surfaces: {
    api: {
      cmd: 'node --import tsx apps/api/src/main.mts',
      port: 3000,
      envSlice: 'api',
      foreground: true,
      tunnel: 'always',
      tunnelDriver: 'cloudflared',
      webhook: true,
    },
  },
},
```

| Surface key | What it does |
|---|---|
| `tunnel` | `always` opens a tunnel and warns on failure. `required` fails the run without one. `never` is the default. |
| `tunnelDriver` | The driver of this surface. It wins over `tunnel.default` and over `--tunnel <driver>`. |
| `tunnelInstance` | The dev tailnet instance of this surface. `lw dev` passes it to `open()` on each open and reopen. Only `tailscale` reads it. |
| `webhook` | A Telegram webhook surface. Its tunnel URL must use port 443, 80, 88 or 8443, or `lw dev` fails with `tunnel.webhook.port`. |

A process of an app of the `apps` section is a surface too, named `<app>.<process>`. Its tunnel
keys go in `dev.processes`, for example
`dev: { processes: { 'api.serve': { tunnel: 'always', webhook: true } } }`.
`lw dev tunnel open api.serve` opens the tunnel of that process. A module process, such as the GPU
broker `gpu.broker`, takes the same keys in `dev.processes`. The broker gets a required tunnel in
fleet mode `rent` only, so a rented host reaches it.

`lw dev --tunnel <driver>` replaces the default driver for one run, and `--tunnel none` turns tunnels
off. A surface with `tunnel: 'required'` then fails the run. The run puts the public host of each
tunnel into the env of the other surfaces, so the API learns the public host of the console. The
name is `LW_TUNNEL_URL_<SURFACE>`: upper case, with each character outside `[A-Z0-9_]` as `_`, so
`api.serve` gives `LW_TUNNEL_URL_API_SERVE`.

A tunnel tool can exit while the run is up, for example after a network change. `lw dev` then opens
the tunnel again after 1 second, and doubles the wait after each failed try up to 30 seconds. It
prints one line for the drop and one for the reopen. A new URL updates `LW_TUNNEL_URL`,
`LW_TUNNEL_URL_<SURFACE>` and `LW_TUNNEL_HOSTS`, and each surface whose env changes restarts.

## Opening a Tunnel by Hand {#opening-a-tunnel-by-hand}

`lw dev tunnel open` opens a tunnel without a full `lw dev` run:

```bash
lw dev tunnel open api
lw dev tunnel open 3000 --driver ngrok
```

The argument is a surface or a port. The command prints the URL and holds the tunnel until Ctrl-C or
`lw dev tunnel close`. `--driver` wins over the `tunnelDriver` of the surface.

| Command | What it does |
|---|---|
| `lw dev tunnel open <surface\|port> [--driver <name>]` | Opens a tunnel and holds it. |
| `lw dev tunnel close [surface\|port]` | Closes the tunnels that `lw dev tunnel open` holds. |
| `lw dev tunnel status` | Lists the open tunnels of the checkout and the orphan tool processes of the machine. |
| `lw dev tunnel close --orphans` | Stops the tool processes that `lw` started and no live run holds. |

`lw dev tunnel close` sends SIGTERM to each holder and waits `dev.limits.tunnelCloseMs` (default
10000) for the tunnels to go. A tunnel that is still open then makes the command exit 1. The
`--orphans` form waits the same time.

The old name `lw tunnel` still runs the same commands, but `lw --help` does not list it.

## Opening a Tunnel in Code {#opening-a-tunnel-in-code}

`tunnelProvider` binds `TUNNEL`, the `TunnelManager`. `driver()` gives the default driver, and
`driver(name)` gives a named one:

```ts
import { TUNNEL } from '@launchwrighthq/tunnel';

const tunnel = await app.get(TUNNEL).driver().open(3000, { name: 'podcasts-api' });
console.log(tunnel.url); // https://<words>.trycloudflare.com
await tunnel.close();
```

`open(port, { hostname?, name? })` opens a tunnel to `http://127.0.0.1:<port>`. It resolves with
`{ url, pid?, readiness?, closed, close() }`. `closed` resolves when the tunnel ends: after
`close()`, or when the tool exits by itself. A hostname needs a driver with the capability `hostname`, or
`open` throws `tunnel.hostname.unsupported`. `status()` lists the open tunnels with `port`, `url`,
`name` and `pid`. `closeAll()` closes every tunnel, and the provider calls it on `app.shutdown()`.

A driver reports the capabilities `hostname` (a fixed hostname) and `stable` (the URL stays the same
across runs). Check one with `driver.supports(name)`.

## Readiness {#readiness}

A tool can print a URL before the name is in public DNS or before the edge routes it. So each tool
driver checks the URL before `open()` resolves:

1. It resolves the host name through DNS over HTTPS (`readiness.resolver`, default
   `https://dns.google/resolve`). A new quick tunnel name gives NXDOMAIN for a while, so a failed
   lookup is a failed attempt.
2. It sends `GET <url>` over HTTPS, with the connection pinned to the address from step 1.
3. Any HTTP status proves the tunnel, also a 502 from an origin that does not run yet. A status in
   `retryStatus` (default `[530]`) means the tunnel is not up yet.
4. It tries again every `intervalMs` until `timeoutMs`. Then the tunnel closes and `open()` rejects
   with `tunnel.not-ready`.

| Key | Default | What it does |
|---|---|---|
| `resolver` | `https://dns.google/resolve` | The DNS over HTTPS endpoint. |
| `timeoutMs` | `60000` | The time that `open()` waits for the URL to answer. |
| `intervalMs` | `1000` | The pause between two attempts. |
| `attemptMs` | `10000` | The longest time that one DNS query or one HTTPS request gets. |
| `retryStatus` | `[530]` | The HTTP statuses that mean the tunnel is not up yet. |

The check never asks the local resolver, so a cached NXDOMAIN answer of that resolver cannot fail it.
`readiness: 'off'` skips the check. The `fake` driver skips it too.

## Orphan Processes {#orphan-processes}

A tool process runs in its own process group. When `lw dev` dies without a teardown, such as after a
SIGKILL, the tool can keep running. The run registry of the `dev` module keeps the pid, the start
time and the command line of each tool process that `lw` started. `lw dev tunnel status` lists a tool
whose holder is gone as an orphan. `lw dev tunnel close --orphans` checks each one again and sends
SIGTERM to its process group. It signals no other process.

## Errors {#errors}

Each error is a `LaunchwrightError`. An error message never holds an env value or the ngrok
authtoken: a value of 8 or more characters becomes `[redacted]`.

| Code | When |
|---|---|
| `tunnel.port.invalid` | The port is not an integer from 1 to 65535. |
| `tunnel.hostname.unsupported` | `open()` got a hostname and the driver has no `hostname` capability. |
| `tunnel.binary.missing` | The binary does not exist or is not executable. |
| `tunnel.exited` | The tool exited before it gave a URL. `context.stderr` holds the last 20 stderr lines. |
| `tunnel.timeout` | The tool gave no URL within `timeoutMs`, or a short command of `tailscale` did not end within `timeoutMs`. The stop of the tool after the timeout does not replace this code. |
| `tunnel.not-ready` | The URL did not answer over HTTPS in time. The tunnel is closed. `context.stage` is `dns` or `https`. |
| `tunnel.command.failed` | A short command of `tailscale` exited with a code other than 0. |
| `tunnel.tailscale.down`, `tunnel.tailscale.ports` | Tailscale is not connected, or every HTTPS port in `httpsPorts` is in use. |
| `tunnel.tailscale.socket` | The socket of the instance does not exist. Start the `tailscaled` of the instance. |
| `tunnel.tailscale.instance` | The instance name does not match `^[a-z0-9-]{1,30}$`. |
| `tunnel.driver.unknown` | The config names a driver that a release removed. The message names the upgrade page. |

## Testing {#testing}

Use the `fake` driver in tests. It starts no process and gives `https://<name>-<port>.<domain>`.
`drop(port)` ends the tunnels of a port as an exiting tool does, and the next open of that port
gives a new URL:

```ts
import { createApp } from '@launchwrighthq/kernel';
import { TUNNEL, tunnelProvider } from '@launchwrighthq/tunnel';
import { afterEach, describe, expect, it } from 'vitest';

const apps: Array<ReturnType<typeof createApp>> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

describe('the tunnel of the API', () => {
  it('gives a public URL for the API port', async () => {
    const app = createApp({ providers: [tunnelProvider], config: { tunnel: { default: 'fake' } } });
    apps.push(app);
    await app.boot();

    const tunnel = await app.get(TUNNEL).driver().open(3000, { name: 'podcasts-api' });

    expect(tunnel.url).toBe('https://podcasts-api-3000.tunnel.test');
  });
});
```

`app.shutdown()` closes every open tunnel. A project driver for another tunnel tool runs the contract
suite `tunnelContract` from `@launchwrighthq/tunnel/testing`:

```ts
import { runContract } from '@launchwrighthq/kernel/testing';
import { tunnelContract } from '@launchwrighthq/tunnel/testing';
import { MyTunnelDriver } from '../src/my-tunnel-driver.mts';

runContract(tunnelContract, () => new MyTunnelDriver());
```

The module tests never run a real tool. They run each real driver against a stub binary that prints
the output lines of the real tool. `readinessStub()` gives a recorded DoH answer, a loopback HTTP
stub and a fake clock. Pass `{ readiness: stub.deps }` to a tool driver, and no test sends a DNS
query or a request off the machine.

## Reference {#reference}

- [Module tunnel](../reference/modules/tunnel.md): every config key, export and env key.
- [Driver kind tunnel](../reference/drivers/tunnel-tunnel.md): the tunnel driver contract.
- [Telegram](telegram.md): the webhook that needs a public URL in development.
- [Configuration](../getting-started/configuration.md): the `dev` section and the driver settings.
