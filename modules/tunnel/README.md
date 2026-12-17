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
| `ensureDaemon`, `daemonStatus`, `tailnetTools`, `joinInstance`, `removeInstance`, `listInstances`, `instanceState`, `upArgs`, `renderNodeName` | The instance services behind the dev tailnet verbs (see Daemon lifecycle and Instance services). |
| `tailnetVerbs`, `TailnetVerbs`, `setupVerb`, `addVerb`, `removeVerb`, `statusVerb`, `doctorVerb`, `localVerb`, `lanVerb`, `policyVerb` | The one implementation of each verb of `lw-tailnet` and `lw dev tailnet` (see The lw-tailnet command). Each takes a `Tailnet` object and gives the exit code. |
| `Tailnet`, `TailnetDeps`, `TailnetScope`, `TailnetInstance`, `TailnetHost`, `tailnetHostOf`, `defaultMachineDir`, `systemTailnetDeps` | The object that a verb works with: the machine, the scope, the outside effects and the two output streams. |
| `tailnetPolicy`, `devTags`, `foreignItems`, `policyDifference`, `policyApi`, `POLICY_OWNER` | The dev policy, the check of a live policy and the policy calls of the Tailscale API (see The policy command). |
| `answeringInstances`, `writeFirstMachine`, `recordTailnet`, `requireTailnet` | Adoption and the recorded tailnet (see Adoption and The recorded tailnet). |
| `readMachineFile`, `renderMachineFile`, `setLanAccess`, `setMachineKey`, `TAILNET_SUFFIX`, `MACHINE_FILE`, `MACHINE_DEFAULTS`, `machineName` | The machine file `tailnet.toml` (see The machine file). |
| `fakeTailnetDeps(machineDir)`, `NO_DAEMON` (from `@launchwrighthq/tunnel/testing`) | The outside effects of a verb in a test: files in memory, recorded administrator steps and program runs, and no daemon. |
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
can use `cloudflared` while the client surface uses its instance. The command `lw-tailnet` of this
package sets an instance up in any project, and `lw dev tailnet` of the `dev` module runs the same
verbs in a Launchwright project. The skill `lw-dev-tailnet` of this module
(`harness/skills/lw-dev-tailnet/SKILL.md`) gives an agent the setup of a new machine.

## Dev tailnet instances

An instance is one user-space `tailscaled` (`--tun=userspace-networking`) with its own state
folder and endpoint, logged in to a tailnet that holds only your own devices. An instance serves
one consumer on port 443 of its own name, `<instance>-<machine>.<tailnet>.ts.net`. An instance
exists when its state folder exists. `lw-tailnet add <instance>` makes it. A machine has one dev
tailnet, and every project of the machine puts its instances on it.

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

The verbs of `lw-tailnet` and `lw dev tailnet` call these functions. Each takes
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

## The lw-tailnet command

The package ships the command `lw-tailnet` (`ts/bin/lw-tailnet.mjs`). It runs the dev tailnet
verbs in any folder, also with no Launchwright project. Each verb works on the instances of the
machine: each state folder under the instance root. The machine file names the dev tailnet, so
each project of the machine uses one tailnet. The first project runs `setup`, and each later
project only runs `add` for its own instances.

```bash
lw-tailnet setup <instance>
lw-tailnet add <instance>
lw-tailnet doctor
```

