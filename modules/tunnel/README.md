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
| `TunnelDriver.open(port, { hostname?, name?, instance?, socket? })` | Opens a tunnel to `http://<tunnel.targetHost>:<port>`. A tool driver resolves only after the URL answers over HTTPS (see Readiness). Resolves with `{ url, pid?, readiness?, closed, close() }`. `instance` and `socket` name the `tailscaled` of a `tailscale` tunnel (see Dev tailnet instances); the other drivers ignore them. `pid` of an instance tunnel is the pid of the `tailscaled` that the driver started. |
| `devTailnetRoot(env, home)`, `instanceRef(place, name)`, `instanceSocket(driver, name, root)`, `INSTANCE_NAME` | The path rule of the dev tailnet instances, for a consumer that reads the same paths. `devTailnetRoot` needs both arguments: it reads no process env. |
| `hostFacts()`, `HostFacts`, `Platform`, `platformOf(name)` | The platform, the env and the home folder of this machine. A command calls `hostFacts()` once and passes the result in (see Platforms). |
| `instanceEndpoint`, `instanceStateDir`, `daemonPidFile`, `stopStep`, `exitStopStep`, `toolSpawnOptions` | The platform functions. Each takes the platform name as an argument (see Platforms). |
| `ensureDaemon`, `daemonStatus`, `tailnetTools`, `joinInstance`, `removeInstance`, `listInstances`, `instanceState`, `upArgs`, `renderNodeName` | The instance services behind `lw dev tailnet` (see Daemon lifecycle and Instance services). |
| `readMachineFile`, `renderMachineFile`, `setLanAccess`, `MACHINE_FILE`, `MACHINE_DEFAULTS`, `machineName` | The machine file `tailnet.toml` (see The machine file). |
| `handlerTarget`, `handlerAction`, `portListens` | The Serve handler check (see The Serve handler). |
| `planLocalAccess`, `programConfig`, `serviceParts`, `adminScript`, `runAdminStep`, `checkLanAccess`, `runDnsHook` and the other names of `services/local-access-api.mts` | Local access, LAN access and the administrator step. |
| `tailscaleConfig`, `ngrokConfig` | The config schemas of the two drivers, for a consumer that reads `maxTunnels` or the binaries. |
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

`lw dev` resolves a driver per consumer: a surface, or a module process such as the GPU broker
(see the `dev` README). A consumer with a `tunnelInstance` opens on `tailscale`. A webhook surface
can use `cloudflared` while the client surface uses its instance. The `lw dev tailnet` commands of
the `dev` module set an instance up. The skill `lw-dev-tailnet` of this module
(`harness/skills/lw-dev-tailnet/SKILL.md`) gives an agent the setup of a new machine.

## Dev tailnet instances

An instance is one user-space `tailscaled` (`--tun=userspace-networking`) with its own state
folder and endpoint, logged in to a tailnet that holds only your own devices. An instance serves
one consumer on port 443 of its own name, `<instance>-<machine>.<tailnet>.ts.net`. An instance
exists when its state folder exists. `lw dev tailnet add <instance>` makes it.

