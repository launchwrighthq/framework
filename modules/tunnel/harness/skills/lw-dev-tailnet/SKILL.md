---
name: lw-dev-tailnet
description: Use to set up, add, remove or check a dev tailnet instance, that is one user-space `tailscaled` that serves a dev surface or the GPU broker at a private `https://` address. Covers the first setup of a machine on Linux, macOS and Windows with `lw-tailnet setup|add|remove|status|doctor`, the adoption of the instances already on a machine, the recorded tailnet, the access policy with `lw-tailnet policy`, local access and LAN access with `lw-tailnet local|lan`, the broker on the tailnet, and each error code of a tailnet tunnel. Also when a dev run stops with a line that names `lw dev tailnet add <instance>` or `lw-tailnet add <instance>`.
---

# Set up the dev tailnet of a machine

A machine has one dev tailnet. Each project on the machine puts its dev instances on it. The
machine file `<machine folder>/tailnet.toml` owns the tailnet: a project names instances, never a
tailnet, a key or a tag. The first project on a machine runs the setup. Each later project finds
the machine file and only adds its own instances.

A dev tailnet instance is one user-space `tailscaled` with its own state folder. A dev run starts
the daemon when a tunnel opens and stops it when the tunnel closes. An instance serves one
consumer on port 443 of its own name, `<instance>-<machine>.<tailnet>.ts.net`.

Do the seven steps in order on a new machine. Each action is a `lw-tailnet` command, apart from
the install of step 2 and the tailnet settings of step 3. A value in angle brackets is a
placeholder: ask the developer for it, and never write a value of one machine into a tracked
file.

`lw-tailnet` is the command of the package `@launchwrighthq/tunnel`, and it runs in any folder.
It works on the instances of the machine: each state folder under the instance root.

```bash
lw-tailnet setup [instance...] [--local] [--retarget]
lw-tailnet add <instance> [instance...]
lw-tailnet remove <instance>
lw-tailnet status [instance] [--json]
lw-tailnet doctor
lw-tailnet local on|off
lw-tailnet lan on <address> <allow...>
lw-tailnet lan off
lw-tailnet serve <instance> <port>
lw-tailnet policy [--apply] [--json]
lw-tailnet skill install <skills folder>
lw-tailnet skill check <skills folder>
```

A Launchwright project also has `lw dev tailnet <verb>` for each verb from `setup` to `lan`. It
runs the same verb with the instances of the project config, and `add` with no name adds each
`tunnelInstance` of the project config. Outside a project, `lw dev tailnet` fails with
`dev.tailnet.project` and names `lw-tailnet`.

An instance name matches `^[a-z0-9-]{1,30}$`. A bad name exits 2 and changes nothing.

A project without Launchwright installs this skill with `lw-tailnet skill install <skills folder>`,
for example `.claude/skills`. The command writes `<skills folder>/lw-dev-tailnet/SKILL.md` from the
package. `lw-tailnet skill check <skills folder>` exits 1 and names the file when the copy differs
from the package or is missing, so the project can run it in its own checks. A Launchwright
project gets the skill from `lw harness sync`.

## 1. Pick the driver of each consumer

This step is for a Launchwright project. A project without Launchwright has no project config:
it names its instances on the command line of `lw-tailnet add`.

Its own dev script serves each surface with `lw-tailnet serve <instance> <port>`, one process per
surface. The command starts the daemon of the instance when none answers, points HTTPS port 443
at `http://127.0.0.1:<port>`, prints the `https://` address on stdout and stays in the
foreground. On SIGTERM or SIGINT it turns the handler off, stops the daemon that it started and
exits 0. A daemon that answered before stays up. When its daemon exits by itself, it exits 1.
Use it in place of a service that keeps an instance up at all times.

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

Then run `lw-tailnet doctor`. It checks the platform, both binaries and their versions. A failed
line names its fix. A binary outside `PATH` goes on `PATH`, or, in a Launchwright project, into
the project config as a path: `tunnel.drivers.tailscale.binary` and
`tunnel.drivers.tailscale.daemonBinary`.

## 3. Make the tailnet ready

The machine uses one tailnet for its dev instances only. Never use a tailnet that holds
production nodes. Ask the developer which tailnet is the dev tailnet when the machine has none
yet.

The dev policy gives each member device of the tailnet access to the dev nodes:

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

| Node | Reaches | Reached by |
|---|---|---|
| A surface instance (`tag:dev`) | Nothing | The member devices of the tailnet |
| The broker instance (`tag:dev-broker`) | Nothing | The member devices, and a host on each port of `httpsPorts` |
| A rented host (`tag:dev-gpu`) | The broker instance on each port of `httpsPorts` | Nothing |

