// Local services through Docker Compose: `.lw/compose.yml` from the picked drivers, and
// `docker compose` through a runner that tests replace.
import { join } from 'node:path';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { amzDate, EMPTY_SHA256, sigv4 } from '@launchwrighthq/kernel/crypto';
import { shq } from '@launchwrighthq/kernel/text';
import { COMPOSE_TIMEOUT_MS, type DevConfig, isServiceKind, type ServiceConfig, SERVICE_KINDS, type ServiceKind } from '../config.mts';
import { runShortCommand } from './short-command.mts';
import { writeAtomic } from './files.mts';
import { envRefs, type ImageKeys, imageService, imageServiceYaml, volumeNames, withComposeEnv } from './image-services.mts';
import type { ModuleDev } from './module-dev.mts';
import type { PortRegistry } from './ports.mts';
import type { Checkout } from './project.mts';

/**
 * One service in `.lw/compose.yml`: a built-in kind, or a service of any image (`kind` `image`).
 * - `port`: the host port on 127.0.0.1. For an image service, the host port of its first port, 0 without one.
 * - `source`: where the run found it: `built-in`, `dev.services.<name>` or `module <module>`.
 * - `keys`: the ports, env, volumes and health check of an image service.
 */
export interface ComposeService {
  kind: ServiceKind | 'image';
  /** The compose service name. */
  name: string;
  image: string;
  port: number;
  /** `always`, or `<KEY> is loopback`. */
  when: string;
  migrate: boolean;
  optional: boolean;
  source: string;
  keys?: ImageKeys;
  /** The configured keys of `dev.services.<kind>` of a built-in kind. A missing key takes its default. */
  user?: string | undefined;
  password?: string | undefined;
  database?: string | undefined;
  vhost?: string | undefined;
  volume?: string | undefined;
  shmSize?: string | undefined;
  /** MinIO: the buckets that `up` creates. */
  buckets?: string[] | undefined;
  /** Compose service keys from `extra`, written as they are. */
  extra?: Record<string, unknown> | undefined;
}

/**
 * The MinIO image of the dev and test services. MinIO publishes no official image any more, so this
 * is the `pgsty/minio` fork at the release that the devbox client runs.
 */
export const MINIO_IMAGE = 'pgsty/minio:RELEASE.2026-08-04T00-00-00Z';
/** The MinIO root user and password of a local service on 127.0.0.1. MinIO needs 8 characters or more for the password. */
export const MINIO_LOCAL = { user: 'lw-minio', password: 'lw-minio-local' } as const;

const DEFAULTS: Record<ServiceKind, { image: string; port: number; containerPort: number }> = {
  postgres: { image: 'postgres:17', port: 5432, containerPort: 5432 },
  redis: { image: 'redis:7', port: 6379, containerPort: 6379 },
  rabbitmq: { image: 'rabbitmq:4-management', port: 5672, containerPort: 5672 },
  minio: { image: MINIO_IMAGE, port: 9000, containerPort: 9000 },
};