| Verb | Behavior |
|---|---|
| `setup [<instance> ...] [--local] [--retarget]` | Runs the machine checks of `doctor` and stops with exit 1 when one fails. Writes the machine file when it is missing (see Adoption). Prints the dev policy as JSON (see The policy command). Runs `add` for each named instance. Then writes machine key `tailnet` when the file has none (see The recorded tailnet). `--local` also runs `local on`. `--retarget` moves a recorded `tailnet`. A second run changes nothing. |
| `add <instance> [<instance> ...]` | Joins each instance with the machine keys and prints `<instance>`, a tab and its DNS name. A node that already runs prints `already joined` and stays as it is. Then local access follows the new instances, and LAN access prints its records. With no name, it exits 2. |
| `remove <instance>` | Runs the DNS hook with `remove`, logs the node out, deletes the state folder, then syncs local access. |
| `status [<instance>] [--json]` | The machine file path, each machine key, local access, LAN access, then one line per instance: name, daemon, backend state, DNS name, endpoint and tags. It starts and stops nothing. |
| `doctor` | One `ok`, `warn`, `skip` or `fail` line per check: the platform, `tailscale version`, `tailscaled --version`, the machine file, the recorded tailnet, each instance and the auth key file. A `fail` line names its fix. Exit 1 on a `fail` line. |
| `local on\|off` | Installs or removes local access through one administrator step (see Local access). |
| `lan on <address> <allow> ...`, `lan off` | Sets or clears LAN access (see LAN access). |
| `serve <instance> <port>` | Opens the `tailscale` driver on the instance with the machine keys `pipePrefix` and `tailnet`, so the daemon lifecycle, the Serve handler check and `tunnel.tailnet.other` are those of a dev run. It serves HTTPS port 443 to `http://127.0.0.1:<port>`, prints the URL as one stdout line and stays in the foreground. SIGTERM or SIGINT turns the handler off, stops a daemon that it started and exits 0. A daemon that it started and that exits by itself gives one stderr line and exit 1. An instance with no state folder gives `tunnel.tailscale.socket`, which names `lw-tailnet add <instance>`. A bad instance name or port exits 2. This is for a project with its own dev script: one `serve` per surface. |
| `policy [--apply] [--json]` | See The policy command. |
| `skill install <folder>`, `skill check <folder>` | See The skill in every project. |

With no project, the verbs use the defaults of the `tailscale` driver. The binaries are
`tailscale` and `tailscaled` on `PATH`. The instance root is `DEV_TAILNET_DIR`, else the default
of driver key `tailnetDir`. The machine folder is the one of `lw` (see The machine file). One
`tailscale up` waits 10 minutes at most (`TAILNET_LOGIN_MS`) for a login in the browser.

| Exit | When |
|---|---|
| 0 | The verb did its work. `--help`, `-h` and `help` print the help on stdout. |
| 1 | A check failed, or the verb threw a `LaunchwrightError`. stderr gets `lw-tailnet <verb>: <code>: <message>`. |
| 2 | A wrong command line: a bad instance name, a wrong count of words or an unknown flag. stderr gets `lw-tailnet <verb>: <message>` with the form of the verb. An unknown verb lists the verbs, and no verb prints the help on stderr. |

`lw dev tailnet <verb>` of the `dev` module calls the same verb functions (`tailnetVerbs`). In a
Launchwright project, it gives each verb the `tunnelInstance` names of the project config, the
driver entry `tunnel.drivers.tailscale` and `dev.limits.tailnetLoginMs`. So `add` with no name
adds each instance of the project, and the instance of a fleet broker gets `fleet.brokerTags`.
Outside a project, `lw dev tailnet` fails with `dev.tailnet.project` and names `lw-tailnet`. The
messages of a verb name the command that ran it.

A program that runs a verb in code builds a `Tailnet` object: `systemTailnetDeps(host)` for the
outside effects, a `TailnetScope` (`command`, and `instances` of a project or undefined for the
machine), and `out` and `err`. `tailnetHostOf` and `defaultMachineDir` give the host.

### The recorded tailnet

Machine key `tailnet` holds the MagicDNS suffix of the dev tailnet, such as
`<tailnet>.ts.net`. The suffix of a node comes from `tailscale status --json`:
`CurrentTailnet.MagicDNSSuffix`, else its DNS name after the first label. Without the key, no
command checks the tailnet of an instance.

| Case | Behavior |
|---|---|
| `setup` on a machine file with no `tailnet` | Writes the suffix of the instances that it joined, else of the instances whose daemon answers. With no answering instance, it writes no key. |
| `setup` on a machine file with `tailnet` | Keeps the key. An instance that it joins on another tailnet fails with `tunnel.tailnet.other`. |
| `setup --retarget` | Joins with no tailnet check, then moves `tailnet` to the suffix of the instances. With no answering instance, the key stays. |
| `add` on another tailnet | Fails with `tunnel.tailnet.other` after the join, or at once for a node that already runs. The message names both suffixes and the fix: `remove <instance>`, then `add <instance>`. Local access, the DNS hook and the LAN records do not change, and the instances after it do not join. |
| A tunnel open on an instance | Driver key `tailnet` holds the suffix, and a dev run sets it from machine key `tailnet`. The driver compares the suffix of the node before `serve status`. Another suffix rejects `open()` with `tunnel.tailnet.other`, which names `lw-tailnet`, and stops a daemon that this open started. A tunnel on the system daemon or on a `socket` gets no check. |
| `doctor` | Prints `ok    the machine file names the tailnet <tailnet>`, else a `warn` line that names `setup`. Each running instance prints `instance <i> runs as <dns name> on the tailnet <suffix>`. Another suffix is a `fail` line with `tunnel.tailnet.other` and the fix. |

