import childProcess from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse as parseToml } from 'smol-toml';
import { providersOf } from '../../services/live.mts';
import { RAW_FS, type RawFs } from '../../services/raw-fs.mts';
import { type Tier, ancestorWith, isInside, tierOf } from '../../services/tiers.mts';

/** Binaries whose PATH shim exits 127 unless the module lists them. */
export const SHIMMED = ['claude', 'codex', 'sudo', 'systemctl', 'docker', 'ssh', 'npm', 'gh', 'devbox'];
/** Binaries that an integration test may always start. */
const TOOLCHAIN = ['node', 'python', 'python3'];
/** The variables that survive the env replacement besides the fixed ones. */
const KEPT = /^(PATH|CI|DEVBOX_TOKENS|LW_TEST_[A-Z0-9_]+|VITEST_POOL_ID|VITEST_WORKER_ID|PYTEST_XDIST_WORKER|PYTEST_XDIST_WORKER_COUNT)$/;
/** The Windows variables that Node and a child process need: the system folders, the shell and the program extensions. */
const KEPT_WIN32 = /^(SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|SYSTEMDRIVE|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMDATA|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/;
const NO_PROCESS: Tier[] = ['unit', 'contract'];
/** The tiers that reach no test service: a test that needs one is `integration`. */
const NO_SERVICE: Tier[] = ['unit', 'contract'];
/**
 * The env URLs of the test services that `lw test` or devbox sets, with the default port of each
 * scheme. The devbox MinIO endpoint carries no keys.
 */
const SERVICE_URLS: Record<string, number> = {
  LW_TEST_DATABASE_URL: 5432,
  LW_TEST_REDIS_URL: 6379,
  LW_TEST_RABBITMQ_URL: 5672,
  LW_TEST_RABBITMQ_API_URL: 15672,
  LW_TEST_S3_URL: 9000,
  LW_TEST_S3_ENDPOINT: 9000,
};
/**
 * The start time and the command line of a process are the identity of a pid, not values of the
 * host. The dev port registry lock reads the start time, and the dev run registry reads both.
 */
const PROCESS_STAT = /^\/proc\/(self|\d+)\/(stat|cmdline)$/;
const NO_WRITE: Tier[] = ['unit', 'contract'];

export function isLoopback(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h === '::1' || /^(::ffff:)?127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

/** The ports of the test services that the env names (`LW_TEST_DATABASE_URL` and the others). */
export function servicePorts(env: Record<string, string | undefined>): number[] {
  const ports: number[] = [];
  for (const [key, fallback] of Object.entries(SERVICE_URLS)) {
    const value = env[key];
    if (!value) continue;
    let port: string;
    try {
      port = new URL(value).port;
    } catch (cause) {
      throw new LaunchwrightError('testing.services', `${key} is not a URL. lw test sets it; do not set it by hand.`, { cause, context: { key } });
    }
    ports.push(port === '' ? fallback : Number(port));
  }
  return ports;
}

/** The binary name of a `[testing] binaries` entry or a command: no folder, no version range. */
export function binaryName(spec: string): string {
  return basename(spec.trim().split(/[\s<>=~^!]/)[0] ?? '');
}

/**
 * The environment of a test worker: the base list, the names of `testing.passEnv` that
 * `lw test` gives in `LW_TEST_PASS_ENV`, HOME and TMPDIR at the worker root, PATH after the shims.
 * Windows names a variable in any case (`Path`), and Node reads the temp and home folders from
 * TEMP, TMP and USERPROFILE, so those point at the worker root too.
 */
export function keptEnv(env: Record<string, string | undefined>, at: { root: string; shims: string }, platform: NodeJS.Platform = process.platform): Record<string, string> {
  const win = platform === 'win32';
  const passed = new Set((env.LW_TEST_PASS_ENV ?? '').split(',').map((n) => n.trim()));
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    const name = win ? key.toUpperCase() : key;
    if (value === undefined) continue;
    if (KEPT.test(name) || (win && KEPT_WIN32.test(name)) || passed.has(key)) out[win && name === 'PATH' ? 'PATH' : key] = value;
  }
  const sep = win ? ';' : delimiter;
  const path = (out.PATH ?? '').split(sep).filter((p) => p !== '' && p !== at.shims);
  const fixed = { PATH: [at.shims, ...path].join(sep), HOME: at.root, TMPDIR: at.root, TZ: 'UTC', LANG: 'C.UTF-8' };
  return win ? { ...out, ...fixed, USERPROFILE: at.root, TEMP: at.root, TMP: at.root } : { ...out, ...fixed };
}

/** Writes one executable shim per blocked binary into `dir`, except the binaries that `binaries` lists. */
export function writeShims(dir: string, binaries: string[]): void {
  const listed = new Set(binaries.map(binaryName));
  fs.mkdirSync(dir, { recursive: true });
  for (const name of SHIMMED) {
    const file = join(dir, name);
    if (listed.has(name)) {
      fs.rmSync(file, { force: true });
      continue;
    }
    const message = `lw test: ${name} is blocked in tests. Add "${name}" to module.toml [testing] binaries and use an integration test.`;
    fs.writeFileSync(file, `#!/bin/sh\necho '${message}' >&2\nexit 127\n`, { mode: 0o755 });
  }
}

/** What the guards need to know about the running test file. */
export interface GuardContext {
  /** The test file that runs now, or null between files. */
  testFile(): string | null;
  /** The worker temp root: HOME, TMPDIR and the only place a unit test may write. */
  root: string;
}

const binariesCache = new Map<string, string[]>();

/** The `[testing] binaries` of the module that holds `file`. */
export function moduleBinaries(file: string): string[] {
  const dir = ancestorWith(file, 'module.toml');
  if (dir === null) return [];
  const cached = binariesCache.get(dir);
  if (cached) return cached;
  const manifest = parseToml(fs.readFileSync(join(dir, 'module.toml'), 'utf8')) as { testing?: { binaries?: string[] } };
  const list = manifest.testing?.binaries ?? [];
  binariesCache.set(dir, list);
  return list;
}

/**
 * The `testing.binaries` of the project config: the binaries of a test root without `module.toml`.
 * `lw test` passes them to the runners in `LW_TEST_BINARIES`, separated by commas.
 */
export function configBinaries(env: Record<string, string | undefined>): string[] {
  return (env.LW_TEST_BINARIES ?? '')
    .split(',')
    .map((b) => b.trim())
    .filter((b) => b !== '');
}

/**
 * The binaries that an integration test of `file` may start: the list of its module, else
 * `testing.binaries` for a file outside every module. A module list stays exact, so a binary of the
 * test root never removes a shim in a module test.
 */
export function listedBinaries(file: string, env: Record<string, string | undefined>): string[] {
  return ancestorWith(file, 'module.toml') === null ? configBinaries(env) : moduleBinaries(file);
}

function pathArg(value: unknown): string | null {
  if (typeof value === 'string') return resolve(value);
  if (value instanceof URL) return value.protocol === 'file:' ? fileURLToPath(value) : null;
  if (Buffer.isBuffer(value)) return resolve(value.toString());
  return null;
}

type Fn = (...args: any[]) => any;

function wrap(target: Record<string, any>, name: string, before: (args: any[]) => void): void {
  const original = target[name] as Fn | undefined;
  if (typeof original !== 'function') return;
  const custom = (original as any)[promisify.custom] as Fn | undefined;
  const wrapped = function (this: unknown, ...args: any[]) {
    before(args);
    return original.apply(this, args);
  };
  if (custom) {
    Object.defineProperty(wrapped, promisify.custom, {
      value: function (this: unknown, ...args: any[]) {
        before(args);
        return custom.apply(this, args);
      },
    });
  }
  target[name] = wrapped;
}

/** Wraps an async function so that a guard error rejects its promise instead of throwing. */
function wrapAsync(target: Record<string, any>, name: string, before: (args: any[]) => void): void {
  const original = target[name] as Fn | undefined;
  if (typeof original !== 'function') return;
  target[name] = async function (this: unknown, ...args: any[]) {
    before(args);
    return original.apply(this, args);
  };
}

/** The host and port of a `connect` call, or null for a Unix socket. */
function connectTarget(args: any[]): { host: string; port: string } | null {
  const list = Array.isArray(args[0]) ? (args[0] as any[]) : args;
  const [first, second] = list;
  if (first !== null && typeof first === 'object') {
    if (first.path !== undefined) return null;
    return { host: String(first.host ?? 'localhost'), port: String(first.port ?? '') };
  }
  if (typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first))) {
    return { host: typeof second === 'string' ? second : 'localhost', port: String(first) };
  }
  return null;
}

