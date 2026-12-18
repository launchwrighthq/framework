import { createHash } from 'node:crypto';
import { LaunchwrightError, safeEqual, type Stamp, stampConfig, z } from '@launchwrighthq/kernel';
import { type ContainerStatus, type NodePrepareResult, type NodeStatus, type OnceRequest, type OnceResult, pinnedImage, type RegistryLogin, type Release, repositoryOf } from '../drivers/target/contract.mts';
import { backupPaths, backupSettings, renderBackupScript, renderBackupService, renderBackupTimer } from './backup.mts';
import { caddyNetworkNames, caddySettings, extraHostEntry, hasCaddy, hostsOf, pathsOn, renderCaddyfile, servesHost, siteKeys } from './caddyfile.mts';
import { appDigests, countsForDigest, envFileOf, extraEnvFile, serviceApps, serviceEnvFiles, serviceRelease } from './compose-apps.mts';
import { onceCommand, oneOffService, runOnceOn } from './compose-once.mts';
import { containersHealthy, phaseDigestGate, phaseServices, phaseUpCommand, serviceArgs } from './compose-phase.mts';
import { releaseEnvDigest } from './env-digest.mts';
import { ADDRESSES_COMMAND, composeMount, hostPaths, hostPortOf, isHostPath, mountsOf, parseAddresses, portsOf, publishAddresses, publishClashes, publishList } from './compose-host.mts';
import { dependsOnKeys, networkJoin, networksKeys, runtimeKeys, runtimeShape } from './compose-runtime.mts';
import type { HostScriptRequest } from '../drivers/step/host-script.mts';
import { runNodeScripts } from './node-scripts.mts';
import type { DigestGate, NodeOps } from './rollout.mts';
import { lastLines, rootSession, shq, type SshClient, type SshHost, type SshSession, writeRemote } from './ssh.mts';
import { extraEnvTable } from './targets.mts';

const NAME = /^[a-z0-9][a-z0-9_-]*$/;

/** The pinned Docker Engine version that `lw deploy node prepare` installs. A target overrides it with `[node] engineVersion`. */
export const DOCKER_ENGINE_VERSION = '27.3.1';
/** The pinned Docker compose plugin version that `lw deploy node prepare` installs. A target overrides it with `[node] composeVersion`. */
export const DOCKER_COMPOSE_VERSION = '2.29.7';

export const composeService = z
  .object({
    /** The port the container listens on. The host publishes it on 127.0.0.1 only. A worker has none. */
    port: z.number().int().min(1).max(65535).optional(),
    /**
     * The port of the node on 127.0.0.1 (and on each `publish` address). Unset: the container port.
     * `false`: the service publishes nothing, and Caddy reaches it over the Compose network.
     */
    hostPort: z.union([z.number().int().min(1).max(65535), z.literal(false)]).optional(),
    /** An HTTP path the health gate probes on 127.0.0.1:<host port>. Without it, a running container passes. */
    health: z.string().startsWith('/').optional(),
    /** The command of the container. Compose splits a string as a shell does, and runs no shell. */
    command: z.union([z.string().min(1), z.array(z.string())]).optional(),
    /** A public hostname. Caddy serves it with TLS and proxies to this service. */
    domain: z.string().min(1).optional(),
    /** More public hostnames of this service, beside `domain`. Hosts with the same routes share one Caddy site. */
    domains: z.array(z.string().min(1)).default([]),
    /**
     * Path matchers (`/api/*`, `/health`) that Caddy sends to this service on its hosts. Without
     * `paths`, the service answers every path that no other service of the host takes. Two services
     * of one host may not both lack `paths`.
     */
    paths: z.array(z.string().startsWith('/')).default([]),
    /**
     * Paths of one host that differ from `paths`, by host name: `{ "manage.example.com" = ["/api/*"] }`.
     * An empty list: the service answers every path of that host. A host with no entry takes `paths`.
     */
    hostPaths: z.record(z.string().min(1), z.array(z.string().startsWith('/'))).default({}),
    /** `extra_hosts` of the container: `<host name>:<address>`. */
    extraHosts: z.array(extraHostEntry).default([]),
    /** The networks of the target's `networks` table that the container joins, each with an optional fixed IPv4 address. */
    networks: z.record(z.string().regex(NAME), networkJoin).default({}),
    /** Plain values that are not secrets. Secret values arrive in the release env. */
    environment: z.record(z.string(), z.string()).default({}),
    /** The app whose image and env file the service gets. Without it, the release image and `.env`. */
    app: z.string().regex(NAME).optional(),
    /** The process of `app` that the service runs. It reads the env file of that process. */
    process: z.string().regex(NAME).optional(),
    /** Private addresses (LAN, tailnet) that publish `port` too, beside 127.0.0.1. */
    publish: publishList,
    /** Host paths and named volumes of the target that the container mounts, read-only by default. */
    volumes: z.array(composeMount).default([]),
    ...runtimeShape,
  })
  .refine((svc) => svc.port !== undefined || (!servesHost(svc) && svc.health === undefined && svc.publish.length === 0 && svc.hostPort === undefined), {
    message: 'a service with a domain, a health path, a host port or a publish address needs a port',
    path: ['port'],
  })
  .refine((svc) => svc.hostPort !== false || (svc.health === undefined && svc.publish.length === 0), {
    message: 'hostPort = false publishes nothing, so a health path (probed on the node) and publish addresses need a port; use healthcheck for the gate',
    path: ['hostPort'],
  })
  .refine((svc) => (svc.paths.length === 0 && Object.keys(svc.hostPaths).length === 0) || servesHost(svc), { message: 'paths and hostPaths need a domain or domains', path: ['paths'] })
  .superRefine((svc, ctx) => {
    const hosts = hostsOf(svc);
    for (const host of Object.keys(svc.hostPaths)) {
      if (!hosts.includes(host)) ctx.addIssue({ code: 'custom', path: ['hostPaths', host], message: `${host} is not a domain of the service (hosts: ${hosts.join(', ') || 'none'})` });
    }
  })
  .superRefine((svc, ctx) => {
    const targets = new Set<string>();
    svc.volumes.forEach((m, i) => {
      if (targets.has(m.target)) ctx.addIssue({ code: 'custom', path: ['volumes', i, 'target'], message: `two mounts have the target ${m.target}` });
      targets.add(m.target);
    });
  });

