---
title: Deployment
sources:
  - modules/deploy/README.md
  - modules/deploy/env.toml
  - modules/deploy/ts/src/config.mts
  - modules/deploy/ts/src/commands/deploy.command.mts
  - modules/deploy/ts/src/services/deployer.mts
  - modules/deploy/ts/src/services/render.mts
  - modules/deploy/ts/src/services/release-env.mts
  - modules/deploy/ts/src/services/releases.mts
  - modules/deploy/ts/src/services/backup.mts
  - modules/deploy/ts/src/services/compose-host.mts
  - modules/deploy/ts/src/services/service-list.mts
  - modules/deploy/ts/src/drivers/target/contract.mts
  - modules/deploy/ts/src/drivers/target/compose-ssh.mts
  - modules/deploy/ts/src/drivers/target/digitalocean.mts
  - modules/deploy/ts/src/drivers/target/fake.mts
  - modules/deploy/ts/src/drivers/target/ssh-nodes.mts
  - modules/deploy/ts/src/testing/index.mts
  - modules/deploy/ts/src/services/environments.mts
  - modules/deploy/ts/src/services/deploy-run.mts
  - modules/deploy/ts/src/services/run-engine.mts
  - modules/deploy/ts/src/services/run-record.mts
  - modules/deploy/ts/src/drivers/run-store/*.mts
  - modules/deploy/ts/src/services/live-run.mts
  - modules/deploy/ts/src/services/step-log.mts
  - modules/deploy/ts/src/services/run-view.mts
  - modules/deploy/ts/src/services/commit-rule.mts
  - modules/deploy/ts/src/services/target-keys.mts
  - modules/deploy/ts/src/services/image-inputs.mts
  - modules/deploy/ts/src/services/dockerfile-inputs.mts
  - modules/deploy/ts/src/services/image-coverage.mts
  - modules/deploy/ts/src/services/registry.mts
  - modules/deploy/ts/src/services/ssr-bundle.mts
  - modules/deploy/ts/src/drivers/step/*.mts
  - modules/deploy/ts/src/drivers/tfstate/*.mts
  - modules/deploy/ts/src/services/tfstate-*.mts
  - modules/deploy/ts/src/services/state-*.mts
  - modules/env/ts/src/services/run-keys.mts
  - modules/secrets/ts/src/config.mts
  - modules/secrets/ts/src/drivers/store/aws-ssm.mts
  - modules/ci/ts/src/services/deploy-workflow.mts
  - modules/ci/ts/src/services/doctor.mts
  - cli/src/commands/new.mts
synced:
  commit: 45cf97413
  hash: sha256:ce6a795f6854a7cbfdc2ec97e0ad03fbae6c327acde03af6f189b673feeabbba
---

# Deployment

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
  - [Picking the Secret Store](#picking-the-secret-store)
- [Describing the Fleet](#describing-the-fleet)
  - [Targets](#targets)
  - [An EC2 Box on AWS](#aws-ec2-box)
  - [Private Ports, Mounts and Extra Keys](#ports-mounts-extra-keys)
  - [Servers and Pools](#servers-and-pools)
  - [The Release Env](#the-release-env)
- [Giving Credentials](#giving-credentials)
- [Building the Image](#building-the-image)
  - [Web Apps in the Image](#web-apps-in-the-image)
  - [What Rebuilds an Image](#what-rebuilds-an-image)
  - [One Image per App](#one-image-per-app)
  - [Process Copies](#process-copies)
  - [Preparing a Node](#preparing-a-node)
- [Planning and Applying a Release](#planning-and-applying)
  - [Trying the Rollout on the Fake Target](#fake-target)
  - [How a Rollout Runs](#how-a-rollout-runs)
- [Checking and Rolling Back](#checking-and-rolling-back)
- [Deploying an Environment](#deploying-an-environment)
  - [The Environments File](#the-environments-file)
  - [Migrations on the Target](#migrations-on-the-target)
  - [Script Nodes and Computed Files](#script-nodes)
  - [Terraform State](#terraform-state)
  - [Operator Keys](#operator-keys)
  - [Planning the Run](#planning-the-run)
  - [Applying From a Laptop](#applying-from-a-laptop)
  - [The Lock and the Run Log](#lock-and-log)
  - [Watching a Run](#watching-a-run)
- [Deploying From CI](#deploying-from-ci)
  - [The Repository Secrets](#repository-secrets)
  - [When a Job Does Not Start](#job-does-not-start)
- [A Second Environment](#a-second-environment)
- [Rolling Back a Run](#rolling-back-a-run)
- [Adding Your Own Deploy Step](#add-your-own-deploy-step)
  - [A Command Step With Its Own Words](#command-step-words)
  - [Milestones From a Command](#milestones-from-a-command)
  - [A Step Kind in Code](#step-kind-in-code)
- [Tenants](#tenants)
- [Backups](#backups)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `deploy` module puts a built container image on servers and tells what runs there. A
deploy target is a set of nodes that run one app in one environment. A release pins the image by
its digest, so every node runs the same bytes. A rollout checks each node with a health gate and
stops at the first node that fails. `lw deploy run` runs every step of one environment in order,
such as the images, the migrations, the release and the checks. This page deploys the `podcasts`
API to two servers over SSH, first from a laptop, then from CI, then to a second environment.

## Adding the Module {#adding-the-module}

The `podcasts` project of [Installation](installation.md) has no `deploy` module yet. Add it:

```bash
lw add deploy
```

`lw add` also adds the `secrets` module, which `deploy` requires, then runs `npm install`. It
prints these lines before the output of npm:

```text
added    launchwright-secrets~=0.1.0 to pyproject.toml
updated  env.toml
updated  .env.example
added secrets, deploy
```

The project has the `harness` module, so run `lw harness sync` too. It installs the deploy
skills of the module for coding agents.

`lw add` merges the env keys of both modules into `env.toml`. These are `DEPLOY_SSH_KEY`, the API
tokens of the server providers, and the keys of the secret store drivers. The `podcasts` project deploys
over SSH to Hetzner servers and keeps its secrets in AWS Systems Manager. So keep
`DEPLOY_SSH_KEY`, `HETZNER_API_TOKEN` and the three `AWS_*` keys, and remove the `INFISICAL_*`,
`DIGITALOCEAN_TOKEN` and `CONTABO_*` keys. [Environment](environment.md#removing-unused-keys)
shows the steps.

### Picking the Secret Store {#picking-the-secret-store}

`lw add` writes `secrets: {}`, and the default store driver of the `secrets` module is `file`.
That driver needs a `path`, so every `lw deploy` command fails at boot until you pick a store. The
message starts with:

```text
lw: Boot failed in module "secrets": key "secrets.drivers.file.path" is missing or invalid for driver "file"
```

The `podcasts` project uses the `aws-ssm` driver. Each key is a parameter under one path:

```ts
modules: {
  // ...
  secrets: {
    default: 'aws-ssm',
    drivers: { 'aws-ssm': { region: 'eu-central-1', path: '/podcasts/production/' } },
  },
  deploy: {},
},
```

## Describing the Fleet {#describing-the-fleet}

`deploy/targets.toml` describes the fleet: the targets, the servers, the pools, the load balancer
origins and the secret backend. It holds no credential, so it stays in git. No stub writes this
file, so create it. The `podcasts` production target runs on two servers:

```toml
project = "podcasts"
default = "production"

[secrets]
backend = "aws-ssm"

[targets.production]
driver = "compose-ssh"
env = "production"
app = "api"
hosts = ["web-1", "web-2"]

[targets.production.services.web]
port = 3000
health = "/status"
domain = "podcasts.example.com"

[servers.web-1]
provider = "hetzner"
id = "52011"
host = "web-1.tail1234.ts.net"

[servers.web-2]
provider = "hetzner"
id = "52012"
host = "web-2.tail1234.ts.net"
```

The schema checks every reference: a target host, a target pool, a server pool, an origin pool
and a weight key. A problem names its key path.

### Targets {#targets}

A target names its driver, its environment, its app and its nodes. `default` names the target of
a command without a target name.

| Driver | Capabilities | What it does |
|---|---|---|
| `compose-ssh` | `rolling`, `digest`, `rollback`, `apps`, `prepare`, `env`, `once` | Docker Compose and Caddy on any host over SSH. A tailnet host is a plain SSH host. |
| `digitalocean` | `rolling`, `digest`, `rollback`, `apps`, `prepare`, `env`, `once` | The droplets with one tag, as `compose-ssh` nodes. |
| `digitalocean-app` | `rollback` | An App Platform app. Apply pins each image component to the build digest. |
| `aws` | `rollback` (Fargate); `rolling`, `digest`, `rollback` (EC2) | ECS Fargate with the shared ALB, or one EC2 box, through Terraform. |
| `fake` | `rolling`, `digest`, `rollback`, `env`, `once` | Nodes in memory with the real rollout. For a first try and for tests. |
| `ssh-nodes` | none | Servers with no compose stack. They run host scripts and take node files over SSH. See [Script Nodes and Computed Files](#script-nodes). |

The `aws` target and the `aws` server provider load the AWS SDK on their first call. Import the
classes from `@launchwrighthq/deploy/aws` when you build one by hand.

A `compose-ssh` or `digitalocean` target reads more keys from `[targets.<name>]`:

| Key | What it does |
|---|---|
| `services.<name>` | An app service on the release image: `port`, `health`, `command`, `domain`, `environment`, `app`, `publish`, `volumes`. A service without `port` is a worker: it publishes no port, and the health gate checks that it runs. |
| `services.<name>.publish` | Private addresses that publish `port` beside `127.0.0.1`. See [Private Ports, Mounts and Extra Keys](#ports-mounts-extra-keys). |
| `services.<name>.volumes` | Host paths and named volumes that the container mounts, read-only by default. |
| `apps` | The apps of the `apps` section that the target deploys, one image per app. See [One Image per App](#one-image-per-app). |
| `processes.<app>` | The processes of an app of `apps` that the target deploys. An app with no entry deploys every process. |
| `scale.<app>.<process>` | The copy count of a process for this target, `0` to `16`, over the process `count`. The deploy twin of `lw dev --scale`. See [Process Copies](#process-copies). |
| `extras.<name>` | A product service with its own pinned `image`, such as a message broker. The rollout and the health gate leave it out. |
| `extraEnv.<extra>` | Keys of the secret store that an extra service gets in its own env file. |
| `volumes.<name>` | Named volumes of the Compose file, for the extra services and the app services. |
| `caddy.cloudflareOnly` | Caddy accepts connections from Cloudflare ranges only. Run `lw deploy cloudflare-ips` first: it writes `cloudflare-ips.json` beside the targets file. |
| `hostEnv` | An env file that the host keeps itself, for example `/etc/app/app.env`. |
| `requiredKeys` | Env key names that each node must hold before a rollout. |
| `backup` | The encrypted backup unit. See [Backups](#backups). |

### An EC2 Box on AWS {#aws-ec2-box}

An `aws` target with `mode = "ec2"` applies one EC2 box through Terraform, then rolls the app on
it with compose over SSH as user `deploy`. Give the box a key and a source range for port 22 in
the target `vars`:

```toml
[targets.production]
driver = "aws"
mode = "ec2"
region = "eu-west-1"

[targets.production.state]
bucket = "podcasts-tfstate"

[targets.production.vars]
instance_type = "t4g.small"
deploy_ssh_public_key = "ssh-ed25519 AAAA... deploy"
ssh_cidrs = ["203.0.113.10/32"]
```

| Variable | Default | What it does |
|---|---|---|
| `web_ingress_cidrs` | `["0.0.0.0/0"]` | The IPv4 source ranges of ports 80 and 443. Terraform refuses an empty list. |
| `ssh_cidrs` | `[]` | The IPv4 source ranges of port 22. An empty list opens no port. Terraform refuses a range with a prefix shorter than `/8`, such as `0.0.0.0/0` or `0.0.0.0/1`. |
| `deploy_ssh_public_key` | `""` | One `ssh-ed25519` public key line for user `deploy`. |

The `state` table above keeps the Terraform state in the S3 bucket `podcasts-tfstate`, with the
DynamoDB lock table `<project>-tflock`. A `state.driver` picks another store, such as a lock file
in the bucket or HCP Terraform. [Terraform State](#terraform-state) shows each store.

`lw deploy plan` and `lw deploy apply` stop with `deploy.aws.ssh` before Terraform runs when the
key or `ssh_cidrs` is empty. Set `sshHost` in the target when the box has another way in, for
example a tailnet name: the check then passes without the two variables.

With `caddy.cloudflareOnly`, the target passes the IPv4 ranges of `cloudflare-ips.json` as
`web_ingress_cidrs`. The security group then refuses a peer outside Cloudflare on ports 80 and
443, before the connection reaches Caddy.

A new box runs Ubuntu 24.04 in the architecture of `instance_type`, with an encrypted root
volume. On its first boot it creates user `deploy` with the key, a registry login through the
instance role, and the folders `/etc/<app_name>` and `/srv/<app_name>`. A change of the key, the
image or the encryption does not reach a live box, and a plan never replaces the box for it. The
plan prints a warning of the check `box_first_boot` when the live box ran older first-boot user
data or has a plain root volume. Such a box can lack user `deploy` or keep a removed key. To
replace the box on purpose, run `terraform apply -replace=module.ec2.aws_instance.app` in
`.lw/deploy/<target>/ec2`.

The root outputs `instance_role_name`, `vpc_id` and `box_subnet_id` for the grants and resources
that the project adds. Its CI role can run `terraform plan` of the root. A plan refreshes the
member password parameter of a shared cluster (`db_cluster`), and the state holds the password
too, so the CI role reads the member database password.

> [!WARNING]
> Any workflow of `github_repo` that runs on `github_deploy_branch` can assume the CI role, so it
> can read the member database password.

### Private Ports, Mounts and Extra Keys {#ports-mounts-extra-keys}

A service publishes its port on `127.0.0.1` for the health gate. `publish` adds private addresses,
so a LAN or tailnet client reaches the service with no Caddy and no public domain. Each mount is a
host path or a named volume of the target. `extraEnv` gives an extra service keys of the secret
store:

```toml
[targets.production.services.console]
port = 8086
publish = ["100.101.102.103"]
volumes = [
  { source = "/srv/podcasts/feeds", target = "/app/feeds" },
  { source = "media", target = "/app/media", readOnly = false },
]

[targets.production.volumes.media]

[targets.production.extras.rabbitmq]
image = "rabbitmq:4.1-management-alpine"

[targets.production.extraEnv.rabbitmq]
RABBITMQ_DEFAULT_USER = "RABBITMQ_USER"
RABBITMQ_DEFAULT_PASS = "RABBITMQ_PASSWORD"
```

| Key | Rules |
|---|---|
| `publish` | IPv4 or IPv6 literals. The service needs a `port`. `0.0.0.0`, `::` and a duplicate are refused: Docker writes its own firewall rules, so a public port goes through `domain` and Caddy. Before the pull, a node that does not hold an address stops the rollout with `deploy.target.publish`. |
| `volumes` | `source` is an absolute host path or a name of `volumes`. `target` is an absolute container path, one mount per target. `readOnly` defaults to `true`. A host path never gets created: before the pull, a node that lacks one stops the rollout with `deploy.target.mount`, which names the node and the paths. |
| `extraEnv` | Each value comes from the `[secrets]` backend, else from `[environments.<env>]` of `env.toml`, else from the key default. A key with no value throws `deploy.env.missing`. It needs `[secrets] backend`. Each node writes `.env.extra.<extra>` beside `.env` at mode 0600, and the extra reads it after its own `env_file` entries. No value reaches the release log, the plan or `--json`. |

The framework mounts what the host holds and copies no file. Put the files on the node with a
provisioning step, or use a writable named volume. A writable host path lets the container change
host files, so keep a mount read-only unless the service writes to it. A LAN address carries the
traffic as plain HTTP, and a tailnet address carries it inside WireGuard.

### Servers and Pools {#servers-and-pools}

A server is one machine of a provider: `hetzner`, `digitalocean`, `contabo` or `aws`. A pool is a
group of servers that the autoscaler rents and releases. A pool needs `maxPerHour`, and the
autoscaler never takes the spend past it:

```toml
[targets.production]
pools = ["burst"]

[pools.burst]
provider = "hetzner"
locations = ["fsn1", "nbg1"]
image = "ubuntu-24.04"
max = 4
currency = "EUR"
maxPerHour = 0.05
hostSuffix = ".tail1234.ts.net"
[pools.burst.types.cx22]
vcpu = 2
perHour = 0.0071
```

The nodes of a compose target are its `hosts`, the servers of its `pools` and the running rented
members of its pools. A pool on a monthly provider, such as `contabo`, cannot scale.

> [!NOTE]
> The `contabo` driver logs in with the password grant. Give it a user without 2FA, such as a
> Technician sub-user of the account. With MFA on, Contabo answers 401 `invalid_grant`.

### The Release Env {#the-release-env}

A release gets the env keys of its app, as [Environment](environment.md#env-slices) defines them.
The plain values come from `[environments.<env>]` of `env.toml`. A value in the store of
`[secrets] backend` wins. The `podcasts` API gets `DATABASE_URL`, `REDIS_URL` and
`PODCAST_INDEX_KEY`, so send the production values to the store before the first deploy:

```bash
lw env push --env production
```

Before the first write, each node must hold every required key of the app, in the release env or
in its `hostEnv` file. The keys of `requiredKeys` count too. A node that lacks one stops the
rollout with `deploy.rollout.keys`, and the message names the keys, never a value. The check
leaves out the [operator keys](#operator-keys) and the keys of scope `tool`, because no container
reads them. A key of scope `both` stays in the check.

A key with an [`environments` list](environment.md#values-per-environment) belongs only to the
environments that the list names. The environment of a target is its `env` field, default
`production`. In another environment, the release env leaves the key out: the deploy neither
requires the key nor carries its value, also when the store holds one. The key check of each node
leaves it out too. A key with no list belongs to every environment, and a family member follows
the list of its family. The keys of the target's `requiredKeys` and `extraEnv` do not follow the
list, because the target names them itself.

## Giving Credentials {#giving-credentials}

The config section `deploy` holds the credentials of the drivers. `lw deploy`, `lw monitoring` and
`lw ops` evaluate the project config with the values of the env file of `--env`, under the
environment of the shell:

| Command | Env file | A key that both set |
|---|---|---|
| `lw deploy ...` | `dev.envFiles.local` (default `.env.local`) | The shell value wins. |
| `lw --env <name> deploy ...` | `dev.envFiles.named` (default `.env.local-<name>`) | The shell value wins. |
| `lw deploy run <environment>` | `.env.ci`, or the file of `--env-file`, then `LW_CI_SECRETS` | The shell value wins. See [Operator Keys](#operator-keys). |
| `lw deploy state status\|restore <name>` | `.env.ci`, or the file of `--env-file`, then `LW_CI_SECRETS` | The shell value wins. See [Terraform State](#terraform-state). |

A missing env file gives no values, and the boot then names the first required key that has none.
No value reaches the output: a boot error names the key and the env file. Every other command, for
example `lw verify`, `lw test` and `lw ci`, evaluates the config with the shell environment only,
so a gate never reads a production key.

`--env production` also makes production the environment of the driver picks. In an environment
of `kernel.deployedEnvs`, the boot refuses a local driver such as `deploy.server.fake` or
`ops.alerts.log`. Pick a real driver for that environment, or add the driver to
`kernel.allowLocalDrivers`. The config reads each key from `process.env`:

```ts
modules: {
  // ...
  deploy: {
    target: {
      drivers: {
        'compose-ssh': { privateKey: process.env['DEPLOY_SSH_KEY'] ?? '' },
      },
    },
    server: {
      drivers: {
        hetzner: { token: process.env['HETZNER_API_TOKEN'] ?? '' },
      },
    },
  },
},
```

| Key | Default | What it does |
|---|---|---|
| `root` | `.` | The project root. The targets file and the tenant folders sit under it. |
| `file` | `deploy/targets.toml` | The targets file, relative to `root`. The release log (`releases/`) and `cloudflare-ips.json` sit in its folder, so `infra/deploy/targets.toml` gives `infra/deploy/releases/`. |
| `target.default` | `fake` | The default target driver. |
| `target.drivers.<driver>` | `{}` | The credentials of a target driver. |
| `server.default` | `fake` | The default server provider. |
| `server.drivers.<provider>` | `{}` | The credentials of a server provider. |

The boot builds each listed driver. A missing or bad key fails the boot with a `BootError` that
names the key, for example `deploy.target.drivers.compose-ssh.privateKey`.

> [!WARNING]
> `compose-ssh` refuses an unknown host key by default. Give the fingerprint of each node in
> `hostKeys` (`SHA256:...` by node name or host). `acceptUnknownHostKeys: true` turns the check
> off, so use it only on a private network.

`compose-ssh` tries a refused connection again, as from a host that rate-limits SSH:
`connectAttempts` (default 6) times, `connectRetryMs` (default 10000) apart.

## Building the Image {#building-the-image}

A target runs `repo@digest`, never a tag alone. The `images` step of `lw deploy run` builds
`<app path>/Dockerfile` of each app, so the `podcasts` API needs `apps/api/Dockerfile`.
`lw ci workflows` writes it from the image stub of the runtime, and `lw new` writes it for
`apps/api`. [Deploying an Environment](#deploying-an-environment) builds and deploys in one
command. For the single-target commands of this section, build the image, push it, and keep its
digest:

```bash
docker buildx build --file apps/api/Dockerfile --tag ghcr.io/acme/podcasts/api:v42 --push .
docker buildx imagetools inspect ghcr.io/acme/podcasts/api:v42
```

The second command prints the digest: `sha256:` and 64 hex characters.

### Web Apps in the Image {#web-apps-in-the-image}

A web app with SSR on has no image of its own. The node app of its `servedBy` renders its pages
and serves its files, so that image carries both bundles of the web app. Add `lw build` to the
Dockerfile of the node app, after the copy of the source:

```text
# apps/api/Dockerfile
RUN npm ci
COPY --exclude=vendor . .
RUN npm rebuild --ignore-scripts --script-shell=/bin/true
RUN npx lw build client
```

Build the bundle in the image. The server bundle imports the framework packages by a path relative
to `dist/client/server/`, so a bundle from another machine names files that the image does not
hold. A boot without the bundle stops with `client.ssr.bundle_missing`. The node app renders the
documents of a web app with SSR on, and of a web app on the generated entries also with
`ssr: false`. The `images` step adds the folder of each such web app to the build inputs of the
node app, and also the folder of each web app that a `lw build` line of the Dockerfile builds. It
refuses a Dockerfile with no `lw build` line that names the web app, or names no app, with
`deploy.images.ssr_bundle`. The step reads the web app folder at the deployed commit. Set
`ssr: false` on a web app with its own module script in `index.html` that the node app must not
render. A web app on the generated entries always needs the `lw build` line.

A node app that renders the documents of none of its web apps serves the build of its first web
app, such as a console with `ssr: false` and its own module script in `index.html`. It mounts `dist/<app>/client`, else `<app path>/dist`, at `/`. A
file under `assets/` gets `cache-control: public, max-age=31536000, immutable`. A navigation that
no route answers gets `index.html` with `cache-control: no-store`, and a path under `/api` keeps
its 404. When the node app binds `WEB_DOCUMENT_HEADERS` of `@launchwrighthq/http`, the document
also carries the headers of that function, for example
`app.instance(WEB_DOCUMENT_HEADERS, (html) => ({ 'content-security-policy': documentCsp(html) }))`.
`documentCsp` names the sha256 hash of each inline script of the document, and always holds
`object-src 'none'`, `base-uri 'self'` and `form-action 'self'`. A file answer gets none
of these headers. The image must hold that build. The `images` step adds the folder of the web app to the
build inputs of the node app. It refuses a Dockerfile with no `lw build` line for the app and no
`COPY` of `<app path>/dist` or `dist/<app>`, with `deploy.images.web_build`:

```text
# apps/api/Dockerfile
RUN npx lw build console
```

Both checks read the Dockerfile of the app's `build` entry of the `images` step, else
`<app path>/Dockerfile`. An extra image of the step that names a web app in `serves` holds and
serves its build, for example a console in its own nginx image. While a release target lists that
image, the node app needs no build of that web app.

### What Rebuilds an Image {#what-rebuilds-an-image}

The `images` step gives an image a new tag when one of its build inputs changes. The inputs of the
`podcasts` API are the app folder, the root manifests and lockfiles, the workspace packages that the
app depends on, `vendor/` and each path that its Dockerfile names in `COPY` or `ADD`. So this line is
enough to rebuild the image when the brand file changes:

```text
# apps/api/Dockerfile
COPY brand/podcasts/brand.json brand/podcasts/
```

A `COPY . .` of the repository root does not take every file as input, because then each commit
rebuilds the image. It adds the files that the app reads at boot: `launchwright.config.ts`,
`env.toml`, `tsconfig.base.json` and `contracts/`. Name another file in a `COPY` line of its own, or
in `inputs` of the step:

```toml
[[environments.production.steps]]
kind = "images"
repository = "ghcr.io/acme"
inputs = { api = ["feeds/**"] }
```

When a `COPY` line names a symbolic link, the link and the file or folder behind it are both inputs.
A path with a build variable other than `LW_APP_PATH`, a URL and a path that matches no file of the
commit are no inputs. The step log names each such line.

The Dockerfile installs the dependencies before it copies the source, so a rebuild after a code
change uploads small layers ([The Image Layers](../operations/ci.md#the-image-layers)). The step log
names each install in the wrong place and builds anyway, so a slow Dockerfile never blocks an urgent
deploy. `lw check` fails on it ([The Image Rules](lw-cli.md#image-rules)).

Each build also pushes the tag `ghcr.io/acme/podcasts-api:buildcache` and reads the layers of the
last push from it. So a new laptop or a CI runner does not upload the dependencies again. No release
and no node reads that tag, and `lw ci prune` keeps it.

### One Image per App {#one-image-per-app}

A target with `apps` deploys one image per app under one release id. Its driver needs the
capability `apps`, which `compose-ssh` and `digitalocean` declare. The `podcasts` target runs the
API and the Python worker app `ai`:

```toml
[targets.production]
driver = "compose-ssh"
apps = ["api", "ai"]

[targets.production.services.api]
port = 3000
health = "/health"
```

Each process of each app is one service, named `<app>` for the process named after the app, else
`<app>-<process>`. The service gets `LW_APP` and `LW_PROCESS`. A node writes the env slice of each
process to `releases/<id>/.env.<app>.<process>`, so each process reads only the keys of its app.
A process with its own `apps.<app>.processes.<p>.modules` list gets the module keys of that list
only. A key whose `apps` list names the app or the process still reaches it. Each service of a `node` app also gets `LW_HTTP_FORWARD_TARGETS`, the addresses of the processes
with a port, for the [forward routes](../basics/routing.md#forward-routes). The project config
reads it with `forwardTargets(process.env)` of `@launchwrighthq/http`.

Give one `--app-image` per app. Every tag names the same release id:

```bash
lw deploy apps production
lw deploy apply production --app-image api=ghcr.io/acme/podcasts/api:1842-a1b2c3d@sha256:<64 hex> --app-image ai=ghcr.io/acme/podcasts/ai:1842-a1b2c3d@sha256:<64 hex>
```

`processes` deploys a subset of the processes of an app. The `production` target of `podcasts` runs
no `ai-broker`:

```toml
[targets.production]
apps = ["api", "ai"]
processes = { ai = ["worker"] }
```

A left-out process gets no service and no env file, its address is not in
`LW_HTTP_FORWARD_TARGETS`, and a key that reaches only that process is not required. An app that
`apps` does not list, or a process that the app does not have, fails with `deploy.target.config`
at `processes.<app>`. To run other processes on another host, write a second target with its own
`hosts`.

`lw deploy apps` prints `<app> <folder>` for each image that the target runs, and the process
subset of an app on standard error, so a build script still reads two fields. One app whose pull
gives another digest stops the rollout before any node changes, and a rollback deploys every app
image of the record. A target driver declares the capability `apps` when it runs one image per
app. A target with `apps` on a driver without that capability fails with `deploy.target.config`.

### Process Copies {#process-copies}

A process with a `count` over 1 in the apps contract runs that many copies on a node, the way
`lw dev` gives a run that many copies. The target renders the process as services `<service>-1` to
`<service>-n`, each with `LW_REPLICA` in its environment, `1` to `n`. A worker reads `LW_REPLICA` to
pick its share of the work. A count of 1 renders one service with no `LW_REPLICA`.

```toml
[targets.production.scale]
"ai.worker" = 4
```

`scale."<app>.<process>"` overrides the count for one target, `0` to `16`. A count of `0` deploys no
copy of that process, and a lower count than the node ran before leaves copies that the next apply
stops. A `services.<name>` entry names the base service and applies to every copy. A process with a
port cannot have a count over 1 on a compose node: scale it across nodes instead.

### Preparing a Node {#preparing-a-node}

A fresh manual node has no Docker. `lw deploy node prepare [target] [--node <name>]` installs a
pinned Docker Engine and compose plugin from Docker's apt repository, makes the target folder, and
checks `docker compose version`. Without `--node`, it prepares every fixed host of the target. The
install runs with `sudo -n`, so the deploy user needs that sudo right. A second run reports
`unchanged`.

A node that keeps its own Docker takes `install = false` on the `prepare` step of a pipeline. The
step then only logs the node in to the registry. When root owns the target folder and the SSH user
is not in the `docker` group, set `sudo = true` on the target. Every command of the target then
runs as root with `sudo -n bash -c`, so the SSH user needs sudo without a password.

## Planning and Applying a Release {#planning-and-applying}

`lw deploy plan` shows what a rollout does, and changes nothing. `lw deploy apply` runs the
rollout. The release id is the tag of the image, here `v42`. `--id` overrides it:

```bash
lw deploy plan production --image ghcr.io/acme/podcasts/api:v42 --digest sha256:<64 hex>
lw deploy apply production --image ghcr.io/acme/podcasts/api:v42 --digest sha256:<64 hex>
```

A CI run tags each image with the release id of its stamp, for example `api:1842-a1b2c3d`, so the
deploy log names the same id as the app. See [Versioning and Releases](../operations/versioning.md).

Each apply and rollback appends one line to `releases/<target>.jsonl` in the folder of `deploy.file`
(`deploy/releases/` by default): the id, the image,
the digest, the version, the commit, the time, the status and, for a compose target, the env digest,
never an env value. The version and
the commit come from the stamp of the run. A local run with release `dev` records them only when
its checkout is the commit of the release id, else null. A stamp of another release stops the apply
with `deploy.release.stamp`. `--json` prints the result as JSON.

> [!NOTE]
> A compose target (`compose-ssh`, `digitalocean`) plans a change when the release env changed, even
> when the image digest is the same. So a rotated secret or a new value reaches the containers. The
> plan and the release record show the env digest, short form, and never a value. A rollback writes
> the env from the current secret store for the earlier image; it does not restore the earlier env
> values.

### Trying the Rollout on the Fake Target {#fake-target}

The `fake` driver keeps its nodes in memory and runs the real rollout steps, so a first try needs
no server. Give the target the driver `fake` and a list of nodes:

```toml
[targets.production]
driver = "fake"
env = "production"
app = "api"
nodes = ["web-1", "web-2"]
```

The plan names each node and the digest change:

```text
target production (fake): release v42 ghcr.io/acme/podcasts/api:v42 4f1c2a9b7e3d
  update web-1                    - -> 4f1c2a9b7e3d
  update web-2                    - -> 4f1c2a9b7e3d
  note: 2 of 2 nodes to update
  tenants on: none
```

With no store that holds the production values, the key check stops the apply before any write.
The command exits 1 and prints:

```text
  FAIL web-1                    keys: web-1 lacks DATABASE_URL, PODCAST_INDEX_KEY in the release env and its host env; no node changed
STOPPED release v42 on production (deploy.rollout.keys)
  web-1 lacks DATABASE_URL, PODCAST_INDEX_KEY in the release env and its host env; no node changed
  failed    web-1: lacks DATABASE_URL, PODCAST_INDEX_KEY
  skipped   web-2
```

When the store holds the two keys, the apply runs every step on each node and exits 0:

```text
  ok   web-1                    keys
  ok   web-2                    keys
  ok   web-1                    pull
  ok   web-2                    pull
  ok   web-1                    digest: sha256:4f1c2a9b7e3d5c8a1f6b0e9d2c7a4b8e5f3a1d6c9b2e7f4a8d1c5b9e3f7a2d6c
  ok   web-2                    digest: sha256:4f1c2a9b7e3d5c8a1f6b0e9d2c7a4b8e5f3a1d6c9b2e7f4a8d1c5b9e3f7a2d6c
  ok   web-1                    switch
  ok   web-1                    health
  ok   web-1                    verify: sha256:4f1c2a9b7e3d5c8a1f6b0e9d2c7a4b8e5f3a1d6c9b2e7f4a8d1c5b9e3f7a2d6c
  ok   web-2                    switch
  ok   web-2                    health
  ok   web-2                    verify: sha256:4f1c2a9b7e3d5c8a1f6b0e9d2c7a4b8e5f3a1d6c9b2e7f4a8d1c5b9e3f7a2d6c
applied release v42 on production
  updated   web-1
  updated   web-2
```

Each `lw` run builds a new fake target, so `lw deploy status` on the fake target finds empty
nodes. Use the fake target for plan and apply, and the [Testing](#testing) section for more.

### How a Rollout Runs {#how-a-rollout-runs}

The lines above follow the four steps of a rolling target:

1. The key check (`keys`). Each node must hold each required key. A node that lacks one stops the
   rollout before any write, with `deploy.rollout.keys`.
2. The pull (`pull`). Every node writes the release (`compose.yaml`, `.env` with mode 0600 and
   `release.json`) and pulls the image. Nothing stops yet.
3. The digest check (`digest`). Every pulled digest must equal the build digest. One mismatch
   stops the rollout before the first node changes, with `deploy.rollout.digest`.
4. One node at a time: the switch (`switch`, which runs `docker compose up -d`), the health gate
   (`health`) and the running digest check (`verify`). The first node that fails goes back to its
   earlier release, and the rollout stops with `deploy.rollout.unhealthy`.

The nodes after a failed node keep the release that they ran. While a rollout runs, the
autoscaler releases no member of the pools of the target.

A release with a migration adds one step (`migrate`) between the digest check and the first
switch. One node runs the migration once, and a failed migration stops the rollout before any node
changes. See [Migrations on the Target](#migrations-on-the-target).

## Checking and Rolling Back {#checking-and-rolling-back}

`lw deploy status` reads the containers of each node. It exits 0 when every node is healthy and
runs the last applied digest:

```bash
lw deploy status production
```

When the containers and the release log disagree, the containers win, and the command exits 1.

On the `compose-ssh`, `digitalocean` and `fake` targets, the command also reads `GET /version` of
each node, beside its health path, and prints the release that the node reports. A node that
reports another release than the last applied record gets the verdict `drift`, and the command
exits 1. `--json` adds `reports` and `verdict` to each node.

`lw deploy rollback` goes back to the applied release before the last one, or to the release
that `--to` names:

```bash
lw deploy rollback production
lw deploy rollback production --to v41
```

A rollback runs the same rollout steps and appends a line with `"rollback":true` to the log. After
a stopped v42, an applied v42, an applied v43 and a rollback, the log of the fake target reads. A
local run has release `dev`, so the version and the commit are null:

```text
{"id":"v42","image":"ghcr.io/acme/podcasts/api:v42","digest":"sha256:4f1c2a9b7e3d5c8a1f6b0e9d2c7a4b8e5f3a1d6c9b2e7f4a8d1c5b9e3f7a2d6c","version":null,"commit":null,"at":"2026-11-14T06:59:30.118Z","status":"stopped","rollback":false}
{"id":"v42","image":"ghcr.io/acme/podcasts/api:v42","digest":"sha256:4f1c2a9b7e3d5c8a1f6b0e9d2c7a4b8e5f3a1d6c9b2e7f4a8d1c5b9e3f7a2d6c","version":null,"commit":null,"at":"2026-11-14T06:59:46.018Z","status":"applied","rollback":false}
{"id":"v43","image":"ghcr.io/acme/podcasts/api:v43","digest":"sha256:9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b","version":null,"commit":null,"at":"2026-11-14T06:59:46.400Z","status":"applied","rollback":false}
{"id":"v42","image":"ghcr.io/acme/podcasts/api:v42","digest":"sha256:4f1c2a9b7e3d5c8a1f6b0e9d2c7a4b8e5f3a1d6c9b2e7f4a8d1c5b9e3f7a2d6c","version":null,"commit":null,"at":"2026-11-14T06:59:47.061Z","status":"applied","rollback":true}
```

## Deploying an Environment {#deploying-an-environment}

`lw deploy run <environment>` runs the steps of one environment in order. It builds the missing
images, applies the migrations, releases each target and checks the result. The same command runs
on a laptop and in a CI job, so both deploy the same way.

### The Environments File {#the-environments-file}

`deploy/environments.toml` names the steps and the targets of each environment. `lw new` and
`lw add deploy` write a first file with a `production` environment and no branch. The `podcasts`
production environment has no branch yet, so only a laptop deploys it:

```toml
[environments.production]
targets = ["production"]

[[environments.production.steps]]
kind = "network"

[[environments.production.steps]]
kind = "images"
repository = "ghcr.io/acme"

[[environments.production.steps]]
kind = "migrate"

[[environments.production.steps]]
kind = "release"

[[environments.production.steps]]
kind = "verify"
```

`targets` names the targets of `deploy/targets.toml` in release order. Each step has a `kind`, and
a `name` that defaults to the kind. Two steps of one kind need two names.

| Kind | What it does |
|---|---|
| `network` | Joins the tailnet with `TAILSCALE_AUTHKEY`, because the servers of `podcasts` are tailnet hosts. A laptop that is on the tailnet reports `unchanged`. |
| `infra` | Plans and applies each Terraform root of `roots`, with remote state only. Its `state` table names the store of the state and its copies. See [Terraform State](#terraform-state). |
| `images` | Builds and pushes the image of each app whose build inputs changed, and reuses the others. |
| `migrate` | Runs `lw db pending`, then `lw db migrate`, on the machine of the run. It refuses a database that holds a migration that the commit lacks. |
| `prepare` | Installs Docker on each node of a target that has the `prepare` capability, and logs the node in to the registry. On an `ssh-nodes` target, it checks SSH and `sudo` only. |
| `release` | Plans and applies the release of each target, with the image digests of the `images` step. `services` limits it to some services of each target. `migrate` runs a migration on a node before the first switch. |
| `verify` | Checks that every node runs the release digest, and that each `health` URL answers 200. Then it moves the environment tag of each image. |
| `command` | Runs a shell line of the project. |
| `host-script` | Copies project scripts to each node of a target over SSH and runs them in order. |
| `compute` | Runs a local command over earlier outputs. Its result gives node files and computed release keys. |
| `host-env` | Writes chosen keys of the release env to one file on each node, mode 0600. |

A step entry takes `targets = [...]` to run over some targets of the environment only. A step
without it runs over every target.
The `images` step tags the `podcasts` API image `ghcr.io/acme/podcasts-api:in-<12 hex>`. The hex is
a hash of the build inputs of the app at the deploy commit
([What Rebuilds an Image](#what-rebuilds-an-image)). A node app that renders a
web app also takes the folder of that web app ([Web Apps in the Image](#web-apps-in-the-image)). A tag that the registry
holds is reused with no build. So a commit that changes only another app rebuilds only that app.
An image whose Dockerfile declares a stamp build arg (`LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` or
`LW_BUILT_AT`) builds again whenever another image of the deploy builds. So every stamped image
carries the release of the deploy commit, and the new-version notice of a client or a console
clears after the reload.
The README of the `deploy` module lists every setting of each kind.

### Migrations on the Target {#migrations-on-the-target}

The `migrate` step connects to the database from the machine of the run. Suppose the `podcasts`
database admits only the app servers. Then that connection fails. Remove the `migrate` step, and
give the `release` step a `migrate` table instead:

```toml
[[environments.production.steps]]
kind = "release"

[environments.production.steps.migrate]
service = "api"
command = ["npx", "--no-install", "lw", "db", "migrate"]
```

`service` names an app service of each target of the step, and `command` is the argument list.
`node` names the node that runs the migration. Without it, the first node that the plan updates
runs it. `timeoutMs` limits the run, and the default is 1800000 (30 minutes).

The rollout of each target runs the command once. It runs after every node pulled the release and
passed the digest check, and before the first node switches. The node starts a Compose one-off
container of the service from `compose.once.yaml`, which it writes beside the Compose file of the
new release:

```bash
docker compose -p 'podcasts' -f '<dir>/releases/c-1a2b3c4d5e6f/compose.once.yaml' run --rm --no-deps -T --name 'lw-migrate-c-1a2b3c4d5e6f' 'api' 'npx' '--no-install' 'lw' 'db' 'migrate'
```

So the container has the new image, the env files and the `environment` keys of `api`, its
volumes, and its networks. The once file drops the fixed addresses, the container name and the
ports of `api`, so a service with `ipv4Address` can run a migration while it serves. `--no-deps`
leaves the running services alone. A plan that updates no node runs no
migration, and a rollback runs none.

The plan of the run shows the migration of each target, after the node count of the target:

```text
  production: 2 of 2 nodes to update to c-1a2b3c4d5e6f
  migrate on web-1: api npx --no-install lw db migrate
release      planned      0.4s release production
```

While the images still build, the line reads `migrate on the first node to update: ...`. A target
with no node to update prints `migrate on production: nothing to update, no migration`.

The apply logs each output line of the container through the masker of the run, so a key value
shows as `***`. The run record of the step gets `migrate: [{ target, node, service, exit, ms }]`.

A nonzero exit stops the rollout with `deploy.release.migrate`, and the reason holds the last 20
output lines. A run past `timeoutMs` removes the container with `docker rm -f` and stops with
`deploy.release.migrate-timeout`. In both cases no node switches, and the old release keeps
serving. The step then fails with `deploy.step.release.stopped`.

> [!WARNING]
> The command must be safe to run twice. A run that stops after the migration and before the first
> switch runs it again next time. `lw db migrate` is safe to run twice.

The target needs a driver with the capability `once`, a one-off run on a node: `compose-ssh` or
`digitalocean`. Another driver, an unknown service or an unknown node fails the plan with
`deploy.step.config`. An
environment with both a `migrate` step and a `migrate` table fails with
`deploy.environments.migrate`.

The plan does not run `lw db pending` on the target, so nothing refuses a database that holds a
migration that the commit lacks. To keep that guard, run it first in the command:

```toml
command = ["sh", "-c", "npx --no-install lw db pending; test $? -ne 3 && npx --no-install lw db migrate"]
```

### Script Nodes and Computed Files {#script-nodes}

The mail of `podcasts` leaves through two gateway servers. Terraform makes them, and the `infra`
step gives their addresses as the output `infra.production.mail_gateways`. An `ssh-nodes` target
takes its nodes from that output:

```toml
[targets.gateways]
driver = "ssh-nodes"
nodesFrom = { output = "infra.production.mail_gateways", name = "name", host = "ipv4s.0" }
user = "admin"
```

`name` and `host` are paths into each entry of the output list. The `release`, `verify` and
`migrate` steps print `gateways: no compose stack` and send nothing to these nodes. In a plan run,
an output that an earlier step gives only in its apply cannot give nodes yet. A step on that
target then plans as `waits for <step>.<name>` (`deploy.target.nodes_from_waits`), and an apply
run fails on it.

A `host-script` step with `targets = ["gateways"]` runs on the gateways only. Its `env` takes the
values of each node and the outputs of earlier steps:

```toml
[[environments.production.steps]]
kind = "host-script"
name = "gateways-install"
targets = ["gateways"]
outputs = ["public_key"]
scripts = [{ path = "deploy/host/gateway.sh", sudo = true }]
env = { GATEWAY_INDEX = "{node.index}", GATEWAY_IPS = "{node.ipv4s:words}", HOST0_IPV4 = "{steps.infra.production.host0_ipv4s.0}" }
```

`{node.index}` is 1 on the first gateway and 2 on the second. A script gives a public value to the
next steps with a line `lw-output public_key=<value>`. The step lists the names it reads in
`outputs`. A script entry with `creates` skips when its path exists on the node, and a script that
skips prints no `lw-output` line. So put a script that prints outputs in an entry without
`creates`.

`secretOutputs` marks an output as secret. The run then shows `***` for its value in every later
log line, summary, error and the run record. A host-script `env` or `args` value that reads a
secret output fails the plan with `deploy.step.secret_output`, because a filled value travels on
the command line of the node. Send a secret to a node with the `host-env` step.

A `compute` step then runs a local command over these outputs. Its stdout names files for the
nodes and keys for the release env. A file `path` and `content` take the values of each node, so
`/etc/wg/{node.name}.conf` lands as `/etc/wg/gw1.conf` on `gw1`:

```toml
[[environments.production.steps]]
kind = "compute"
name = "mail-routes"
run = "npx tsx tools/deploy/mail-gateways.mts"
reads = ["infra.production.mail_gateways", "gateways-install.public_key"]
```

The compute step is `unchanged` when every file matches its node. It does not compare its keys
with the last release. The release env digest holds them, so the `release` step makes a new
release for a new value. The run record of the step holds the file paths, the names of the keys and
the `outputs` field, never a key value.

`[secrets] computed = ["MAIL_IP_ROUTES"]` in `deploy/targets.toml` sends a computed key to the
release env. A run with no compute step for the key, such as a rollback run or `lw deploy plan`,
takes the key from the env of the release that runs on the node. With no release on the node, the
release plan fails with `deploy.env.computed`. A `host-env` step writes chosen keys to a file on
each node, mode 0600, through the stdin of the SSH channel. A `keys` list that names a key of
scope `tool` fails with `deploy.step.host-env.tool`, and `keys = "all"` leaves out the `operator`
and `tool` keys. The README of the `deploy` module gives
every setting of these steps, of `creates` for a script that runs once, and of `prune` for a
target.

### Terraform State {#terraform-state}

The gateways of `podcasts` come from the Terraform root `infra/terraform/production` of an `infra`
step. A `state` table on the step says where the state of each root lives. One primary store holds
the lock and takes every write. Each mirror keeps a copy of every state version, so you can restore
a lost or damaged primary:

```toml
[[environments.production.steps]]
kind = "infra"
roots = ["infra/terraform/production"]

[environments.production.steps.state]
driver = "aws"
bucket = "podcasts-tfstate"
region = "eu-west-1"

[[environments.production.steps.state.mirrors]]
name = "spaces-copy"
driver = "digitalocean"
bucket = "podcasts-tfstate-copy"
region = "fra1"
```

The state of the root gets the key `<project>/<environment>/<root folder>.tfstate`, here
`podcasts/production/production.tfstate`. The mirror reads `SPACES_ACCESS_KEY_ID` and
`SPACES_SECRET_ACCESS_KEY` from the keys of the run. Before `terraform init`,
the step writes the backend block of the driver into the root as `lw_state_override.tf.json`, so
the root needs no `backend` block of its own. `lw add deploy` adds that file name and `.lw/tfstate/`
to `.gitignore`. An `aws` target takes the same table as `[targets.<name>.state]`. A step or a
target without `state.driver` keeps the store of its old config.

The store keys and the seal key come from the keys of the run: `.env.ci`, or the file of
`--env-file`, then `LW_CI_SECRETS`, then the shell. `lw deploy plan`, `lw deploy apply`,
`lw deploy rollback` and `lw deploy status` of an `aws` target read them the same way, and take
`--env-file` too. Their
config still reads the env file of `--env`, which holds the target credentials.

| Driver | Store | Lock |
|---|---|---|
| `aws` | An S3 bucket. | A lock file in the bucket (Terraform 1.10 or later), or a DynamoDB table with `lock = "dynamodb"`. |
| `s3` | Any S3-compatible store with an `endpoint`, such as MinIO or Wasabi. | A lock file, or none with `lock = "none"`. |
| `digitalocean` | A Spaces bucket of a `region` such as `fra1`. | A lock file (Terraform 1.10 or later), or none with `lock = "none"`. |
| `hcp` | One HCP Terraform workspace per root, in the `organization`. | The workspace lock. |
| `local` | A file under `.lw/tfstate/` on the deploy machine. | A lock of this machine only. |

> [!WARNING]
> A store with no lock lets two runs write the state at once. Each plan prints
> `state <root>: no lock, two runs can write at once`. Run one deploy at a time on a store with
> `lock = "none"`, or turn the lock on. The `local` driver prints a warning too, because no other
> runner sees its file.

An `hcp` workspace must run in `local` execution mode, because the plan and the apply run on the
deploy machine. Set Settings, General, Execution Mode to Local in HCP Terraform. The run reads the
token from `TF_TOKEN_app_terraform_io`.

The run does not create a store. Create the S3 bucket once, with versioning on and public access
off:

```bash
aws s3api create-bucket --bucket podcasts-tfstate --region eu-west-1 --create-bucket-configuration LocationConstraint=eu-west-1
aws s3api put-bucket-versioning --bucket podcasts-tfstate --versioning-configuration Status=Enabled
aws s3api put-public-access-block --bucket podcasts-tfstate --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
```

A mirror on an object store seals each copy with the key of `TFSTATE_SEAL_KEY`: 32 bytes in
base64. Make one key and put it in `.env.ci` and in the secret store of the project:

```bash
openssl rand -base64 32
```

> [!WARNING]
> Keep one more copy of the seal key in an offline place. A mirror copy does not open without its
> key.

Each copy holds the id of the key that sealed it, so you can change the key and still open the old
copies. Put the new key in the keys of the run as `TFSTATE_SEAL_KEY_2027`, then add it to the
`state` table as the current key:

```toml
[environments.production.steps.state]
driver = "aws"
bucket = "podcasts-tfstate"
region = "eu-west-1"
sealKeys = { k2027 = "TFSTATE_SEAL_KEY_2027" }
sealCurrent = "k2027"
```

New copies then carry the id `k2027`, and `TFSTATE_SEAL_KEY` still opens the old ones. Keep the old
key until the mirrors hold no copy that it sealed: an object store mirror keeps the newest 50
copies of each root (`keep`).

A plan copies the state of each root to each mirror that lacks it, and an apply copies the new
state. A failed write to a mirror warns with `mirror <name> behind at serial <n>`, and the next plan
catches up. Set `required = true` on a mirror to fail the run instead. When the primary holds no
resources of a root and a mirror does, the plan stops with `deploy.state.empty-primary`. A changed
key or bucket is the usual cause. `--allow-empty-state` passes the check for a deliberate new
start.

`lw deploy state status` compares the primary with each mirror and changes nothing. Each mirror row
also shows when the store wrote its newest copy. `lw deploy state restore` pushes a mirror copy or a
file to the primary, after a confirmation:

```bash
lw deploy state status production
lw deploy state restore production --root production --from spaces-copy
```

```text
production primary: ok, serial 42, lineage 0c7e2a9b-3f41-4d2e-9a55-6b1f0e8d7c21
production spaces-copy: ok, serial 42, lineage 0c7e2a9b-3f41-4d2e-9a55-6b1f0e8d7c21, at 2026-12-15T09:12:44.000Z
```

The restore gives the state the next serial above the primary and every mirror, so each store
keeps it as its newest version. It sends the state to `terraform state push` on standard input,
and no temp file holds it. Without `--force`, it refuses a copy with another lineage, a lower
serial than the primary, or the serial of the primary with other content. `--force` asks on the
terminal. In CI, `--force --yes --confirm-lineage <lineage|none>` runs it without a terminal, and
stops when the primary holds another lineage than the confirmed one.

An empty `hcp` workspace gets its first state version through the HCP Terraform API, with the
lineage of the source. HCP Terraform never changes the lineage of a workspace, so a restore of
another lineage into an `hcp` workspace that holds a state needs a new empty workspace.

To move the state to another primary, add a mirror and run a plan. Then change the `state` table
to the new primary and run `lw deploy state restore` from the mirror for each root. A root with
`localState = true` moves with `restore --file <path>`. The README of the `deploy` module lists
every setting, the status of each row and each `deploy.state` error code.

### Operator Keys {#operator-keys}

The run reads the keys of its steps from `.env.ci` in the project root. This file holds the
operator keys: the keys that the deploy needs and that no container gets. `.gitignore` keeps it out
of git. Write the template, then fill `.env.ci` with the same keys:

```bash
lw env template --write
```

The command writes `.env.ci.example` from each key of scope `operator`, `both` or `tool`. `DEPLOY_SSH_KEY`,
`GHCR_USER`, `GHCR_TOKEN` and `TAILSCALE_AUTHKEY` are `operator` keys. The AWS keys are `both`,
because the secret store of the release reads them too. `TFSTATE_SEAL_KEY` is a `tool` key, so
`.env.example` lists it as well. A release env that holds an `operator`
key fails with `deploy.env.operator`, and one that holds a `tool` key fails with `deploy.env.tool`.
A required `operator` or `tool` key is not required in the release env
or on a node, so it never stops a rollout. [Environment](environment.md#key-scope) shows the
`scope` field. The `migrate` step requires `DATABASE_URL`, an `app` key, so add it to `.env.ci` too.

The run takes each key from three sources, and a later source wins:

1. `.env.ci`, or the file of `--env-file <path>`.
2. `LW_CI_SECRETS`, the JSON of the repository secrets that a CI job passes.
3. The environment of the shell. The run prints the name of each key that the shell replaced.

`ah env set` keeps a value on one line, so it folds a PEM key such as `DEPLOY_SSH_KEY` with `\n`
for each line break. The run unfolds a PEM key from each source back to its lines.

The run evaluates `launchwright.config.ts` with these keys, so the `compose-ssh` driver reads
`DEPLOY_SSH_KEY` from them. Each step and each child process gets them as its env. Every step line,
output line and record shows a value of the file as `***`.

### Planning the Run {#planning-the-run}

Without `--apply`, the run plans each step and changes nothing:

```bash
lw deploy run production
```

Before step 1, the run checks the commit and the keys. A tracked file that differs from `HEAD`
stops the run with `deploy.run.dirty`, which names the files. A missing key stops it with
`deploy.run.keys`, which names each key and no value. The command then exits 2.

The run prints two lines per step. The start line gives the name, `started` and the title of the
step, such as "Database migration". The end line gives the name, the state, the duration, the
title and a summary. The lines between them are the step's own output, indented by two spaces. A
line that starts with `  > ` is a milestone: one short line that says where the step is. The plan
of the first deploy of `podcasts` reads:

```text
network      started           Network
network      unchanged    0.6s Network: on the tailnet
images       started           Building images
images       planned      3.4s Building images: build api
migrate      started           Database migration
  > checking pending migrations
  0007_episode_chapters.sql
  > 1 pending: 0007_episode_chapters.sql
migrate      planned      2.9s Database migration: 1 pending: 0007_episode_chapters.sql
release      started           Releasing
  production: the release of c-1a2b3c4d5e6f waits for the build of api
release      planned      0.2s Releasing: release production
verify       started           Verifying the release
verify       planned      1.8s Verifying the release: check 1 targets and 0 health URLs
```

Each built-in step kind has a title and reports milestones at its checkpoints. The README of the
`deploy` module lists them. [Adding Your Own Deploy Step](#add-your-own-deploy-step) gives a step
of the project its own words.

The last line of the output is the JSON record of the run. The release id is `c-` and the first 12
hex of the commit, one id for every target of the run.

An `infra` step that plans a change can make the nodes of a later step, such as the droplet of a
fresh environment. In a plan, a later step whose plan then fails reads `planned`, and its summary
starts `waits for step <infra step>:` and keeps the error. With `--apply`, the failure stops the run.

### Applying From a Laptop {#applying-from-a-laptop}

`--apply` runs the apply of each step whose plan is `planned`:

```bash
lw deploy run production --apply
```

An apply run plans each step too, so a step also prints the milestones of its plan. Without the
raw output lines of the steps, the apply prints:

```text
network      started           Network
network      unchanged    0.5s Network: on the tailnet
images       started           Building images
  > api: build started
  > api: pushed sha256:4be1c0d2
images       changed     84.2s Building images: build api
migrate      started           Database migration
  > checking pending migrations
  > 1 pending: 0007_episode_chapters.sql
  > applying 0007_episode_chapters.sql
  > applied 0007_episode_chapters.sql in 0.4s
migrate      changed      3.1s Database migration: 1 applied
release      started           Releasing
  > production/web-1: pull ok
  > production/web-2: pull ok
  > production/web-1: digest ok
  > production/web-2: digest ok
  > production/web-1: switch ok
  > production/web-1: health ok
  > production/web-1: verify ok
  > production/web-2: switch ok
  > production/web-2: health ok
  > production/web-2: verify ok
release      changed     41.7s Releasing: released production c-1a2b3c4d5e6f
verify       started           Verifying the release
  > production: healthy
  > tag ghcr.io/acme/podcasts-api:production -> sha256:4be1c0d2
verify       changed      2.2s Verifying the release: tag production on api
```

The `verify` step moves the tag `ghcr.io/acme/podcasts-api:production` to the released digest. A
second apply with no change prints `unchanged` for every step, and `images` says `reuse api`.

The first failed step stops the run. The later steps print `skipped`, standard error names the
step and its error, and the command exits 1. `--only images,release`, `--skip network` and
`--from migrate` select steps by name. `--commit <sha>` deploys another commit, and `--json` prints
only the record on standard output.

> [!NOTE]
> The machine that runs the deploy needs `git`, and `docker` with `buildx` for the `images` step.
> The registry login goes to a temporary `DOCKER_CONFIG` folder, so the run never reads or changes
> `~/.docker`.

### The Lock and the Run Log {#lock-and-log}

An apply run keeps its lock, its records and the logs of its steps in the run store of the
project. CI and every laptop of the project write to the same store. The default store is `git`:
refs on origin, with no setup and no key. `deploy.runStore.default` picks another store:

| Store | Where | Use |
|---|---|---|
| `git` | Refs under `refs/lw/deploy/<environment>/` on origin | The default. The run pushes with the token that pushes the code. |
| `s3` | Objects under `deploy-runs/<environment>/` in a bucket, through the [storage](../digging-deeper/file-storage.md) module | A project that keeps deploy data out of git. |
| `local` | A folder under the git common folder of the checkout | A project with no remote. Only this machine sees the runs. |
| `fake` | Memory | Tests. |

The lock of `production` allows one run of the environment at a time. A second run stops with
`deploy.run.locked`, which names the first run, its host and its start time. The lock goes away at
the end of the run, also after a failed step. A run that was killed leaves its lock.
`--break-lock` deletes a lock older than `deploy.lockTimeoutMs` (default 2 hours).

The run writes its record to the store while it runs, not only at the end. The record starts with
`result` `running` and every selected step `queued`. It changes when a step starts and ends, and
every 30 seconds it gets a new `heartbeatAt`. At the end, it gets `ok` or `failed` and
`finishedAt`, and the run appends it to the log of the environment. The lines of a step go to the
store too, masked as on the screen, every 10 seconds and at the step end. These are its start
line, its output, its milestones and its end line.

Each step entry of the record holds the `title` of the step. A step that reports milestones also
holds `progress`, its latest milestone with its time. The milestone reaches the record within 2
seconds (`deploy.runStore.progressMs`), and milestones closer together share one store write.

A step never waits for a write to the store. A failed write prints
`deploy: live record not written: <reason>` and the run goes on, so a store outage never stops a
deploy halfway. The store must answer at the start: a store that the run cannot reach at the lock
stops the run with `deploy.run.store` before step 1. So the `git` store needs push rights on
origin, and a token with read rights only stops the run there.

The store keeps the records and step logs of the newest 20 runs of each environment
(`deploy.runStore.keepRuns`). The log keeps every final record, and a rollback reads it.

To keep the runs in a bucket, set the store and give its keys:

```ts
deploy: {
  runStore: {
    default: 's3',
    drivers: {
      s3: {
        bucket: process.env['S3_BUCKET'],
        region: 'eu-central-1',
        accessKeyId: process.env['S3_ACCESS_KEY_ID'],
        secretAccessKey: process.env['S3_SECRET_ACCESS_KEY'],
      },
    },
  },
},
```

The project then needs `@launchwrighthq/storage`. The store reads the bucket and its keys from
this config section. A section without `bucket`, or with one access key and not the other, stops an
apply run before step 1 with `deploy.run.store`, which names the missing key. Without both access
keys, the storage driver uses the AWS credential chain. Put the keys in `.env.ci` and send them to
the repository secrets, as the keys of the steps. The bucket key needs put, get, list and delete on the `deploy-runs/` prefix.
After the move, `lw deploy runs` shows only the runs in the bucket. The old runs stay on origin.

### Watching a Run {#watching-a-run}

`lw deploy runs` prints the runs of the store, newest first, with a verdict for each. It works on
any machine with a checkout of the project, also while a run goes on elsewhere:

```bash
lw deploy runs
```

```text
r-20261215-1012-a1b2 production   running migrate: applying 0007_episode_chapters.sql ci           1a2b3c4 2026-12-15T10:12:03.000Z 2m14s
r-20261214-1630-9f0e production   ok      -            laptop-1     0f9e8d7 2026-12-14T16:30:41.000Z 3m02s
```

| Verdict | When |
|---|---|
| `running` | The run has not ended, and its last heartbeat is at most 120 seconds old. The step column names the step that runs, with its latest milestone. |
| `lost` | The run has not ended, and its last heartbeat is older than 120 seconds (`deploy.runStore.lostMs`). A killed run or a closed laptop gives this verdict. The step column names the step and its latest milestone. The line ends with `heartbeat <time>`. Its lock stays until `--break-lock`. |
| `ok` | The run ended and every step passed. |
| `failed` | The run ended on a failed step. The step column names it with its latest milestone, so you see how far it got. The line ends with its error. |

The step column reads `<step>: <milestone>`. A step that reported no milestone shows its name only.

One run, step by step, and the stored log of one step:

```bash
lw deploy runs production --run r-20261215-1012-a1b2
lw deploy runs production --run r-20261215-1012-a1b2 --milestones
lw deploy runs production --run r-20261215-1012-a1b2 --log migrate
```

`--run` prints the run line, then one line per step. An ended step shows its title and summary, a
running step its latest milestone, and a failed step `after "<milestone>": <error>`. A queued step
shows its name and state only:

```text
images       changed     84.2s Building images: build api
migrate      running           applying 0007_episode_chapters.sql
release      queued
verify       queued
```

`--milestones` adds every milestone of each step under its line. It reads them from the stored
step logs, so it adds no write to a run. With `--json`, each step entry gets
`milestones: [{ "text": ... }]`. `--milestones` needs `--run` and does not go with `--log`.

`--limit 20` reads more runs of each environment, and `--json` prints the records with a `verdict`
field. A stored step log keeps at most 1 MiB: past that, it keeps the first and the last 512 KiB,
with a line that counts the bytes it cut. The `lw-deploy-status` skill reads `lw deploy runs --json`
and shows a laptop deploy and a CI deploy the same way.

## Deploying From CI {#deploying-from-ci}

A `branch` gives the environment a CI job. The commit rule then also checks that the deploy commit
is on `origin/<branch>`. `--allow-unpushed` lifts that check for a laptop run. `podcasts` deploys
production on each push to `main`, on a Ubicloud runner:

```toml
[environments.production]
branch = "main"
runner = "ubicloud-standard-4"
targets = ["production"]
```

`runner` is `github` (the default, `ubuntu-24.04`) or a `ubicloud-*` label. Then write the
workflow:

```bash
lw ci workflows
```

`deploy.yml` gets a `gate` job, which runs `lw verify --all`, and one job per environment with a
branch. The job of `production` runs on a push to `main` or a manual dispatch that names
`production`:

```yaml
  production:
    needs: gate
    runs-on: ubicloud-standard-4
    timeout-minutes: 60
    concurrency:
      group: deploy-production
      cancel-in-progress: false
    env:
      LW_CI_SECRETS: ${{ toJSON(secrets) }}
    steps:
      # checkout, Node, npm ci and uv, as in gate.yml, then tailscale for the network step
      - name: lw deploy run
        run: npx lw deploy run production --apply --json > deploy-record.json
      # upload deploy-record.json as the artifact deploy-record-production, kept 14 days
```

A failed upload of the record does not fail the job (`continue-on-error`). The run store holds
the record too, with the id and the link of the CI run in its `ci` field.

In a GitHub Actions job (`GITHUB_ACTIONS=true`), the run folds each step. It prints
`::group::<step>: <title>` before the start line and `::endgroup::` after the output, then the end
line outside the group. The Actions log then shows one folded group per step, and every end line
stays in view.

A job installs tailscale when its environment has a `network` step, and terraform when it has an
`infra` step. The YAML holds no key list and no deploy step. A new step or a new key needs no change of the
workflow. `lw ci workflows --check` exits 1 when the jobs differ from the environments file. The
workflow has `contents: write`, so the run pushes the refs of the `git` run store.

### The Repository Secrets {#repository-secrets}

The job passes every repository secret to the run as JSON, one secret per key. GitHub masks each
value in the log. Send the keys of `.env.ci` to the repository secrets with the `github` driver of
the [secrets](../security/secrets.md) module:

```bash
lw env push --store github --env ci
```

With `--env ci`, the command sends every key of the file as one secret. That includes a plain key
and a key of the form `<KEY>_<ENVIRONMENT>`.

### When a Job Does Not Start {#job-does-not-start}

`lw ci doctor` names the reason that a deploy job cannot start. It reads names and states through
`gh`, never a value:

```bash
lw ci doctor
```

```text
ok       secrets   the repository secrets hold every key of production
ok       billing   no billing block in the last 5 runs of deploy.yml
ok       ubicloud  the Ubicloud GitHub App is installed on acme
```

The doctor checks the keys that each environment with a branch requires, a billing block in the
last 5 runs of `deploy.yml`, and the Ubicloud GitHub App for a `ubicloud-*` runner. A `problem`
line gives exit 1. GitHub starts no job of an account with a billing block, on any runner. The
`billing` problem line then names the failed run and the laptop command, `lw deploy run <environment>
--apply`. The laptop run takes the same lock as the CI job, so the two never deploy one environment
at the same time.

## A Second Environment {#a-second-environment}

`podcasts` adds `staging`, which deploys each push to the branch `staging`. Add a target for it to
`deploy/targets.toml`:

```toml
[targets.staging]
driver = "compose-ssh"
env = "staging"
app = "api"
hosts = ["staging-1"]
```

Then add the environment. `extends` copies the steps, the targets and the runner of production,
and the fields of `staging` replace the copied ones. `branch` is never copied:

```toml
[environments.staging]
branch = "staging"
extends = "production"
targets = ["staging"]
```

`extends` copies the whole `steps` list. An environment that needs other step settings lists its
own steps. Run `lw ci workflows` again: `deploy.yml` gets a `staging` job.

A key can differ per environment. For `staging`, the run reads `<KEY>_STAGING` before `<KEY>`, so
`.env.ci` holds both values:

```bash
DATABASE_URL=postgres://podcasts@db-1.tail1234.ts.net:5432/podcasts
DATABASE_URL_STAGING=postgres://podcasts@db-staging.tail1234.ts.net:5432/podcasts
```

No other environment sees `DATABASE_URL_STAGING`. The name is upper case, with each `-` of the
environment as `_`. `lw env check` accepts the key, because `DATABASE_URL` is declared and
`staging` is an environment of the file. The `verify` step of `staging` moves the tag `staging`.

```bash
lw deploy run staging --apply
```

## Rolling Back a Run {#rolling-back-a-run}

`--rollback` returns each target of the environment to the release of the last good run:

```bash
lw deploy run production --rollback
lw deploy run production --rollback --to r-20260101-1200-0000
```

The run reads the log of the environment. With no `--to`, it takes the newest `ok` apply run
before the newest record that released something. A run that released nothing, such as a CI push
that changed no image, changed no target, so it does not count. The run reads the log of the configured
run store, so it finds only the runs of that store. It runs only the `release` and `verify` steps, from the last target to
the first, and takes the lock. It never runs `migrate` or `infra`, because a down migration can
drop data. The record names the run that it returned to.

The `release` step returns each target with `DeployService.rollback`, which reads
`deploy/releases/<target>.jsonl`. So run a rollback on a machine that holds the release log of the
targets. A rollback run has no compute step, so each key of `[secrets] computed` comes from the
release env on the node.

## Adding Your Own Deploy Step {#add-your-own-deploy-step}

A project adds a step of its own in two ways. A `command` entry in `deploy/environments.toml` runs
a shell line, with no code. A step kind in code is a class that the project registers. Both give
their own start and end lines and report milestones. The `podcasts` deploy seeds its categories
after the migrations, and this section adds that step both ways.

### A Command Step With Its Own Words {#command-step-words}

Every step entry of any kind takes four optional text fields. The run reads them, and the step
never gets them as settings:

```toml
[[environments.production.steps]]
kind = "command"
name = "seed-categories"
title = "Seeding categories"
run = "npx lw db seed categories"
start = "Starting seeding.."
done = "Seeded categories successfully"
failed = "Seeding failed"
```

| Field | Line | Default |
|---|---|---|
| `title` | The plain name of the step, in the record and in the readers. | The title of the step kind, else the step name. A `command` step has no kind title. |
| `start` | The text of the start line. | The title. |
| `done` | The text of the end line of an apply that changed something. A step that ends `unchanged` or `planned` ignores it. | `<title>: <summary>` |
| `failed` | The text before the error in the end line of a failed step. | `<title> failed` |

Each field is one line of 1 to 120 characters. An empty field, a blank field, a line break or a
longer text stops the run before step 1 with `deploy.environments.invalid`. The message names the
step: `step seed-categories: title must be one line of 1 to 120 characters`. The run masks every
text, as it masks every log line.

The fields work on a built-in kind too:

```toml
[[environments.production.steps]]
kind = "migrate"
start = "Database migration preparing.."
done = "Database migration success"
```

### Milestones From a Command {#milestones-from-a-command}

A line `lw-progress <text>` in the output of a command becomes a milestone of the step. The run
prints it as `  > <text>`, and not as a raw line. The seed of `podcasts` writes one line per batch
through the `out` function of `lw db seed`:

```ts
// packages/db/seeds/categories.mts
import { CATEGORY_NAMES } from '../data/categories.mts';
import { categories } from '../schema.mts';

const BATCH = 40;

export default async ({ db, out }) => {
  for (let i = 0; i < CATEGORY_NAMES.length; i += BATCH) {
    await db.insert(categories).values(CATEGORY_NAMES.slice(i, i + BATCH).map((name) => ({ name })));
    out(`lw-progress Seeded ${Math.min(i + BATCH, CATEGORY_NAMES.length)} of ${CATEGORY_NAMES.length} categories`);
  }
};
```

A shell script prints the line with `echo "lw-progress Seeded 40 of 120 categories"`. A Node
script calls `deployProgress(text)` of `@launchwrighthq/deploy`, which writes
`lw-progress <text>` to standard output. Outside a deploy run, the line prints as it is. Every step
that writes child output through the run log reads `lw-progress` lines the same way, such as
`migrate` and `infra`. A `host-script` step gives the milestone `<target>/<node>: <text>`. It
reads the output of a node when the node is done, so these milestones come at the end of each
node, not while the script runs.

Without the raw output lines, the apply of `podcasts` now prints:

```text
images       started           Building images
  > api: build started
  > api: pushed sha256:4be1c0d2
images       changed     84.2s Building images: build api
migrate      started           Database migration preparing..
  > checking pending migrations
  > 2 pending: 0007_episode_chapters.sql, 0008_category_slugs.sql
  > applying 0007_episode_chapters.sql
  > applied 0007_episode_chapters.sql in 0.4s
  > applying 0008_category_slugs.sql
  > applied 0008_category_slugs.sql in 2.9s
migrate      changed      4.2s Database migration success
seed-categories started           Starting seeding..
  > Seeded 40 of 120 categories
  > Seeded 80 of 120 categories
  > Seeded 120 of 120 categories
seed-categories changed      9.8s Seeded categories successfully
```

A step name longer than 12 characters pushes its line to the right, as `seed-categories` does
here. While the seed runs, `lw deploy runs` prints `running seed-categories: Seeded 80 of 120
categories`.

### A Step Kind in Code {#step-kind-in-code}

A step kind is a class that implements `DeployStep`. Its optional `title` field gives the default
title, and `ctx.progress(text)` reports a milestone:

```ts
// apps/api/src/domain/deploy/seed-step.mts
import { type DeployStep, type RunContext, STEP_SPEC_VERSION, type StepPlan, type StepResult } from '@launchwrighthq/deploy';
import { BaseDriver } from '@launchwrighthq/kernel';

/** The calls of the category table that the step makes. */
export interface CategoryStore {
  missing(databaseUrl: string): Promise<string[][]>;
  insert(databaseUrl: string, batch: string[]): Promise<void>;
}