Instances on two suffixes fail `setup` with `tunnel.tailnet.adopt`, and the file does not change.
`setMachineKey(source, key, value)` sets a top key of the file text and keeps each other line.

### Adoption

`setup` on a machine with no machine file asks the daemon of each state folder under the instance
root for its node. It starts no daemon and joins no node.

| Instances that answer | What `setup` does |
|---|---|
| None | Writes the machine file with each key as a comment and its default. |
| One or more, on one tailnet | Writes `tailnet` and `machine`. `machine` is the part of a node label after `<instance>-`. A node label of another form keeps the default. Prints `adopted`, the instance and its DNS name, one tab-separated line per instance. |
| Two or more tailnets | Fails with `tunnel.tailnet.adopt`. The message lists each instance with its suffix. No file is written. |

A state folder with no answering daemon stays as it is. `setup` prints one line that names it
and `doctor`. So the instances of an older tool on the machine stay, and no second node joins.

### The policy command

`lw-tailnet policy` builds the dev policy from the tags of the machine file (`tailnetPolicy`):

| Item | Value |
|---|---|
| `tagOwners` | Each tag of `tags`, `fleet.brokerTags` and `fleet.hostTags`, owned by `autogroup:member`. |
| First grant | From `autogroup:member` to `tags` and `fleet.brokerTags`, on every port. |
| Second grant | From `fleet.hostTags` to `fleet.brokerTags`, on `tcp:<port>` for each driver `httpsPorts` (default 443, 8443 and 10000). |

So each member device of the dev tailnet reaches the dev nodes, and a rented host reaches only the
broker instance. `setup` prints the same policy.

The command reads the live policy through the Tailscale API (`GET /api/v2/tailnet/-/acl` of
`https://api.tailscale.com`). It prints the dev policy, then one `-` or `+` line for each item
that a write removes or adds. It writes nothing without `--apply`.

| Live policy | `policy` | `policy --apply` |
|---|---|---|
| The dev policy | Prints that the live policy is the dev policy. Exit 0. | Writes nothing. Exit 0. |
| Only dev items | Prints the difference. Exit 0. | Validates the dev policy through the API, writes it with `If-Match` on the ETag of the read, and prints `wrote the dev policy: hash <hash>`. |
| A foreign item | Prints one `foreign <item>` line per item. Exit 0. | Fails with `tunnel.tailnet.policy.foreign` and lists each item. No write call goes out. |

A dev item is a tag owner entry of a dev tag whose owners are no group and no other tag, or a
grant or an `acls` accept rule between `*`, `autogroup:member` and the dev tags. The default rules of a new tailnet are dev items too: the
`acls` rule from `*` to `*:*` and the default SSH check rule. Each other entry is foreign: a
group, a host alias, a posture, another tag, another SSH rule, or an item of another section. A
write replaces the whole live policy and merges nothing, so it removes the default rules too.

`--json` prints one object: `policy`, `difference`, `verdict` (`same`, `dev-only` or `foreign`),
`foreign` and `written` (the hash, or null).

The credential is an OAuth client secret of the dev tailnet with the scope `policy_file` (write),
in the file of machine key `policyCredentialFile` with mode `0600`. The developer makes the client
on the Trust credentials page of the admin console. A secret that starts with `tskey-client-`
first buys an access token at `POST /api/v2/oauth/token`. Other text is the bearer token. Each
run reads the file, also without `--apply`. No output line, error message or error context holds
the secret or the token.

### The skill in every project

The skill `lw-dev-tailnet` is one file of the package, `harness/skills/lw-dev-tailnet/SKILL.md`.
A Launchwright project gets it from `lw harness sync`. Any other project installs it with one
command:

```bash
lw-tailnet skill install .claude/skills
lw-tailnet skill check .claude/skills
```

`skill install <folder>` writes `<folder>/lw-dev-tailnet/SKILL.md` from the installed package and
prints `wrote <path>`. `skill check <folder>` prints `ok    <path>` and exits 0 when the copy
equals the package file. A copy that differs or is missing gives a `fail` line with the fix and
exit 1, so a project can run the check in its own checks. A relative folder is relative to the
working folder. The skill, the help of `lw-tailnet` and the scripts name no project, no machine
and no tailnet.