export const composeNode = z.object({
  name: z.string().min(1),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535).default(22),
  user: z.string().min(1).optional(),
});
export type ComposeNode = z.infer<typeof composeNode>;

/**
 * A service of the product that does not run the release image: a mail server, a cache. It is a
 * Compose service definition as it is, with a pinned `image`. The render adds it next to the app
 * services; the rollout, the health gate and the digest check leave it out.
 */
export const extraService = z
  .record(z.string(), z.unknown())
  .refine((s) => typeof s.image === 'string' && s.image.length > 0, { message: 'an extra service needs an image', path: ['image'] });

/** The settings of one compose target, from `deploy/targets.toml`. */
export const composeSettings = z
  .object({
    target: z.string().min(1).default('compose-ssh'),
    /** The Compose project name on every node. */
    project: z.string().regex(NAME).default('app'),
    /** The app of the release image (`image`, `digest`). Its services and those of no app give the node digest. */
    primaryApp: z.string().regex(NAME).optional(),
    /** The folder on each node. Default `/srv/<project>`. */
    dir: z.string().startsWith('/').optional(),
    nodes: z.array(composeNode).default([]),
    services: z.record(z.string().regex(NAME), composeService).default({}),
    /** Product services with their own image, rendered into the Compose file as they are. */
    extras: z.record(z.string().regex(NAME), extraService).default({}),
    /** Named volumes of the Compose file, for the extra services and the app services. */
    volumes: z.record(z.string().regex(NAME), z.record(z.string(), z.unknown())).default({}),
    /** The store keys of each extra service. The release writes them to its `.env.extra.<extra>`. */
    extraEnv: extraEnvTable.default({}),
    /** Named networks of the Compose file. A service and Caddy join them by name. */
    networks: z.record(z.string().regex(NAME), z.record(z.string(), z.unknown())).default({}),
    caddy: caddySettings.prefault({}),
    health: z.object({ attempts: z.number().int().positive().default(30), intervalMs: z.number().int().nonnegative().default(2000) }).prefault({}),
    /** The Docker versions that `lw deploy node prepare` pins on a fresh node. */
    node: z.object({ engineVersion: z.string().min(1).default(DOCKER_ENGINE_VERSION), composeVersion: z.string().min(1).default(DOCKER_COMPOSE_VERSION) }).prefault({}),
    /** The encrypted backup unit that `lw deploy backup` installs on each node. */
    backup: backupSettings.optional(),
    /**
     * An env file the host keeps itself, outside the release, for example `/etc/app/app.env`.
     * The app services read it after the release `.env`, and the key check reads its key names.
     */
    hostEnv: z.string().startsWith('/').optional(),
    /** Removes the dangling images of each node after a successful release, with `docker image prune -f`. */
    prune: z.boolean().optional(),
    /**
     * Runs every command of the target on the node as root, with `sudo -n`: Docker, the files of
     * the folder and the host scripts. For a node where root owns the folder and the SSH user is
     * not in the `docker` group. The folder then stays root's, and `prepare` gives it to root.
     */
    sudo: z.boolean().default(false),
  })
  .superRefine((s, ctx) => {
    for (const name of Object.keys(s.extras)) {
      if (name in s.services || name === 'caddy') ctx.addIssue({ code: 'custom', path: ['extras', name], message: `extra service ${name} has the name of an app service or of caddy` });
    }
    for (const name of Object.keys(s.extraEnv)) {
      if (!(name in s.extras) && !(name in s.services)) ctx.addIssue({ code: 'custom', path: ['extraEnv', name], message: `names ${name}, which neither extras nor services holds` });
    }
    for (const [name, svc] of Object.entries(s.services)) {
      svc.volumes.forEach((m, i) => {
        if (!isHostPath(m.source) && !(m.source in s.volumes)) {
          ctx.addIssue({ code: 'custom', path: ['services', name, 'volumes', i, 'source'], message: `${m.source} is not an absolute host path or a named volume of the target` });
        }
      });
    }
    checkNetworks(s, ctx);
    checkHostRoutes(s, ctx);
    checkPublished(s, ctx);
    checkDependsOn(s, ctx);
    checkSites(s, ctx);
    if (s.caddy.cloudflareOnly && !s.caddy.cloudflareRanges) {
      ctx.addIssue({ code: 'custom', path: ['caddy', 'cloudflareRanges'], message: 'caddy.cloudflareOnly needs the ranges of cloudflare-ips.json beside the targets file; run lw deploy cloudflare-ips' });
    }
  });
export type ComposeSettings = z.infer<typeof composeSettings>;

type Ctx = z.core.$RefinementCtx;

/** A service or Caddy that joins a network that the `networks` table lacks is refused. */
function checkNetworks(s: Pick<ComposeSettings, 'services' | 'caddy' | 'networks'>, ctx: Ctx): void {
  const known = (name: string): boolean => name in s.networks;
  for (const [service, svc] of Object.entries(s.services)) {
    for (const net of Object.keys(svc.networks)) {
      if (!known(net)) ctx.addIssue({ code: 'custom', path: ['services', service, 'networks', net], message: `${net} is not a network of the target's networks table` });
    }
  }
  caddyNetworkNames(s.caddy).forEach((net, i) => {
    if (!known(net)) ctx.addIssue({ code: 'custom', path: ['caddy', 'networks', i], message: `${net} is not a network of the target's networks table` });
  });
}

