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
  - modules/tunnel/ts/src/services/platform.mts
  - modules/tunnel/ts/src/services/instance.mts
  - modules/tunnel/ts/src/services/instance-daemon.mts
  - modules/tunnel/ts/src/services/instances.mts
  - modules/tunnel/ts/src/services/machine-file.mts
  - modules/tunnel/ts/src/services/serve-handler.mts
  - modules/tunnel/ts/src/services/local-access.mts
  - modules/tunnel/ts/src/services/service-def.mts
  - modules/tunnel/ts/src/services/admin-step.mts
  - modules/tunnel/ts/src/services/lan-access.mts
  - modules/tunnel/ts/src/drivers/tunnel/tailscale.mts
  - modules/tunnel/ts/src/drivers/tunnel/ngrok.mts
  - modules/tunnel/harness/skills/lw-dev-tailnet/SKILL.md
  - modules/tunnel/ts/src/drivers/tunnel/contract.mts
  - modules/tunnel/ts/src/drivers/tunnel/fake.mts
  - modules/tunnel/ts/src/testing/index.mts
  - modules/tunnel/ts/src/testing/contract.mts
  - modules/tunnel/ts/tests/contract/tunnel.test.mts
  - modules/dev/ts/src/commands/tunnel.command.mts
  - modules/dev/ts/src/commands/tailnet.command.mts
  - modules/dev/ts/src/services/tunnel-driver.mts
  - modules/dev/ts/src/services/run-tunnels.mts
  - modules/dev/ts/src/services/fleet-tailnet.mts
  - modules/dev/ts/src/services/tailnet.mts
  - modules/tunnel/ts/bin/lw-tailnet.mjs
  - modules/tunnel/ts/src/commands/lw-tailnet.mts
  - modules/tunnel/ts/src/commands/lw-tailnet-policy.mts
  - modules/tunnel/ts/src/commands/lw-tailnet-skill.mts
  - modules/tunnel/ts/src/commands/lw-tailnet-serve.mts
  - modules/tunnel/ts/src/services/tailnet-serve.mts
  - modules/tunnel/ts/src/services/tailnet-setup.mts
  - modules/tunnel/ts/src/services/tailnet-adopt.mts
  - modules/tunnel/ts/src/services/tailnet-check.mts
  - modules/tunnel/ts/src/services/tailnet-instances.mts
  - modules/tunnel/ts/src/services/tailnet-access.mts
  - modules/tunnel/ts/src/services/tailnet-doctor.mts
  - modules/tunnel/ts/src/services/tailnet-policy.mts
  - modules/tunnel/ts/src/services/tailnet-policy-verb.mts
  - modules/tunnel/ts/src/services/tailnet-skill.mts
  - playground/apps/vite.tunnel.ts
  - modules/dev/ts/src/config.mts
synced:
  commit: 519a574e2
  hash: sha256:26ad0fdc4425bc7de7e1ca63f65ec57fe12f643560b5f7d45029cfa7af98eaf0
---