/**
 * A `connect` with its own `lookup` (a pinned address, as `safeFetch` gives undici) reaches the
 * address of that lookup, not the host name. Puts a lookup that checks each address it gives in
 * place of the own lookup (the options object keeps its identity, so node keeps its normalized
 * arguments) and gives the arguments, or null when the call has no lookup of its own.
 */
function withCheckedLookup(args: any[], check: (host: string, port: string) => void): any[] | null {
  const list = Array.isArray(args[0]) ? (args[0] as any[]) : args;
  const options = list[0];
  if (options === null || typeof options !== 'object' || typeof options.lookup !== 'function' || options.path !== undefined) return null;
  const port = String(options.port ?? '');
  // Node never calls the lookup for an IP literal, so the literal is checked here.
  if (net.isIP(String(options.host ?? '')) !== 0) check(String(options.host), port);
  const inner = options.lookup as (...a: any[]) => void;
  const lookup = (host: string, opts: unknown, callback: (err: Error | null, address?: unknown, family?: number) => void): void => {
    inner(host, opts, (err: Error | null, address?: unknown, family?: number) => {
      if (err === null || err === undefined) {
        try {
          const found = Array.isArray(address) ? address.map((a: { address: string }) => a.address) : [String(address)];
          for (const a of found) check(a, port);
        } catch (refused) {
          callback(refused as Error);
          return;
        }
      }
      callback(err, address, family);
    });
  };
  options.lookup = lookup;
  return args;
}

