---
name: lw-dev-tailnet
description: Use to set up, add, remove or check a dev tailnet instance, that is one user-space `tailscaled` that serves a dev surface or the GPU broker at a private `https://` address. Covers the first setup of a machine on Linux, macOS and Windows with `lw dev tailnet setup|add|remove|status|doctor`, local access and LAN access with `lw dev tailnet local|lan`, the broker on the tailnet, and each error code of a tailnet tunnel. Also when a dev run stops with a line that names `lw dev tailnet add <instance>`.
---

# Set up the dev tailnet of a machine

A dev tailnet instance is one user-space `tailscaled` with its own state folder. `lw dev` starts
the daemon when a tunnel opens and stops it when the tunnel closes. An instance serves one
consumer on port 443 of its own name, `<instance>-<machine>.<tailnet>.ts.net`.

Do the seven steps in order on a new machine. Each action is an `lw` command, apart from the
install of step 2 and the tailnet settings of step 3. A value in angle brackets is a
placeholder: ask the developer for it, and never write a value of one machine into a tracked
file.

```bash
lw dev tailnet setup [--local]        # the first run on a machine
lw dev tailnet add [instance...]      # no name: each tunnelInstance of the project config
lw dev tailnet remove <instance>
lw dev tailnet status [instance] [--json]
lw dev tailnet doctor
lw dev tailnet local on|off
lw dev tailnet lan on <address> <allow...>
lw dev tailnet lan off
```

`status`, `doctor`, `local` and `lan` also run outside a project. An instance name matches
`^[a-z0-9-]{1,30}$`. A bad name exits 2 and changes nothing.

## 1. Pick the driver of each consumer

A consumer is a surface of `dev.surfaces`, or a process of `dev.processes` such as `gpu.broker`.
Each consumer resolves its driver in this order:

1. The `tunnelDriver` of the consumer in the project config.
2. `tailscale`, when the project config gives the consumer a `tunnelInstance`.
3. `--tunnel <driver>` of the command line.
4. The `tunnelDriver` of the module table of a module process. The `gpu` module sets
   `cloudflared` for `broker`.
5. `tunnel.default`.

So a phone surface goes to the tailnet with one key, and the broker stays on `cloudflared` until
the project gives it an instance:

```ts
dev: {
  surfaces: { client: { tunnelInstance: '<instance>' } },
},
```

| Phone surface | Broker | Result |
|---|---|---|
| `tailscale` (instance) | `cloudflared` (the default) | Both open. The phone address is private. The broker address is public. |
| `tailscale` (instance) | `tailscale` (instance) | Both open on one tailnet. The rented hosts join it (step 6). |
| `cloudflared` | `ngrok` | Both open, both public. |
| `ngrok` | `ngrok` | The run fails with `tunnel.ngrok.limit`, unless `maxTunnels` is 2 or more. |

`lw dev --plan` names the driver and the instance of each tunnel. `--tunnel none` turns each
tunnel off. A project with no `tunnelInstance` needs no step below.

## 2. Install tailscale and tailscaled

The machine needs both binaries, `tailscale` and `tailscaled`. The instance daemons run in user
space and do not use the system service of the package.

| Platform | Install |
|---|---|
| Linux | The `tailscale` package of the distribution: `curl -fsSL https://tailscale.com/install.sh \| sh`, or the package manager. |
| macOS | `brew install --formula tailscale`. The formula holds the open source `tailscaled`. The App Store variant does not work here. |
| Windows | `winget install --id Tailscale.Tailscale`, or the official installer of `https://tailscale.com/download/windows`. |

Then run `lw dev tailnet doctor`. It checks the platform, both binaries and their versions. A
failed line names its fix. A binary outside `PATH` goes into the project config as a path:
`tunnel.drivers.tailscale.binary` and `tunnel.drivers.tailscale.daemonBinary`.

## 3. Make the tailnet ready

The developer does this step in the admin console of the tailnet. Give the developer the policy
below, with the login of the tailnet owner in place of `<owner>`:

```json
{
  "tagOwners": {
    "tag:dev": ["<owner>"],
    "tag:dev-broker": ["<owner>"],
    "tag:dev-gpu": ["<owner>"]
  },
  "grants": [
    { "src": ["<owner>"], "dst": ["tag:dev", "tag:dev-broker"], "ip": ["*"] },
    { "src": ["tag:dev-gpu"], "dst": ["tag:dev-broker"], "ip": ["tcp:443", "tcp:8443", "tcp:10000"] }
  ]
}
```

| Node | Reaches | Reached by |
|---|---|---|
| A surface instance (`tag:dev`) | Nothing | The developer's devices |
| The broker instance (`tag:dev-broker`) | Nothing | The developer's devices, and a host on each port of `httpsPorts` |
| A rented host (`tag:dev-gpu`) | The broker instance on each port of `httpsPorts` | Nothing |

The switches of the tailnet:

- MagicDNS is on.
- HTTPS certificates are on.
- Optional: a tagged auth key with a life of 90 days at most. With it, `add` needs no browser.
- For step 6 only: an OAuth client that can create keys for `tag:dev-gpu` only.

A project that keeps the broker on a public driver needs the tag `tag:dev` only. `setup` prints
the same policy.

The developer saves the optional auth key as `<machine folder>/tailnet-authkey` with mode `0600`.
The machine folder is `LW_CONFIG_DIR`, else `$XDG_CONFIG_HOME/launchwright`, else
`~/.config/launchwright`. Never read the key file, and never put the key in a command line.
On Linux and macOS, a key file with a mode wider than `0600` stops `add`.

## 4. Run the setup

```bash
lw dev tailnet setup
```

`setup` runs `doctor`, writes `<machine folder>/tailnet.toml` with each key as a comment when
the file is missing, prints the policy, then runs `add` for the project. `add` starts the daemon
of each `tunnelInstance`, runs `tailscale up`, prints the DNS name and stops the daemon. Without
an auth key file, `tailscale up` prints a login link: give the link to the developer. A second
run changes nothing.

Each key of `tailnet.toml` is optional. An unknown key fails the command.

| Key | Default | What it does |
|---|---|---|
| `loginServer` | `https://controlplane.tailscale.com` | The control server of `tailscale up`. |
| `machine` | The host name to its first dot, lower case | The machine part of a node name. |
| `nodeName` | `{instance}-{machine}` | The node name template. |
| `tags` | `["tag:dev"]` | The tags of a surface instance. An empty list sends none. |
| `authKeyFile` | `<machine folder>/tailnet-authkey` | The optional auth key file. |
| `pipePrefix` | `dev-tailscale-` | The named pipe prefix (Windows only). |
| `fleet.brokerTags` | `["tag:dev-broker"]` | The tags of a broker instance. |
| `fleet.hostTags` | `["tag:dev-gpu"]` | The tags of a host that joins. |
| `fleet.credentialFile` | `<machine folder>/tailnet-api-credential` | The API credential file of the host join. |
| `fleet.keyTtlSeconds` | `3600` | The life of a join key. |
| `local.address` | `127.0.0.2` | The loopback address of local access. |
| `local.node` | The Node binary that runs `lw` | The Node binary of the local access service. |
| `local.certMaxAgeHours` | `12` | The age at which the service asks for the certificate again. |
| `lan.address` | none | The LAN address of this machine. `lan on` writes it. |
| `lan.allow` | `[]` | The allowed IPv4 addresses or CIDRs. `lan on` writes it. |
| `lan.dnsHook` | none | The absolute path of the DNS hook. |
| `lan.firewall` | `auto` | `auto` writes the firewall rules. `none` writes no rule. |

Each certificate name goes to the public Certificate Transparency logs. Set `machine` to a
neutral name when the host name must stay private.

Check the result with `lw dev tailnet status`, then start `lw dev`. A phone with the Tailscale
app on the same tailnet opens the printed `https://` address.

## 5. Turn local access and LAN access on

Both are optional. Ask the developer before you run one, because each change runs one
administrator step: `sudo` on Linux and macOS, the UAC prompt on Windows. The command prints
what the step changes before it runs.

Local access lets the browser of the dev machine open the same `https://` address as the phone.
A user-space daemon gives the machine no route to its own tailnet address.