| Platform | State folder of instance `<i>` | Endpoint |
|---|---|---|
| Linux, macOS | `<root>/<i>/` | The Unix socket `<root>/<i>/tailscaled.sock` |
| Windows | `<root>\<i>\` | The named pipe `\\.\pipe\<pipePrefix><i>` |

The root is driver key `tailnetDir`, else `DEV_TAILNET_DIR`, else
`${XDG_STATE_HOME:-~/.local/state}/dev-tailscale` (`%LOCALAPPDATA%\dev-tailscale` on Windows). `pipePrefix` is a driver key with the default
`dev-tailscale-`, and a dev run sets it from the machine file. `open(port, { socket })` takes an
endpoint as it is, and the driver starts no daemon for it. Every `tailscale` call of an instance
tunnel carries `--socket <endpoint>`. Each endpoint has its own HTTPS ports, so the first tunnel
of an instance serves on 443.

An instance tunnel skips the readiness check, because a user-space instance has no TUN device and
this machine has no route to its tailnet address. Local access gives the machine that route (see
Local access).

### Daemon lifecycle

`open(port, { instance })` on the `tailscale` driver follows this order:

1. A daemon answers `tailscale status --json` on the endpoint. The driver uses it and never stops
   it. So a `tailscaled` that a service manager runs stays up.
2. The state folder exists and no daemon answers. The driver starts
   `<daemonBinary> --tun=userspace-networking --statedir=<folder> --socket=<endpoint> --port=0`.
   It waits for backend state `Running`, at most `daemonTimeoutMs`. It writes the pid into
   `<folder>/lw-daemon.pid`. The start lock `<folder>/lw-daemon.lock` covers the check, the start
   and the pid file, so two runs that start at once start one daemon. The second run waits at
   most twice `daemonTimeoutMs`, then uses that daemon. A lock of a process that no longer runs
   is removed. A lock that a live process holds past the wait gives `tunnel.tailscale.busy`.
3. No state folder exists. `open()` rejects with `tunnel.tailscale.socket`. The message names the
   instance, the folder and `lw dev tailnet add <instance>`.

The driver opens no other tunnel in case 3: a fallback to a public driver would publish the dev
server. A socket file that no daemon answers does not stop case 2. A new daemon that reports
`NeedsLogin`, `NeedsMachineAuth` or `Stopped` rejects `open()` with `tunnel.tailscale.down` at
once, and the message names the same command. A daemon that is not ready within
`daemonTimeoutMs` gives `tunnel.timeout`, and one that exits first gives `tunnel.exited`.

`close()` turns the Serve handler off, then stops a daemon that this driver started. Two tunnels
on one instance share one daemon and report the same `pid`. The last `close()` stops it.
`Tunnel.closed` also resolves when the daemon exits by itself. `Tunnel.pid` is undefined for a
daemon of case 1, for `opts.socket` and for the system `tailscaled`.

### The Serve handler

A killed run leaves its Serve handler in the daemon state. So the driver runs
`tailscale serve status --json` before each serve and reads the handler of the HTTPS port:

| Handler on the HTTPS port | The driver |
|---|---|
| None | Serves. |
| Its target is the port of this `open()` | Serves again. |
| Its target is another port, and nothing listens there | Turns the handler off, then serves. |
| Its target is another port, and a program listens there | Rejects with `tunnel.tailscale.busy`. The message names the instance and that port. |

A TCP connect to the handler target, with a limit of 1 second, says if a program listens. Output
that is not the expected JSON gives `tunnel.tailscale.status`.

### Instance services

`lw dev tailnet` of the `dev` module calls these functions. Each takes
`InstanceDeps = { platform, root, pipePrefix, tools }`, and `tailnetTools(cfg, platform)` gives
`tools` for the two binaries of the driver config.

| Function | What it does |
|---|---|
| `ensureDaemon(ref, tools, { platform, goal })` | Gives the daemon of an instance by the three cases above. Goal `running` waits for backend state `Running`. Goal `answers` waits only until the daemon takes a call. `owner` is `ours` or `external`, and `stop()` leaves an external daemon up. |
| `joinInstance(name, opts, deps)` | Makes the state folder (mode 0700), starts the daemon, runs `tailscale up --login-server=<url> --hostname=<node name>` with `--advertise-tags` and `--auth-key=file:<path>` when given, and stops a daemon that it started. `joined` is false for a node that already runs. A new folder goes when the join fails. |
| `removeInstance(name, deps)` | Logs the node out and deletes the state folder. Under a daemon that `lw` did not start, it logs the node out, keeps the folder and throws `tunnel.tailnet.external`. |
| `listInstances(deps)`, `instanceState(name, deps)` | The state of each instance: `daemon` (`ours`, `external` or `stopped`), `backendState`, `dnsName`, `endpoint` and `tags`. They start and stop nothing. |
| `renderNodeName(template, instance, machine)` | The node name from the `nodeName` template. A result that is no DNS label throws `tunnel.tailnet.node-name`. |

An auth key is a file path in `JoinOptions.authKeyFile`. `tailscale up` gets
`--auth-key=file:<path>` and reads the key itself, so the key is in no process argument list.

## The machine file

A fact of one machine or one tailnet lives in `<machine folder>/tailnet.toml`, never in a project
repository. The machine folder is the config folder of `lw`: `LW_CONFIG_DIR`, else
`$XDG_CONFIG_HOME/launchwright`, else `%LOCALAPPDATA%\launchwright` on Windows and `~/.config/launchwright` on Linux and macOS. The command layer reads the file
and gives the values to the services. `readMachineFile(source, facts, parse)` takes the file text
(null for a missing file), the facts of the machine and a TOML parser, such as `parse` of
`smol-toml`.

Each key is optional. An unknown key, a bad value or text that is not TOML throws
`tunnel.tailnet.config`, and the message holds the file, the key and the line.

| Key | Default | What it does |
|---|---|---|
| `loginServer` | `https://controlplane.tailscale.com` | The control server of `tailscale up`. |
| `machine` | The host name to its first dot, lower case, each other character as `-` | The machine part of a node name. |
| `nodeName` | `{instance}-{machine}` | The node name template. |
| `tags` | `["tag:dev"]` | The tags of a surface instance. An empty list sends none. |
| `authKeyFile` | `<machine folder>/tailnet-authkey` | The optional auth key file. |
| `pipePrefix` | `dev-tailscale-` | The named pipe prefix (Windows only). |
| `fleet.brokerTags` | `["tag:dev-broker"]` | The tags of a broker instance. |
| `fleet.hostTags` | `["tag:dev-gpu"]` | The tags of a rented host that joins (see the `gpu` README). |
| `fleet.credentialFile` | `<machine folder>/tailnet-api-credential` | The API credential file of the host join. |
| `fleet.keyTtlSeconds` | `900` | The life of a join key. |
| `local.address` | `127.0.0.2` | The loopback address of local access. |
| `local.node` | The Node binary that runs `lw` | The Node binary of the local access service. |
| `local.certMaxAgeHours` | `12` | The age at which the program asks for the certificate again. |
| `lan.address` | none | The LAN address of this machine. `lw dev tailnet lan on` writes it. |
| `lan.allow` | `[]` | The allowed IPv4 addresses or CIDRs. `lw dev tailnet lan on` writes it. |
| `lan.dnsHook` | none | The absolute path of the DNS hook: an executable file. `lw` runs it with no shell, so on Windows it is an `.exe`. A `.cmd`, `.bat` or `.ps1` file does not start there. |
| `lan.firewall` | `auto` | `auto` writes the firewall rules of LAN access. `none` writes no rule. |

