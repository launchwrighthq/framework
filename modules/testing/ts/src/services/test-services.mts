// The test services of a run. `lw test` calls `ensureServices` when the plan has the
// integration tier, and passes the env it gives to both runners. The `dev` module owns the
// Compose project `lw-test` and the port registry; this file loads it only when a run needs it.
import { randomInt } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { ComposeRunner, PortRegistry, portsFile, TestImage, TestServiceKind, TestServices } from '@launchwrighthq/dev';
import { LaunchwrightError, messageOf, optionalPeer, SERVICE_KINDS } from '@launchwrighthq/kernel';
import pg from 'pg';
import { parse as parseToml } from 'smol-toml';
import type { TestImageService } from '../config.mts';
import type { Plan } from './record.mts';
import { ancestorWith, tierOf } from './tiers.mts';

/** The known kinds of test service, in the order of a services list: the kernel list. */
export const TEST_SERVICE_KINDS: readonly TestServiceKind[] = SERVICE_KINDS;

/** An entry of `testing.services`: a known kind, or a service of any image. */
export type ConfiguredService = TestServiceKind | TestImageService;

/** The test images of `testing.services`, in the form that `TestServices.up` takes. */
export function configuredImages(configured: readonly ConfiguredService[]): TestImage[] {
  return configured
    .filter((s): s is TestImageService => typeof s !== 'string')
    .map((s) => ({ name: s.name, image: s.image, ports: s.ports, env: s.env, containerEnv: s.containerEnv, ...(s.health ? { health: s.health.cmd } : {}) }));
}

/** The known kinds of `testing.services`. */
export function configuredKinds(configured: readonly ConfiguredService[]): TestServiceKind[] {
  return configured.filter((s): s is TestServiceKind => typeof s === 'string');
}

/** The part of `@launchwrighthq/dev` that the test services use. */
export interface DevApi {
  TestServices: typeof TestServices;
  PortRegistry: typeof PortRegistry;
  portsFile: typeof portsFile;
  defaultConfigDir(env: Record<string, string | undefined>, home: string): string;
  /** Creates each bucket on the S3 API of a URL with the keys in its user part. A bucket that exists stays. */
  createBuckets(url: string, buckets: readonly string[]): Promise<void>;
}

export interface ServicesOptions {
  /** `docker compose`. Default: the real binary. */
  runner?: ComposeRunner | undefined;
  /** The machine-wide state folder. Default: `LW_CONFIG_DIR`, else `~/.config/launchwright`. */
  configDir?: string;
  /** Loads `@launchwrighthq/dev`. Tests replace it. */
  loadDev?: () => Promise<DevApi>;
  /** `DEVBOX_TOKENS` and `LW_TEST_DATABASE_URL` come from here. Default: the process env. */
  env?: Record<string, string | undefined>;
  /** Reads `server_version_num` of the test Postgres. Tests replace it. */
  serverVersion?: (url: string) => Promise<number>;
  /** `testing.services`: the services that a plan with integration tests starts beyond the manifest services. */
  configured?: readonly ConfiguredService[];
  /** `testing.buckets`: the buckets that a run creates on its MinIO. */
  buckets?: readonly string[];
  /** `testing.servicesWaitSeconds`. Default: the default of the dev module. */
  waitSeconds?: number;
  /** `testing.servicesLockWaitMs`. Default: the default of the dev module. */
  lockWaitMs?: number;
}

export function servicesOf(manifest: string): TestServiceKind[] {
  const parsed = parseToml(readFileSync(manifest, 'utf8')) as { testing?: { services?: unknown } };
  const listed = parsed.testing?.services ?? [];
  if (!Array.isArray(listed) || listed.some((s) => !TEST_SERVICE_KINDS.includes(s as TestServiceKind))) {
    throw new LaunchwrightError('testing.services', `${manifest}: [testing] services must be a list of ${TEST_SERVICE_KINDS.join(', ')}.`, { context: { manifest } });
  }
  return listed as TestServiceKind[];
}

/** Every `modules/*\/module.toml` of the framework workspace. */
function workspaceManifests(root: string): string[] {
  const dir = join(root, 'modules');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .sort()
    .map((name) => join(dir, name, 'module.toml'))
    .filter((file) => existsSync(file));
}

/** The real folder of `node_modules/<name>` in `root` or a parent folder, or null. */
function packageDir(root: string, name: string): string | null {
  for (let dir = resolve(root); ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
    if (dirname(dir) === dir) return null;
  }
}

/**
 * The `module.toml` of each `@launchwrighthq/*` dependency of the project's `package.json`, as the
 * CLI resolves them: the package folder (a published package carries its manifest), else its
 * parent (`modules/<m>/ts` in the framework repo).
 */
