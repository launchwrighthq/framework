# tunnel

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `tunnel` module opens an HTTPS URL to a local port. A dev run uses it for the Mini App, for
webhooks and for a phone on another network. Spec section 2.11.9 describes it. `cloudflared` and
`ngrok` give a public URL. `tailscale` serve gives a URL that only the devices of the tailnet reach.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/tunnel` | `import { TUNNEL, tunnelProvider } from '@launchwrighthq/tunnel'` |

There is no Python side.

## What it gives

| Export | What it does |
|---|---|
| `TUNNEL` | The token of the `TunnelManager`. `driver()` gives the default driver, `driver(name)` a named one. |
| `TunnelDriver.open(port, { hostname?, name?, instance?, socket? })` | Opens a tunnel to `http://127.0.0.1:<port>`. A tool driver resolves only after the URL answers over HTTPS (see Readiness). Resolves with `{ url, pid?, readiness?, closed, close() }`. `instance` and `socket` name the `tailscaled` of a `tailscale` tunnel (see Dev tailnet instances); the other drivers ignore them. |
| `devTailnetRoot(env?, home?)`, `instanceSocket(driver, name, root)`, `INSTANCE_NAME` | The socket rule of the dev tailnet instances, for a consumer that reads the same paths. |
| `Tunnel.closed` | A promise that resolves when the tunnel ends: after `close()` or `closeAll()`, or when the tool exits by itself. `lw dev` waits on it and opens the tunnel again (see the `dev` README). |
| `TunnelDriver.status()` | Lists the open tunnels: `port`, `url`, `name`, `pid`. A tool that exits drops its tunnel and resolves its `closed`. |
| `FakeTunnelDriver.drop(port)` | The `fake` driver only: ends the tunnels of a port as an exiting tool does. The next open of that port gives a new URL, `https://<name>-<port>-<n>.<domain>` after the n-th drop. |
| `TunnelDriver.closeAll()`, `TunnelManager.closeAll()` | Close every open tunnel. The provider calls it on `app.shutdown()`. |
| `tunnelContract` (from `@launchwrighthq/tunnel/testing`) | The contract suite. Run it on a project driver with `runContract`. |
| `readinessStub()` (from `@launchwrighthq/tunnel/testing`) | A recorded DoH answer, a loopback HTTP stub and a fake clock for the readiness check. Give `{ readiness: stub.deps }` to a tool driver. |
| `ReadinessCheck`, `readinessConfig` | The readiness check and its config schema. |

## Which driver

| Need | Driver | Why |
|---|---|---|
| A dev server that only your devices reach | `tailscale` with an `instance` per surface | Serve is tailnet only. Each instance has its own name and certificate, on port 443. |
| A stable name across runs | `tailscale`, or `ngrok` with a static domain | `tailscale` uses the tailnet name of its `tailscaled`. An ngrok static domain keeps its hostname. |
| A public URL with no account | `cloudflared` | A quick tunnel gives a random `*.trycloudflare.com` name on each run. The driver opens quick tunnels only, never a named tunnel. |
| A Telegram webhook | `cloudflared`, `ngrok`, or `tailscale` with `funnel: true` on port 443 or 8443 | Telegram accepts ports 443, 80, 88 and 8443 only, and a public name. `tailscale` serve is tailnet only, and its third port is 10000. |
| A phone on another network | `tailscale` with the phone on the tailnet, `cloudflared`, `ngrok` | `tailscale` serve needs the phone on the tailnet. The other two make the dev server public. |

`cloudflared` and `ngrok` print one line at each `open()`:
`<driver>: the local server on port <port> is public at <url>`. Anyone with the URL reaches the
dev server. A tool driver takes `warn` in its second constructor argument to get the line.

`lw dev` takes a driver per surface: `dev.surfaces.<s>.tunnelDriver` (see the `dev` README). A
webhook surface can use `cloudflared` while the client surface uses `tailscale`.
`dev.surfaces.<s>.tunnelInstance` names the dev tailnet instance of the surface.

## Dev tailnet instances

An instance is one user-space `tailscaled` (`--tun=userspace-networking`) with its own state
folder and socket, logged in to a tailnet that holds only your own devices. An instance serves
one surface on port 443 of its own name, `<instance>-<machine>.<tailnet>.ts.net`.

`open(port, { instance })` on the `tailscale` driver finds the socket of the instance at
`<root>/<instance>/tailscaled.sock`. The root is driver key `tailnetDir`, else `DEV_TAILNET_DIR`,
else `${XDG_STATE_HOME:-~/.local/state}/dev-tailscale`. `open(port, { socket })` takes a path.
Every `tailscale` call of that tunnel carries `--socket <path>`. Each socket has its own HTTPS
ports, so the first tunnel of an instance serves on 443.