`lw-tailnet policy` prints the dev policy and the difference to the live policy of the tailnet.
It writes nothing. `lw-tailnet policy --apply` validates the dev policy through the tailnet API
and writes it, then prints the new policy hash. It writes only when the live policy holds dev
tags, dev rules and the default rules of a new tailnet. With another tag, a group, an SSH rule
or a rule that names something else, it fails with `tunnel.tailnet.policy.foreign`, lists each
foreign item and writes nothing. Then the developer edits the policy in the admin console.

`policy --apply` needs an OAuth client of the dev tailnet with `policy_file` write. The developer
creates it in the admin console and saves its secret as
`<machine folder>/tailnet-policy-credential` with mode `0600`. Another path goes into the machine
key `policyCredentialFile`. Never read the file. No output of the command holds the secret.

The switches of the tailnet, in its admin console:

- MagicDNS is on.
- HTTPS certificates are on.
- Optional: a tagged auth key with a life of 90 days at most. With it, `add` needs no browser.
- For step 6 only: an OAuth client that can create keys for `tag:dev-gpu` only.

The developer saves the optional auth key as `<machine folder>/tailnet-authkey` with mode `0600`.
The machine folder is `LW_CONFIG_DIR`, else `$XDG_CONFIG_HOME/launchwright`, else
`~/.config/launchwright`. Never read the key file, and never put the key in a command line.
On Linux and macOS, a key file with a mode wider than `0600` stops `add`.

## 4. Run the setup

```bash
lw-tailnet setup <instance>
```

`setup` runs `doctor`, finds or writes the machine file, prints the dev policy, then runs `add`
for each named instance. A second run changes nothing. `lw-tailnet policy` shows the difference
to the live policy.

With no machine file, `setup` looks at the instance root first:

| Instance root | What `setup` does |
|---|---|
| No answering instance | Writes `tailnet.toml` with each key as a comment. |
| Answering instances on one tailnet | Adopts them: writes `tailnet` and `machine` from them, prints the adopted instances, and joins no new node. |
| Answering instances on two tailnets | Fails with `tunnel.tailnet.adopt`, lists each instance with its tailnet, and writes nothing. |

An instance folder with no answering daemon stays as it is, and `doctor` names it.

`add` starts the daemon of each instance, runs `tailscale up`, prints the DNS name and stops the
daemon. Without an auth key file, `tailscale up` prints a login link: give the link to the
developer. After the first join, `setup` records the MagicDNS suffix of the tailnet in the key
`tailnet`. From then on, `add` and a tunnel open refuse an instance of another tailnet with
`tunnel.tailnet.other`. `setup` changes a recorded `tailnet` only with `--retarget`, for example
after the owner renames the tailnet. Ask the developer before you pass `--retarget`.

Each key of `tailnet.toml` is optional. An unknown key fails the command.

| Key | Default | What it does |
|---|---|---|
| `tailnet` | none | The MagicDNS suffix of the dev tailnet, `<tailnet>.ts.net`. `setup` writes it. |
| `loginServer` | `https://controlplane.tailscale.com` | The control server of `tailscale up`. |
| `machine` | The host name to its first dot, lower case | The machine part of a node name. |
| `nodeName` | `{instance}-{machine}` | The node name template. |
| `tags` | `["tag:dev"]` | The tags of a surface instance. An empty list sends none. |
| `authKeyFile` | `<machine folder>/tailnet-authkey` | The optional auth key file. |
| `policyCredentialFile` | `<machine folder>/tailnet-policy-credential` | The OAuth client secret of `policy --apply`. |
| `pipePrefix` | `dev-tailscale-` | The named pipe prefix (Windows only). |
| `fleet.brokerTags` | `["tag:dev-broker"]` | The tags of a broker instance. |
| `fleet.hostTags` | `["tag:dev-gpu"]` | The tags of a host that joins. |
| `fleet.credentialFile` | `<machine folder>/tailnet-api-credential` | The API credential file of the host join. |
| `fleet.keyTtlSeconds` | `900` | The life of a join key, in seconds. |
| `local.address` | `127.0.0.2` | The loopback address of local access. |
| `local.node` | The Node binary that runs the command | The Node binary of the local access service. |
| `local.certMaxAgeHours` | `12` | The age at which the service asks for the certificate again. |
| `lan.address` | none | The LAN address of this machine. `lan on` writes it. |
| `lan.allow` | `[]` | The allowed IPv4 addresses or CIDRs. `lan on` writes it. |
| `lan.dnsHook` | none | The absolute path of the DNS hook. |
| `lan.firewall` | `auto` | `auto` writes the firewall rules. `none` writes no rule. |

Each certificate name goes to the public Certificate Transparency logs. Set `machine` to a
neutral name when the host name must stay private.

Check the result with `lw-tailnet status`, then start the dev run. A phone with the Tailscale app
on the same tailnet opens the printed `https://` address.