/** Write functions and the argument indexes that hold a destination path. */
const WRITES: Array<[string, number[]]> = [
  ['writeFile', [0]],
  ['appendFile', [0]],
  ['mkdir', [0]],
  ['mkdtemp', [0]],
  ['rm', [0]],
  ['rmdir', [0]],
  ['unlink', [0]],
  ['rename', [0, 1]],
  ['copyFile', [1]],
  ['cp', [1]],
  ['symlink', [1]],
  ['link', [1]],
  ['truncate', [0]],
  ['chmod', [0]],
];
const READS = ['readFile'];

function opensForWrite(flags: unknown): boolean {
  if (typeof flags === 'string') return /[wa+]/.test(flags);
  if (typeof flags === 'number') return (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT)) !== 0;
  return false;
}

const liveCache = new Map<string, string[]>();

/**
 * The hosts that a live test of `provider` may reach: `[testing.live] <provider>` of the
 * module's `module.toml`, else the hosts of `fixtures/http/<provider>/*.json`, else none.
 */
export function liveHosts(moduleDir: string, provider: string): string[] {
  const key = `${moduleDir}\0${provider}`;
  const cached = liveCache.get(key);
  if (cached) return cached;
  const manifest = join(moduleDir, 'module.toml');
  const listed = fs.existsSync(manifest)
    ? (parseToml(fs.readFileSync(manifest, 'utf8')) as { testing?: { live?: Record<string, string[]> } }).testing?.live?.[provider]
    : undefined;
  let hosts: string[];
  if (listed) {
    hosts = listed.map(String);
  } else {
    const dir = join(moduleDir, 'fixtures', 'http', provider);
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : [];
    const found = new Set<string>();
    for (const file of files) {
      const rec = JSON.parse(fs.readFileSync(join(dir, file), 'utf8')) as { exchanges?: Array<{ request: { url: string } }> };
      for (const e of rec.exchanges ?? []) found.add(new URL(e.request.url).hostname);
    }
    hosts = [...found];
  }
  liveCache.set(key, hosts);
  return hosts;
}

function checkLiveHost(file: string, host: string, port: string): void {
  const moduleDir = ancestorWith(file, 'module.toml') ?? ancestorWith(file, 'pnpm-workspace.yaml') ?? dirname(file);
  const providers = providersOf(file);
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (providers.some((p) => liveHosts(moduleDir, p).map((h) => h.toLowerCase()).includes(bare))) return;
  const named = providers.length === 0 ? '<provider>' : providers.join(', ');
  throw new LaunchwrightError(
    'testing.network',
    `Test tried to reach ${host}:${port}, which live(${named}) does not allow. List the host under [testing.live] ${named} = [...] in ${join(moduleDir, 'module.toml')}, or record it under fixtures/http/${named}/.`,
    { context: { host, port, file, providers } },
  );
}

/** This file: its frames are the guard wrappers, never the caller of a guarded call. */
const GUARD_FILE = fileURLToPath(import.meta.url);

/**
 * The source file of the code that made a guarded call: the first frame outside node, `node_modules`
 * and the guards. A package of the `@launchwrighthq` scope in `node_modules`, such as the QA library,
 * is product code, so its frame counts.
 */