/** Two services that publish one address and host port cannot both start. */
function checkPublished(s: Pick<ComposeSettings, 'services'>, ctx: Ctx): void {
  const clashes = publishClashes(s.services);
  if (clashes.length > 0) ctx.addIssue({ code: 'custom', path: ['services'], message: `services publish the same address and port: ${clashes.join('; ')}; give one a hostPort` });
}

/** A `dependsOn` entry names an app service, an extra service or `caddy`, never its own service. */
function checkDependsOn(s: Pick<ComposeSettings, 'services' | 'extras' | 'caddy'>, ctx: Ctx): void {
  const known = (name: string): boolean => name in s.services || name in s.extras || name === 'caddy';
  const owners: Array<[Array<string | number>, string, Record<string, unknown>]> = [
    ...Object.entries(s.services).map(([n, svc]): [Array<string | number>, string, Record<string, unknown>] => [['services', n, 'dependsOn'], n, svc.dependsOn]),
    [['caddy', 'dependsOn'], 'caddy', s.caddy.dependsOn],
  ];
  for (const [path, owner, deps] of owners) {
    for (const dep of Object.keys(deps)) {
      if (!known(dep) || dep === owner) ctx.addIssue({ code: 'custom', path: [...path, dep], message: `${dep} is not a service, an extra service or caddy that ${owner} may wait for` });
    }
  }
}

/** A `caddy.sites` key that names no host of the target is a typo, and its directives would never render. */
function checkSites(s: Pick<ComposeSettings, 'services' | 'caddy'>, ctx: Ctx): void {
  const keys = siteKeys(s);
  for (const key of Object.keys(s.caddy.sites)) {
    if (!keys.includes(key)) ctx.addIssue({ code: 'custom', path: ['caddy', 'sites', key], message: `${key} is not a host of a service, a certificate or the on-demand site (sites: ${keys.join(', ') || 'none'})` });
  }
}

/** Two services of one host with no `paths` both claim every path, and Caddy cannot tell them apart. */
function checkHostRoutes(s: Pick<ComposeSettings, 'services'>, ctx: Ctx): void {
  const owner = new Map<string, string>();
  for (const [service, svc] of Object.entries(s.services)) {
    for (const host of hostsOf(svc)) {
      if (pathsOn(svc, host).length > 0) continue;
      const first = owner.get(host);
      if (first !== undefined) ctx.addIssue({ code: 'custom', path: ['services', service, 'paths'], message: `services ${first} and ${service} both answer every path of ${host}: give one of them paths` });
      else owner.set(host, service);
    }
  }
}

/**
 * The release folder layout on a node. The caddy service mounts the folder `caddy`, not the
 * Caddyfile: a file bind mount keeps the inode of its first file, so a running Caddy never reads
 * a Caddyfile that a write renamed into place.
 */
export function layout(s: ComposeSettings, releaseId?: string) {
  const dir = s.dir ?? `/srv/${s.project}`;
  const rel = releaseId ? `${dir}/releases/${releaseId}` : '';
  const caddy = `${dir}/caddy`;
  return { dir, release: rel, compose: `${rel}/compose.yaml`, once: `${rel}/compose.once.yaml`, env: `${rel}/.env`, meta: `${rel}/release.json`, caddy, caddyfile: `${caddy}/Caddyfile`, current: `${dir}/current`, previous: `${dir}/previous` };
}

/** The `release.json` of a node: the release id, the images, the env digest and the service names. Never an env value. */
function releaseMeta(s: ComposeSettings, release: Release): string {
  const apps = release.apps ? { apps: Object.fromEntries(Object.entries(release.apps).map(([app, p]) => [app, { image: p.image, digest: p.digest }])) } : {};
  return `${JSON.stringify({ id: release.id, image: release.image, digest: release.digest, ...apps, envDigest: releaseEnvDigest(s, release), services: Object.keys(s.services) })}\n`;
}

/** The Compose file of a release, as JSON (a YAML parser reads JSON). */
export function renderCompose(s: ComposeSettings, release: Release): string {
  return `${JSON.stringify(composeDocument(s, release), null, 2)}\n`;
}

/**
 * The Compose file of a one-off run of `service`: the Compose file of the release with
 * `oneOffService` applied to that service, so its container can run beside the running one.
 * The other services, the networks and the volumes stay as they are, so Compose finds the
 * networks of the running project unchanged. Throws `deploy.release.migrate` for an unknown service.
 */