export class SeedStep extends BaseDriver implements DeployStep {
  readonly title = 'Seeding categories';

  constructor(private readonly store: CategoryStore) {
    super('seed', STEP_SPEC_VERSION, []);
  }

  requires(): string[] {
    return ['DATABASE_URL'];
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    const batches = await this.store.missing(ctx.env['DATABASE_URL'] ?? '');
    if (batches.length === 0) return { state: 'unchanged', summary: 'every category exists' };
    return { state: 'planned', summary: `${batches.length} batches to seed` };
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    const url = ctx.env['DATABASE_URL'] ?? '';
    const batches = await this.store.missing(url);
    for (const [i, batch] of batches.entries()) {
      await this.store.insert(url, batch);
      ctx.progress(`Seeded ${i + 1} of ${batches.length} batches`);
    }
    return { state: 'changed', summary: `seeded ${batches.length} batches` };
  }
}
```

The run prints `seed         started           Seeding categories`, then one milestone line per
batch, such as `  > Seeded 1 of 3 batches`. The end line reads
`seed         changed      2.1s Seeding categories: seeded 3 batches`.

`DeployStepManager.extend('seed', factory)` registers the kind in `register()` of a project
provider. The environment then names it with `kind = "seed"`, and the four text fields work on it
too. [Write a Deploy Step](../operations/deploy-steps.md) shows the provider, the rules of a step
and its contract suite.

## Tenants {#tenants}

A tenant is a folder `deploy/tenants/<slug>/<env>/`. It is on in an environment only when
`lw deploy tenant enable` writes its `active` file. So a commit or a copied folder cannot turn a
tenant on:

```bash
lw deploy tenant list --env production
lw deploy tenant enable north --env production
lw deploy tenant disable north --env production
```

`lw deploy plan` lists the tenants that are on, in its `tenants on:` line.

## Backups {#backups}

`lw deploy backup [target]` installs an encrypted backup unit on each node of a compose target: a
script, a systemd service and a timer. The `podcasts` database gets a nightly dump:

```toml
[targets.production.backup]
schedule = "*-*-* 03:30:00"
keep = 7
database.urlKey = "DATABASE_URL"
keyName = "BACKUP_ENCRYPTION_KEY"
```

Each dump goes through `gpg --symmetric --cipher-algo AES256` before it touches the disk. The
passphrase is the release env key `keyName`, 32 characters or more. With the four
`BACKUP_S3_*` keys in the release env, each new copy also goes to an S3 bucket. The deploy user
needs the sudo right for `systemctl link` and `systemctl enable`.

`lw deploy backup restore <copy> --into <database url>` decrypts a database copy and restores it.
See [Backup Restore](/operations/backup-restore).

## Testing {#testing}

The `fake` target needs no server and no credential, so a unit test can run a real rollout. This
test of the `podcasts` API writes a targets file in a temporary folder:

```ts
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEPLOY, deployProvider } from '@launchwrighthq/deploy';
import { type App, createApp } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';