export function callerFile(stack: string): string | null {
  for (const line of stack.split('\n').slice(1)) {
    const match = /\(?((?:file:\/\/)?\/[^():]+):\d+:\d+\)?\s*$/.exec(line);
    const path = match?.[1]?.replace(/^file:\/\//, '');
    if (!path || path === GUARD_FILE) continue;
    if (path.includes('/node_modules/') && !path.includes('/node_modules/@launchwrighthq/')) continue;
    return path;
  }
  return null;
}

function stackNow(): string {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 50;
  const stack = new Error().stack ?? '';
  Error.stackTraceLimit = limit;
  return stack;
}

const STATE = Symbol.for('launchwright.testing.guards');

interface GuardState {
  ctx: GuardContext;
}

/** What the checks of one worker share. */
interface Guard {
  state: GuardState;
  /** True while a raw fs function runs: the fs checks pass. */
  bypass: boolean;
  /** The running test file and its tier, or null outside a test file. */
  tier(): { file: string; tier: Tier | null } | null;
}

function hostError(what: string): LaunchwrightError {
  return new LaunchwrightError('testing.host', `Test tried to read ${what}. A test never reads the host; pass the value in as an input.`);
}

/**
 * The raw functions turn the fs checks off for their own call. `writeFileSync` opens its file
 * through the wrapped `fs.openSync`, so keeping the original function alone is not enough.
 */
function installRawFs(guard: Guard): void {
  const unguarded = <F extends Fn>(fn: F): F =>
    function (this: unknown, ...args: any[]) {
      guard.bypass = true;
      try {
        return fn.apply(this, args);
      } finally {
        guard.bypass = false;
      }
    } as F;
  const raw: RawFs = {
    writeFileSync: unguarded(fs.writeFileSync),
    mkdirSync: unguarded(fs.mkdirSync),
    renameSync: unguarded(fs.renameSync),
    rmSync: unguarded(fs.rmSync),
    readFileSync: unguarded(fs.readFileSync),
  };
  (globalThis as Record<symbol, unknown>)[RAW_FS] = raw;
}

/** Network. A live test reaches the hosts of its provider only. */
function installNetworkGuard(guard: Guard): void {
  const checkHost = (host: string, port: string): void => {
    const now = guard.tier();
    if (now === null) return;
    if (isLoopback(host)) {
      if (now.tier !== null && NO_SERVICE.includes(now.tier) && servicePorts(process.env).includes(Number(port))) {
        throw new LaunchwrightError(
          'testing.network',
          `Test tried to reach ${host}:${port}, a test service port. A ${now.tier} test uses fakes or PGlite; move a test that needs the service to tests/integration/.`,
          { context: { host, port, file: now.file } },
        );
      }
      return;
    }
    if (now.tier === 'live') {
      checkLiveHost(now.file, host, port);
      return;
    }
    throw new LaunchwrightError(
      'testing.network',
      `Test tried to reach ${host}:${port}. Inject recordedFetch(...) or move the test to tests/live/.`,
      { context: { host, port, file: now.file } },
    );
  };
  const socketConnect = net.Socket.prototype.connect as Fn;
  net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
    // A live test names the hosts of its provider, so it keeps the check of the host name.
    const pinned = guard.tier()?.tier === 'live' ? null : withCheckedLookup(args, checkHost);
    if (pinned !== null) return socketConnect.apply(this, pinned);
    const target = connectTarget(args);
    if (target) checkHost(target.host, target.port);
    return socketConnect.apply(this, args);
  } as typeof net.Socket.prototype.connect;
  wrap(tls as any, 'connect', (args) => {
    const options = args.find((a) => a !== null && typeof a === 'object');
    if (options?.socket) return;
    const target = connectTarget(args);
    if (target) checkHost(target.host, target.port);
  });
  wrap(dns as any, 'lookup', (args) => checkHost(String(args[0]), 'dns'));
  wrapAsync(dns.promises as any, 'lookup', (args) => checkHost(String(args[0]), 'dns'));
}

/** Child processes. */
function installProcessGuard(guard: Guard): void {
  const checkProcess = (command: string): void => {
    const now = guard.tier();
    if (now === null || now.tier === null) return;
    const name = binaryName(command);
    if (NO_PROCESS.includes(now.tier)) {
      throw new LaunchwrightError(
        'testing.process',
        `Test tried to start ${name}. A ${now.tier} test starts no child process. Move the test to tests/integration/ and list "${name}" in module.toml [testing] binaries.`,
        { context: { binary: name, file: now.file } },
      );
    }
    if (now.tier !== 'integration' || TOOLCHAIN.includes(name) || command === process.execPath) return;
    // A stub script in fixtures/ of the module is data of the test, not a host binary: devbox must not require it.
    const moduleDir = ancestorWith(now.file, 'module.toml');
    if (moduleDir !== null && isAbsolute(command) && isInside(command, join(moduleDir, 'fixtures'))) return;
    // A stub that the test wrote in its temp folder, or a binary of a package (esbuild), is no host binary.
    if (isAbsolute(command) && (isInside(command, guard.state.ctx.root) || /[\\/]node_modules[\\/]/.test(command))) return;
    if (!listedBinaries(now.file, process.env).map(binaryName).includes(name)) {
      const where = moduleDir === null ? 'testing.binaries of the project config' : 'module.toml [testing] binaries';
      throw new LaunchwrightError('testing.process', `Test tried to start ${name}, which ${where} does not list. Add "${name}" to ${where}.`, {
        context: { binary: name, file: now.file },
      });
    }
  };
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
    wrap(childProcess as any, name, (args) => checkProcess(String(args[0])));
  }
  for (const name of ['exec', 'execSync']) {
    wrap(childProcess as any, name, (args) => checkProcess(String(args[0]).trim().split(/\s+/)[0] ?? ''));
  }
  wrap(childProcess as any, 'fork', () => checkProcess('node'));
}