`renderMachineFile(defaults)` gives the text of a new file: each key as a comment line in dotted
form with its default, such as `# fleet.keyTtlSeconds = 900`. The text sets no key.
`setLanAccess(source, lan)` sets or removes `lan.address` and `lan.allow` and keeps each other
line.

## Local access

A user-space daemon gives the machine no route to its own tailnet address. Local access makes the
machine answer for its instances at `local.address`, so the browser of the dev machine opens the
same `https://` address as a phone on the tailnet. It has three parts: one program, one service
and one block in the hosts file.

| Part | Behavior |
|---|---|
| Program | `services/local-access-program.mjs`, one file with Node built-ins only. `local on` copies it to `<machine folder>/local-access.mjs`. For each TLS connection it reads the server name, finds the instance with that DNS name, and reads the target port from `tailscale serve status --json` of that instance. One answer serves each connection of that port for 5 seconds, and a target that does not answer is asked again at the next connection. It pipes bytes both ways, so HTTP and websockets pass. Each listener holds 256 open connections at most and closes each new one past that. |
| Config | `<machine folder>/local-access.json`: the `tailscale` binary, the instances with their endpoints, the certificate folder and `lan.allow`. The program reads it again when its mtime changes, so a new instance or a new allowlist needs no restart and no administrator. |
| Certificate | The program runs `tailscale cert` for a name with no certificate, or with one older than `local.certMaxAgeHours`. The files are in `<machine folder>/local-access-certs`. The key file has mode 0600 on Linux and macOS. |
| No target | A name with no handler, or with a dead target port, gets HTTP 502 with the line `local access: the instance <name> <reason>.` |
| Hosts block | One block between `# launchwright tailnet begin` and `# launchwright tailnet end`, with one `<local.address> <dns name>` line per instance. No other line changes. The file is `/etc/hosts`, or `%SystemRoot%\System32\drivers\etc\hosts` on Windows. A name with a character outside `[a-z0-9.-]` throws `tunnel.tailnet.hosts.name`. |

