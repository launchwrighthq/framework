// `lw test targets sync`: writes `.devbox/config.env` from the testing config
// and the module manifests, writes `.devbox/exclude` once, and pins the devbox client in the
// devDependencies of `package.json`. devbox reads the file as data, so every value here is plain
// text. `steps-sync.mts` writes `.devbox/steps`.
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse as parseToml } from 'smol-toml';
import type { TestServiceKind } from './dev-api.mts';
import type { TestingConfig } from '../config.mts';
import { CLIENT_BIN, CLIENT_PACKAGE, clientSpec, findClient, MIN_CLIENT_VERSION } from '../drivers/target/devbox-client.mts';
import { configuredKinds, DEVBOX_S3_ENV, moduleManifests, servicesOf, TEST_SERVICE_KINDS } from './test-services.mts';
import { vitestMainFiles } from './vitest-main-files.mts';

/** The path of the devbox project config, from the project root. */
export const DEVBOX_CONFIG = '.devbox/config.env';

/** The rsync exclude list that devbox 6.0.0 requires, from the project root. The project owns it. */
export const DEVBOX_EXCLUDE = '.devbox/exclude';

/** The first text of `.devbox/exclude`. devbox excludes `node_modules`, `.venv`, `.env*` and `/vendor/` itself. */
export const EXCLUDE_START = [
  '# rsync patterns for files that must not reach the devbox workspace.',
  '# lw test targets sync wrote this file once. The project owns it now.',
  '/.lw/',
  '',
].join('\n');

/**
 * The variables that devbox exports each test service under (`DEVBOX_SERVICE_ENV`), by devbox
 * service name: the names the fixtures read. MinIO gives an endpoint and two keys, and
 * `DEVBOX_ENVIRONMENT` joins them into `LW_TEST_S3_URL`.
 */
const SERVICE_ENV: Readonly<Record<TestServiceKind, Readonly<Record<string, string>>>> = {
  postgres: { postgres: 'LW_TEST_DATABASE_URL' },
  redis: { redis: 'LW_TEST_REDIS_URL' },
  rabbitmq: { rabbitmq: 'LW_TEST_RABBITMQ_URL' },
  minio: DEVBOX_S3_ENV,
};

/** The `DEVBOX_SERVICE_ENV` pairs of `services`. */
function serviceEnv(services: readonly TestServiceKind[]): string {
  return services.flatMap((k) => Object.entries(SERVICE_ENV[k]).map(([name, variable]) => `${name}=${variable}`)).join(' ');
}

/** The `DEVBOX_ENVIRONMENT` assignment of `LW_TEST_S3_URL`: the keys of the run's MinIO in the user part of its endpoint. */
const S3_URL = `LW_TEST_S3_URL=http://$${DEVBOX_S3_ENV['minio-access-key']}:$${DEVBOX_S3_ENV['minio-secret-key']}@$\{${DEVBOX_S3_ENV.minio}#http://}`;

/** The root lockfiles that the devbox default setup (`devbox_install_locks`) installs. */
const LOCKFILES: readonly string[] = ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'uv.lock'];

/** The folder that `playwright install` writes the browsers to on Linux. */
const PLAYWRIGHT_CACHE = '~/.cache/ms-playwright';

function problem(message: string, context: Record<string, unknown> = {}): LaunchwrightError {
  return new LaunchwrightError('testing.targets', message, { context });
}

function readToml(file: string): Record<string, unknown> {
  try {
    return parseToml(readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch (cause) {
    throw new LaunchwrightError('testing.targets', `${file} is not valid TOML. Fix the file, then run lw test targets sync again.`, { cause, context: { file } });
  }
}

/** `DEVBOX_PROJECT`: the name of `package.json`, else of `pyproject.toml`, in the characters devbox allows. */
function projectName(root: string): string {
  let name: unknown;
  if (existsSync(join(root, 'package.json'))) name = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name?: unknown }).name;
  if (typeof name !== 'string' && existsSync(join(root, 'pyproject.toml'))) name = (readToml(join(root, 'pyproject.toml')).project as { name?: unknown } | undefined)?.name;
  if (typeof name !== 'string' || name === '') throw problem(`${root} has no project name. Set name in package.json or [project] name in pyproject.toml.`, { root });
  return name.replace(/^@/, '').replace(/[^A-Za-z0-9._-]+/g, '-');
}

/**
 * The devbox token of a `[testing] binaries` entry: `name` or `name=version`. devbox checks a
 * version as a part of `name --version`, so only an exact pin keeps its version.
 */