export function renderOnceCompose(s: ComposeSettings, release: Release, service: string): string {
  const doc = composeDocument(s, release);
  const services = doc.services as Record<string, Record<string, unknown>>;
  const svc = services[service];
  if (svc === undefined) {
    throw new LaunchwrightError('deploy.release.migrate', `release ${release.id} has no service ${service} for a one-off run (services: ${Object.keys(services).join(', ')})`, { context: { service } });
  }
  services[service] = oneOffService(svc);
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** The Compose document of a release, before it becomes the text of a file. */
function composeDocument(s: ComposeSettings, release: Release): Record<string, unknown> {
  const paths = layout(s, release.id);
  const services: Record<string, unknown> = {};
  for (const [name, svc] of Object.entries(s.services)) {
    services[name] = {
      image: pinnedImage(serviceRelease(svc, release)),
      ...runtimeKeys(svc),
      env_file: [envFileOf(svc), ...(s.hostEnv ? [s.hostEnv] : []), ...(name in s.extraEnv ? [extraEnvFile(name)] : [])],
      ...(Object.keys(svc.environment).length ? { environment: svc.environment } : {}),
      ...(svc.command ? { command: svc.command } : {}),
      ...(portsOf(svc).length > 0 ? { ports: portsOf(svc) } : {}),
      ...(svc.volumes.length > 0 ? { volumes: mountsOf(svc) } : {}),
      ...(svc.extraHosts.length > 0 ? { extra_hosts: svc.extraHosts } : {}),
      ...(Object.keys(svc.networks).length > 0 ? { networks: networksKeys(svc.networks) } : {}),
      ...dependsOnKeys(svc.dependsOn),
      labels: { 'dev.launchwright.release': release.id, ...(svc.app ? { 'dev.launchwright.app': svc.app } : {}) },
    };
  }
  for (const [name, extra] of Object.entries(s.extras)) {
    const labels = typeof extra.labels === 'object' && extra.labels !== null && !Array.isArray(extra.labels) ? extra.labels : {};
    const envFile = name in s.extraEnv ? { env_file: [...envFilesOf(extra), extraEnvFile(name)] } : {};
    services[name] = { restart: 'unless-stopped', ...extra, ...envFile, labels: { ...labels, [EXTRA_LABEL]: 'true' } };
  }
  const doc: Record<string, unknown> = { name: s.project, services };
  const volumes: Record<string, unknown> = { ...s.volumes };
  if (hasCaddy(s)) {
    services.caddy = {
      image: s.caddy.image,
      ...runtimeKeys(s.caddy),
      ports: ['80:80', '443:443', ...(s.caddy.http3 ? ['443:443/udp'] : [])],
      volumes: [`${paths.caddy}:/etc/caddy:ro`, 'caddy_data:/data', 'caddy_config:/config'],
      depends_on: caddyDependsOn(s),
      ...(s.caddy.extraHosts.length > 0 ? { extra_hosts: s.caddy.extraHosts } : {}),
      ...caddyNetworks(s.caddy),
    };
    Object.assign(volumes, { caddy_data: {}, caddy_config: {} });
  }
  if (Object.keys(volumes).length > 0) doc.volumes = volumes;
  if (Object.keys(s.networks).length > 0) doc.networks = s.networks;
  return doc;
}

/** The services Caddy waits for: every app service as a list, or the long form when `caddy.dependsOn` adds entries. */
function caddyDependsOn(s: ComposeSettings): unknown {
  const extra = dependsOnKeys(s.caddy.dependsOn).depends_on as Record<string, unknown> | undefined;
  if (extra === undefined) return Object.keys(s.services);
  return { ...Object.fromEntries(Object.keys(s.services).map((name) => [name, { condition: 'service_started' }])), ...extra };
}

/** The `networks` of the Caddy container: names as a list, or a table with `gw_priority`. */
function caddyNetworks(c: ComposeSettings['caddy']): Record<string, unknown> {
  if (caddyNetworkNames(c).length === 0) return {};
  return { networks: Array.isArray(c.networks) ? c.networks : networksKeys(c.networks) };
}

/** The reload tries of a switch, one second apart: the time Caddy gets to open its admin API. */
export const CADDY_RELOAD_ATTEMPTS = 30;

/**
 * The shell line that reloads the Caddy of a switch. `up -d` returns once a container starts,
 * and a Caddy that the switch started opens its admin API later. The line retries while the admin
 * API refuses the connection or the container is not running, and fails at once on any other
 * error, such as a Caddyfile that does not adapt.
 */
export function caddyReloadCommand(compose: string): string {
  const reload = `${compose} exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile`;
  return [
    'i=0',
    `while :; do out=$(${reload} 2>&1) && exit 0`,
    `case "$out" in *'connection refused'*|*'is not running'*|*'is restarting'*) ;; *) printf '%s\\n' "$out" >&2; exit 1 ;; esac`,
    'i=$((i + 1))',
    `if [ "$i" -ge ${CADDY_RELOAD_ATTEMPTS} ]; then printf '%s\\n' "$out" 'caddy did not accept the reload within ${CADDY_RELOAD_ATTEMPTS} s' >&2; exit 1; fi`,
    'sleep 1; done',
  ].join('; ');
}

/** The label that marks an extra service in the Compose file. The rollout and the status leave it out. */
export const EXTRA_LABEL = 'dev.launchwright.extra';

/** The `env_file` entries that an extra definition names itself, as a list. */
function envFilesOf(extra: Record<string, unknown>): unknown[] {
  const own = extra.env_file;
  if (own === undefined) return [];
  return Array.isArray(own) ? own : [own];
}

export { renderCaddyfile };

/** The env file of a release. A value with a newline is refused, so one line is one key. */
export function renderEnv(env: Record<string, string>): string {
  return Object.entries(env)
    .map(([k, v]) => {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || /[\r\n]/.test(v)) {
        throw new LaunchwrightError('deploy.release.env', `env key ${k} is not a valid name or its value holds a line break`, { context: { key: k } });
      }
      return `${k}=${v}\n`;
    })
    .join('');
}

/** The command that lists the project's containers: `service|state|health|image id` per line. */
export function psCommand(project: string): string {
  const fmt = `{{index .Config.Labels "com.docker.compose.service"}}|{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}|{{.Image}}`;
  return `for c in $(docker ps -aq --filter label=com.docker.compose.project=${shq(project)}); do docker inspect --format ${shq(fmt)} "$c"; done`;
}

/**
 * The Go template that prints the RepoDigests of an image, joined by commas. Docker 27.3.1 and
 * 29.1.3 run an image inspect template on the decoded JSON, where the list is `[]interface {}`,
 * and `join` takes only `[]string`.
 */
export const REPO_DIGESTS_TEMPLATE = '{{range $i, $d := .RepoDigests}}{{if $i}},{{end}}{{$d}}{{end}}';

/** The command that prints `id|repo@digest,...` per image id. */
export function digestsCommand(ids: string[]): string {
  return `docker image inspect --format ${shq(`{{.Id}}|${REPO_DIGESTS_TEMPLATE}`)} ${ids.map(shq).join(' ')}`;
}

