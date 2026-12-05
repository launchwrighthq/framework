# tunnel

Role: `ts`.

The `tunnel` module opens a public HTTPS URL to a local port. A dev run uses it for the Mini App,
for webhooks and for a phone on another network. Spec section 2.11.9 describes it.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/tunnel` | `import { TUNNEL, tunnelProvider } from '@launchwrighthq/tunnel'` |

There is no Python side.

## What it gives

| Export | What it does |
|---|---|
| `TUNNEL` | The token of the `TunnelManager`. `driver()` gives the default driver, `driver(name)` a named one. |
| `TunnelDriver.open(port, { hostname?, name? })` | Opens a tunnel to `http://127.0.0.1:<port>`. A tool driver resolves only after the URL answers over HTTPS (see Readiness). Resolves with `{ url, pid?, readiness?, closed, close() }`. |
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
| A stable name across runs | `tailscale`, `caddy-tailscale`, or `ngrok` with a static domain | `tailscale` uses the machine's tailnet name. `caddy-tailscale` gives `<label>.<domain>`. An ngrok static domain keeps its hostname. |
| A public URL with no account | `cloudflared` | A quick tunnel gives a random `*.trycloudflare.com` name on each run. The driver opens quick tunnels only, never a named tunnel. |
| A Telegram webhook | `cloudflared`, `ngrok`, `caddy-tailscale`, or `tailscale` with `funnel: true` on port 443 or 8443 | Telegram accepts ports 443, 80, 88 and 8443 only, and a public name. `tailscale` serve is tailnet only, and its third port is 10000. |
| A phone on another network | `cloudflared`, `ngrok`, `caddy-tailscale` | The URL is public. `tailscale` serve needs the phone on the tailnet. |

`lw dev` takes a driver per surface: `dev.surfaces.<s>.tunnelDriver` (see the `dev` README). A
webhook surface can use `cloudflared` while the client surface uses `tailscale`.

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
does not hold a tailnet name. The `fake` driver skips the check. `Tunnel.readiness` holds the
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
| `tunnel.command.failed` | A short command (tailscale) exited with a code that is not 0. The message holds the last 20 lines of stderr and of stdout, each with its stream name, and `context.stderr` and `context.stdout` hold them. Blank lines are left out. When `tailscale serve` or `funnel` prints `https feature` or `501 Not Implemented`, the message adds a hint: the tailnet control server does not offer HTTPS certificates (a self-hosted control server may not), so use `caddy-tailscale` or another driver. `context.hint` is then `no-https-certificates`. |
| `tunnel.tailscale.down`, `tunnel.tailscale.ports` | Tailscale is not connected, or each HTTPS port in `httpsPorts` is in use. |
| `tunnel.tailscale.address` | `caddy-tailscale` finds no tailnet IPv4 address and `dialHost` is not set. |
| `tunnel.caddy.unreachable` | `caddy-tailscale` cannot reach the Caddy admin API. |
| `tunnel.caddy.refused` | The Caddy admin API answers with an HTTP error. The message holds the status and the Caddy `error` text. |

An error message never holds an env value. Each value in a driver's `env` (and the ngrok
`authtoken`) with 8 or more characters is replaced by `[redacted]`. ngrok prints the authtoken in
its error `ERR_NGROK_105`, so this rule applies there.

## Config keys

Section `tunnel`:

| Key | Type | Default | What it does |
|---|---|---|---|
| `default` | string | `cloudflared` | The driver that `driver()` gives: `cloudflared`, `ngrok`, `tailscale`, `caddy-tailscale` or `fake`. |
| `drivers.<name>` | object | `{}` | The config of each driver. Boot builds each driver and stops on a bad key. |
| `readiness` | object or `'off'` | none | The readiness check of each tool driver that sets no `readiness` key of its own. |

Keys of `readiness` (section or driver):

| Key | Type | Default | What it does |
|---|---|---|---|
| `resolver` | URL | `https://dns.google/resolve` | The DNS over HTTPS endpoint (JSON API). |
| `timeoutMs` | int | `60000` | The time that `open()` waits for the URL to answer. |
| `intervalMs` | int | `1000` | The pause between two attempts. |
| `retryStatus` | int list | `[530]` | HTTP statuses that mean the tunnel is not up yet. |

`readiness: 'off'` skips the check.

Keys of every tool driver:

| Key | Type | Default | What it does |
|---|---|---|---|
| `binary` | string | the tool name | The path of the binary. Tests set it to a stub in `fixtures/bin/`. |
| `timeoutMs` | int | `30000` | The time that `open()` waits for the URL. |
| `env` | record | `{}` | Env vars added to the tool's env. The tool also gets the env of the Node process. |
| `readiness` | object or `'off'` | section `readiness`, else the defaults | The readiness check of this driver. |

Keys of one driver:

| Driver | Key | What it does |
|---|---|---|
| `cloudflared` | none | Only the common keys. Any other key, such as `hostname` or `tunnel`, fails boot. |
| `ngrok` | `authtoken`, `hostname` | The authtoken (given as `NGROK_AUTHTOKEN`) and a fixed hostname (`--url`). |
| `tailscale` | `httpsPorts`, `funnel` | The HTTPS ports to use (default `[443, 8443, 10000]`). `funnel: true` makes the URL public. |
| `caddy-tailscale` | `admin`, `domain` | Required. The Caddy admin API URL (over the tailnet), and the domain of the public hosts. A user or a password in `admin` fails boot. Errors show the origin of `admin` only. |
| `caddy-tailscale` | `auth` | The credentials of the admin API: `{ header, value }` (default header `authorization`) or `{ username, password }` (basic auth). Fill the values from secret env keys. The driver never prints them. |
| `caddy-tailscale` | `server`, `prefix`, `dialHost` | The Caddy server name (default `srv0`), the machine part of every label (default the machine's host name; `lw dev` names a tunnel `<project>-<surface>`, so the label is `<machine>-<project>-<surface>` with no port), and the host that Caddy dials (default the tailnet IPv4 address). `timeoutMs` (default `10000`) applies to each admin API call. |
| `fake` | `domain` | The domain of the fake URLs (default `tunnel.test`). |

## Drivers

| Driver | Capabilities | How it opens a tunnel |
|---|---|---|
| `cloudflared` | none | A quick tunnel: `cloudflared tunnel --url http://127.0.0.1:<port>`, then it reads the `https://*.trycloudflare.com` URL from stderr. No account is necessary. A hostname gives `tunnel.hostname.unsupported`. |
| `ngrok` | `hostname` | `ngrok http <port> --log stdout --log-format json`, then it reads `url` from the `started tunnel` line. |
| `tailscale` | `stable` | `tailscale status --json` gives `Self.DNSName`. Then `tailscale serve --bg --https=<httpsPort> http://127.0.0.1:<port>`. `close()` runs `tailscale serve --https=<httpsPort> off`. The URL is the machine's tailnet name, so it stays the same across runs. |
| `caddy-tailscale` | `hostname`, `stable` | Adds a route to a shared Caddy server that reaches this machine over the tailnet. `tailscale status --json` gives the tailnet IPv4 address. Then `PUT <admin>/config/apps/http/servers/<server>/routes/0` adds the route `@id` `lw-tunnel-<host>` from `<prefix>-<name>.<domain>` (or `<prefix>-<port>.<domain>` without a name, or the hostname) to `<address>:<port>`. Index 0 puts it before a catch-all route; a POST appends after it. `open()` first sends `DELETE <admin>/id/<id>`, because Caddy refuses a duplicate id and a killed run leaves its route. `close()` sends the same DELETE. Each admin call sends the admin origin as `Origin`: Node fetch sends `Sec-Fetch-Mode: cors`, and Caddy refuses such a call without an allowed origin. The Caddy server holds the TLS certificate and the DNS record of `*.<domain>`. |
| `fake` | `hostname`, `stable` | Starts nothing. Gives `https://<name>-<port>.<domain>`, or `https://<hostname>`. After `drop(port)`, the next open of the port gives `https://<name>-<port>-<n>.<domain>`. |

`hostname`: `open()` accepts a fixed hostname. `stable`: the URL stays the same without a hostname.

The contract has version `2`: version 2 adds `Tunnel.closed`. `cloudflared` and `ngrok` resolve
`closed` when the tool process exits. `tailscale` and `caddy-tailscale` keep no process, so their
`closed` resolves on `close()` and `closeAll()` only.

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
against its stub. `STUB_MODE` in the driver's `env` selects a failure case. `caddy-tailscale` also
gets a recorded Caddy admin API (`fixtures/caddy/admin.json`) through its `fetch` dependency.
The readiness case of the contract runs each tool driver with `readinessStub()`: the first DoH
query of a name gives NXDOMAIN and the first request gets 530, so `open()` must retry. No test
sends a DoH query or a request off this machine.

## Links

- Reference: [tunnel](../../docs/site/reference/modules/tunnel.md).
- Guide: [Tunnels](../../docs/site/digging-deeper/tunnels.md).