export function requiresToken(entry: string, manifest: string): string {
  const text = entry.trim();
  const pinned = /^([A-Za-z0-9._+~/-]+)\s*==?\s*([A-Za-z0-9._:+~-]+)$/.exec(text);
  if (pinned) return `${pinned[1]}=${pinned[2]}`;
  const ranged = /^([A-Za-z0-9._+~/-]+)\s*(?:(?:[<>!~^]=?|=)\s*[A-Za-z0-9._:+~*, <>=-]*)?$/.exec(text);
  if (ranged && !(ranged[1] as string).startsWith('-')) return ranged[1] as string;
  throw problem(`${manifest}: [testing] binaries entry "${entry}" is no binary name with an optional version. Use for example "ffmpeg" or "ffmpeg>=6".`, { manifest, entry });
}

/**
 * The binaries that `playwright install chromium` puts in the Playwright cache. The process guard
 * allows them by these names. devbox checks the token `playwright-deps` (the system libraries of
 * the browsers), and `DEVBOX_SETUP` installs the browsers.
 */
export const PLAYWRIGHT_BINARIES: readonly string[] = ['chrome-headless-shell', 'ffmpeg-linux'];

/** The devbox token of a Playwright browser binary. */
export const PLAYWRIGHT_TOKEN = 'playwright-deps';

/** The `DEVBOX_REQUIRES` token of a `[testing] binaries` entry: `playwright-deps` for a Playwright browser binary. */
function devboxToken(entry: string, manifest: string): string {
  const token = requiresToken(entry, manifest);
  return PLAYWRIGHT_BINARIES.includes(token.split('=')[0] as string) ? PLAYWRIGHT_TOKEN : token;
}

function binariesOf(manifest: string): string[] {
  const listed = (readToml(manifest).testing as { binaries?: unknown } | undefined)?.binaries ?? [];
  if (!Array.isArray(listed) || listed.some((b) => typeof b !== 'string')) throw problem(`${manifest}: [testing] binaries must be a list of strings.`, { manifest });
  return (listed as string[]).map((b) => devboxToken(b, manifest));
}

/** The sorted `DEVBOX_REQUIRES` tokens of the manifests and of the `testing.binaries` entries. */
function tokensOf(manifests: string[], binaries: string[]): string[] {
  const fromConfig = binaries.map((b) => devboxToken(b, 'testing.binaries of the project config'));
  return [...new Set([...manifests.flatMap(binariesOf), ...fromConfig])].sort();
}

/** The `DEVBOX_REQUIRES` tokens of the full suite: every module manifest and `testing.binaries`. */
export function fullRequires(root: string, cfg: TestingConfig): string[] {
  return tokensOf(moduleManifests(root), cfg.binaries);
}

/**
 * The command that installs the Playwright browsers in the workspace. The framework repo runs the
 * Playwright of its `qa` package, as `tools/repo/gate.sh` says. A project runs its own.
 */
function browserInstall(root: string): string {
  const qa = join(root, 'modules', 'qa', 'ts', 'package.json');
  if (existsSync(qa)) return `pnpm --filter ${(JSON.parse(readFileSync(qa, 'utf8')) as { name: string }).name} exec playwright install chromium`;
  return existsSync(join(root, 'pnpm-lock.yaml')) ? 'pnpm exec playwright install chromium' : 'npx playwright install chromium';
}