function isTable(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clash(name: string, source: string): LaunchwrightError {
  return new LaunchwrightError('dev.services.clash', `Service ${name} of ${source} has the name of another service of the project. Rename one of them.`, { context: { service: name, source } });
}

/**
 * The services of a project, in this order: the built-in kinds, then each image service
 * of `dev.services`, then each service of a module manifest. A built-in kind starts when
 * `dev.services` names it or a picked driver needs it: a `db` section with driver `pg` (the
 * default) needs postgres, a section whose `default` or `driver` is `redis` or `rabbitmq`
 * needs that service, and one whose `default` or `driver` is `bullmq` needs redis. Throws `dev.services.clash` for a module service with a taken name.
 */
export function pickServices(config: Record<string, unknown>, dev: DevConfig, modules: ModuleDev[] = []): ComposeService[] {
  const kinds = new Set<ServiceKind>(Object.keys(dev.services).filter(isServiceKind));
  if (isTable(config.db) && (config.db.driver ?? 'pg') === 'pg') kinds.add('postgres');
  for (const section of Object.values(config)) {
    if (!isTable(section)) continue;
    for (const picked of [section.default, section.driver]) {
      if (picked === 'redis' || picked === 'rabbitmq') kinds.add(picked);
      if (picked === 'bullmq') kinds.add('redis');
    }
  }
  const out: ComposeService[] = SERVICE_KINDS.filter((k) => kinds.has(k)).map((kind) => {
    const cfg = dev.services[kind];
    return {
      kind,
      name: cfg?.compose ?? kind,
      image: cfg?.image ?? DEFAULTS[kind].image,
      port: cfg?.port ?? DEFAULTS[kind].port,
      when: cfg?.when ?? 'always',
      migrate: cfg?.migrate ?? false,
      optional: cfg?.optional ?? false,
      source: cfg === undefined ? 'built-in' : `dev.services.${kind}`,
      ...pick(cfg, ['user', 'password', 'database', 'vhost', 'volume', 'shmSize', 'buckets', 'extra']),
    };
  });
  const add = (name: string, cfg: ServiceConfig, source: string): void => {
    if (isServiceKind(name) || out.some((s) => s.name === name)) throw clash(name, source);
    out.push(imageService(name, cfg, source));
  };
  for (const [name, cfg] of Object.entries(dev.services)) if (!isServiceKind(name)) add(name, cfg, `dev.services.${name}`);
  for (const m of modules) for (const [name, cfg] of Object.entries(m.dev.services)) add(name, cfg, `module ${m.module}`);
  return out;
}

function pick<K extends keyof ServiceConfig>(cfg: ServiceConfig | undefined, keys: K[]): Partial<Pick<ServiceConfig, K>> {
  const out: Partial<Pick<ServiceConfig, K>> = {};
  for (const k of keys) if (cfg?.[k] !== undefined) out[k] = cfg[k];
  return out;
}

/** The user, password, database, vhost and volume of a service, with each default filled in. */
export function serviceSettings(project: string, s: ComposeService): { user: string; password: string; database: string; vhost: string; volume: string } {
  const minio = s.kind === 'minio';
  return {
    user: s.user ?? (minio ? MINIO_LOCAL.user : 'lw'),
    password: s.password ?? (minio ? MINIO_LOCAL.password : 'lw'),
    database: s.database ?? project.replaceAll('-', '_'),
    vhost: s.vhost ?? '/',
    volume: s.volume ?? `${s.name}-data`,
  };
}

/** A YAML scalar: plain when it holds only safe characters, else a JSON string, which YAML reads too. */
function scalar(value: string): string {
  return /^[A-Za-z0-9_./-]+$/.test(value) ? value : JSON.stringify(value);
}

/** A shell word: plain when it holds only safe characters, else in single quotes. */
function shellWord(value: string): string {
  return /^[A-Za-z0-9_.-]+$/.test(value) ? value : shq(value);
}

/**
 * The env of the started services that `lw dev` gives each surface, with the configured user,
 * password, database and vhost: `LW_SERVICE_POSTGRES_URL`, `LW_SERVICE_REDIS_URL`,
 * `LW_SERVICE_RABBITMQ_URL` and `LW_SERVICE_MINIO_URL` with `LW_SERVICE_MINIO_CREDENTIALS=static`.
 * A key of the env file keeps its own name.
 * An image service gives the keys of its `env` instead (`imageServiceEnv`).
 */
export function serviceEnv(project: string, services: ComposeService[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const s of services) {
    const v = serviceSettings(project, s);
    const auth = `${encodeURIComponent(v.user)}:${encodeURIComponent(v.password)}@127.0.0.1:${s.port}`;
    if (s.kind === 'postgres') env.LW_SERVICE_POSTGRES_URL = `postgresql://${auth}/${encodeURIComponent(v.database)}`;
    else if (s.kind === 'redis') env.LW_SERVICE_REDIS_URL = `redis://127.0.0.1:${s.port}`;
    else if (s.kind === 'rabbitmq') env.LW_SERVICE_RABBITMQ_URL = `amqp://${auth}${v.vhost === '/' ? '' : `/${encodeURIComponent(v.vhost)}`}`;
    else if (s.kind === 'minio') {
      env.LW_SERVICE_MINIO_URL = `http://${auth}`;
      // The value of storage.drivers.<name>.credentials: the keys of the URL, never the AWS chain.
      env.LW_SERVICE_MINIO_CREDENTIALS = 'static';
    }
  }
  return env;
}

/** The region of the SigV4 scope. MinIO answers in `us-east-1` unless it is set otherwise. */
const BUCKET_REGION = 'us-east-1';

/** The SigV4 headers of `PUT /<bucket>` with an empty body: it signs `host`, `x-amz-content-sha256` and `x-amz-date`. */
function bucketPutHeaders(host: string, bucket: string, user: string, secret: string, at: Date): Record<string, string> {
  const headers = { 'x-amz-content-sha256': EMPTY_SHA256, 'x-amz-date': amzDate(at) };
  const creds = { accessKeyId: user, secretAccessKey: secret, region: BUCKET_REGION, service: 's3' };
  return { ...headers, authorization: sigv4(creds, { method: 'PUT', path: `/${bucket}`, headers: { host, ...headers }, payloadHash: EMPTY_SHA256 }) };
}

/** How `createBuckets` sends a request and reads the time. Tests replace both. */
export interface BucketDeps {
  fetch?: typeof fetch;
  clock?: Clock;
}

/**
 * Creates each bucket on the S3 API of `url` (`http://<user>:<password>@<host>:<port>`, the form of
 * `LW_SERVICE_MINIO_URL` and `LW_TEST_S3_URL`). A bucket that the user owns already counts as
 * created. Another answer, or no answer, throws `dev.services.bucket`.
 */
export async function createBuckets(url: string, buckets: readonly string[], deps: BucketDeps = {}): Promise<void> {
  const target = new URL(url);
  const user = decodeURIComponent(target.username);
  const secret = decodeURIComponent(target.password);
  const send = deps.fetch ?? fetch;
  for (const bucket of buckets) {
    const headers = bucketPutHeaders(target.host, bucket, user, secret, (deps.clock ?? systemClock).date());
    let res: Response;
    try {
      res = await send(`${target.protocol}//${target.host}/${bucket}`, { method: 'PUT', headers });
    } catch (cause) {
      throw new LaunchwrightError('dev.services.bucket', `Cannot reach the S3 API at ${target.host} to create the bucket ${bucket}.`, { cause, context: { bucket } });
    }
    const body = await res.text();
    if (res.ok || (res.status === 409 && body.includes('BucketAlreadyOwnedByYou'))) continue;
    throw new LaunchwrightError('dev.services.bucket', `Creating the bucket ${bucket} at ${target.host} gave HTTP ${res.status}: ${body.slice(0, 200)}`, {
      context: { bucket, status: res.status },
    });
  }
}

function serviceYaml(project: string, s: ComposeService): string[] {
  if (s.kind === 'image') return imageServiceYaml(s, s.keys!);
  const inner = DEFAULTS[s.kind].containerPort;
  const v = serviceSettings(project, s);
  const lines = [`  ${s.name}:`, `    image: ${s.image}`];
  if (s.kind === 'postgres') {
    lines.push(
      ...(s.shmSize === undefined ? [] : [`    shm_size: ${s.shmSize}`]),
      '    environment:',
      `      POSTGRES_USER: ${scalar(v.user)}`,
      `      POSTGRES_PASSWORD: ${scalar(v.password)}`,
      `      POSTGRES_DB: ${scalar(v.database)}`,
      '    ports:',
      `      - "127.0.0.1:${s.port}:${inner}"`,
      '    volumes:',
      `      - ${v.volume}:/var/lib/postgresql/data`,
      '    healthcheck:',
      `      test: ["CMD-SHELL", ${JSON.stringify(`pg_isready -U ${shellWord(v.user)}`)}]`,
    );
  } else if (s.kind === 'redis') {
    lines.push(
      '    ports:',
      `      - "127.0.0.1:${s.port}:${inner}"`,
      '    volumes:',
      `      - ${v.volume}:/data`,
      '    healthcheck:',
      '      test: ["CMD", "redis-cli", "ping"]',
    );
  } else if (s.kind === 'minio') {
    lines.push(
      '    command: ["server", "--quiet", "--console-address", ":9001", "/data"]',
      '    environment:',
      `      MINIO_ROOT_USER: ${scalar(v.user)}`,
      `      MINIO_ROOT_PASSWORD: ${scalar(v.password)}`,
      '    ports:',
      `      - "127.0.0.1:${s.port}:${inner}"`,
      `      - "127.0.0.1:${s.port + 1}:9001"`,
      '    volumes:',
      `      - ${v.volume}:/data`,
      '    healthcheck:',
      '      test: ["CMD", "curl", "-fs", "http://127.0.0.1:9000/minio/health/live"]',
    );
  } else {
    lines.push(
      '    environment:',
      `      RABBITMQ_DEFAULT_USER: ${scalar(v.user)}`,
      `      RABBITMQ_DEFAULT_PASS: ${scalar(v.password)}`,
      ...(v.vhost === '/' ? [] : [`      RABBITMQ_DEFAULT_VHOST: ${scalar(v.vhost)}`]),
      '    ports:',
      `      - "127.0.0.1:${s.port}:${inner}"`,
      `      - "127.0.0.1:${s.port + 10000}:15672"`,
      '    volumes:',
      `      - ${v.volume}:/var/lib/rabbitmq`,
      '    healthcheck:',
      '      test: ["CMD", "rabbitmq-diagnostics", "-q", "ping"]',
    );
  }
  lines.push('      interval: 2s', '      timeout: 5s', '      retries: 30');
  return lines;
}

/** The lines of a service with its `extra` keys appended. Throws `dev.services.extra` for a key that lw writes. */
function withExtra(s: ComposeService, lines: string[]): string[] {
  const extra = Object.entries(s.extra ?? {});
  const taken = extra.map(([key]) => key).filter((key) => lines.some((l) => l.startsWith(`    ${key}:`)));
  if (taken.length > 0) {
    throw new LaunchwrightError('dev.services.extra', `The extra keys ${taken.join(', ')} of service ${s.name} are keys that lw writes. Use the service keys of dev.services instead.`, {
      context: { service: s.name, keys: taken },
    });
  }
  return [...lines, ...extra.map(([key, value]) => `    ${key}: ${JSON.stringify(value)}`)];
}

/**
 * The text of `.lw/compose.yml`. The local user and password `lw`, `MINIO_LOCAL` and a configured
 * user and password are dev values for a service on 127.0.0.1, not secrets. The compose project
 * name is the project name, so worktrees share one set of services.
 */
export function renderCompose(project: string, services: ComposeService[]): string {
  const lines = ['# Written by lw services. Do not edit: change dev.services in launchwright.config.ts.', `name: ${project}`, 'services:'];
  for (const s of services) lines.push(...withExtra(s, serviceYaml(project, s)));
  const volumes = services.flatMap((s) => (s.kind === 'image' ? volumeNames(s) : [serviceSettings(project, s).volume]));
  if (volumes.length > 0) lines.push('volumes:', ...volumes.map((v) => `  ${v}:`));
  return `${lines.join('\n')}\n`;
}

export interface RunnerResult {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * Runs `docker compose <args>` in `cwd`. With `capture`, output comes back; without it, output goes
 * to the terminal. With `follow`, the command streams until the user stops it, so it has no budget.
 */
export type ComposeRunner = (args: string[], opts: { cwd: string; capture: boolean; follow?: boolean }) => Promise<RunnerResult>;

/** The real runner: `docker compose`, with `timeoutMs` as the budget of each call that does not follow. */
export function composeRunner(timeoutMs: number): ComposeRunner {
  return (args, opts) => runCompose(args, opts, timeoutMs);
}

/** The real runner with the default budget of `dev.limits.composeTimeoutMs`. */
export const dockerCompose: ComposeRunner = composeRunner(COMPOSE_TIMEOUT_MS);

function runCompose(args: string[], opts: { cwd: string; capture: boolean; follow?: boolean }, timeoutMs: number): Promise<RunnerResult> {
  return runShortCommand('docker', ['compose', ...args], {
    cwd: opts.cwd,
    capture: opts.capture,
    timeoutMs: opts.follow === true ? 'none' : timeoutMs,
    startError: (cause) => {
      const missing = cause.code === 'ENOENT';
      return new LaunchwrightError(missing ? 'dev.docker.missing' : 'dev.docker.failed', missing ? 'docker is not on PATH. Install Docker, or run lw dev --no-services.' : 'Cannot run docker compose.', { cause });
    },
  });
}

/** True when `value` (a URL or a host) points at this machine. An empty or missing value counts as local. */
export function isLoopback(value: string | undefined): boolean {
  if (value === undefined || value.trim() === '') return true;
  let host = value.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(host)) {
    try {
      host = new URL(host).hostname;
    } catch (cause) {
      throw new LaunchwrightError('dev.services.when', 'A service "when" key holds a URL that does not parse.', { cause });
    }
  }
  host = host.replace(/^\[|\]$/g, '').toLowerCase();
  return host === 'localhost' || host === '::1' || /^127\./.test(host) || host === '0.0.0.0';
}

/** True when the service must start for a run with these env file values. */
export function wanted(service: ComposeService, values: Record<string, string>): boolean {
  if (service.when === 'always') return true;
  const key = service.when.split(' ')[0]!;
  return isLoopback(values[key]);
}

/** The names of a run that pick services: `--only`, `--with` and the positional names, and `--without`. */
export interface ServiceSelection {
  surfaces?: string[];
  only?: string[];
  with?: string[];
  without?: string[];
  /** False: no service starts (`--no-services`). */
  services?: boolean;
}

/**
 * The services that a run starts: each one whose `when` holds and that `--without`
 * does not name. An optional service starts only when `--only`, `--with` or a positional name names it.
 */
export function selectServices(all: ComposeService[], sel: ServiceSelection, values: Record<string, string>): ComposeService[] {
  if (sel.services === false) return [];
  const named = new Set([...(sel.surfaces ?? []), ...(sel.only ?? []), ...(sel.with ?? [])]);
  const removed = new Set(sel.without ?? []);
  return all.filter((s) => wanted(s, values) && !removed.has(s.name) && (!s.optional || named.has(s.name)));
}

/** `lw services`: the compose file and the `docker compose` calls of one checkout. */
export class Services {
  readonly file: string;

  /** `values`: the env file values that the `{env.KEY}` of an image service names. `bucketDeps`: how `up` creates MinIO buckets. */
  constructor(
    private readonly checkout: Checkout,
    readonly project: string,
    readonly services: ComposeService[],
    private readonly runner: ComposeRunner = dockerCompose,
    private readonly ports?: PortRegistry,
    private readonly values: Record<string, string> = {},
    private readonly bucketDeps: BucketDeps = {},
  ) {
    this.file = join(checkout.root, '.lw', 'compose.yml');
  }

  /** The registry owner of a built-in service, or of one named port of an image service. */
  private owner(s: ComposeService, port?: string): string {
    return `${this.checkout.commonDir}#service#${s.name}${port === undefined ? '' : `.${port}`}`;
  }

  private owners(s: ComposeService): string[] {
    return s.keys === undefined ? [this.owner(s)] : s.keys.ports.map((p) => this.owner(s, p.name));
  }

  /**
   * The host ports of the image services: the lease of each port in the registry, and a new lease
   * for each port of `claim`. A port with no lease and no claim keeps its container port.
   */
  private async hostPorts(claim: ComposeService[]): Promise<void> {
    const image = this.services.filter((s) => s.keys !== undefined);
    if (this.ports === undefined || image.length === 0) return;
    const leases = new Map((await this.ports.list()).map((l) => [l.owner, l.port]));
    const requests = claim.flatMap((s) => (s.keys?.ports ?? []).map((p) => ({ owner: this.owner(s, p.name), port: p.container, probe: true })));
    const given = requests.length > 0 ? await this.ports.claim(requests, 'service') : {};
    for (const s of image) {
      for (const p of s.keys!.ports) p.host = given[this.owner(s, p.name)] ?? leases.get(this.owner(s, p.name)) ?? p.container;
      s.port = s.keys!.ports[0]?.host ?? 0;
    }
  }

  /** The services named in `names`, or all. Throws `dev.services.unknown` for a name the project does not have. */
  select(names: string[]): ComposeService[] {
    if (names.length === 0) return this.services;
    const known = new Map(this.services.map((s) => [s.name, s]));
    return names.map((n) => {
      const s = known.get(n);
      if (!s) {
        const list = this.services.map((x) => x.name).join(', ') || 'none';
        throw new LaunchwrightError('dev.services.unknown', `Unknown service ${n}. Services of this project: ${list}.`, { context: { service: n } });
      }
      return s;
    });
  }

  async write(): Promise<string> {
    await this.hostPorts([]);
    await writeAtomic(this.file, renderCompose(this.project, this.services));
    return this.file;
  }

  /**
   * Runs `docker compose` on the file. When an image service names env file keys, Compose reads
   * them from a private env file. Throws `dev.services.env` when a service of `starting` names a
   * key that the env file does not set.
   */
  private async run(args: string[], capture = false, starting: ComposeService[] = [], follow = false): Promise<RunnerResult> {
    const base = ['-f', this.file, '-p', this.project, ...args];
    const opts = { cwd: this.checkout.root, capture, ...(follow ? { follow: true } : {}) };
    const keys = envRefs(this.services);
    if (keys.length === 0) return this.runner(base, opts);
    const missing = envRefs(starting).filter((k) => this.values[k] === undefined);
    if (missing.length > 0) {
      throw new LaunchwrightError('dev.services.env', `The containerEnv of a service names ${missing.join(', ')}, which the env file of the run does not set.`, { context: { keys: missing } });
    }
    return withComposeEnv(this.values, keys, (file) => this.runner(['--env-file', file, ...base], opts));
  }

  private check(result: RunnerResult, what: string): RunnerResult {
    if (result.code !== 0) {
      const tail = result.stderr.trim().split('\n').slice(-20).join('\n');
      throw new LaunchwrightError('dev.services.failed', `docker compose ${what} failed with code ${result.code}.${tail ? `\n${tail}` : ''}`, { context: { code: result.code } });
    }
    return result;
  }

  /**
   * Holds each service port in the registry, writes the compose file, and starts the services.
   * Waits for their health checks, then creates the `buckets` of MinIO. A built-in kind holds its
   * port strictly. Each port of an image service gets the next free host port from its container port.
   */
  async up(names: string[] = []): Promise<void> {
    const picked = this.select(names);
    if (picked.length === 0) return;
    const builtIn = picked.filter((s) => s.keys === undefined);
    if (this.ports && builtIn.length > 0) await this.ports.claim(builtIn.map((s) => ({ owner: this.owner(s), port: s.port, strict: true })), 'service');
    await this.hostPorts(picked);
    await writeAtomic(this.file, renderCompose(this.project, this.services));
    this.check(await this.run(['up', '-d', '--wait', ...picked.map((s) => s.name)], false, picked), 'up');
    for (const s of picked) {
      const url = serviceEnv(this.project, [s]).LW_SERVICE_MINIO_URL;
      if (url !== undefined && s.buckets !== undefined) await createBuckets(url, s.buckets, this.bucketDeps);
    }
  }

  /** Stops and removes the services (all, or the named ones), and frees their ports in the registry. Volumes stay. */
  async down(names: string[] = []): Promise<void> {
    const picked = this.select(names);
    await this.write();
    if (names.length === 0) this.check(await this.run(['down']), 'down');
    else this.check(await this.run(['rm', '--stop', '--force', ...picked.map((s) => s.name)]), 'rm');
    if (this.ports) await this.ports.drop(picked.flatMap((s) => this.owners(s)));
  }

  /** `docker compose ps` output for the services. */
  async status(names: string[] = []): Promise<string> {
    const picked = this.select(names);
    await this.write();
    return this.check(await this.run(['ps', '--all', ...picked.map((s) => s.name)], true), 'ps').stdout;
  }

  /** `docker compose logs` to the terminal. */
  async logs(names: string[] = [], follow = false): Promise<void> {
    const picked = this.select(names);
    await this.write();
    this.check(await this.run(['logs', '--tail', '200', ...(follow ? ['--follow'] : []), ...picked.map((s) => s.name)], false, [], follow), 'logs');
  }
}