```bash
lw dev tailnet local on
lw dev tailnet local off
```

`local on` installs one service and one block in the hosts file. `add` and `remove` keep both in
sync. `local off` removes the service, the block and the program copy.

LAN access lets a listed device of the same network open the address with no Tailscale app.

```bash
lw dev tailnet lan on <address> <allow...>
lw dev tailnet lan off
```

`<address>` is the LAN address of this machine. Each `<allow>` is one IPv4 address or CIDR, for
example `lw dev tailnet lan on 192.0.2.10 192.0.2.21 192.0.2.32/28`. A device outside the list
gets no page. A value that is no IPv4 address or CIDR exits 2.

`add`, `status` and `lan on` print one `<dns name> A <address>` line per instance. The developer
adds each record in the DNS of the gateway. With `lan.dnsHook` set, `lw` runs
`<hook> add <dns name> <address>` and `<hook> remove <dns name>` instead. On macOS, the developer
allows the Node program in the application firewall by hand.

## 6. Put the broker on the tailnet

Do this step only when a rented GPU host must reach the broker with no public address. It works
in a dev run in fleet mode `rent` only.

1. Give the broker an instance in the project config:

   ```ts
   dev: {
     processes: { 'gpu.broker': { tunnelInstance: '<broker instance>' } },
   },
   ```

2. The developer creates the OAuth client of step 3 and saves its credential as
   `<machine folder>/tailnet-api-credential` with mode `0600`. Another path goes into
   `fleet.credentialFile`. Never read the file.
3. Keep `fleet.hostTags` equal to the host tag of the policy. The default is `["tag:dev-gpu"]`.
4. Run `lw dev tailnet add`. The broker instance gets `fleet.brokerTags`.
5. Run `lw dev tailnet doctor`. It also checks the credential file now.
6. Put the two binaries into the host image. Add a `copy` entry to the target in
   `gpu/images.toml`, with the digest from the registry page of the Tailscale image, then build
   the image again with `lw-gpu build`:

   ```toml
   [[target.<target>.copy]]
   from = "tailscale/tailscale@sha256:<64 hex>"
   paths = ["/usr/local/bin/tailscale", "/usr/local/bin/tailscaled"]
   ```

In the run, each rented host gets a single-use key, joins the tailnet before its first broker
call, and reaches the broker instance on the ports of `httpsPorts` only. The broker on `tailscale` with no
`tunnelInstance` fails the run.

## 7. Fix an error

| Code | Cause | Fix |
|---|---|---|
| `tunnel.tailscale.socket` | The instance has no state folder on this machine. | `lw dev tailnet add <instance>`. No public driver opens in its place. |
| `tunnel.tailscale.down` | The daemon answers, and the node is logged out. | `lw dev tailnet add <instance>`, then the login link or a new auth key file. |
| `tunnel.tailscale.busy` | Another live run serves a different port on this instance. | Stop that run with `lw dev stop`, or give this project its own `tunnelInstance`. |
| `tunnel.ngrok.limit` | The run resolves more tunnels to `ngrok` than `tunnel.drivers.ngrok.maxTunnels`. | Move one consumer to `cloudflared` or to an instance, or raise `maxTunnels` on a paid account. |
| `tunnel.tailnet.admin` | An administrator step has no terminal and no `SUDO_ASKPASS`. | The message holds the script path. The developer runs that script in a terminal, or sets `SUDO_ASKPASS` and repeats the command. |
| `tunnel.tailnet.local.unsupported` | `local on` on a Linux machine without systemd. | The message holds the command that starts the program by hand. |
| `dev.fleet.tailnet` | The broker is on `tailscale` with no `tunnelInstance`, the broker instance has no state folder, or the API credential file is missing or wider than `0600`. | Do step 6. The message names the part that fails. |
| `gpu.join.failed` | The tailnet API gave no join key for a host. No host starts. | Check the OAuth client, its scope for the host tag, and `fleet.hostTags` against the policy. |

For each other failure, run `lw dev tailnet doctor` first, then `lw dev tailnet status`. A daemon
of a run that died shows as an orphan: `lw dev tunnel close --orphans` stops it.