# Tunnels

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
  - [Choosing a Driver](#choosing-a-driver)
  - [Driver Settings](#driver-settings)
- [The Dev Tailnet](#the-dev-tailnet)
  - [Dev Tailnet Instances](#dev-tailnet-instances)
  - [Setting Up the Tailnet](#setting-up-the-tailnet)
  - [The lw-tailnet Command](#the-lw-tailnet-command)
  - [The Recorded Tailnet](#the-recorded-tailnet)
  - [The Policy Command](#the-policy-command)
  - [The Skill in Every Project](#the-skill-in-every-project)
  - [The Machine File](#the-machine-file)
  - [Local Access](#local-access)
  - [LAN Access](#lan-access)
  - [The Administrator Step](#the-administrator-step)
- [Tunnels in lw dev](#tunnels-in-lw-dev)
  - [The Driver of Each Consumer](#driver-of-each-consumer)
  - [The Broker on the Tailnet](#broker-on-the-tailnet)
  - [Vite Behind a Tunnel](#vite-behind-a-tunnel)
- [Opening a Tunnel by Hand](#opening-a-tunnel-by-hand)
- [Opening a Tunnel in Code](#opening-a-tunnel-in-code)
- [Readiness](#readiness)
- [Orphan Processes](#orphan-processes)
- [Errors](#errors)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `tunnel` module opens an HTTPS URL to a port on your machine. A development run uses it
for a Telegram webhook, for a Mini App, for a phone on another network, and for the GPU broker
that a rented host calls. `cloudflared` and `ngrok` give a public URL, and `tailscale` gives a
URL that only the devices of your tailnet reach. This page gives the `podcasts` API a public URL,
so the Telegram bot of the [Telegram](telegram.md) page receives its updates on a laptop. It then
puts the `podcasts` web app on a private dev tailnet address for your phone. The module is
TypeScript only, and it runs on Linux, macOS and Windows.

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
| `targetHost` | `127.0.0.1` | The host that each tool driver points its tunnel at. |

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
| `killGraceMs` | `3000` | The time that the tool gets after SIGTERM before SIGKILL. On Windows it is the time between `taskkill` and `taskkill /F`. |
| `exitDrainMs` | `250` | The time that the last output lines get to arrive after the tool exits. |
| `env` | `{}` | Env vars added to the env of the tool. |
| `readiness` | the section, else the defaults | The readiness check of this driver, or `'off'`. |
| `targetHost` | the section key | The host that this driver points its tunnel at. |

| Driver | Extra keys | What they do |
|---|---|---|
| `cloudflared` | none | Any other key, such as `hostname`, fails the boot. |
| `ngrok` | `authtoken`, `hostname` | The authtoken (from `NGROK_AUTHTOKEN`) and a fixed hostname. |
| `ngrok` | `maxTunnels` | The tunnels that one account holds at a time (default `1`, the limit of a free account). |
| `tailscale` | `httpsPorts`, `funnel` | The HTTPS ports per `tailscaled` (default `[443, 8443, 10000]`). `funnel: true` makes the URL public. |
| `tailscale` | `tailnetDir` | The folder of the dev tailnet instances. Default: `DEV_TAILNET_DIR`, else `${XDG_STATE_HOME:-~/.local/state}/dev-tailscale`, or `%LOCALAPPDATA%\dev-tailscale` on Windows. |
| `tailscale` | `daemonBinary`, `daemonTimeoutMs` | The daemon binary of an instance (default `tailscaled`), and the time that `open()` waits for a daemon that it starts (default `30000`). |
| `tailscale` | `handlerConnectMs` | The time that one connect to the local target of an old Serve handler gets, to see if a program listens there (default `1000`). |
| `tailscale` | `tailnet` | The MagicDNS suffix of the dev tailnet. `lw dev` sets it from the machine file. An instance on another tailnet fails with `tunnel.tailnet.other`. |
| `fake` | `domain` | The domain of the fake URLs (default `tunnel.test`). |

> [!NOTE]
> A config that names a driver that a release removed fails boot with
> `tunnel.driver.unknown`. [Upgrade to 0.17.0](https://github.com/launchwrighthq/framework/blob/main/docs/upgrading/0.17.0.md) lists the steps.

## The Dev Tailnet {#the-dev-tailnet}

A dev tailnet is a tailscale.com tailnet that holds only your own devices. A machine has one dev
tailnet, and every project on the machine puts its instances on it. The command `lw-tailnet` of
the module sets it up on Linux, macOS and Windows, in any project. In a Launchwright project,
`lw dev tailnet` runs the same verbs with the instances of the project config, and `lw dev` starts
and stops the daemons. The skill `lw-dev-tailnet` ships with the module, so an agent in your
project can run the same steps.

### Dev Tailnet Instances {#dev-tailnet-instances}

An instance is one user-space `tailscaled` with its own state folder. It serves one consumer on
port 443 of its own name, `<instance>-<machine>.<tailnet>.ts.net`. The `podcasts` project uses the
instance `podcasts` for its web app.

| Platform | State folder of instance `<i>` | Endpoint |
|---|---|---|
| Linux, macOS | `<root>/<i>/` | The Unix socket `<root>/<i>/tailscaled.sock` |
| Windows | `<root>\<i>\` | The named pipe `\\.\pipe\<pipePrefix><i>` |

The root is `tailnetDir`, else `DEV_TAILNET_DIR`, else
`${XDG_STATE_HOME:-~/.local/state}/dev-tailscale`, or `%LOCALAPPDATA%\dev-tailscale` on Windows.
You never start the daemon by hand. `open(port, { instance })` on the `tailscale` driver follows this order:

1. A daemon answers on the endpoint. The driver uses it and never stops it. So a `tailscaled`
   that you run under a service manager stays up.
2. The state folder exists and no daemon answers. The driver starts the `tailscaled` of the
   instance in user space, with that folder and that endpoint. It waits for backend state
   `Running`, at most `daemonTimeoutMs`. `close()` stops that daemon. The start lock
   `lw-daemon.lock` in the state folder lets one run at a time start the daemon. A second run
   that starts at the same time waits, then uses the daemon of the first run.
3. No state folder exists. `open()` fails with `tunnel.tailscale.socket`, and the message names
   `lw dev tailnet add <instance>`.

No other driver opens in case 3, so the dev server never becomes public by accident. A node that
is logged out fails with `tunnel.tailscale.down` and names the same command.

Before it serves, the driver reads the Serve handler that the HTTPS port already has:

| Handler on the HTTPS port | The driver |
|---|---|
| None | Serves. |
| Its target is your port | Serves again. |
| Its target is another port, and nothing listens there | Turns it off, then serves. A killed run left it. |
| Its target is another port, and a program listens there | Fails with `tunnel.tailscale.busy`. Another live run holds the address. |

### Setting Up the Tailnet {#setting-up-the-tailnet}

Install `tailscale` and `tailscaled` first. The instance daemons run in user space and do not
use the system service of the package.

| Platform | Install |
|---|---|
| Linux | The `tailscale` package of the distribution: `curl -fsSL https://tailscale.com/install.sh \| sh`, or the package manager. |
| macOS | `brew install --formula tailscale`. The formula holds the open source `tailscaled`. |
| Windows | `winget install --id Tailscale.Tailscale`. |

Use one tailnet for the dev instances of the machine only, never a tailnet that holds production
nodes. Turn MagicDNS and HTTPS certificates on in its admin console. Optionally make a tagged auth
key with a life of 90 days at most, and save it as `<machine folder>/tailnet-authkey` with mode
0600. With it, `add` needs no browser. [The Policy Command](#the-policy-command) writes the access
policy of the tailnet.

Give the web app of `podcasts` its instance, then run the setup:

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

`setup` runs the machine checks and finds or writes the machine file. It prints the dev policy
with the tags of your machine file. Then it joins each `tunnelInstance` of the project config, and
records the tailnet of the instances in the machine file. Without an auth key file,
`tailscale up` prints a login link. A second run changes nothing.

With no machine file, `setup` first asks the daemon of each state folder under the instance root
for its node. It starts no daemon and joins no node:

| Instances that answer | What `setup` does |
|---|---|
| None | Writes the machine file with each key as a comment. |
| One or more, on one tailnet | Adopts them: writes the keys `tailnet` and `machine` from them, and prints `adopted` with each instance. |
| Instances on two tailnets | Fails with `tunnel.tailnet.adopt`, lists each instance with its tailnet, and writes nothing. |

So the first project on a machine sets the dev tailnet up, and each later project only adds its
own instances. A state folder with no answering daemon stays as it is.

| Command | What it does |
|---|---|
| `lw dev tailnet setup [--local] [--retarget]` | The first run on a machine. `--local` also turns local access on. `--retarget` moves a [recorded tailnet](#the-recorded-tailnet). |
| `lw dev tailnet add [instances...]` | Joins instances and prints the DNS name of each. With no name, it takes each `tunnelInstance` of the project config. A node that already runs stays as it is. |
| `lw dev tailnet remove <instance>` | Logs the node out and deletes the state folder. |
| `lw dev tailnet status [instance] [--json]` | The machine keys, local access, LAN access and one line per instance: name, daemon, backend state, DNS name, endpoint and tags. |
| `lw dev tailnet doctor` | Checks the platform, both binaries, the machine file, the recorded tailnet, each instance of the project and the key files. A failed line names its fix. Exit 1 on a failure. |
| `lw dev tailnet local on\|off` | Installs or removes [local access](#local-access). |
| `lw dev tailnet lan on <address> <allow...>`, `lan off` | Sets or clears [LAN access](#lan-access). |
| `lw dev tailnet policy [--apply] [--json]` | Prints the dev policy and its difference to the live policy, and writes it with `--apply` (see [The Policy Command](#the-policy-command)). |

Outside a Launchwright project, `lw dev tailnet` fails with `dev.tailnet.project` and names
`lw-tailnet` (see [The lw-tailnet Command](#the-lw-tailnet-command)). An instance name matches
`^[a-z0-9-]{1,30}$`, and a bad name exits 2 before any change. On Linux and macOS, an auth key
file that another account can read stops `add`, and the message holds the mode. On Windows,
`doctor` prints `skip` for each key file, because `lw` reads no ACL. Keep the key files under your
user profile there. `add` passes the auth key file as `--auth-key=file:<path>`, so the key never
sits in the process list.

Start `lw dev`. A phone with the Tailscale app on the same tailnet opens the printed `https://`
address.

### The lw-tailnet Command {#the-lw-tailnet-command}

A project with no Launchwright config uses the command `lw-tailnet` of the
`@launchwrighthq/tunnel` package. It runs in any folder, and each verb works on the instances of
the machine: each state folder under the instance root.

```bash
lw-tailnet setup podcasts
lw-tailnet add podcasts
lw-tailnet doctor
```

| Command | What it does |
|---|---|
| `lw-tailnet setup [<instance> ...] [--local] [--retarget]` | The machine checks, the machine file, the dev policy, then `add` for each named instance. With no name, no instance joins. |
| `lw-tailnet add <instance> [<instance> ...]` | Joins each instance. With no name, it exits 2. |
| `lw-tailnet remove <instance>`, `status [<instance>] [--json]`, `doctor` | As the verbs of `lw dev tailnet`, on the instances of the machine. |
| `lw-tailnet local on\|off`, `lan on <address> <allow> ...`, `lan off` | Local access and LAN access. |
| `lw-tailnet serve <instance> <port>` | Serves one local port on HTTPS port 443 of the instance and stays in the foreground. See below. |
| `lw-tailnet policy [--apply] [--json]` | See [The Policy Command](#the-policy-command). |
| `lw-tailnet skill install\|check <folder>` | See [The Skill in Every Project](#the-skill-in-every-project). |

A project with its own dev script runs `lw-tailnet serve` once per surface, in place of a service
that keeps each instance up at all times:

```bash
lw-tailnet serve <instance> 5173
```

`serve` opens the `tailscale` driver on the instance with the keys `pipePrefix` and `tailnet` of
the machine file. So it has the daemon lifecycle and the Serve handler check of a dev run. It
starts the daemon of the instance when none answers, and it uses an answering daemon as it is.
It points HTTPS port 443 at `http://127.0.0.1:<port>`, prints the `https://` address as one
stdout line and waits. SIGTERM or SIGINT turns the handler off, stops a daemon that `serve`
started and exits 0. A daemon that `serve` started and that exits by itself gives one stderr line
and exit 1. An instance with no state folder fails with `tunnel.tailscale.socket`, which names
`lw-tailnet add <instance>`. A bad instance name or port exits 2.

`lw-tailnet` uses the defaults of the `tailscale` driver: `tailscale` and `tailscaled` on `PATH`,
and the instance root of `DEV_TAILNET_DIR` or its default. It reads the same machine file as
`lw`. A failure exits 1 with `lw-tailnet <verb>: <code>: <message>`, and a wrong command line
exits 2. `lw-tailnet --help` lists the verbs. `lw dev tailnet` calls the same verb functions, so
the two commands never drift apart.

### The Recorded Tailnet {#the-recorded-tailnet}

The machine key `tailnet` holds the MagicDNS suffix of the dev tailnet, such as
`<tailnet>.ts.net`. `setup` writes it after the first join, or from the instances that
already run. From then on, these commands refuse an instance of another tailnet with
`tunnel.tailnet.other`:

| Command | What happens |
|---|---|
| `add` | The check runs after the join. Local access, the DNS hook and the LAN records do not change, and the instances after it do not join. The message names both suffixes and the fix: `remove <instance>`, then `add <instance>`. |
| A tunnel open | `lw dev` gives the `tailscale` driver the key `tailnet`. The driver checks the node before it serves, so the instance serves nothing. |
| `doctor` | Prints the tailnet of each running instance. An instance of another tailnet is a `fail` line. A machine file with no `tailnet` gives a `warn` line that names `setup`. |

`setup` never changes a recorded `tailnet` by itself. When the owner renames the tailnet, run
`lw dev tailnet setup --retarget`, or `lw-tailnet setup --retarget`. It moves the key to the
suffix of the instances.

### The Policy Command {#the-policy-command}

The dev policy gives each member device of the tailnet access to the dev nodes. It comes from the
tags of your machine file:

```json
{
  "tagOwners": {
    "tag:dev": ["autogroup:member"],
    "tag:dev-broker": ["autogroup:member"],
    "tag:dev-gpu": ["autogroup:member"]
  },
  "grants": [
    { "src": ["autogroup:member"], "dst": ["tag:dev", "tag:dev-broker"], "ip": ["*"] },
    { "src": ["tag:dev-gpu"], "dst": ["tag:dev-broker"], "ip": ["tcp:443", "tcp:8443", "tcp:10000"] }
  ]
}
```

The ports are the `httpsPorts` of the `tailscale` driver. The broker gets the next free port of
its daemon, so the policy grants each of them. A project that keeps the broker on a public driver
needs the tag `tag:dev` only.

| Node | Reaches | Reached by |
|---|---|---|
| A surface instance (`tag:dev`) | Nothing | The member devices of the tailnet |
| The broker instance (`tag:dev-broker`) | Nothing | The member devices, and a rented host on the HTTPS ports |
| A rented host (`tag:dev-gpu`) | The broker instance on the HTTPS ports | Nothing |

```bash
lw dev tailnet policy
lw dev tailnet policy --apply
```

`policy` reads the live policy through the Tailscale API. It prints the dev policy, then one `-` or
`+` line for each item that a write removes or adds. It writes nothing. `policy --apply`
validates the dev policy through the API, writes it, and prints the new policy hash. The write
replaces the whole live policy, the default rules of a new tailnet included.

`--apply` writes only when each item of the live policy is a dev item: an owner entry of a dev
tag, a rule between `autogroup:member`, `*` and the dev tags, or a default rule of a new tailnet.
Another tag, a group, a host alias, another SSH rule or another section is a foreign item. Then
the command fails with `tunnel.tailnet.policy.foreign`, lists each foreign item, and sends no write
call. So it cannot change a tailnet that holds production nodes. `--json` prints the policy, the
difference, the verdict, the foreign items and the written hash as one object.

Each run needs an OAuth client of the dev tailnet with the scope `policy_file` (write). Make it on
the Trust credentials page of the admin console, and save its secret as
`<machine folder>/tailnet-policy-credential` with mode 0600. Another path goes into the machine key
`policyCredentialFile`. A file that is missing, empty or readable by another account fails with
`tunnel.tailnet.policy.credential`. No output line and no error holds the secret.

### The Skill in Every Project {#the-skill-in-every-project}

The skill `lw-dev-tailnet` is one file of the package. A Launchwright project gets it from
`lw harness sync`. Any other project installs it with one command:

```bash
lw-tailnet skill install .claude/skills
lw-tailnet skill check .claude/skills
```

`skill install` writes `.claude/skills/lw-dev-tailnet/SKILL.md` from the installed package.
`skill check` exits 1 and names the fix when the copy differs from the package or is missing.
Run it in the checks of the project, so the copy follows each package update. The skill and the
help of `lw-tailnet` name no project, no machine and no tailnet.

### The Machine File {#the-machine-file}

A fact of your machine or your tailnet lives in `<machine folder>/tailnet.toml`, never in the
project repository. The machine folder is `LW_CONFIG_DIR`, else `$XDG_CONFIG_HOME/launchwright`,
else `%LOCALAPPDATA%\launchwright` on Windows and `~/.config/launchwright` on Linux and macOS. Each
key is optional. An unknown key fails the command with
`tunnel.tailnet.config`, and the message holds the key and the line.

| Key | Default | What it does |
|---|---|---|
| `loginServer` | `https://controlplane.tailscale.com` | The control server of `tailscale up`. |
| `tailnet` | none | The MagicDNS suffix of the dev tailnet. `setup` writes it (see [The Recorded Tailnet](#the-recorded-tailnet)). |
| `machine` | The host name to its first dot, lower case | The machine part of a node name. |
| `nodeName` | `{instance}-{machine}` | The node name template. |
| `tags` | `["tag:dev"]` | The tags of a surface instance. An empty list sends none. |
| `authKeyFile` | `<machine folder>/tailnet-authkey` | The optional auth key file. |
| `policyCredentialFile` | `<machine folder>/tailnet-policy-credential` | The OAuth client secret of `policy` (see [The Policy Command](#the-policy-command)). |
| `pipePrefix` | `dev-tailscale-` | The named pipe prefix (Windows only). |
| `fleet.brokerTags` | `["tag:dev-broker"]` | The tags of a broker instance. |
| `fleet.hostTags` | `["tag:dev-gpu"]` | The tags of a rented host that joins. |
| `fleet.credentialFile` | `<machine folder>/tailnet-api-credential` | The API credential file of the host join. |
| `fleet.keyTtlSeconds` | `900` | The life of a join key. |
| `local.address` | `127.0.0.2` | The loopback address of local access. |
| `local.node` | The Node binary that runs `lw` | The Node binary of the local access service. |
| `local.certMaxAgeHours` | `12` | The age at which the service asks for the certificate again. |
| `lan.address` | none | The LAN address of this machine. `lan on` writes it. |
| `lan.allow` | `[]` | The allowed IPv4 addresses or CIDRs. `lan on` writes it. |
| `lan.dnsHook` | none | The absolute path of the DNS hook: an executable file. `lw` runs it with no shell, so on Windows it is an `.exe`. A `.cmd`, `.bat` or `.ps1` file does not start there. |
| `lan.firewall` | `auto` | `auto` writes the firewall rules. `none` writes no rule. |

> [!NOTE]
> Each certificate name goes to the public Certificate Transparency logs. Set `machine` to a
> neutral name when the host name must stay private.

### Local Access {#local-access}

A user-space daemon gives your machine no route to its own tailnet address. Local access makes
the browser of the dev machine open the same `https://` address as the phone:

```bash
lw dev tailnet local on
```

The command installs one service and one block in the hosts file, behind one
[administrator step](#the-administrator-step). The service is one Node program with no
dependency. It listens on `local.address`, reads the server name of each TLS connection, and
sends the bytes to the Serve target of that instance, so HTTP and websockets pass. It gets the
certificate of each name with `tailscale cert`. A name with no handler, or with a dead target
port, gets HTTP 502 with one line that names the instance. One `tailscale serve status` answer
serves the connections of a port for 5 seconds, and each listener holds 256 open connections at
most.

| Platform | Service |
|---|---|
| Linux | A systemd system unit that runs as your account, with the capability to bind port 443 and no other privilege. At boot it starts again every 5 seconds, with no limit, until tailscaled adds the tailnet address. |
| macOS | A launchd daemon that runs as your account. launchd holds the sockets and starts the program once per connection. A second daemon adds `local.address` to `lo0` at boot. |
| Windows | A Task Scheduler task at your logon, with no raised privilege. |

The hosts block sits between `# launchwright tailnet begin` and `# launchwright tailnet end`,
with one `<local.address> <dns name>` line per instance. No other line changes. `add` and `remove`
keep the block and the service in sync, and ask for the administrator only when something
differs. `local on` refuses an address and port that another program holds
(`tunnel.tailnet.local.held`). On a Linux machine without systemd it fails with
`tunnel.tailnet.local.unsupported`, and the message holds the command that starts the program by
hand. `lw dev tailnet local off` removes the service, the block and the program copy.

### LAN Access {#lan-access}

LAN access lets a listed device of the same network open the address with no Tailscale app:

```bash
lw dev tailnet lan on 192.0.2.10 192.0.2.21 192.0.2.32/28
```

The first value is the LAN address of this machine. Each next value is one allowed IPv4 address
or CIDR. A value that is neither exits 2. The command runs one administrator step, then writes
`lan.address` and `lan.allow` into the machine file. A failed step leaves the file as it was.
`lw dev tailnet lan off` clears both keys and each rule. LAN access needs
[local access](#local-access): its service holds the listener.

| Part | Behavior |
|---|---|
| Listener | The local access service also listens on `lan.address`. The loopback listener stays and has no allowlist. On Linux and Windows, the service tries again every 5 seconds while the machine does not hold `lan.address`, for example at boot before Wi-Fi connects. |
| Allowlist | The service closes a LAN connection from an address outside `lan.allow` before TLS, and logs one line with the address. |
| Firewall | Linux with `iptables` at `/usr/sbin`, `/sbin` or `/usr/bin`: one `INPUT` accept rule per entry while the service runs. Without it, `lw dev tailnet` prints one line and writes no rule. Windows: one Defender Firewall rule. Each rule limits source, destination address and TCP port. macOS gets no rule: allow the Node binary in the application firewall by hand. `lan.firewall = "none"` writes no rule. |
| DNS records | `add`, `status` and `lan on` print one `<dns name> A <lan.address>` line per instance. Add each record in the DNS of your gateway. |
| DNS hook | With `lan.dnsHook` set, `add` and `lan on` run `<hook> add <dns name> <address>`, and `remove` runs `<hook> remove <dns name>`. A hook that fails prints its output and the record, and the command still exits 0. |

> [!WARNING]
> A device can claim an allowed address, so the allowlist stops a casual device only. A phone
> with private DNS skips the record of your gateway.

### The Administrator Step {#the-administrator-step}

The hosts block, the service files and the firewall rules need the administrator. Each change
runs as one generated script behind one prompt. The command prints what the script changes, then
runs it:

| Situation | How it runs |
|---|---|
| Linux or macOS with a terminal | `sudo sh <script>` |
| Linux or macOS with no terminal, `SUDO_ASKPASS` set | `sudo -A sh <script>` |
| Windows | PowerShell as administrator, behind the UAC prompt |
| No terminal and no `SUDO_ASKPASS` | The command fails with `tunnel.tailnet.admin`. The message holds the script path, and the script stays for you to run. |

The script installs no sudoers line and no setuid file. Nothing persistent lets your account act
as the administrator.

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
| `tunnelDriver` | The driver of this surface. It wins over each other step of the [driver rule](#driver-of-each-consumer). |
| `tunnelInstance` | The dev tailnet instance of this surface. Without a `tunnelDriver`, the surface opens on `tailscale`. `lw dev` passes the instance to `open()` on each open and reopen. |
| `webhook` | A Telegram webhook surface. Its tunnel URL must use port 443, 80, 88 or 8443, or `lw dev` fails with `tunnel.webhook.port`. |

A process of an app of the `apps` section is a surface too, named `<app>.<process>`. Its tunnel
keys go in `dev.processes`, for example
`dev: { processes: { 'api.serve': { tunnel: 'always', webhook: true } } }`.
`lw dev tunnel open api.serve` opens the tunnel of that process. A module process, such as the GPU
broker `gpu.broker`, takes the same keys in `dev.processes`. The broker gets a required tunnel in
fleet mode `rent` only, so a rented host reaches it.

`lw dev --tunnel none` turns tunnels off. A surface with `tunnel: 'required'` then fails the
run. The run puts the public host of each
tunnel into the env of the other surfaces, so the API learns the public host of the console. The
name is `LW_TUNNEL_URL_<SURFACE>`: upper case, with each character outside `[A-Z0-9_]` as `_`, so
`api.serve` gives `LW_TUNNEL_URL_API_SERVE`.

A tunnel tool can exit while the run is up, for example after a network change. `lw dev` then opens
the tunnel again after 1 second, and doubles the wait after each failed try up to 30 seconds. It
prints one line for the drop and one for the reopen. A new URL updates `LW_TUNNEL_URL`,
`LW_TUNNEL_URL_<SURFACE>` and `LW_TUNNEL_HOSTS`, and each surface whose env changes restarts.

### The Driver of Each Consumer {#driver-of-each-consumer}

A consumer is a surface of `dev.surfaces`, or a process of `dev.processes` such as `gpu.broker`.
`lw dev` and `lw dev tunnel open` resolve the driver of each consumer by the first step that
names one:

1. The `tunnelDriver` of the consumer in the project config.
2. `tailscale`, when the project config gives the consumer a `tunnelInstance`.
3. `--tunnel <driver>` of `lw dev`, or `--driver <name>` of `lw dev tunnel open`.
4. The `tunnelDriver` of the module table of a module process. The `gpu` module sets
   `cloudflared` for `broker`.
5. `tunnel.default`.

So the phone surface goes to the tailnet with one key, and the broker stays on `cloudflared`
until you give it an instance. The API of `podcasts` keeps `tunnelDriver: 'cloudflared'` for its
webhook, and the web app opens on its instance in the same run:

| Phone surface | Broker | Result |
|---|---|---|
| `tailscale` (instance) | `cloudflared` (the default) | Both open. The phone address is private. The broker address is public. |
| `tailscale` (instance) | `tailscale` (instance) | Both open on one tailnet. The rented hosts join it. |
| `cloudflared` | `ngrok` | Both open, both public. |
| `ngrok` | `ngrok` | The run fails with `tunnel.ngrok.limit` before a tool starts, unless `tunnel.drivers.ngrok.maxTunnels` is 2 or more. |

`lw dev --plan` prints the driver and the instance of each tunnel and starts nothing, for example
`tunnel web (tunnel always via tailscale, instance podcasts)`.

### The Broker on the Tailnet {#broker-on-the-tailnet}

In fleet mode `rent`, a rented GPU host calls the broker. The broker opens on `cloudflared` by
default, at a public address. To keep the broker private, give it an instance:

```ts
dev: {
  processes: { 'gpu.broker': { tunnelInstance: 'podcasts-broker' } },
},
```

1. Make an OAuth client of the tailnet that can create keys for `tag:dev-gpu` only. Save its
   secret as `<machine folder>/tailnet-api-credential` with mode 0600. Another path goes into
   `fleet.credentialFile` of the machine file.
2. Keep `fleet.hostTags` equal to the host tag of the policy.
3. Run `lw dev tailnet add`. The broker instance gets `fleet.brokerTags`. A broker process of the project that no fleet hook names sets `tunnelBroker: true` in `dev.processes`.
4. Run `lw dev tailnet doctor`. It also checks the credential file now.

In the run, the address of the broker is the DNS name of its instance. Before each rent, the
fleet control process asks the tailnet API for one key: single-use, ephemeral, already
authorized, with the host tags and a life of `fleet.keyTtlSeconds`. The host joins the tailnet
with that key before its first broker call, and reaches the broker instance on the HTTPS ports
of the policy only. At stop, the host logs its node out. [GPU Fleet](../ai/gpu-fleet.md#the-host-join)
describes the host side.

The run fails with `dev.fleet.tailnet` before any service starts when the broker is on
`tailscale` with no `tunnelInstance`, when the instance has no state folder, or when the
credential file is missing or readable by another account. The message names the fix. The host
join stays off outside a dev run: production has a public broker address.

### Vite Behind a Tunnel {#vite-behind-a-tunnel}

Vite refuses a request with a host outside `server.allowedHosts`. The page also opens its hot
update socket on the port of the dev server, which a phone cannot reach through the tunnel. So
the Vite config of a surface reads the two tunnel variables of the run:

```ts
import { defineConfig, type ServerOptions } from 'vite';

function tunnelServer(env: Record<string, string | undefined>): ServerOptions {
  const server: ServerOptions = {};
  const hosts = (env['LW_TUNNEL_HOSTS'] ?? '').split(',').map((host) => host.trim()).filter((host) => host !== '');
  if (hosts.length > 0) server.allowedHosts = hosts;
  const address = env['LW_TUNNEL_URL'];
  if (address !== undefined && address !== '') {
    const url = new URL(address);
    const secure = url.protocol === 'https:';
    server.hmr = { protocol: secure ? 'wss' : 'ws', clientPort: url.port === '' ? (secure ? 443 : 80) : Number(url.port) };
  }
  return server;
}

export default defineConfig({ server: tunnelServer(process.env) });
```

| Vite key | Value | Source |
|---|---|---|
| `server.allowedHosts` | Each tunnel host of the run | The comma list `LW_TUNNEL_HOSTS` |
| `server.hmr.protocol` | `wss` for an `https` tunnel, else `ws` | `LW_TUNNEL_URL` |
| `server.hmr.clientPort` | The port of the tunnel URL, else 443 for `https` and 80 for `http` | `LW_TUNNEL_URL` |

Without a tunnel, both variables are unset and the function gives no key. The apps of the
playground keep this function in `playground/apps/vite.tunnel.ts`.

## Opening a Tunnel by Hand {#opening-a-tunnel-by-hand}

`lw dev tunnel open` opens a tunnel without a full `lw dev` run:

```bash
lw dev tunnel open api
lw dev tunnel open 3000 --driver ngrok
```

The argument is a surface or a port. The command prints the URL and holds the tunnel until Ctrl-C or
`lw dev tunnel close`. The driver follows the [driver rule](#driver-of-each-consumer), with
`--driver` in the place of `--tunnel`. So `--driver` picks the driver of a port, and of a surface
that names no `tunnelDriver` and no `tunnelInstance`.

| Command | What it does |
|---|---|
| `lw dev tunnel open <surface\|port> [--driver <name>]` | Opens a tunnel and holds it. |
| `lw dev tunnel close [surface\|port]` | Closes the tunnels that `lw dev tunnel open` holds. |
| `lw dev tunnel status` | Lists the open tunnels of the checkout and the orphan tool processes of the machine. |
| `lw dev tunnel close --orphans` | Stops the tool processes that `lw` started and no live run holds. |

`lw dev tunnel close` sends SIGTERM to each holder and waits `dev.limits.tunnelCloseMs` (default
10000) for the tunnels to go. On Windows it writes a request file that the holder reads, because
a signal ends a Node process there with no teardown. A tunnel that is still open then makes the command exit 1. The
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

`open(port, { hostname?, name?, instance?, socket? })` opens a tunnel to
`http://<tunnel.targetHost>:<port>`. `instance` names a dev tailnet instance, and only `tailscale`
reads it. It resolves with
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
time and the command line of each tool process that `lw` started. The `tailscaled` that the
driver started for an instance is such a process. `lw dev tunnel status` lists a tool
whose holder is gone as an orphan. `lw dev tunnel close --orphans` checks each one again and sends
SIGTERM to its process group. It signals no other process. On Windows, which has no process
group, it runs `taskkill /PID <pid> /T` on the process tree of the tool.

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
| `tunnel.tailscale.down` | Tailscale is not connected. For an instance, the node is logged out: run `lw dev tailnet add <instance>`. |
| `tunnel.tailscale.ports` | Every HTTPS port in `httpsPorts` is in use. |
| `tunnel.tailscale.socket` | The instance has no state folder on this machine. Run `lw dev tailnet add <instance>`. No public driver opens in its place. |
| `tunnel.tailscale.busy` | Another live run serves a different port on this instance. Stop that run, or give this project its own `tunnelInstance`. The code also comes when another live process holds the start lock of the instance for more than twice `daemonTimeoutMs`. |
| `tunnel.tailscale.instance` | The instance name does not match `^[a-z0-9-]{1,30}$`. |
| `tunnel.ngrok.limit` | The run resolves more tunnels to `ngrok` than `tunnel.drivers.ngrok.maxTunnels`. Move one consumer to another driver, or raise `maxTunnels` on a paid account. |
| `tunnel.tailnet.config` | The machine file has an unknown key or a bad value. The message holds the key and the line. |
| `tunnel.tailnet.admin`, `tunnel.tailnet.admin.failed` | An administrator step has no terminal and no `SUDO_ASKPASS`, or its script failed. The message holds the script path. |
| `tunnel.tailnet.local.held` | Another program holds an address and a port of local access. The message names both, and the pid when the platform gives it. |
| `tunnel.tailnet.local.unsupported` | `local on` on a Linux machine without systemd. |
| `tunnel.tailnet.external` | `remove` ran under a `tailscaled` that `lw` did not start. The node is logged out, and the state folder stays. |
| `tunnel.tailnet.other` | The instance sits on another tailnet than the machine file names. Nothing else changed. Run `remove <instance>`, then `add <instance>`, or `setup --retarget` when the machine file is wrong. |
| `tunnel.tailnet.adopt` | `setup` found instances on two tailnets and wrote nothing. Remove each instance of the wrong tailnet, then run `setup` again. |
| `tunnel.tailnet.policy.foreign` | The live policy holds an item outside the dev set. No write call went out. The message lists each item. |
| `tunnel.tailnet.policy.credential` | The policy credential file is missing, empty or readable by another account. |
| `tunnel.tailnet.policy.invalid`, `tunnel.tailnet.policy.changed` | The API refused the dev policy, or the live policy changed between the read and the write. Run the command again for a change. |
| `dev.tailnet.project` | `lw dev tailnet` ran outside a Launchwright project. Run the same verb as `lw-tailnet <verb>`. |
| `dev.fleet.tailnet` | The broker is on `tailscale` and a rented host cannot join (see [The Broker on the Tailnet](#broker-on-the-tailnet)). |
| `gpu.join.failed` | The tailnet API gave no join key for a host. No host starts. Check the OAuth client and `fleet.hostTags` against the policy. |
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
the output lines of the real tool. Each platform choice is a function with the platform name as
an argument, so the tests on Linux also check the macOS and Windows behavior. `readinessStub()` gives a recorded DoH answer, a loopback HTTP
stub and a fake clock. Pass `{ host: hostFacts(), readiness: stub.deps }` to a tool driver, and
no test sends a DNS query or a request off the machine. `deps.host` is required: a tool driver or
a `TunnelManager` built without it is a type error.

A test of a dev tailnet verb gives `fakeTailnetDeps(machineDir)` from
`@launchwrighthq/tunnel/testing`. It keeps the hosts file and the service files in memory, and it
records each administrator step and each program run. `NO_DAEMON` stands for a machine where no
daemon answers:

```ts
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tailnetVerbs } from '@launchwrighthq/tunnel';
import { fakeTailnetDeps, NO_DAEMON } from '@launchwrighthq/tunnel/testing';
import { expect, it } from 'vitest';

it('lists no instance on a new machine', async () => {
  const { deps } = fakeTailnetDeps(await mkdtemp(join(tmpdir(), 'podcasts-')));
  const out: string[] = [];
  const t = { ...deps, tools: () => NO_DAEMON, command: 'lw-tailnet', out: (line: string) => out.push(line), err: () => {} };

  expect(await tailnetVerbs.status(t, undefined, 'text')).toBe(0);
  expect(out).toContain('no instances');
});
```

## Reference {#reference}

- [Module tunnel](../reference/modules/tunnel.md): every config key, export and env key.
- [Driver kind tunnel](../reference/drivers/tunnel-tunnel.md): the tunnel driver contract.
- [Telegram](telegram.md): the webhook that needs a public URL in development.
- [Dev Services](../operations/dev-services.md): `lw dev`, its platforms and the GPU fleet modes.
- [GPU Fleet](../ai/gpu-fleet.md): the broker and the host join of a rented host.
- [Configuration](../getting-started/configuration.md): the `dev` section and the driver settings.