const DIGEST = `sha256:${'a'.repeat(64)}`;

describe('deploy targets', () => {
  let app: App | undefined;

  afterEach(async () => {
    await app?.shutdown();
  });

  it('applies a release on every node of the target', async () => {
    const root = await tmpDir();
    await mkdir(join(root, 'deploy'));
    await writeFile(
      join(root, 'deploy', 'targets.toml'),
      'project = "podcasts"\ndefault = "production"\n[targets.production]\ndriver = "fake"\nnodes = ["web-1", "web-2"]\n',
    );
    app = createApp({ providers: [deployProvider], config: { deploy: { root } } });
    await app.boot();

    const { result } = await app.get(DEPLOY).apply('production', { image: 'ghcr.io/acme/podcasts/api:v42', digest: DIGEST });

    expect(result.status).toBe('applied');
  });
});
```

`lw deploy services [target] [--json]` lists the services of a compose target from the targets
file and the apps only. It opens no SSH connection, reads no secret, calls no server provider and
needs no image, so a gate step can check on any machine that the target holds the services of its
spec:

```bash
lw deploy services production
```

```text
api api.api port=3000 health=/health domain=podcasts.example.com
ai-worker ai.worker
rabbitmq extra image=rabbitmq:4.1-management-alpine env=2
node web-1 host=web-1.tail1234.ts.net port=22
```

Each field shows only when it is set. A pool prints `pool <name>: members not listed`. `--json`
gives `{ target, driver, nodes, pools, services, extras }`, with the variable names of each
`extraEnv` and never a value. A target of another driver exits 2 with `deploy.target.config`.

`@launchwrighthq/deploy/testing` gives more test parts: `targetContract` and `serverContract`
for a driver of your own, `FakeSshClient` and `FakeDockerHost` for a compose target,
`FakeTerraform` and `FixedLoadSignal`. The `fake` target runs the migration of a release input with
`migrate`: set `onceExit`, `onceOutput` or `onceTimesOut` on it, and read `onceRuns` and `calls`
after the apply. Every driver of the module passes its contract suite, and
the real providers replay recorded HTTP. Only the `live` test of the `contabo` server provider calls
the real API, with `pnpm lw-test --live contabo`. It reads the servers of the account and changes
nothing.

A run of an environment takes fakes too. `FakeRegistry` stands in for the registry of the `images`
and `verify` steps, and `fake` steps replace the steps that reach a host. A `fake` step takes
`progress = [...]`, the milestones that each apply reports. `memoryRunStore()` gives the
`fake` run store, which keeps the lock, the records and the step logs in memory, and lists each
live write in `writes` and `logWrites`. `runDeployStepContract`
and `runTargetContract` check a step kind or a target driver of your own. [Write a Deploy
Step](../operations/deploy-steps.md) shows both. A `state` table with `driver = "fake"` and a
`dir`, and a mirror with `driver = "fake"`, runs the Terraform state flow with no store.

The `images` step never decides a build from a path filter, so a folder that no image takes ships
a stale image. The guards test `apps/api/tests/guards/image-coverage.test.mts` of `podcasts` checks
that each folder under `apps/`, `packages/` and `modules/` is an input of an image or matches an
`ignore` glob of the step. A folder counts when a Dockerfile copies a file of it. A copied
manifest such as `package.json`, or a `tsconfig*.json`, does not count alone, because a glob copies it
from each package. `extra` adds the extra images of the step:

```ts
import { join } from 'node:path';
import { allApps, checkImageCoverage, ENVIRONMENTS_FILE, execGit, imagesStepConfig, loadEnvironments, pickEnvironment, readReleaseApps } from '@launchwrighthq/deploy';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../../../..');