## The machine file

A fact of one machine or one tailnet lives in `<machine folder>/tailnet.toml`, never in a project
repository. The machine folder is the config folder of `lw`: `LW_CONFIG_DIR`, else
`$XDG_CONFIG_HOME/launchwright`, else `%LOCALAPPDATA%\launchwright` on Windows and `~/.config/launchwright` on Linux and macOS. `lw-tailnet` and `lw` read the same folder (`defaultMachineDir`). The command layer reads the file
and gives the values to the services. `readMachineFile(source, facts, parse)` takes the file text
(null for a missing file), the facts of the machine and a TOML parser, such as `parse` of
`smol-toml`.

Each key is optional. An unknown key, a bad value or text that is not TOML throws
`tunnel.tailnet.config`, and the message holds the file, the key and the line.

| Key | Default | What it does |
|---|---|---|
| `loginServer` | `https://controlplane.tailscale.com` | The control server of `tailscale up`. |
| `tailnet` | none | The MagicDNS suffix of the dev tailnet, in lower case with no leading or trailing dot (`TAILNET_SUFFIX`). `setup` writes it (see The recorded tailnet). |
| `machine` | The host name to its first dot, lower case, each other character as `-` | The machine part of a node name. |
| `nodeName` | `{instance}-{machine}` | The node name template. |
| `tags` | `["tag:dev"]` | The tags of a surface instance. An empty list sends none. |
| `authKeyFile` | `<machine folder>/tailnet-authkey` | The optional auth key file. |
| `policyCredentialFile` | `<machine folder>/tailnet-policy-credential` | The OAuth client secret of `policy`, mode `0600` (see The policy command). |
| `pipePrefix` | `dev-tailscale-` | The named pipe prefix (Windows only). |
| `fleet.brokerTags` | `["tag:dev-broker"]` | The tags of a broker instance. |
| `fleet.hostTags` | `["tag:dev-gpu"]` | The tags of a rented host that joins (see the `gpu` README). |
| `fleet.credentialFile` | `<machine folder>/tailnet-api-credential` | The API credential file of the host join. |
| `fleet.keyTtlSeconds` | `900` | The life of a join key. |
| `local.address` | `127.0.0.2` | The loopback address of local access. |
| `local.node` | The Node binary that runs `lw` | The Node binary of the local access service. |
| `local.certMaxAgeHours` | `12` | The age at which the program asks for the certificate again. |
| `lan.address` | none | The LAN address of this machine. `lan on` writes it. |
| `lan.allow` | `[]` | The allowed IPv4 addresses or CIDRs. `lan on` writes it. |
| `lan.dnsHook` | none | The absolute path of the DNS hook: an executable file. `lw` runs it with no shell, so on Windows it is an `.exe`. A `.cmd`, `.bat` or `.ps1` file does not start there. |
| `lan.firewall` | `auto` | `auto` writes the firewall rules of LAN access. `none` writes no rule. |

`renderMachineFile(defaults)` gives the text of a new file: each key as a comment line in dotted
form with its default, such as `# fleet.keyTtlSeconds = 900`. The text sets no key.
`setLanAccess(source, lan)` sets or removes `lan.address` and `lan.allow` and keeps each other
line. `setMachineKey(source, key, value)` sets `tailnet` or `machine`: it replaces the line that
sets the key, else it goes after the comment line of the key, else before the first table.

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

The service can start before the network gives the machine its LAN address. The program then
keeps its other listeners and tries that address again every 5 seconds (`LISTEN_RETRY_MS`),
with the log line `local access: cannot listen on <address>:<port> yet (EADDRNOTAVAIL).` Each
other listen error at the start, such as a held port, ends the program. Under launchd the
program binds no socket, so this retry does not apply on macOS.

The service per platform (`serviceParts`):