function installedManifests(root: string): string[] {
  const file = join(root, 'package.json');
  if (!existsSync(file)) return [];
  const pkg = JSON.parse(readFileSync(file, 'utf8')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((n) => n.startsWith('@launchwrighthq/'));
  const out: string[] = [];
  for (const name of names) {
    const dir = packageDir(root, name);
    const manifest = dir === null ? undefined : [join(dir, 'module.toml'), join(dirname(dir), 'module.toml')].find((f) => existsSync(f));
    if (manifest) out.push(manifest);
  }
  return out;
}

/** The `module.toml` of every module of the framework workspace and of every installed module of a project. */
export function moduleManifests(root: string): string[] {
  return [...new Set([...workspaceManifests(root), ...installedManifests(root)])];
}

/**
 * The services that the modules of the checkout need: the `[testing] services` of every module of
 * the framework workspace and of every installed module of a project. When no module manifest can
 * be read, every kind: a run never misses a service for want of a manifest.
 */
export function installedServices(root: string): TestServiceKind[] {
  const manifests = moduleManifests(root);
  if (manifests.length === 0) return [...TEST_SERVICE_KINDS];
  const wanted = new Set(manifests.flatMap(servicesOf));
  return TEST_SERVICE_KINDS.filter((k) => wanted.has(k));
}

/**
 * The test services of a plan. With the integration tier, each planned module gives its
 * `[testing] services`. Each integration test file in `plan.files` gives the services of its module,
 * also when the tiers lack integration (`lw test --failed` re-runs such a file). A package or file
 * outside a framework module (a project app) gets `installedServices`. A plan with integration tests
 * also gets the `configured` services of `testing.services`.
 */
export function plannedServices(plan: Plan, root: string, configured: readonly ConfiguredService[] = []): TestServiceKind[] {
  const folders = integrationFolders(plan, root);
  const wanted = new Set<TestServiceKind>();
  for (const folder of folders) {
    const moduleDir = ancestorWith(folder, 'module.toml');
    const kinds = moduleDir !== null && moduleDir.startsWith(resolve(root)) ? servicesOf(join(moduleDir, 'module.toml')) : installedServices(root);
    for (const kind of kinds) wanted.add(kind);
  }
  if (folders.length > 0) for (const kind of configuredKinds(configured)) wanted.add(kind);
  return TEST_SERVICE_KINDS.filter((k) => wanted.has(k));
}

/** The folders of the integration tests of a plan: each planned package with the tier, and each planned integration file. */
function integrationFolders(plan: Plan, root: string): string[] {
  return [
    ...(plan.tiers.includes('integration') ? plan.packages.map((p) => resolve(root, p.dir)) : []),
    ...plan.files.filter((f) => tierOf(f) === 'integration').map((f) => dirname(resolve(root, f))),
  ];
}

/** The test images of `testing.services` that a plan starts: all of them when it has integration tests. */
export function plannedImages(plan: Plan, root: string, configured: readonly ConfiguredService[] = []): TestImage[] {
  return integrationFolders(plan, root).length > 0 ? configuredImages(configured) : [];
}

/** The checkout of a folder: the nearest folder with `.git`, else the folder itself. */
export function checkoutOf(cwd: string = process.cwd()): string {
  return realpathSync(ancestorWith(cwd, '.git') ?? cwd);
}

const loadDevModule = async (): Promise<DevApi> => (await import('@launchwrighthq/dev')) as unknown as DevApi;

/** `@launchwrighthq/dev`, or `testing.services` that names the install command. */
export async function devApi(load: () => Promise<DevApi> = loadDevModule): Promise<DevApi> {
  const dev = await optionalPeer('@launchwrighthq/dev', load);
  if (dev === undefined) throw new LaunchwrightError('testing.services', 'The test services need the dev module: it owns the lw-test Compose project. Run lw add dev.');
  return dev;
}

/** The `lw-test` services of the checkout at `root`. */
export async function testServices(root: string, opts: ServicesOptions = {}): Promise<TestServices> {
  const dev = await devApi(opts.loadDev);
  const configDir = opts.configDir ?? dev.defaultConfigDir(process.env, homedir());
  return new dev.TestServices({
    configDir,
    checkout: root,
    ...(opts.runner ? { runner: opts.runner } : {}),
    ...(opts.waitSeconds !== undefined ? { waitSeconds: opts.waitSeconds } : {}),
    ...(opts.lockWaitMs !== undefined ? { lockWaitMs: opts.lockWaitMs } : {}),
  });
}

/** Starts `kinds` and `images`, and turns a Docker or health check failure into `testing.services` with the fix. */
export async function startServices(services: TestServices, kinds: readonly TestServiceKind[], images: readonly TestImage[] = []): Promise<Record<string, string>> {
  try {
    return await services.up(kinds, images);
  } catch (cause) {
    const code = (cause as { code?: string }).code;
    if (code === 'dev.docker.missing') {
      throw new LaunchwrightError('testing.services', 'Docker is not on PATH. Install Docker and start it, then run lw test services up.', { cause });
    }
    if (code === 'dev.services.failed') {
      throw new LaunchwrightError(
        'testing.services',
        `The test services (${[...kinds, ...images.map((i) => i.name)].join(', ')}) did not start in ${services.waitSeconds} s.\n${messageOf(cause)}\nRun lw test services status, fix the service, then run lw test services up.`,
        { cause },
      );
    }
    throw cause;
  }
}

/**
 * The env of the test services of a run: starts the services of `plannedServices` and gives
 * `LW_TEST_DATABASE_URL`, `LW_TEST_REDIS_URL`, `LW_TEST_RABBITMQ_URL` (with
 * `LW_TEST_RABBITMQ_API_URL`), `LW_TEST_S3_URL` (with `LW_TEST_S3_CREDENTIALS=static`), `LW_TEST_CHECKOUT` and `LW_TEST_RUN_ID`. A plan with no
 * integration test and no listed service starts nothing and gives `{}`. With MinIO, it creates the
 * `buckets` on the MinIO of the run, the Compose one or the one of devbox.
 */
export async function ensureServices(plan: Plan, root: string, opts: ServicesOptions = {}): Promise<Record<string, string>> {
  const kinds = plannedServices(plan, root, opts.configured);
  const images = plannedImages(plan, root, opts.configured);
  if (kinds.length === 0 && images.length === 0) return {};
  const devbox = devboxServices(kinds, opts.env ?? process.env);
  let env: Record<string, string>;
  if (devbox !== null) {
    if (images.length > 0) throw devboxImages(images);
    // The broker is shared by every workspace, and a pid repeats across containers: the run id
    // adds 6 random digits, so each run gets its own vhosts.
    env = { ...devbox, LW_TEST_CHECKOUT: root, LW_TEST_RUN_ID: `p${process.pid}${String(randomInt(1_000_000)).padStart(6, '0')}` };
  } else {
    const services = await testServices(root, opts);
    env = { ...(await startServices(services, kinds, images)), LW_TEST_CHECKOUT: services.root, LW_TEST_RUN_ID: `p${process.pid}` };
  }
  const url = env.LW_TEST_DATABASE_URL;
  if (kinds.includes('postgres') && url !== undefined) await checkPostgresVersion(url, root, opts.serverVersion ?? readServerVersion);
  const s3 = env.LW_TEST_S3_URL;
  // The value of storage.drivers.<name>.credentials: a test uses the keys of the URL, never the AWS chain.
  if (s3 !== undefined) env.LW_TEST_S3_CREDENTIALS = 'static';
  const buckets = opts.buckets ?? [];
  if (s3 !== undefined && buckets.length > 0) await (await devApi(opts.loadDev)).createBuckets(s3, buckets);
  return env;
}

/** A devbox workspace runs only the known kinds, which its host gives. */
function devboxImages(images: readonly TestImage[]): LaunchwrightError {
  const names = images.map((i) => i.name).join(', ');
  return new LaunchwrightError(
    'testing.services',
    `testing.services names the image services ${names}, and a devbox workspace starts only ${TEST_SERVICE_KINDS.join(', ')}. Run the tests that need them on the local target.`,
    { context: { services: names } },
  );
}

/**
 * The services of a devbox workspace, or null outside one. A workspace has
 * `DEVBOX_TOKENS`. devbox gives its Postgres in `LW_TEST_DATABASE_URL` (`DEVBOX_SERVICE_ENV`) only
 * when `DEVBOX_SERVICES` names `postgres`, so a plan that needs Postgres without that URL fails with
 * `testing.services`. Redis runs in the workspace on 127.0.0.1:6379. The shared broker is forwarded
 * to 127.0.0.1:5672 and its HTTP API to 15672, with the user `guest`. devbox starts a MinIO per run
 * and gives its endpoint and keys in the `DEVBOX_S3_ENV` variables. Nothing starts here.
 */
export function devboxServices(kinds: readonly TestServiceKind[], env: Record<string, string | undefined>): Record<string, string> | null {
  if (!env.DEVBOX_TOKENS) return null;
  const db = env.LW_TEST_DATABASE_URL;
  const out: Record<string, string> = {};
  if (kinds.includes('postgres')) {
    if (!db) {
      throw new LaunchwrightError(
        'testing.services',
        'This devbox workspace has no Postgres: LW_TEST_DATABASE_URL is not set. A module that lists postgres in [testing] services makes lw test targets sync name postgres in DEVBOX_SERVICES. Run lw test targets sync and commit .devbox/config.env.',
      );
    }
    // devbox gives a SQLAlchemy URL (`postgresql+psycopg://`); both runners read `postgresql://`.
    out.LW_TEST_DATABASE_URL = db.replace(/^postgres(?:ql)?\+[A-Za-z0-9]+:\/\//, 'postgresql://');
  }
  if (kinds.includes('redis')) out.LW_TEST_REDIS_URL = 'redis://127.0.0.1:6379';
  if (kinds.includes('rabbitmq')) {
    out.LW_TEST_RABBITMQ_URL = 'amqp://guest:guest@127.0.0.1:5672';
    out.LW_TEST_RABBITMQ_API_URL = 'http://guest:guest@127.0.0.1:15672';
  }
  if (kinds.includes('minio')) out.LW_TEST_S3_URL = devboxS3Url(env);
  return out;
}

/**
 * The variables that devbox exports the MinIO of a run under (`DEVBOX_SERVICE_ENV`), by devbox
 * service name. `lw test targets sync` writes them, and `devboxS3Url` reads them.
 */
export const DEVBOX_S3_ENV = {
  minio: 'LW_TEST_S3_ENDPOINT',
  'minio-access-key': 'LW_TEST_S3_ACCESS_KEY',
  'minio-secret-key': 'LW_TEST_S3_SECRET_KEY',
} as const;

/** `LW_TEST_S3_URL` from the endpoint and the keys of the devbox MinIO: the keys go in the user part. */
export function devboxS3Url(env: Record<string, string | undefined>): string {
  const endpoint = env[DEVBOX_S3_ENV.minio];
  const key = env[DEVBOX_S3_ENV['minio-access-key']];
  const secret = env[DEVBOX_S3_ENV['minio-secret-key']];
  if (!endpoint || !key || !secret) {
    throw new LaunchwrightError(
      'testing.services',
      `This devbox workspace has no MinIO: ${Object.values(DEVBOX_S3_ENV).join(', ')} are not all set. A module that lists minio in [testing] services makes lw test targets sync name minio in DEVBOX_SERVICES. Run lw test targets sync and commit .devbox/config.env.`,
    );
  }
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch (cause) {
    throw new LaunchwrightError('testing.services', `${DEVBOX_S3_ENV.minio} of the devbox MinIO is not a URL.`, { cause });
  }
  url.username = encodeURIComponent(key);
  url.password = encodeURIComponent(secret);
  return url.href.replace(/\/$/, '');
}

/** `server_version_num` of the Postgres at `url`, for example 160004 for 16.4. */
async function readServerVersion(url: string): Promise<number> {
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
    const r = await client.query<{ server_version_num: string }>('SHOW server_version_num');
    return Number(r.rows[0]?.server_version_num);
  } catch (cause) {
    throw new LaunchwrightError('testing.services', `cannot read the version of the test Postgres: ${messageOf(cause)}`, { cause });
  } finally {
    await client.end();
  }
}

/**
 * Fails with `testing.services` when the test Postgres is older than the highest
 * `module.toml [testing] postgres = "<major>"` of the installed modules. No module with the key
 * means no minimum, and no query.
 */
export async function checkPostgresVersion(url: string, root: string, serverVersion: (url: string) => Promise<number>): Promise<void> {
  let need: { module: string; major: number } | null = null;
  for (const manifest of moduleManifests(root)) {
    const parsed = parseToml(readFileSync(manifest, 'utf8')) as { name?: unknown; testing?: { postgres?: unknown } };
    const min = parsed.testing?.postgres;
    if (min === undefined) continue;
    if (typeof min !== 'string' || !/^\d+$/.test(min)) {
      throw new LaunchwrightError('testing.services', `${manifest}: [testing] postgres must be a major version as a string, for example "16".`, { context: { manifest } });
    }
    const module = typeof parsed.name === 'string' ? parsed.name : basename(dirname(manifest));
    if (need === null || Number(min) > need.major) need = { module, major: Number(min) };
  }
  if (need === null) return;
  const num = await serverVersion(url);
  const major = Math.floor(num / 10_000);
  if (!Number.isFinite(major) || major < need.major) {
    throw new LaunchwrightError(
      'testing.services',
      `module ${need.module} needs Postgres ${need.major} or later (module.toml [testing] postgres), and the test Postgres is ${major} (server_version_num ${num}). Use a newer test Postgres.`,
      { context: { module: need.module, need: need.major, server: num } },
    );
  }
}