/** Host reads: the CPU and memory facts of `os`. */
function installHostGuard(guard: Guard): void {
  for (const name of ['cpus', 'availableParallelism', 'totalmem', 'freemem', 'loadavg']) {
    wrap(os as any, name, () => {
      if (guard.tier() !== null) throw hostError(`os.${name}()`);
    });
  }
}

/** Host reads of `/proc` and `/sys/fs/cgroup`, source reads outside `guards/`, and file writes. */
function installFsGuard(guard: Guard): void {
  const checkRead = (value: unknown): void => {
    if (guard.bypass) return;
    const now = guard.tier();
    const path = pathArg(value);
    if (now === null || path === null) return;
    if ((path.startsWith('/proc/') && !PROCESS_STAT.test(path)) || isInside(path, '/sys/fs/cgroup')) throw hostError(path);
    if (now.tier === 'guards' || isInside(path, guard.state.ctx.root)) return;
    if (!/[\\/]src[\\/]/.test(path) || /[\\/]node_modules[\\/]/.test(path)) return;
    // Product code may read its own data files; only a read from test code is refused.
    const caller = callerFile(stackNow());
    if (caller !== null && /[\\/]tests[\\/]/.test(caller)) {
      throw new LaunchwrightError(
        'testing.fs',
        `Test tried to read the source file ${path}. Only a test in tests/guards/ reads source text; test the behaviour instead.`,
        { context: { path, file: now.file } },
      );
    }
  };
  const checkWrite = (value: unknown): void => {
    if (guard.bypass) return;
    const now = guard.tier();
    const path = pathArg(value);
    if (now === null || now.tier === null || path === null || !NO_WRITE.includes(now.tier)) return;
    if (isInside(path, guard.state.ctx.root) || path === '/dev/null') return;
    throw new LaunchwrightError(
      'testing.fs',
      `Test tried to write ${path}, outside the worker temp root. Write under tmpDir() instead.`,
      { context: { path, file: now.file } },
    );
  };
  const checkOpen = (args: any[]): void => {
    if (opensForWrite(args[1])) checkWrite(args[0]);
    else checkRead(args[0]);
  };
  for (const [name, indexes] of WRITES) {
    const before = (args: any[]): void => indexes.forEach((i) => checkWrite(args[i]));
    wrap(fs as any, name, before);
    wrap(fs as any, `${name}Sync`, before);
    wrapAsync(fs.promises as any, name, before);
  }
  wrap(fs as any, 'createWriteStream', (args) => checkWrite(args[0]));
  for (const name of READS) {
    wrap(fs as any, name, (args) => checkRead(args[0]));
    wrap(fs as any, `${name}Sync`, (args) => checkRead(args[0]));
    wrapAsync(fs.promises as any, name, (args) => checkRead(args[0]));
  }
  wrap(fs as any, 'createReadStream', (args) => checkRead(args[0]));
  wrap(fs as any, 'open', checkOpen);
  wrap(fs as any, 'openSync', checkOpen);
  wrapAsync(fs.promises as any, 'open', checkOpen);
}

/**
 * Installs the isolation guards in this worker, once. Each check reads the tier of
 * the running test file at call time. A call outside a test file passes.
 */
export function installGuards(ctx: GuardContext): void {
  const g = globalThis as Record<symbol, unknown>;
  const existing = g[STATE] as GuardState | undefined;
  if (existing) {
    existing.ctx = ctx;
    return;
  }
  const state: GuardState = { ctx };
  g[STATE] = state;
  const guard: Guard = {
    state,
    bypass: false,
    tier() {
      const file = state.ctx.testFile();
      return file === null ? null : { file, tier: tierOf(file) };
    },
  };
  installRawFs(guard);
  installNetworkGuard(guard);
  installProcessGuard(guard);
  installHostGuard(guard);
  installFsGuard(guard);
  syncBuiltinESMExports();
}
