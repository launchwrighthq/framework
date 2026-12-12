// The test services of `lw test`: one machine-wide Compose project `lw-test`
// with Postgres 17, RabbitMQ 4 and MinIO, one Redis 7 per checkout, and the test images of each
// checkout in a project of its own. Ports come from the port registry.
import { existsSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { LaunchwrightError, SERVICE_KINDS, type ServiceKind } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { defaultMachineDir } from '@launchwrighthq/tunnel';
import { type ComposeRunner, dockerCompose, MINIO_IMAGE, MINIO_LOCAL, type RunnerResult } from './compose.mts';
import { privateDir, withFileLock, writeAtomic } from './files.mts';
import { hostPlatform } from './host.mts';
import { PortRegistry, portsFile, type PortRequest } from './ports.mts';
import type { ProcessHost } from './process.mts';
import { imageServiceEnv } from './service-env.mts';
import { renderTestImages, type TestImage, testImageOwner, testImageServices } from './test-images.mts';

/** The Compose project name of the test services, the same on every checkout of the machine. */
export const TEST_PROJECT = 'lw-test';
/** The known kinds, from the kernel list. Any other test service names its image (`TestImage`). */
export const TEST_SERVICE_KINDS = SERVICE_KINDS;
export type TestServiceKind = ServiceKind;

/** The default seconds that `up` waits for the health checks (`testing.servicesWaitSeconds`). */
const WAIT_SECONDS = 30;
/** The default time a second checkout waits for the compose lock (`testing.servicesLockWaitMs`). */
const LOCK_WAIT_MS = 120_000;
/**
 * The first port that the registry tries for each service. Each checkout has its own Redis, so its
 * range starts clear of the shared services.
 */
const PREFERRED = { postgres: 56432, redis: 58000, rabbitmq: 56672, rabbitmqApi: 57672, minio: 59000, image: 60000 } as const;
/** The ports that a claim scans from its preferred port: room for many worktrees on one machine. */
const SCAN = 512;
const OWNER = `${TEST_PROJECT}#service#`;
const REDIS_OWNER = `${TEST_PROJECT}#redis#`;
const IMAGE_OWNER = `${TEST_PROJECT}#image#`;

/** The ports of the test services for one checkout. */
export interface TestPorts {
  postgres: number;
  rabbitmq: number;
  rabbitmqApi: number;
  /** The S3 API of MinIO. */
  minio: number;
  /** The Redis of this checkout. */
  redis: number;
}

/** A checkout that holds a Redis lease in the registry. */
export interface TestCheckout {
  root: string;
  id: string;
  port: number;
}

export interface TestServicesOptions {
  /** The machine-wide state folder (`ports.json`). The compose file goes into `<configDir>/lw-test/`. */
  configDir: string;
  /** The root folder of the checkout that runs the tests. */
  checkout: string;
  /** `docker compose`. Default: the real binary. */
  runner?: ComposeRunner;
  /** The bind check of the port registry. */
  isFree?: (port: number) => Promise<boolean>;
  /** The seconds that `up` waits for the health checks, and the health check retries at 1 s. Default `WAIT_SECONDS`. */
  waitSeconds?: number;
  /** The time a second checkout waits for the compose lock: longer than one `up` with its health checks. Default `LOCK_WAIT_MS`. */
  lockWaitMs?: number;
  /** Where the start time of this process comes from for the locks. Default: `processHost()`. */
  host?: ProcessHost;
}

/** The checkout path with symbolic links resolved, or the absolute path when it no longer exists. */
function canonical(root: string): string {
  try {
    return realpathSync(root);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return resolve(root);
    throw new LaunchwrightError('dev.checkout.path', `Cannot resolve the checkout ${root}.`, { cause });
  }
}

/** 8 hex of the SHA-256 of the checkout path: the `<checkout>` part of test database and Redis names. */
export function checkoutId(root: string): string {
  return sha256(canonical(root)).slice(0, 8);
}

/**
 * The machine-wide state folder: `LW_CONFIG_DIR`, else `$XDG_CONFIG_HOME/launchwright`, else
 * `%LOCALAPPDATA%\launchwright` on Windows and `~/.config/launchwright` on Linux and macOS.
 */
export function defaultConfigDir(env: Record<string, string | undefined>, home: string, platform = hostPlatform()): string {
  return defaultMachineDir(env, home, platform);
}

/** The env that `lw test` passes to the runners for the started services. */
export function testEnv(ports: TestPorts, kinds: readonly TestServiceKind[]): Record<string, string> {
  const env: Record<string, string> = {};
  if (kinds.includes('postgres')) env.LW_TEST_DATABASE_URL = `postgresql://lw:lw@127.0.0.1:${ports.postgres}/lw_test`;
  if (kinds.includes('redis')) env.LW_TEST_REDIS_URL = `redis://127.0.0.1:${ports.redis}`;
  if (kinds.includes('rabbitmq')) {
    env.LW_TEST_RABBITMQ_URL = `amqp://lw:lw@127.0.0.1:${ports.rabbitmq}`;
    env.LW_TEST_RABBITMQ_API_URL = `http://lw:lw@127.0.0.1:${ports.rabbitmqApi}`;
  }
  if (kinds.includes('minio')) {
    env.LW_TEST_S3_URL = `http://${MINIO_LOCAL.user}:${MINIO_LOCAL.password}@127.0.0.1:${ports.minio}`;
    env.LW_TEST_S3_CREDENTIALS = 'static';
  }
  return env;
}

function redisService(id: string): string {
  return `redis-${id}`;
}

/**
 * The text of the `lw-test` compose file. The user and password `lw` and `MINIO_LOCAL` are local
 * test defaults on 127.0.0.1, not secrets. Postgres trades durability for speed, and MinIO keeps
 * no volume: test data is disposable.
 */
export function renderTestCompose(ports: Omit<TestPorts, 'redis'>, checkouts: TestCheckout[], waitSeconds = WAIT_SECONDS): string {
  const health = ['      interval: 1s', '      timeout: 5s', `      retries: ${waitSeconds}`];
  const lines = [
    '# Written by lw test services. Do not edit.',
    `name: ${TEST_PROJECT}`,
    'services:',
    '  postgres:',
    '    image: postgres:17',
    '    command: ["postgres", "-c", "fsync=off", "-c", "synchronous_commit=off", "-c", "full_page_writes=off", "-c", "max_connections=300"]',
    '    shm_size: 1g',
    '    environment:',
    '      POSTGRES_USER: lw',
    '      POSTGRES_PASSWORD: lw',
    '      POSTGRES_DB: lw_test',
    '    ports:',
    `      - "127.0.0.1:${ports.postgres}:5432"`,
    '    volumes:',
    '      - postgres-data:/var/lib/postgresql/data',
    '    healthcheck:',
    '      test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -U lw -d lw_test"]',
    ...health,
    '  rabbitmq:',
    '    image: rabbitmq:4-management',
    '    environment:',
    '      RABBITMQ_DEFAULT_USER: lw',
    '      RABBITMQ_DEFAULT_PASS: lw',
    '    ports:',
    `      - "127.0.0.1:${ports.rabbitmq}:5672"`,
    `      - "127.0.0.1:${ports.rabbitmqApi}:15672"`,
    '    healthcheck:',
    // rabbitmq-diagnostics would run as root before the server starts and leave a root-owned
    // Erlang cookie that the server cannot read. A port check starts no Erlang node.
    '      test: ["CMD", "bash", "-c", "</dev/tcp/127.0.0.1/5672 && </dev/tcp/127.0.0.1/15672"]',
    ...health,
    '  minio:',
    `    image: ${MINIO_IMAGE}`,
    '    command: ["server", "--quiet", "/data"]',
    '    environment:',
    `      MINIO_ROOT_USER: ${MINIO_LOCAL.user}`,
    `      MINIO_ROOT_PASSWORD: ${MINIO_LOCAL.password}`,
    '      MINIO_BROWSER: "off"',
    '    ports:',
    `      - "127.0.0.1:${ports.minio}:9000"`,
    '    healthcheck:',
    '      test: ["CMD", "curl", "-fs", "http://127.0.0.1:9000/minio/health/live"]',
    ...health,
  ];
  for (const c of checkouts) {
    lines.push(
      `  ${redisService(c.id)}:`,
      '    image: redis:7-alpine',
      `    container_name: ${TEST_PROJECT}-redis-${c.id}`,
      '    command: ["redis-server", "--save", "", "--appendonly", "no"]',
      '    ports:',
      `      - "127.0.0.1:${c.port}:6379"`,
      '    healthcheck:',
      '      test: ["CMD", "redis-cli", "ping"]',
      ...health,
    );
  }
  lines.push('volumes:', '  postgres-data:');
  return `${lines.join('\n')}\n`;
}

/** `lw test services`: the `lw-test` compose file, its ports and the `docker compose` calls. */
export class TestServices {
  readonly dir: string;
  readonly file: string;
  readonly root: string;
  readonly id: string;
  /** The compose file and project of the test images of this checkout. */
  readonly imageFile: string;
  readonly imageProject: string;
  /** The seconds that `up` waits for the health checks. */
  readonly waitSeconds: number;
  private readonly lockWaitMs: number;
  private readonly runner: ComposeRunner;
  private readonly registry: PortRegistry;
  private readonly host: ProcessHost | undefined;

  constructor(opts: TestServicesOptions) {
    this.dir = join(opts.configDir, TEST_PROJECT);
    this.file = join(this.dir, 'compose.yml');
    this.root = canonical(opts.checkout);
    this.id = checkoutId(this.root);
    this.imageFile = join(this.dir, this.id, 'compose.yml');
    this.imageProject = `${TEST_PROJECT}-${this.id}`;
    this.waitSeconds = opts.waitSeconds ?? WAIT_SECONDS;
    this.lockWaitMs = opts.lockWaitMs ?? LOCK_WAIT_MS;
    this.runner = opts.runner ?? dockerCompose;
    this.host = opts.host;
    // Service leases have pid 0, so the holder is never read.
    this.registry = new PortRegistry(portsFile(opts.configDir), { holder: { pid: 0, start: null }, scan: SCAN, host: opts.host, ...(opts.isFree ? { isFree: opts.isFree } : {}) });
  }

  /** The ports of the shared services and of this checkout's Redis. The registry assigns each one once per machine. */
  async ports(): Promise<TestPorts> {
    const requests: PortRequest[] = [
      { owner: `${OWNER}postgres`, port: PREFERRED.postgres, probe: true },
      { owner: `${OWNER}rabbitmq`, port: PREFERRED.rabbitmq, probe: true },
      { owner: `${OWNER}rabbitmq-api`, port: PREFERRED.rabbitmqApi, probe: true },
      { owner: `${OWNER}minio`, port: PREFERRED.minio, probe: true },
      { owner: `${REDIS_OWNER}${this.root}`, port: PREFERRED.redis, probe: true },
    ];
    const given = await this.registry.claim(requests, 'service');
    const port = (i: number): number => given[requests[i]!.owner]!;
    return { postgres: port(0), rabbitmq: port(1), rabbitmqApi: port(2), minio: port(3), redis: port(4) };
  }

  /** The checkouts with a Redis lease, in registry order. */
  async checkouts(): Promise<TestCheckout[]> {
    return (await this.registry.list())
      .filter((l) => l.owner.startsWith(REDIS_OWNER))
      .map((l) => {
        const root = l.owner.slice(REDIS_OWNER.length);
        return { root, id: checkoutId(root), port: l.port };
      });
  }

  /**
   * Runs `fn` while this process holds `<configDir>/lw-test/compose.lock`. Every checkout of the
   * machine writes the one compose file, so a write and its compose call run alone: a second
   * checkout never drops a Redis from the file or races another `up`.
   */
  private async locked<T>(fn: () => Promise<T>): Promise<T> {
    await privateDir(this.dir);
    return withFileLock(join(this.dir, 'compose.lock'), fn, { timeoutMs: this.lockWaitMs, host: this.host });
  }

  private async write(): Promise<TestPorts> {
    const ports = await this.ports();
    await privateDir(this.dir);
    await writeAtomic(this.file, renderTestCompose(ports, await this.checkouts(), this.waitSeconds));
    return ports;
  }

  private async run(args: string[], what: string, capture = false, project: { file: string; name: string } = { file: this.file, name: TEST_PROJECT }): Promise<RunnerResult> {
    const result = await this.runner(['-f', project.file, '-p', project.name, ...args], { cwd: this.dir, capture });
    if (result.code !== 0) {
      const tail = result.stderr.trim().split('\n').slice(-20).join('\n');
      throw new LaunchwrightError('dev.services.failed', `docker compose ${what} of the ${project.name} services failed with code ${result.code}.${tail ? `\n${tail}` : ''}`, {
        context: { code: result.code },
      });
    }
    return result;
  }

  private names(kinds: readonly TestServiceKind[]): string[] {
    return kinds.map((k) => (k === 'redis' ? redisService(this.id) : k));
  }

  /**
   * Starts the services of `kinds` and the test `images` of this checkout, waits up to
   * `waitSeconds` for their health checks, and returns their env.
   */
  async up(kinds: readonly TestServiceKind[], images: readonly TestImage[] = []): Promise<Record<string, string>> {
    return this.locked(async () => {
      const ports = await this.write();
      const env: Record<string, string> = {};
      if (kinds.length > 0) {
        await this.run(['up', '-d', '--wait', '--wait-timeout', String(this.waitSeconds), ...this.names(kinds)], 'up', true);
        Object.assign(env, testEnv(ports, kinds));
      }
      if (images.length > 0) Object.assign(env, await this.upImages(images));
      return env;
    });
  }

  /** Writes the compose file of the test images with registry ports, starts them, and returns their `env` keys. */
  private async upImages(images: readonly TestImage[]): Promise<Record<string, string>> {
    const owner = (service: string, port: string): string => testImageOwner(IMAGE_OWNER, this.root, service, port);
    const requests = images.flatMap((i) => Object.keys(i.ports).map((port) => ({ owner: owner(i.name, port), port: PREFERRED.image, probe: true })));
    const given = requests.length > 0 ? await this.registry.claim(requests, 'service') : {};
    const services = testImageServices(images, (service, port) => given[owner(service, port)]!);
    await privateDir(join(this.dir, this.id));
    await writeAtomic(this.imageFile, renderTestImages(this.imageProject, services));
    const project = { file: this.imageFile, name: this.imageProject };
    await this.run(['up', '-d', '--wait', '--wait-timeout', String(this.waitSeconds), ...images.map((i) => i.name)], 'up', true, project);
    return imageServiceEnv(services, {});
  }

  /** The env of the services of `kinds` without a start, for a caller that knows they run. */
  async env(kinds: readonly TestServiceKind[]): Promise<Record<string, string>> {
    return testEnv(await this.ports(), kinds);
  }

  /**
   * Stops and removes every `lw-test` service of the machine and the test images of this checkout.
   * The ports and the Postgres volume stay.
   */
  async down(): Promise<void> {
    await this.locked(async () => {
      await this.write();
      const all = ['postgres', 'rabbitmq', 'minio', ...(await this.checkouts()).map((c) => redisService(c.id))];
      await this.run(['rm', '--stop', '--force', ...all], 'rm');
      if (existsSync(this.imageFile)) await this.run(['down'], 'down', false, { file: this.imageFile, name: this.imageProject });
    });
  }

  /** `docker compose ps` output of the `lw-test` services. */
  async status(): Promise<string> {
    return this.locked(async () => {
      await this.write();
      return (await this.run(['ps', '--all'], 'ps', true)).stdout;
    });
  }

  /** Removes the Redis container, the test images and their leases of a checkout, for `lw test gc`. */
  async removeCheckout(root: string): Promise<void> {
    const found = (await this.checkouts()).find((c) => c.root === root);
    if (!found) return;
    await this.locked(async () => {
      await this.write();
      await this.run(['rm', '--stop', '--force', redisService(found.id)], 'rm');
      const imageFile = join(this.dir, found.id, 'compose.yml');
      if (existsSync(imageFile)) await this.run(['down'], 'down', false, { file: imageFile, name: `${TEST_PROJECT}-${found.id}` });
      const images = (await this.registry.list()).filter((l) => l.owner.startsWith(`${IMAGE_OWNER}${root}#`)).map((l) => l.owner);
      await this.registry.drop([`${REDIS_OWNER}${root}`, ...images]);
    });
  }
}