describe('checkImageCoverage', () => {
  it('finds every app and package folder in an image input or an ignore glob', async () => {
    const environment = pickEnvironment(await loadEnvironments(join(ROOT, ENVIRONMENTS_FILE)), 'production');
    const images = imagesStepConfig.parse(environment.steps.find((s) => s.kind === 'images')?.settings);
    const apps = allApps(await readReleaseApps(ROOT, images.targetsFile, environment.targets));
    const findings = await checkImageCoverage({ git: execGit(ROOT), commit: 'HEAD', apps, inputs: images.inputs, build: images.build, extra: images.extra, ignore: images.ignore });
    expect(findings).toEqual([]);
  });
});
```

## Reference {#reference}

- [Module deploy](../reference/modules/deploy.md): the config keys and every `lw deploy` command.
- [Driver kind target](../reference/drivers/deploy-target.md): the deploy target contract.
- [Driver kind step](../reference/drivers/deploy-step.md): the deploy step contract.
- [Write a Deploy Step](../operations/deploy-steps.md): a step kind of your own and its contract suite.
- [Driver kind server](../reference/drivers/deploy-server.md): the server provider contract.
- [Driver kind tfstate](../reference/drivers/deploy-tfstate.md): the Terraform state store contract.
- [Module ci](../reference/modules/ci.md): the workflow stubs, `lw ci doctor` and `lw verify`.