/** The digest of `repo` in a RepoDigests list, or null. */
export function digestFor(repoDigests: string[], repo: string): string | null {
  for (const rd of repoDigests) {
    const [r, d] = rd.split('@');
    if (r === repo && d) return d;
  }
  return null;
}

/** The remote path of the node preparation script, under `/tmp`. */
export function prepareScriptPath(project: string): string {
  return `/tmp/lw-node-prepare-${project}.sh`;
}

/**
 * The idempotent script that `node prepare` runs as root on a fresh node. It takes the engine
 * version, the compose version, the deploy folder and the owner of that folder as `$1` to `$4`. It
 * adds Docker's apt repository for the node's distribution, installs the pinned engine and compose
 * plugin, holds them, makes the folder and verifies `docker compose version`.
 */
export function renderNodePrepareScript(): string {
  return [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    'ENGINE="$1"',
    'COMPOSE="$2"',
    'DIR="$3"',
    'OWNER="$4"',
    'export DEBIAN_FRONTEND=noninteractive',
    '. /etc/os-release',
    'install -m 0755 -d /etc/apt/keyrings',
    'if [ ! -f /etc/apt/keyrings/docker.asc ]; then',
    '  apt-get update',
    '  apt-get install -y ca-certificates curl',
    '  curl -fsSL "https://download.docker.com/linux/${ID}/gpg" -o /etc/apt/keyrings/docker.asc',
    '  chmod a+r /etc/apt/keyrings/docker.asc',
    'fi',
    'echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/${ID} ${VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list',
    'apt-get update',
    'ENGINE_VS="5:${ENGINE}-1~${ID}.${VERSION_ID}~${VERSION_CODENAME}"',
    'COMPOSE_VS="${COMPOSE}-1~${ID}.${VERSION_ID}~${VERSION_CODENAME}"',
    'apt-get install -y "docker-ce=${ENGINE_VS}" "docker-ce-cli=${ENGINE_VS}" containerd.io docker-buildx-plugin "docker-compose-plugin=${COMPOSE_VS}"',
    'apt-mark hold docker-ce docker-ce-cli docker-compose-plugin',
    'systemctl enable --now docker',
    'mkdir -p "$DIR"',
    'chown "${OWNER}:${OWNER}" "$DIR"',
    'docker compose version',
    '',
  ].join('\n');
}

/** The engine and compose versions a node runs, read with commands that do not fail the session. Null when Docker is absent. */
async function dockerVersions(session: SshSession): Promise<{ engine: string | null; compose: string | null }> {
  const engine = await session.exec('docker --version');
  const compose = await session.exec('docker compose version --short');
  return { engine: engine.code === 0 ? engine.stdout.trim() : null, compose: compose.code === 0 ? compose.stdout.trim() : null };
}

/**
 * The nodes of one compose target over SSH. It keeps one session per node until close().
 * Every remote command is a fixed shell line with quoted values; env values go through stdin.
 */
export class ComposeNodes implements NodeOps {
  private readonly sessions = new Map<string, SshSession>();
  private readonly hosts: Map<string, SshHost>;

  constructor(
    private readonly s: ComposeSettings,
    private readonly ssh: SshClient,
    defaultUser: string,
  ) {
    this.hosts = new Map(s.nodes.map((n) => [n.name, { name: n.name, host: n.host, port: n.port, user: n.user ?? defaultUser }]));
  }

  private async session(node: string): Promise<SshSession> {
    const open = this.sessions.get(node);
    if (open) return open;
    const host = this.hosts.get(node);
    if (!host) throw new LaunchwrightError('deploy.target.node', `${this.s.target}: no node ${node}`, { context: { target: this.s.target, node } });
    const opened = await this.ssh.connect(host);
    const session = this.s.sudo ? rootSession(opened) : opened;
    this.sessions.set(node, session);
    return session;
  }

  private async run(node: string, command: string, what: string): Promise<string> {
    const r = await (await this.session(node)).exec(command);
    if (r.code !== 0) {
      throw new LaunchwrightError('deploy.ssh.command', `${node}: ${what} failed (exit ${r.code}): ${lastLines(r.stderr)}`, { context: { node, what, code: r.code } });
    }
    return r.stdout;
  }

  private compose(file: string): string {
    return `docker compose -p ${shq(this.s.project)} -f ${shq(file)}`;
  }

  /**
   * Throws `deploy.target.publish` when the node does not hold a publish address, and
   * `deploy.target.mount` when it lacks a host path that a service mounts. Docker would create a
   * missing source as an empty folder.
   */
  private async checkHost(node: string): Promise<void> {
    const publish = publishAddresses(this.s.services);
    if (publish.length > 0) {
      const held = parseAddresses(await this.run(node, ADDRESSES_COMMAND, 'list the addresses'));
      const missing = publish.filter((p) => !held.has(p.address.toLowerCase()));
      if (missing.length > 0) {
        const list = missing.map((m) => `${m.address} (service ${m.service})`).join(', ');
        throw new LaunchwrightError('deploy.target.publish', `${node} does not hold ${list}: publish names an address of the node`, { context: { node, missing } });
      }
    }
    const session = await this.session(node);
    const paths: string[] = [];
    for (const path of hostPaths(this.s.services)) {
      const r = await session.exec(`test -e ${shq(path)}`);
      if (r.code === 1) paths.push(path);
      else if (r.code !== 0) throw new LaunchwrightError('deploy.ssh.command', `${node}: test of ${path} failed (exit ${r.code}): ${lastLines(r.stderr)}`, { context: { node, what: 'test -e', code: r.code } });
    }
    if (paths.length > 0) {
      throw new LaunchwrightError('deploy.target.mount', `${node} lacks the host paths ${paths.join(', ')}: put them on the node before the deploy`, { context: { node, paths } });
    }
  }