A missing socket rejects `open()` with `tunnel.tailscale.socket`. The message names the path and
the instance to start. The driver opens no other tunnel: a fallback to a public driver
would publish the dev server. An instance tunnel skips the readiness check, because a user-space
instance has no TUN device and this machine has no route to its tailnet address.

## Readiness

A tool can print a URL before the name is in public DNS or before the edge routes it. A quick
tunnel can also print a name that never resolves. So each tool driver checks the URL before
`open()` resolves:

1. It resolves the host name through DNS over HTTPS (`readiness.resolver`, the JSON API of
   `https://dns.google/resolve`). It asks for the A record. It asks for the AAAA record only
   when the A query answers NOERROR with no A record (a name with no IPv4 address). An NXDOMAIN
   or a SERVFAIL on A is a failed attempt, because a new quick tunnel name gives NXDOMAIN for a
   while, and a pin to its IPv6 address fails on a host with no IPv6 route.
2. It sends `GET <url>` over HTTPS with the connection pinned to that address (a `lookup` that
   gives the DoH address, `family` set to its family, `autoSelectFamily: false`), with the URL
   host as the TLS server name. A connection error (such as `ENETUNREACH`) is a failed attempt.
3. Any HTTP status proves the tunnel, also a 502 from an origin that does not run yet. A status in
   `retryStatus` (default `[530]`, the edge has no connection to the tool) means not ready.
4. It tries again every `intervalMs` until `timeoutMs`. Then the tunnel closes and `open()` rejects
   with `tunnel.not-ready`. The message names the last check and its reason.

The local resolver is never asked. A resolver may cache a failed lookup (negative caching), so the
check goes around it, and a cached failure cannot fail the check.
`tailscale` without `funnel` pins its tailnet address and sends no DoH query, because public DNS
does not hold a tailnet name. A `tailscale` tunnel on an instance or a socket and the `fake` driver
skip the check. `Tunnel.readiness` holds the
result: `{ address, status, attempts }`.

## Orphans

A tool process runs in its own process group. When `lw dev` or `lw tunnel open` dies without a
teardown (SIGKILL, a crash), the tool can keep running. The run registry of the `dev` module keeps
the pid, the start time and the command line of each tool process that `lw` started.
`lw tunnel status` lists a tool whose holder is gone as an orphan. `lw tunnel close --orphans`
checks each one again (start time, command line, `verifiedProcess`) and sends SIGTERM to its
process group. It signals no other process.

`close()` stops the whole process group of the tool, so a child of the tool stops too. A second
`close()` does nothing. When the Node process exits without `close()`, an exit listener sends
SIGTERM to each tool group that still runs.

## Errors

Each error is a `LaunchwrightError`.

| Code | When |
|---|---|
| `tunnel.port.invalid` | The port is not an integer from 1 to 65535. |
| `tunnel.hostname.unsupported` | The driver has no `hostname` capability and `open()` got a hostname. |
| `tunnel.binary.missing` | The binary does not exist or is not executable. |
| `tunnel.exited` | The tool exited before it gave a URL. The message and `context.stderr` hold the last 20 stderr lines. |
| `tunnel.timeout` | The tool gave no URL within `timeoutMs`. |
| `tunnel.not-ready` | The URL did not answer over HTTPS within `readiness.timeoutMs`. The tunnel is closed. `context.stage` is `dns` or `https`. |
| `tunnel.command.failed` | A short command (tailscale) exited with a code that is not 0. The message holds the last 20 lines of stderr and of stdout, each with its stream name, and `context.stderr` and `context.stdout` hold them. Blank lines are left out. When `tailscale serve` or `funnel` prints `https feature` or `501 Not Implemented`, the message adds a hint: the tailnet control server does not offer HTTPS certificates (a self-hosted control server may not), so turn them on or use another driver. `context.hint` is then `no-https-certificates`. |
| `tunnel.tailscale.down`, `tunnel.tailscale.ports` | Tailscale is not connected, or each HTTPS port in `httpsPorts` is in use. For an instance, the message names the instance. |
| `tunnel.tailscale.socket` | The socket of the instance (or the `socket` path) does not exist. The message names the path and the instance. |
| `tunnel.tailscale.instance` | The instance name does not match `^[a-z0-9-]{1,30}$`. |
| `tunnel.driver.unknown` | The config or `driver(name)` names a driver that a release removed. The message names the upgrade page. At boot it is a `BootError`. |

An error message never holds an env value. Each value in a driver's `env` (and the ngrok
`authtoken`) with 8 or more characters is replaced by `[redacted]`. ngrok prints the authtoken in
its error `ERR_NGROK_105`, so this rule applies there.

## Config keys

Section `tunnel`:

| Key | Type | Default | What it does |
|---|---|---|---|
| `default` | string | `cloudflared` | The driver that `driver()` gives: `cloudflared`, `ngrok`, `tailscale` or `fake`. |
| `drivers.<name>` | object | `{}` | The config of each driver. Boot builds each driver and stops on a bad key. |
| `readiness` | object or `'off'` | none | The readiness check of each tool driver that sets no `readiness` key of its own. |