On a machine that already has the machine file, a new project runs only `lw-tailnet add` for its
own instances. It needs no second setup and no second policy step.

## 5. Turn local access and LAN access on

Both are optional. Ask the developer before you run one, because each change runs one
administrator step: `sudo` on Linux and macOS, the UAC prompt on Windows. The command prints
what the step changes before it runs.

Local access lets the browser of the dev machine open the same `https://` address as the phone.
A user-space daemon gives the machine no route to its own tailnet address.

```bash
lw-tailnet local on
lw-tailnet local off
```

`local on` installs one service and one block in the hosts file. `add` and `remove` keep both in
sync. `local off` removes the service, the block and the program copy.

LAN access lets a listed device of the same network open the address with no Tailscale app.

```bash
lw-tailnet lan on <address> <allow...>
lw-tailnet lan off
```

`<address>` is the LAN address of this machine. Each `<allow>` is one IPv4 address or CIDR, for
example `lw-tailnet lan on 192.0.2.10 192.0.2.21 192.0.2.32/28`. A device outside the list gets
no page. A value that is no IPv4 address or CIDR exits 2.

`add`, `status` and `lan on` print one `<dns name> A <address>` line per instance. The developer
adds each record in the DNS of the gateway. With `lan.dnsHook` set, the command runs
`<hook> add <dns name> <address>` and `<hook> remove <dns name>` instead. On macOS, the developer
allows the Node program in the application firewall by hand.

## 6. Put the broker on the tailnet

Do this step only in a Launchwright project, when a rented GPU host must reach the broker with no
public address. It works in a dev run in fleet mode `rent` only. The broker instance gets its
tags from the project config, so this step uses `lw dev tailnet add`.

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
4. Run `lw dev tailnet add` in the project. The broker instance gets `fleet.brokerTags`.
5. Run `lw dev tailnet doctor` in the project. It also checks the credential file now.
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
| `tunnel.tailscale.socket` | The instance has no state folder on this machine. | `lw-tailnet add <instance>`. No public driver opens in its place. |
| `tunnel.tailscale.down` | The daemon answers, and the node is logged out. | `lw-tailnet add <instance>`, then the login link or a new auth key file. |
| `tunnel.tailscale.busy` | Another live run serves a different port on this instance. | Stop that run with `lw dev stop`, or give this project its own instance. |
| `tunnel.tailnet.other` | The instance sits on another tailnet than the key `tailnet` of the machine file. Nothing changed. | `lw-tailnet remove <instance>`, then `lw-tailnet add <instance>`. When the machine file is wrong, ask the developer, then `lw-tailnet setup --retarget`. |
| `tunnel.tailnet.adopt` | The instances of the machine sit on two tailnets. `setup` wrote nothing. | Ask the developer which tailnet is the dev tailnet. Remove each instance of the other one with `lw-tailnet remove <instance>`, then run `lw-tailnet setup` again. |
| `tunnel.tailnet.policy.foreign` | The live policy holds a tag, a group or a rule outside the dev set. Nothing was written. | Check that this is the dev tailnet. The developer edits the policy by hand, or moves the other nodes. |
| `tunnel.tailnet.policy.credential` | The policy credential file is missing or wider than `0600`. | The developer saves the OAuth client secret of step 3 at `policyCredentialFile` with mode `0600`. |
| `tunnel.ngrok.limit` | The run resolves more tunnels to `ngrok` than `tunnel.drivers.ngrok.maxTunnels`. | Move one consumer to `cloudflared` or to an instance, or raise `maxTunnels` on a paid account. |
| `tunnel.tailnet.admin` | An administrator step has no terminal and no `SUDO_ASKPASS`. | The message holds the script path. The developer runs that script in a terminal, or sets `SUDO_ASKPASS` and repeats the command. |
| `tunnel.tailnet.local.unsupported` | `local on` on a Linux machine without systemd. | The message holds the command that starts the program by hand. |
| `dev.tailnet.project` | `lw dev tailnet` ran outside a Launchwright project. | Run the same verb as `lw-tailnet <verb>`. |
| `dev.fleet.tailnet` | The broker is on `tailscale` with no `tunnelInstance`, the broker instance has no state folder, or the API credential file is missing or wider than `0600`. | Do step 6. The message names the part that fails. |
| `gpu.join.failed` | The tailnet API gave no join key for a host. No host starts. | Check the OAuth client, its scope for the host tag, and `fleet.hostTags` against the policy. |

For each other failure, run `lw-tailnet doctor` first, then `lw-tailnet status`. `doctor` prints
one line per instance with its tailnet, and a `fail` line for an instance of another tailnet. A
daemon of a run that died shows as an orphan: `lw dev tunnel close --orphans` stops it in a
Launchwright project.