  async prepare(node: string, release: Release): Promise<void> {
    const p = layout(this.s, release.id);
    const names = phaseServices(this.s, release);
    await this.checkHost(node);
    const session = await this.session(node);
    await this.run(node, `mkdir -p ${shq(p.release)}`, 'mkdir');
    await writeRemote(session, p.compose, renderCompose(this.s, release), node);
    await writeRemote(session, p.env, renderEnv(release.env ?? {}), node);
    for (const [file, env] of serviceEnvFiles(this.s, release)) await writeRemote(session, `${p.release}/${file}`, renderEnv(env), node);
    for (const name of Object.keys(this.s.extraEnv)) {
      const env = release.extraEnv?.[name];
      if (!env) throw new LaunchwrightError('deploy.release.env', `release ${release.id} holds no keys for extra service ${name}, which extraEnv names`, { context: { release: release.id, extra: name } });
      await writeRemote(session, `${p.release}/${extraEnvFile(name)}`, renderEnv(env), node);
    }
    await writeRemote(session, p.meta, releaseMeta(this.s, release), node);
    // A phase leaves Caddy as it runs. The full release writes the Caddyfile and reloads Caddy.
    if (hasCaddy(this.s) && names === undefined) {
      await this.run(node, `mkdir -p ${shq(p.caddy)}`, 'mkdir');
      await writeRemote(session, p.caddyfile, renderCaddyfile(this.s), node);
    }
    await this.run(node, `${this.compose(p.compose)} pull --quiet${serviceArgs(names)}`, 'docker compose pull');
  }

  /** Runs the scripts of a host-script request on the node with `runNodeScripts`. */
  async runHostScripts(node: string, req: HostScriptRequest): Promise<string[]> {
    const session = await this.session(node);
    return runNodeScripts(session, node, req, () => this.scriptPlaceholders(session));
  }

  /**
   * The target placeholders of a host-script env on this node: the folder, the id in `current`,
   * that release's Compose and env files, and `hostEnv`.
   */
  private async scriptPlaceholders(session: SshSession): Promise<Record<string, string>> {
    const id = (await session.exec(`cat ${shq(layout(this.s).current)} 2>/dev/null`)).stdout.trim();
    const p = layout(this.s, id === '' ? undefined : id);
    return { dir: p.dir, release: id, compose: id === '' ? '' : p.compose, env: id === '' ? '' : p.env, hostEnv: this.s.hostEnv ?? '' };
  }

  async pulledDigest(node: string, release: Release): Promise<string | null> {
    const r = await (await this.session(node)).exec(`docker image inspect --format ${shq(REPO_DIGESTS_TEMPLATE)} ${shq(pinnedImage(release))}`);
    if (r.code !== 0) return null;
    return digestFor(r.stdout.trim().split(',').filter(Boolean), repositoryOf(release.image));
  }

  /** The digest the node pulled for the image of each app of the release, by app. */
  async pulledDigests(node: string, release: Release): Promise<Record<string, string | null>> {
    const out: Record<string, string | null> = {};
    for (const [app, part] of Object.entries(release.apps ?? {})) out[app] = await this.pulledDigest(node, { ...release, image: part.image, digest: part.digest });
    return out;
  }

  /** The digest the containers of each app run, by app. */
  async runningDigests(node: string): Promise<Record<string, string | null>> {
    return appDigests(this.s, await this.containers(node));
  }

  async switchTo(node: string, release: Release): Promise<void> {
    const p = layout(this.s, release.id);
    const names = phaseServices(this.s, release);
    if (names !== undefined) return void (await this.run(node, phaseUpCommand(p.dir, this.compose(p.compose), names), 'docker compose up (phase)'));
    await this.run(
      node,
      `cd ${shq(p.dir)} && if [ -f current ]; then cp current previous; fi && ${this.compose(p.compose)} up -d --remove-orphans && printf '%s' ${shq(release.id)} > current`,
      'docker compose up',
    );
    if (hasCaddy(this.s)) await this.run(node, caddyReloadCommand(this.compose(p.compose)), 'caddy reload');
  }

  /** The health gate of the services that `release` starts: every app service without one. */
  async healthy(node: string, release?: Release): Promise<boolean> {
    const names = (release && phaseServices(this.s, release)) ?? Object.keys(this.s.services);
    if (!containersHealthy(names, await this.containers(node))) return false;
    const session = await this.session(node);
    for (const svc of names.flatMap((n) => this.s.services[n] ?? [])) {
      if (!svc.health) continue;
      const url = shq(`http://127.0.0.1:${hostPortOf(svc)}${svc.health}`);
      const r = await session.exec(`curl -fsS -o /dev/null --max-time 5 ${url}`);
      if (r.code !== 0) return false;
    }
    return true;
  }

  async runningDigest(node: string): Promise<string | null> {
    return appDigest(this.s, await this.containers(node));
  }

  /** Puts the node back on its earlier release. After a phase, it starts the services of the phase again from `current`. */
  async revert(node: string, release?: Release): Promise<string | null> {
    const p = layout(this.s);
    const names = release && phaseServices(this.s, release);
    if (names) {
      const id = await this.currentRelease(node);
      if (id !== null) await this.run(node, phaseUpCommand(p.dir, this.compose(layout(this.s, id).compose), names), 'docker compose up (revert)');
      return id;
    }
    const prev = (await (await this.session(node)).exec(`cat ${shq(p.previous)} 2>/dev/null`)).stdout.trim();
    if (!prev) return null;
    const back = layout(this.s, prev);
    await this.run(node, `cd ${shq(p.dir)} && ${this.compose(back.compose)} up -d --remove-orphans && printf '%s' ${shq(prev)} > current`, 'docker compose up (revert)');
    return prev;
  }