| Platform | Service | Port 443 |
|---|---|---|
| Linux | The systemd system unit `launchwright-tailnet.service` with `User=` the developer, `AmbientCapabilities=CAP_NET_BIND_SERVICE` and `NoNewPrivileges=true`. At boot it retries every 5 seconds with no start limit (`RestartSec=5`, `StartLimitIntervalSec=0`) until tailscaled adds the tailnet address. | The capability. |
| macOS | The launchd daemon `dev.launchwright.tailnet` with `UserName` the developer. launchd holds each socket and starts the program once per connection (`inetdCompatibility`). The second daemon `dev.launchwright.tailnet.address` adds `local.address` to `lo0` at boot with `/sbin/ifconfig`. | launchd, because macOS refuses a user the bind of a port below 1024 on a loopback address. |
| Windows | The Task Scheduler task `launchwright-tailnet` at logon of the developer, with run level `LeastPrivilege`. The machine folder keeps the task text as `launchwright-tailnet-task.xml`. | No privilege is necessary. |

`planLocalAccess(input)` compares the hosts block and the service files with what the instances
and the machine file need. It gives the changes of one administrator step, or undefined when
nothing differs. Goal `on` installs, goal `off` removes, and goal `sync` updates only where a
service file exists. `local on` uses `on`, `local off` uses `off`, and `add`,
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
| Firewall, Linux | `iptables` is found at `/usr/sbin/iptables`, `/sbin/iptables` or `/usr/bin/iptables` only. With `lan.firewall = "auto"` and no `iptables` there, the verb prints one line and writes no rule. With `lan.firewall = "auto"` and `iptables` on the machine, the unit inserts one `INPUT` accept rule per entry at start (`ExecStartPre=+`) and deletes each at stop. A rule limits source, destination address and TCP port, and carries the comment `launchwright-tailnet`. Only `iptables` runs as root. |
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
| `tunnel.tailnet.other` | An instance sits on another tailnet than machine key `tailnet` (or driver key `tailnet`) names. The message names both suffixes and the fix: `remove <instance>`, then `add <instance>`. `context` holds `instance`, `suffix` and `tailnet`. |
| `tunnel.tailnet.adopt` | `setup` found instances on two or more tailnets. No file changed. `context` holds `file` and `instances`, each with `name` and `suffix`. |
| `tunnel.tailnet.policy.foreign` | `policy --apply` found items outside the dev set in the live policy. No write call went out. `context.foreign` lists each item. |
| `tunnel.tailnet.policy.credential` | The file of `policyCredentialFile` is missing, empty or wider than `0600`. The message names the file, the key and the Trust credentials page. |
| `tunnel.tailnet.policy.invalid` | The validation call of the API refused the dev policy. `context.detail` holds its message. |
| `tunnel.tailnet.policy.changed` | The live policy changed between the read and the write (HTTP 412). Run the command again. |
| `tunnel.tailnet.policy.read`, `tunnel.tailnet.policy.<suffix>` | The API gave no ETag, no policy or no access token, or `providerRequest` mapped an HTTP status, such as `tunnel.tailnet.policy.auth` for 401 and 403. |
| `tunnel.skill.source`, `tunnel.skill.read` | The package skill file is missing, or a skill file cannot be read. |
| `dev.tailnet.mode`, `dev.tailnet.file` | A verb found an auth key file or an API credential file with a group or other mode bit, or could not read its mode. The verbs keep these codes of the `dev` module. |
| `dev.tailnet.admin`, `dev.tailnet.probe`, `dev.tunnel.config` | A verb could not start the administrator command or the port lookup, or the driver entry has a bad key. |
| `dev.dir.unsafe`, `dev.file.write`, `dev.file.remove` | The machine folder cannot be read or belongs to another user, or a private file cannot be written or its temp file removed. |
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
| `tailscale` | `tailnet` | The MagicDNS suffix of the dev tailnet (default none). A dev run sets it from the machine key `tailnet`. An instance tunnel on another tailnet fails with `tunnel.tailnet.other` and serves nothing. |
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
path, and `STUB_DAEMON_MODE` (`ok`, `fail` or `mute`) selects its case. Both stubs answer the
version query of `doctor`. `STUB_SUFFIX` gives the MagicDNS suffix of the stub tailnet, and a
`suffix` file in an instance folder gives that instance another one.

The verb tests run in two tiers. A unit test calls `lwTailnet(argv, { out, err, deps })` in
process with `fakeTailnetDeps(machineDir)` of `@launchwrighthq/tunnel/testing`. An integration
test runs the verbs on the stub binaries through `tests/support/tailnet-bench.mts`, and one test
starts `ts/bin/lw-tailnet.mjs` with Node in a temp folder with no project. The policy tests replay
recorded HTTP from `fixtures/http/tailscale/`, and each one checks that no output and no error
holds the fixture secret.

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