The program listens on each port of driver key `httpsPorts` (default 443, 8443 and 10000). Its
command line is
`node local-access.mjs --config <file> --listen <address>:<port> [--listen ...] [--log <file>]`,
or `--config <file> --inetd` under launchd. A bad argument exits 2.

The service per platform (`serviceParts`):

| Platform | Service | Port 443 |
|---|---|---|
| Linux | The systemd system unit `launchwright-tailnet.service` with `User=` the developer, `AmbientCapabilities=CAP_NET_BIND_SERVICE` and `NoNewPrivileges=true`. | The capability. |
| macOS | The launchd daemon `dev.launchwright.tailnet` with `UserName` the developer. launchd holds each socket and starts the program once per connection (`inetdCompatibility`). The second daemon `dev.launchwright.tailnet.address` adds `local.address` to `lo0` at boot with `/sbin/ifconfig`. | launchd, because macOS refuses a user the bind of a port below 1024 on a loopback address. |
| Windows | The Task Scheduler task `launchwright-tailnet` at logon of the developer, with run level `LeastPrivilege`. The machine folder keeps the task text as `launchwright-tailnet-task.xml`. | No privilege is necessary. |

`planLocalAccess(input)` compares the hosts block and the service files with what the instances
and the machine file need. It gives the changes of one administrator step, or undefined when
nothing differs. Goal `on` installs, goal `off` removes, and goal `sync` updates only where a
service file exists. `lw dev tailnet local on` uses `on`, `local off` uses `off`, and `add`,
`remove`, `lan on` and `lan off` use `sync`.

- `checkPortsFree(service, probe)` throws `tunnel.tailnet.local.held` before the first install
  when a program holds an address and a port. The message names the address, the port, and the pid
  when `ss`, `lsof` or `netstat` gives it.
- A Linux machine without systemd throws `tunnel.tailnet.local.unsupported`. The message holds the
  command that starts the program by hand.
- A stopped daemon reports no DNS name. So `localInstances(states, recorded)` merges the live
  states with the record of the last `local-access.json`, and a sync keeps the hosts line of a
  stopped instance.
- `local off` removes the service, the block, the program copy, the config, the certificates and
  the log.

## LAN access

LAN access lets a listed device of the same network open the address with no Tailscale app.
`checkLanAccess(address, allow)` checks the values of `lan on <address> <allow...>`. It throws a
`UsageError` (exit 2) for an address that is not IPv4, for no entry, and for an entry that is no
IPv4 address or CIDR.

| Part | Behavior |
|---|---|
| Listener | The service also listens on `lan.address`, on the same ports. The loopback listener stays and has no allowlist. |
| Allowlist | A connection to an address outside `127.0.0.0/8` is a LAN connection. The program closes it before TLS unless its peer is in `lan.allow`. The log line is `local access: closed a LAN connection from <address>, which lan.allow does not hold.` |
| Firewall, Linux | `iptables` is found at `/usr/sbin/iptables`, `/sbin/iptables` or `/usr/bin/iptables` only. With `lan.firewall = "auto"` and no `iptables` there, `lw dev tailnet` prints one line and writes no rule. With `lan.firewall = "auto"` and `iptables` on the machine, the unit inserts one `INPUT` accept rule per entry at start (`ExecStartPre=+`) and deletes each at stop. A rule limits source, destination address and TCP port, and carries the comment `launchwright-tailnet`. Only `iptables` runs as root. |
| Firewall, Windows | One Defender Firewall rule named `launchwright-tailnet` with the same three limits. The machine folder keeps its text as `launchwright-tailnet-firewall.ps1`. |
| Firewall, macOS | No rule. Allow the Node binary in the application firewall by hand. |
| DNS records | `dnsRecords(instances, address)` gives one `<dns name> A <lan.address>` line per instance. The developer adds each record in the DNS of the gateway. |
| DNS hook | `runDnsHook(hook, change, run)` runs `<hook> add <dns name> <address>` or `<hook> remove <dns name>`. A hook that fails or does not start never throws. The result holds its output and the record to change by hand. |

`firewallRules(settings)` gives no rule for `lan.firewall = "none"`, with LAN access off, on
macOS, and on a Linux machine with no `iptables`. The allowlist of the program still applies. A
device can claim an allowed address, so the allowlist stops a casual device only.

## The administrator step