  /**
   * Runs a command once in a one-off container of a service of `release`. It first writes the once
   * file of that service into the release folder that prepare wrote, and runs it under the same
   * project name, so the container joins the networks of the running project.
   */
  async runOnce(node: string, release: Release, request: OnceRequest): Promise<OnceResult> {
    const p = layout(this.s, release.id);
    const session = await this.session(node);
    await writeRemote(session, p.once, renderOnceCompose(this.s, release, request.service), node);
    return runOnceOn(session, node, onceCommand(p.dir, this.compose(p.once), request), request);
  }

  digestGate(release: Release): DigestGate {
    return phaseDigestGate(this.s, release);
  }

  /** With `prune`, removes the dangling images of the node. */
  async prune(node: string): Promise<void> {
    if (this.s.prune === true) await this.run(node, 'docker image prune -f', 'docker image prune');
  }

  /**
   * The key names of the host env file (`hostEnv`), read with sed so no value leaves the host.
   * Without `hostEnv`, none.
   */
  async keyNames(node: string): Promise<string[]> {
    if (!this.s.hostEnv) return [];
    const out = await this.run(node, `sed -n ${shq('s/^\\([A-Za-z_][A-Za-z0-9_]*\\)=.*/\\1/p')} ${shq(this.s.hostEnv)}`, 'read the host env key names');
    return out.split('\n').map((l) => l.trim()).filter(Boolean);
  }

  /**
   * Installs the encrypted backup unit: the script, the service and the timer under
   * `<dir>/backup/`, linked into systemd and started with `sudo -n`. Returns the unit name.
   */
  async installBackup(node: string): Promise<string> {
    const s = this.s.backup;
    if (!s) throw new LaunchwrightError('deploy.target.config', `${this.s.target}: no [backup] settings`, { context: { target: this.s.target, key: 'backup' } });
    const dir = layout(this.s).dir;
    const p = backupPaths(this.s.project, dir, s);
    const session = await this.session(node);
    await this.run(node, `mkdir -p ${shq(`${dir}/backup`)}`, 'mkdir');
    await writeRemote(session, p.script, renderBackupScript(this.s.project, dir, s), node);
    await writeRemote(session, p.service, renderBackupService(this.s.project, dir, s), node);
    await writeRemote(session, p.timer, renderBackupTimer(this.s.project, dir, s), node);
    await this.run(node, `sudo -n systemctl link ${shq(p.service)} ${shq(p.timer)} && sudo -n systemctl enable --now ${shq(`${p.unit}.timer`)}`, 'systemctl enable');
    return p.unit;
  }

  /**
   * Installs the pinned Docker Engine and compose plugin on a node, makes the target folder and
   * checks `docker compose version`. A node that already runs the pins and holds the folder is
   * `unchanged`; the install runs with `sudo -n`. Throws `deploy.node.prepare` when the plugin is
   * absent after the step.
   */
  async prepareNode(node: string): Promise<NodePrepareResult> {
    const session = await this.session(node);
    const pin = this.s.node;
    const dir = layout(this.s).dir;
    const { before, ready } = await this.readiness(session);
    if (ready) {
      await this.verifyCompose(node);
      return { node, outcome: 'unchanged', engine: before.engine as string, compose: before.compose as string };
    }
    const owner = this.s.sudo ? 'root' : (this.hosts.get(node)?.user ?? 'deploy');
    const script = prepareScriptPath(this.s.project);
    await writeRemote(session, script, renderNodePrepareScript(), node);
    await this.run(node, `sudo -n bash ${shq(script)} ${shq(pin.engineVersion)} ${shq(pin.composeVersion)} ${shq(dir)} ${shq(owner)}`, 'prepare the node');
    const after = await dockerVersions(session);
    await this.verifyCompose(node);
    return { node, outcome: 'prepared', engine: after.engine ?? `Docker version ${pin.engineVersion}`, compose: after.compose ?? pin.composeVersion };
  }

  /** The Docker versions of a node, and whether it runs the pins and holds the target folder. */
  private async readiness(session: SshSession): Promise<{ before: { engine: string | null; compose: string | null }; ready: boolean }> {
    const pin = this.s.node;
    const before = await dockerVersions(session);
    const dirExists = (await session.exec(`test -d ${shq(layout(this.s).dir)}`)).code === 0;
    return { before, ready: dirExists && before.engine?.includes(pin.engineVersion) === true && before.compose === pin.composeVersion };
  }

  /** True when the node runs the pinned Docker and holds the target folder, so prepareNode changes nothing. */
  async nodeReady(node: string): Promise<boolean> {
    return (await this.readiness(await this.session(node))).ready;
  }

  /**
   * Logs the docker of a node in to `login.registry` for pulls, with the token on stdin. The node
   * keeps the sha256 of the registry, user and token in `<dir>/.registry-<registry>`, so the same
   * login again is `unchanged`. With `check`, it reads and changes nothing.
   */
  async registryLogin(node: string, login: RegistryLogin, check: boolean): Promise<'unchanged' | 'login'> {
    const session = await this.session(node);
    const stamp = `${layout(this.s).dir}/.registry-${login.registry}`;
    const want = createHash('sha256').update(`${login.registry}\n${login.user}\n${login.token}`).digest('hex');
    const have = (await session.exec(`cat ${shq(stamp)} 2>/dev/null`)).stdout.trim();
    if (safeEqual(have, want)) return 'unchanged';
    if (check) return 'login';
    const r = await session.exec(`docker login ${shq(login.registry)} --username ${shq(login.user)} --password-stdin`, { stdin: login.token });
    if (r.code !== 0) {
      throw new LaunchwrightError('deploy.node.login', `${node}: docker login to ${login.registry} failed (exit ${r.code}): ${lastLines(r.stderr)}`, { context: { node, registry: login.registry, code: r.code } });
    }
    await writeRemote(session, stamp, `${want}\n`, node);
    return 'login';
  }