function value(v: string | number): string {
  const text = String(v);
  if (/[\n"]/.test(text)) throw problem(`a ${DEVBOX_CONFIG} value holds a newline or a double quote: ${text}`);
  return /\s/.test(text) ? `"${text}"` : text;
}

/** The test services that the module manifests of the project and `testing.services` list, in `TEST_SERVICE_KINDS` order. */
function servicesOfProject(root: string, configured: readonly TestServiceKind[]): TestServiceKind[] {
  const listed = new Set([...moduleManifests(root).flatMap(servicesOf), ...configured]);
  return TEST_SERVICE_KINDS.filter((k) => listed.has(k));
}

/**
 * `DEVBOX_ENVIRONMENT`: the shell line that a devbox gate runs after it starts the services and
 * before the first step. It gives the steps what `lw test` gave its runners. The host gives a
 * SQLAlchemy URL (`postgresql+psycopg://`), and both runners read `postgresql://`. The queue
 * fixtures make one vhost per worker through the management API of the host's broker, which the
 * workspace reaches on 127.0.0.1:15672. A pid repeats across workspaces, so the run id of those
 * vhosts adds a random number. The process guard reads `testing.binaries` from `LW_TEST_BINARIES`,
 * and the env guard reads `testing.passEnv` from `LW_TEST_PASS_ENV`.
 */
function environment(services: readonly TestServiceKind[], binaries: readonly string[], passEnv: readonly string[], project: readonly string[]): string {
  const vars = [
    'LW_TEST_RUN_ID=p$$$RANDOM',
    ...(services.includes('postgres') ? ['LW_TEST_DATABASE_URL=${LW_TEST_DATABASE_URL/#postgresql+psycopg:/postgresql:}'] : []),
    ...(services.includes('rabbitmq') ? ['LW_TEST_RABBITMQ_API_URL=http://guest:guest@127.0.0.1:15672'] : []),
    ...(services.includes('minio') ? [S3_URL] : []),
    ...(binaries.length > 0 ? [`LW_TEST_BINARIES=${binaries.join(',')}`] : []),
    ...(passEnv.length > 0 ? [`LW_TEST_PASS_ENV=${passEnv.join(',')}`] : []),
    ...project,
  ];
  return `export ${vars.join(' ')}`;
}

/** The path and the text of `.devbox/config.env` for the project at `root`. */
export function syncTargets(root: string, cfg: TestingConfig): { path: string; content: string } {
  const devbox = cfg.targets.devbox ?? {};
  const lockfiles = LOCKFILES.filter((file) => existsSync(join(root, file)));
  if (lockfiles.length === 0) throw problem(`${root} has no lockfile, so devbox cannot install the dependencies. Commit pnpm-lock.yaml, package-lock.json, yarn.lock or uv.lock.`, { root });
  const requires = fullRequires(root, cfg);
  const browsers = requires.includes(PLAYWRIGHT_TOKEN);
  const outputs = [...new Set([...(browsers ? [PLAYWRIGHT_CACHE] : []), ...(devbox.setupOutputs ?? [])])];
  const services = servicesOfProject(root, configuredKinds(cfg.services));
  const setup = [
    ...(devbox.prepare === undefined ? [] : [devbox.prepare]),
    'devbox_install_locks',
    ...(devbox.setup === undefined ? [] : [devbox.setup]),
    ...(browsers ? [browserInstall(root)] : []),
  ];
  const inputs = [...new Set([...lockfiles, ...(devbox.setupInputs ?? [])])];
  const forward = [...new Set(devbox.forwardEnv ?? [])];
  const { image, provision } = cfg.targets['devbox-runpod'] ?? {};
  const pairs: Array<[string, string | number]> = [
    ['DEVBOX_PROJECT', projectName(root)],
    // Written only when set: unset, the devbox client asks each host for what it can grant.
    ...(devbox.wantTokens === undefined ? [] : [['DEVBOX_WANT_TOKENS', devbox.wantTokens] as [string, number]]),
    ...(devbox.minTokens === undefined ? [] : [['DEVBOX_MIN_TOKENS', devbox.minTokens] as [string, number]]),
    // Unset, devbox runs its default install of the lockfiles that DEVBOX_SETUP_INPUTS names.
    ...(setup.length > 1 ? [['DEVBOX_SETUP', setup.join(' && ')] as [string, string]] : []),
    // devbox skips the setup while these files are unchanged and every output exists.
    ['DEVBOX_SETUP_INPUTS', inputs.join(' ')],
    // A CI cache restore without one of these would skip the setup and leave the output missing.
    ...(outputs.length > 0 ? [['DEVBOX_SETUP_OUTPUTS', outputs.join(' ')] as [string, string]] : []),
    ...(requires.length > 0 ? [['DEVBOX_REQUIRES', requires.join(' ')] as [string, string]] : []),
    ...(services.length > 0
      ? [
          ['DEVBOX_SERVICES', services.join(' ')] as [string, string],
          ['DEVBOX_SERVICE_ENV', serviceEnv(services)] as [string, string],
        ]
      : []),
    ['DEVBOX_ENVIRONMENT', environment(services, cfg.binaries, cfg.passEnv, devbox.environment ?? [])],
    ['DEVBOX_VITEST_MAIN_FILES', vitestMainFiles(root).join(' ')],
    ...(forward.length > 0 ? [['DEVBOX_FORWARD_ENV', forward.join(' ')] as [string, string]] : []),
    // A devbox client before 4.16.0 refuses the key, so it is written only when set.
    ...(devbox.gitObjects === undefined ? [] : [['DEVBOX_GIT_OBJECTS', devbox.gitObjects] as [string, string]]),
    ...(image === undefined ? [] : [['DEVBOX_RUNPOD_IMAGE', image] as [string, string]]),
    ...(provision === undefined ? [] : [['DEVBOX_PROVISION', provision] as [string, string]]),
  ];
  const lines = [
    '# Written by lw test targets sync from the testing config and the module manifests. Do not edit.',
    `# The format: node_modules/${CLIENT_PACKAGE}/README.md`,
    ...pairs.map(([k, v]) => `${k}=${value(v)}`),
  ];
  return { path: DEVBOX_CONFIG, content: `${lines.join('\n')}\n` };
}

async function current(root: string, path: string): Promise<string | null> {
  const file = join(root, path);
  return existsSync(file) ? readFile(file, 'utf8') : null;
}

async function write(root: string, { path, content }: { path: string; content: string }): Promise<'written' | 'same'> {
  if ((await current(root, path)) === content) return 'same';
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
  return 'written';
}

/** True when `.devbox/config.env` holds what `syncTargets` gives. */
export async function checkTargets(root: string, cfg: TestingConfig): Promise<boolean> {
  return (await current(root, DEVBOX_CONFIG)) === syncTargets(root, cfg).content;
}

/** Writes `.devbox/config.env`. Returns `same` when the file holds the text already. */
export async function writeTargets(root: string, cfg: TestingConfig): Promise<'written' | 'same'> {
  return write(root, syncTargets(root, cfg));
}

/** True when `.devbox/exclude` exists. */
export function hasExclude(root: string): boolean {
  return existsSync(join(root, DEVBOX_EXCLUDE));
}

/** Writes `.devbox/exclude` with `EXCLUDE_START` when it is missing. Never replaces the file. */
export async function writeExclude(root: string): Promise<'written' | 'kept'> {
  if (hasExclude(root)) return 'kept';
  await mkdir(dirname(join(root, DEVBOX_EXCLUDE)), { recursive: true });
  await writeFile(join(root, DEVBOX_EXCLUDE), EXCLUDE_START);
  return 'written';
}

/** The pinned client release: `testing.targets.devbox.version`, else `MIN_CLIENT_VERSION`. */
export function pinOf(cfg: TestingConfig): string {
  return cfg.targets.devbox?.version ?? MIN_CLIENT_VERSION;
}

/** The install command that a developer runs after a pin change: the one of the project's lockfile. */
export function installCommand(root: string): string {
  if (existsSync(join(root, 'package-lock.json'))) return 'npm install';
  if (existsSync(join(root, 'yarn.lock'))) return 'yarn install';
  return 'pnpm install';
}

interface PackageJson {
  devDependencies?: Record<string, string>;
  [key: string]: unknown;
}

function readPackage(root: string): PackageJson {
  const file = join(root, 'package.json');
  if (!existsSync(file)) throw problem(`${root} has no package.json, and the devbox targets install ${CLIENT_PACKAGE} as a devDependency. Add a package.json.`, { root });
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as PackageJson;
  } catch (cause) {
    throw new LaunchwrightError('testing.targets', `${file} is not valid JSON. Fix the file, then run lw test targets sync again.`, { cause, context: { file } });
  }
}

/** True when `package.json` pins the client at the tag of `testing.targets.devbox.version`. */
export function checkDependency(root: string, cfg: TestingConfig): boolean {
  return readPackage(root).devDependencies?.[CLIENT_PACKAGE] === clientSpec(pinOf(cfg));
}

/**
 * Puts `@launchwrighthq/devbox-client` at `github:launchwrighthq/devbox-client#v<version>` in the
 * devDependencies of `package.json`, in name order. Returns `same` when the pin is there already.
 */
export async function writeDependency(root: string, cfg: TestingConfig): Promise<'written' | 'same'> {
  if (checkDependency(root, cfg)) return 'same';
  const pkg = readPackage(root);
  const deps = { ...pkg.devDependencies, [CLIENT_PACKAGE]: clientSpec(pinOf(cfg)) };
  pkg.devDependencies = Object.fromEntries(Object.entries(deps).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  await writeFile(join(root, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  return 'written';
}

/** Where the installed client is, the release in its `VERSION` file, and how it compares with the pin. */
export interface ClientState {
  state: 'same' | 'missing' | 'differs';
  /** The package folder, from the project root, or `node_modules/.bin/devbox` when it is missing. */
  client: string;
  want: string;
  have?: string;
}

/**
 * The `VERSION` of the installed client (`findClient`: the project's `node_modules`, else the main
 * checkout's) against `testing.targets.devbox.version`.
 */
export async function clientState(root: string, cfg: TestingConfig): Promise<ClientState> {
  const want = pinOf(cfg);
  const found = findClient(root);
  if (found === null) return { state: 'missing', client: CLIENT_BIN, want };
  const client = relative(root, found.dir);
  const file = join(found.dir, 'VERSION');
  if (!existsSync(file)) return { state: 'differs', client, want };
  const have = (await readFile(file, 'utf8')).trim();
  return { state: have === want ? 'same' : 'differs', client, want, have };
}