The hosts block, the service files and the firewall rules need the administrator. Each change
runs as one generated script behind one prompt. `adminSummary(changes)` gives one line per change
for the developer to read first. `writeAdminScript(dir, changes)` writes
`lw-tailnet-admin.sh` (POSIX `sh`) or `lw-tailnet-admin.ps1` (PowerShell) with mode 0700 into a
private temp folder. `runAdminStep(script, facts, run)` runs it:

| Situation | How it runs |
|---|---|
| Linux or macOS with a terminal | `sudo sh <script>` |
| Linux or macOS with no terminal, `SUDO_ASKPASS` set | `sudo -A sh <script>` |
| Windows | `powershell.exe` starts the script with `-Verb RunAs`, behind the UAC prompt, and waits for its exit code. |
| No terminal and no `SUDO_ASKPASS` | Throws `tunnel.tailnet.admin`. The message holds `sudo sh '<script>'`. |

A script that exits with a code other than 0 throws `tunnel.tailnet.admin.failed`. The script
stays at its path in both failure cases, so the developer can read it and run it. The script
changes only the hosts block, the service files and the firewall rules. It installs no sudoers
line and no setuid file, so nothing persistent lets the developer account act as the
administrator.

## Platforms

Each platform choice is a pure function with the platform name (`linux`, `darwin` or `win32`) as
an argument, so a test on Linux checks all three. `platformOf(name)` gives `linux` for each other
POSIX system. No service reads `process.platform` or the process env. The provider and each
command call `hostFacts()` at their edge, and a tool driver takes it as `deps.host`. `deps.host` is
required: a tool driver and `TunnelManager` built without it is a type error.

| Function | Linux and macOS | Windows |
|---|---|---|
| `instanceEndpoint(platform, root, instance, pipePrefix)` | `<root>/<instance>/tailscaled.sock` | `\\.\pipe\<pipePrefix><instance>` |
| `stopStep(platform, pid, 'ask')` | SIGTERM to the process group `-pid` | `taskkill /PID <pid> /T` |
| `stopStep(platform, pid, 'force')` | SIGKILL to the process group | `taskkill /PID <pid> /T /F` |
| `exitStopStep(platform, pid)` | SIGTERM to the process group | `taskkill /PID <pid> /T /F`, because nothing can send a second step |
| `toolSpawnOptions(platform)` | `detached: true`, so the tool leads its own process group | `detached: false`, because `taskkill /T` walks the process tree |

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

A tool process runs in its own process group on Linux and macOS. When `lw dev` or
`lw dev tunnel open` dies without a teardown (SIGKILL, a crash), the tool can keep running. The
run registry of the `dev` module keeps the pid, the start time and the command line of each tool
process that `lw` started. The `tailscaled` that the driver started for an instance is such a
process. `lw dev tunnel status` lists a tool whose holder is gone as an orphan.
`lw dev tunnel close --orphans` checks each one again (start time, command line,
`verifiedProcess`) and sends SIGTERM to its process group, or runs `taskkill` on its process tree
on Windows. It stops no other process.

`close()` stops the tool with its child processes: the `ask` step of `stopStep`, then the `force`
step after `killGraceMs`. A second `close()` does nothing. When the Node process exits without
`close()`, an exit listener runs `exitStopStep` for each tool that still runs.

## Errors

Each error is a `LaunchwrightError`.