  /** Throws `deploy.node.prepare` when `docker compose version` fails on the node. */
  private async verifyCompose(node: string): Promise<void> {
    const r = await (await this.session(node)).exec('docker compose version');
    if (r.code !== 0) {
      throw new LaunchwrightError('deploy.node.prepare', `${node}: docker compose is not available after prepare (exit ${r.code}): ${lastLines(r.stderr)}`, { context: { node, code: r.code } });
    }
  }

  /** The release id the node reports in its `current` file, or null. */
  async currentRelease(node: string): Promise<string | null> {
    const r = await (await this.session(node)).exec(`cat ${shq(layout(this.s).current)} 2>/dev/null`);
    return r.stdout.trim() || null;
  }

  /**
   * The values of `keys` in the env files of the release in `current`: `.env`, then the env file of
   * each app service. The first file that holds a key gives it. Null when the node runs no release.
   * It never logs a value.
   */
  async releaseEnvValues(node: string, keys: readonly string[]): Promise<Record<string, string> | null> {
    const id = await this.currentRelease(node);
    if (id === null) return null;
    const p = layout(this.s, id);
    const session = await this.session(node);
    const out: Record<string, string> = {};
    for (const file of new Set(['.env', ...Object.values(this.s.services).map(envFileOf)])) {
      const r = await session.exec(`cat ${shq(`${p.release}/${file}`)} 2>/dev/null`);
      for (const line of r.stdout.split('\n')) {
        const at = line.indexOf('=');
        const key = line.slice(0, at);
        if (at > 0 && keys.includes(key) && !Object.hasOwn(out, key)) out[key] = line.slice(at + 1);
      }
    }
    return out;
  }

  /**
   * The env digest the node stores for release `releaseId`, read from its `release.json`. Null when
   * the id is null, the file is absent, or it holds no env digest (a release made before this
   * change). It reads the stored digest only, never an env value.
   */
  async storedEnvDigest(node: string, releaseId: string | null): Promise<string | null> {
    if (!releaseId) return null;
    const r = await (await this.session(node)).exec(`cat ${shq(layout(this.s, releaseId).meta)} 2>/dev/null`);
    if (r.code !== 0 || !r.stdout.trim()) return null;
    return parseEnvDigest(r.stdout);
  }

  /** The project's containers on the node, with the digest of each image. */
  async containers(node: string): Promise<ContainerStatus[]> {
    const rows = (await this.run(node, psCommand(this.s.project), 'docker inspect'))
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => l.split('|'));
    const ids = [...new Set(rows.map((r) => r[3] ?? '').filter(Boolean))];
    const digests = new Map<string, string[]>();
    if (ids.length > 0) {
      for (const line of (await this.run(node, digestsCommand(ids), 'docker image inspect')).split('\n')) {
        const [id, list] = line.trim().split('|');
        if (id) digests.set(id, (list ?? '').split(',').filter(Boolean));
      }
    }
    return rows.map(([service = '', state = '', health = '', id = '']) => ({
      service,
      state,
      health: health || null,
      digest: digests.get(id)?.[0]?.split('@')[1] ?? null,
    }));
  }

  /**
   * The stamp that the first app service with a `health` path answers on `GET /version` beside it,
   * or null when it gives none. Undefined when no service has a `health` path.
   */
  async reports(node: string): Promise<Stamp | null | undefined> {
    const svc = Object.entries(this.s.services)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .find(([, s]) => s.health !== undefined)?.[1];
    if (svc?.health === undefined) return undefined;
    const r = await (await this.session(node)).exec(`curl -fsS --max-time 5 ${shq(`http://127.0.0.1:${hostPortOf(svc)}${versionPath(svc.health)}`)}`);
    return r.code === 0 ? parseStamp(r.stdout) : null;
  }

  /** The node's status, read from its containers and from `GET /version` of its app. */
  async status(node: string): Promise<NodeStatus> {
    try {
      const containers = await this.containers(node);
      const release = await this.currentRelease(node);
      const digest = appDigest(this.s, containers);
      const healthy = containersHealthy(Object.keys(this.s.services), containers);
      const digests = serviceApps(this.s).length > 0 ? { digests: appDigests(this.s, containers) } : {};
      const envDigest = await this.storedEnvDigest(node, release);
      const reports = await this.reports(node);
      return { node, release, digest, ...digests, healthy, containers, envDigest, ...(reports !== undefined ? { reports } : {}) };
    } catch (err) {
      if (!(err instanceof LaunchwrightError)) throw err;
      return { node, release: null, digest: null, healthy: false, containers: [], detail: err.message };
    }
  }

  async close(): Promise<void> {
    const open = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.all(open.map((s) => s.close()));
  }
}

/** The path of `GET /version` beside a health path: `/health` gives `/version`, `/api/health` gives `/api/version`. */
export function versionPath(health: string): string {
  return health.replace(/[^/]*$/, 'version');
}

/** The stamp in the body of a `GET /version` answer, or null when the body holds none. */
export function parseStamp(body: string): Stamp | null {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
  const parsed = stampConfig.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The env digest in a `release.json` body, or null when the body is not JSON or holds no string env digest. */
export function parseEnvDigest(body: string): string | null {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
  const digest = (value as { envDigest?: unknown }).envDigest;
  return typeof digest === 'string' ? digest : null;
}

/**
 * The one digest every app container of the release image runs, or null. Caddy, the extra services
 * and the services of an app other than `primaryApp` do not count.
 */
export function appDigest(s: ComposeSettings, containers: ContainerStatus[]): string | null {
  const app = containers.filter((c) => {
    const svc = s.services[c.service];
    return svc !== undefined && countsForDigest(s, svc) && c.state === 'running';
  });
  const digests = new Set(app.map((c) => c.digest));
  if (app.length === 0 || digests.size !== 1) return null;
  return [...digests][0] ?? null;
}