Keys of `readiness` (section or driver):

| Key | Type | Default | What it does |
|---|---|---|---|
| `resolver` | URL | `https://dns.google/resolve` | The DNS over HTTPS endpoint (JSON API). |
| `timeoutMs` | int | `60000` | The time that `open()` waits for the URL to answer. |
| `intervalMs` | int | `1000` | The pause between two attempts. |
| `attemptMs` | int | `10000` | The longest time that one DNS query or one HTTPS request gets. |
| `retryStatus` | int list | `[530]` | HTTP statuses that mean the tunnel is not up yet. |

`readiness: 'off'` skips the check.

Keys of every tool driver:

| Key | Type | Default | What it does |
|---|---|---|---|
| `binary` | string | the tool name | The path of the binary. Tests set it to a stub in `fixtures/bin/`. |
| `timeoutMs` | int | `30000` | The time that `open()` waits for the URL. |
| `killGraceMs` | int | `3000` | The time that the tool gets after SIGTERM before SIGKILL. |
| `exitDrainMs` | int | `250` | The time that the last output lines get to arrive after the tool exits. |
| `env` | record | `{}` | Env vars added to the tool's env. The tool also gets the env of the Node process. |
| `readiness` | object or `'off'` | section `readiness`, else the defaults | The readiness check of this driver. |

Keys of one driver:

| Driver | Key | What it does |
|---|---|---|
| `cloudflared` | none | Only the common keys. Any other key, such as `hostname` or `tunnel`, fails boot. |
| `ngrok` | `authtoken`, `hostname` | The authtoken (given as `NGROK_AUTHTOKEN`) and a fixed hostname (`--url`). |
| `tailscale` | `httpsPorts`, `funnel` | The HTTPS ports to use per `tailscaled` (default `[443, 8443, 10000]`). `funnel: true` makes the URL public. |
| `tailscale` | `tailnetDir` | The folder of the dev tailnet instances. Default: `DEV_TAILNET_DIR`, else `${XDG_STATE_HOME:-~/.local/state}/dev-tailscale`. |
| `fake` | `domain` | The domain of the fake URLs (default `tunnel.test`). |

## Drivers

| Driver | Capabilities | How it opens a tunnel |
|---|---|---|
| `cloudflared` | none | A quick tunnel: `cloudflared tunnel --url http://127.0.0.1:<port>`, then it reads the `https://*.trycloudflare.com` URL from stderr. No account is necessary. A hostname gives `tunnel.hostname.unsupported`. |
| `ngrok` | `hostname` | `ngrok http <port> --log stdout --log-format json`, then it reads `url` from the `started tunnel` line. |
| `tailscale` | `stable` | `tailscale status --json` gives `Self.DNSName`. Then `tailscale serve --bg --https=<httpsPort> http://127.0.0.1:<port>`. `close()` runs `tailscale serve --https=<httpsPort> off`. With an instance or a socket, each call starts with `--socket <path>`. The URL is the tailnet name of the `tailscaled`, so it stays the same across runs. |
| `fake` | `hostname`, `stable` | Starts nothing. Gives `https://<name>-<port>.<domain>`, or `https://<hostname>`. After `drop(port)`, the next open of the port gives `https://<name>-<port>-<n>.<domain>`. |

`hostname`: `open()` accepts a fixed hostname. `stable`: the URL stays the same without a hostname.

The contract has version `2`: version 2 adds `Tunnel.closed`. `cloudflared` and `ngrok` resolve
`closed` when the tool process exits. `tailscale` keeps no process, so its `closed` resolves on
`close()` and `closeAll()` only.

## Example

```ts
import { createApp } from '@launchwrighthq/kernel';
import { TUNNEL, tunnelProvider } from '@launchwrighthq/tunnel';

const app = createApp({
  providers: [tunnelProvider],
  config: { tunnel: { default: 'cloudflared' } },
});
await app.boot();

const tunnel = await app.get(TUNNEL).driver().open(5173);
console.log(tunnel.url); // https://<words>.trycloudflare.com
await tunnel.close();
```

## Tests

The tests never run the real tools. `fixtures/bin/` holds stubs of `cloudflared`, `ngrok`
and `tailscale` that print the real tools' output lines. Each real driver runs the contract suite
against its stub. `STUB_MODE` in the driver's `env` selects a failure case. The `tailscale` stub
reads a leading `--socket <dir>/<instance>/tailscaled.sock` and names the host
`<instance>-devbox`. The readiness case of the contract runs each tool driver with `readinessStub()`: the first DoH
query of a name gives NXDOMAIN and the first request gets 530, so `open()` must retry. No test
sends a DoH query or a request off this machine.

## Links

- Reference: [tunnel](../../docs/site/reference/modules/tunnel.md).
- Guide: [Tunnels](../../docs/site/digging-deeper/tunnels.md).