| Code | When |
|---|---|
| `tunnel.port.invalid` | The port is not an integer from 1 to 65535. |
| `tunnel.hostname.unsupported` | The driver has no `hostname` capability and `open()` got a hostname. |
| `tunnel.binary.missing` | The binary does not exist or is not executable. For the daemon of an instance, the message names `tunnel.drivers.tailscale.daemonBinary`. |
| `tunnel.exited` | The tool exited before it gave a URL, or the `tailscaled` of an instance exited before it was ready. The message and `context.stderr` hold the last 20 stderr lines. |
| `tunnel.timeout` | The tool gave no URL within `timeoutMs`, or the `tailscaled` of an instance was not ready within `daemonTimeoutMs`. |
| `tunnel.not-ready` | The URL did not answer over HTTPS within `readiness.timeoutMs`. The tunnel is closed. `context.stage` is `dns` or `https`. |
| `tunnel.command.failed` | A short command (tailscale) exited with a code that is not 0. The message holds the last 20 lines of stderr and of stdout, each with its stream name, and `context.stderr` and `context.stdout` hold them. Blank lines are left out. When `tailscale serve` or `funnel` prints `https feature` or `501 Not Implemented`, the message adds a hint: the tailnet control server does not offer HTTPS certificates (a self-hosted control server may not), so turn them on or use another driver. `context.hint` is then `no-https-certificates`. |
| `tunnel.tailscale.down` | Tailscale is not connected. For an instance, the message names the instance, the backend state and `lw dev tailnet add <instance>`. |
| `tunnel.tailscale.ports` | Each HTTPS port in `httpsPorts` is in use. |
| `tunnel.tailscale.socket` | The instance has no state folder, or the `socket` path does not exist. For an instance, the message names the folder and `lw dev tailnet add <instance>`. `context` holds `instance`, `stateDir` and `socket`. |
| `tunnel.tailscale.busy` | The HTTPS port of the daemon serves another local port, and a program listens there. `context` holds `daemon`, `httpsPort` and `port`. Also: another live process holds the start lock of the instance past the wait. `context` then holds `instance` and `path`. |
| `tunnel.tailscale.status` | `tailscale status --json` or `tailscale serve status --json` did not print the expected JSON. |
| `tunnel.tailscale.instance` | The instance name does not match `^[a-z0-9-]{1,30}$`. |
| `tunnel.ngrok.limit` | A dev run resolves more tunnels to `ngrok` than `drivers.ngrok.maxTunnels`. The `dev` module throws it before a tool starts. `context` holds `consumers` and `maxTunnels`. |
| `tunnel.tailnet.config` | `tailnet.toml` has an unknown key or a bad value, or is not TOML. `context` holds `file`, `key` and `line`. |
| `tunnel.tailnet.node-name` | The node name from the `nodeName` template is no DNS label. |
| `tunnel.tailnet.external` | `removeInstance` ran under a daemon that `lw` did not start. The node is logged out, and the state folder stays. |
| `tunnel.tailnet.hosts.name`, `tunnel.tailnet.hosts.address`, `tunnel.tailnet.hosts.block` | A DNS name has a character outside `[a-z0-9.-]`, `local.address` is no IPv4 address, or the hosts file has the begin line with no end line. |
| `tunnel.tailnet.service.value` | A value of the service definition is not valid: an address, an allowlist entry, a port, or a path or user with a control character or a double quote. `context.key` names it. |
| `tunnel.tailnet.local.held` | A program holds an address and a port of local access. `context` holds `address`, `port` and `pid` when known. |
| `tunnel.tailnet.local.unsupported` | `local on` on a Linux machine without systemd. `context.command` is the command that starts the program by hand. |
| `tunnel.tailnet.local.config` | `local-access.json` is not JSON or lacks a key. |
| `tunnel.tailnet.admin` | An administrator step has no terminal and no `SUDO_ASKPASS`. `context.script` is the script path. |
| `tunnel.tailnet.admin.failed` | The administrator script exited with a code other than 0. `context` holds `script` and `code`. |
| `tunnel.tailnet.admin.text` | A file text holds the line that ends a text in the `sh` script. |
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
| `targetHost` | string | `127.0.0.1` | The host that each tool driver points its tunnel at. A driver with its own `targetHost` key keeps it. The `fake` driver has no target. |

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
| `killGraceMs` | int | `3000` | The time that the tool gets after SIGTERM before SIGKILL, or after `taskkill` before `taskkill /F` on Windows. |
| `exitDrainMs` | int | `250` | The time that the last output lines get to arrive after the tool exits. |
| `env` | record | `{}` | Env vars added to the tool's env. The tool also gets the env of the Node process. |
| `readiness` | object or `'off'` | section `readiness`, else the defaults | The readiness check of this driver. |
| `targetHost` | string | section `targetHost` | The host that this driver points its tunnel at. |

Keys of one driver:

| Driver | Key | What it does |
|---|---|---|
| `cloudflared` | none | Only the common keys. Any other key, such as `hostname` or `tunnel`, fails boot. |
| `ngrok` | `authtoken`, `hostname` | The authtoken (given as `NGROK_AUTHTOKEN`) and a fixed hostname (`--url`). |
| `ngrok` | `maxTunnels` | The tunnels that one account holds at a time (default `1`, the limit of a free account). A dev run with more `ngrok` tunnels fails with `tunnel.ngrok.limit` before a tool starts. |
| `tailscale` | `httpsPorts`, `funnel` | The HTTPS ports to use per `tailscaled` (default `[443, 8443, 10000]`). `funnel: true` makes the URL public. |
| `tailscale` | `tailnetDir` | The folder of the dev tailnet instances. Default: `DEV_TAILNET_DIR`, else `${XDG_STATE_HOME:-~/.local/state}/dev-tailscale`, or `%LOCALAPPDATA%\dev-tailscale` on Windows. |
| `tailscale` | `daemonBinary` | The daemon binary of an instance: a name on `PATH`, or a path (default `tailscaled`). |
| `tailscale` | `daemonTimeoutMs` | The time that `open()` waits for backend state `Running` of a daemon that it starts (default `30000`). |
| `tailscale` | `handlerConnectMs` | The time that one connect to the local target of an old Serve handler gets, to see if a program listens there (default `1000`). |
| `tailscale` | `pipePrefix` | The named pipe prefix of an instance on Windows (default `dev-tailscale-`). A dev run sets it from the machine key `pipePrefix`. |
| `fake` | `domain` | The domain of the fake URLs (default `tunnel.test`). |

## Drivers

| Driver | Capabilities | How it opens a tunnel |
|---|---|---|
| `cloudflared` | none | A quick tunnel: `cloudflared tunnel --url http://<targetHost>:<port>`, then it reads the `https://*.trycloudflare.com` URL from stderr. No account is necessary. A hostname gives `tunnel.hostname.unsupported`. |
| `ngrok` | `hostname` | `ngrok http <targetHost>:<port> --log stdout --log-format json`, then it reads `url` from the `started tunnel` line. |
| `tailscale` | `stable` | `tailscale status --json` gives `Self.DNSName`. Then the Serve handler check, then `tailscale serve --bg --https=<httpsPort> http://<targetHost>:<port>`. `close()` runs `tailscale serve --https=<httpsPort> off`. With an instance or a socket, each call starts with `--socket <endpoint>`. With an instance, `open()` starts the `tailscaled` when none answers. The URL is the tailnet name of the `tailscaled`, so it stays the same across runs. |
| `fake` | `hostname`, `stable` | Starts nothing. Gives `https://<name>-<port>.<domain>`, or `https://<hostname>`. After `drop(port)`, the next open of the port gives `https://<name>-<port>-<n>.<domain>`. |

`hostname`: `open()` accepts a fixed hostname. `stable`: the URL stays the same without a hostname.

The contract has version `2`: version 2 adds `Tunnel.closed`. `cloudflared` and `ngrok` resolve
`closed` when the tool process exits. `tailscale` resolves `closed` on `close()` and `closeAll()`,
and when a `tailscaled` that the driver started exits.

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

The tests never run the real tools. `fixtures/bin/` holds stubs of `cloudflared`, `ngrok`,
`tailscale` and `tailscaled` that print the real tools' output lines. Each real driver runs the
contract suite against its stub. `STUB_MODE` in the driver's `env` selects a failure case. The
`tailscale` stub reads a leading `--socket <dir>/<instance>/tailscaled.sock` and names the host
`<instance>-devbox`. A call with `--socket` fails unless the socket file holds `external` or a
live pid, as a real CLI fails with no daemon. The `tailscaled` stub writes its pid into the socket
path, and `STUB_DAEMON_MODE` (`ok`, `fail` or `mute`) selects its case.

The unit tests call each platform function for `linux`, `darwin` and `win32` and compare the
text: the endpoint, the stop step, the service definition, the administrator script, the hosts
path and the firewall rule. The local access program runs in a test on a free port of `127.0.0.1`
with a test certificate. The guard `tools/tests/guards/repo/tailnet-machine-facts.test.mts` fails
when this README, the skill or the guide holds an address outside the documentation ranges, a
tailnet name with no placeholder, or a home path.

The readiness case of the contract runs each tool driver with `readinessStub()`: the first DoH
query of a name gives NXDOMAIN and the first request gets 530, so `open()` must retry. No test
sends a DoH query or a request off this machine.

## Links

- Reference: [tunnel](../../docs/site/reference/modules/tunnel.md).
- Guide: [Tunnels](../../docs/site/digging-deeper/tunnels.md).
