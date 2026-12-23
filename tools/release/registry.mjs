// A local npm registry for the release install test. It serves each package of the pnpm store
// (`<root>/node_modules/.pnpm`) and each extra tarball, on 127.0.0.1 only. `npm install` against it
// needs no network: the third-party packages are the versions that the workspace already installed.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { moduleNames, PackError, releaseManifest, ROOT } from './pack.mjs';

/** The fields of a package.json that npm reads from a packument version. */
const VERSION_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies', 'peerDependenciesMeta', 'bin', 'engines', 'os', 'cpu', 'libc', 'deprecated'];

function readPackage(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (cause) {
    throw new PackError(`cannot read ${file}`, { cause });
  }
}

/** The package folders of the pnpm store, as `{ name, version, dir }`. A link is not a package folder. */
export function storePackages(root = ROOT) {
  const store = join(root, 'node_modules', '.pnpm');
  if (!existsSync(store)) throw new PackError(`${store} is missing; run pnpm install first`);
  const out = [];
  const add = (dir) => {
    if (lstatSync(dir).isSymbolicLink() || !existsSync(join(dir, 'package.json'))) return;
    const pkg = readPackage(join(dir, 'package.json'));
    if (typeof pkg.name === 'string' && typeof pkg.version === 'string') out.push({ name: pkg.name, version: pkg.version, dir });
  };
  for (const entry of readdirSync(store, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const modules = join(store, entry.name, 'node_modules');
    if (!existsSync(modules)) continue;
    for (const name of readdirSync(modules)) {
      if (name.startsWith('@')) for (const sub of readdirSync(join(modules, name))) add(join(modules, name, sub));
      else if (!name.startsWith('.')) add(join(modules, name));
    }
  }
  return out;
}

/** True when release version `a` is above `b` (X.Y.Z only). */
function newer(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) if (pa[i] !== pb[i]) return pa[i] > pb[i];
  return false;
}

/**
 * The files of a third-party package that no program loads at run time: source maps and type
 * declarations. They are 30,000 of the 70,000 files of a full install, and npm spends most of the
 * install on writing files.
 */
const TYPE_AND_MAP_FILES = ['*.map', '*.d.ts', '*.d.mts', '*.d.cts'];

/**
 * Writes the tarball of the store folder `dir` to `file`, unless a run before wrote it. gzip runs at
 * level 1: the default level costs most of the install time on a slow host. The child does not
 * block the event loop, so the registry writes several tarballs at once. The tar goes to a part
 * file first, and a link puts it in place once, so two processes that share the cache folder read
 * one content for `file`. `runtimeOnly` leaves out `TYPE_AND_MAP_FILES`.
 */
async function tarFolder(dir, file, { signal, runtimeOnly = false } = {}) {
  if (existsSync(file)) return;
  const part = `${file}.${randomUUID()}.part`;
  const exclude = runtimeOnly ? TYPE_AND_MAP_FILES.map((pattern) => `--exclude=${pattern}`) : [];
  try {
    await runAsync('tar', ['-cf', part, '--use-compress-program', 'gzip -1', '--hard-dereference', ...exclude, '--transform', 's,^\\.,package,', '-C', dir, '.'], { signal });
    linkOnce(part, file);
  } finally {
    rmSync(part, { force: true });
  }
}

/** The cache file of the store folder `dir`, named by its path inside `store`, so every checkout shares it. */
function storeTarball(store, dir, cacheDir) {
  return join(cacheDir, `${createHash('sha256').update(relative(store, dir)).digest('hex').slice(0, 32)}.tgz`);
}

/** The folder of the runtime-only store tarballs that every checkout of a host shares. */
export const HOST_RUNTIME_STORE = join(homedir(), '.cache', 'lw-release-install', 'runtime-store');

/** The same with every file of each package, for a test that type checks a consumer. */
export const HOST_STORE_CACHE = join(homedir(), '.cache', 'lw-release-install', 'store');

/**
 * Writes the tarball of each store package of `root` that `cacheDir` lacks, 8 at a time. The
 * devbox setup runs it after an install, so a gate never writes the tarballs inside a test hook.
 * Returns the count of store packages.
 */
export async function warmStore({ root = ROOT, cacheDir = HOST_STORE_CACHE, runtimeOnly = false } = {}) {
  mkdirSync(cacheDir, { recursive: true });
  const store = join(root, 'node_modules', '.pnpm');
  const queue = storePackages(root);
  const worker = async () => {
    for (let p = queue.pop(); p !== undefined; p = queue.pop()) await tarFolder(p.dir, storeTarball(store, p.dir, cacheDir), { runtimeOnly });
  };
  const count = queue.length;
  await Promise.all(Array.from({ length: 8 }, worker));
  return count;
}

/** Links `part` to `file`. A `file` that is there came from the same store folder, and stays. */
function linkOnce(part, file) {
  try {
    linkSync(part, file);
  } catch (cause) {
    if (cause.code !== 'EEXIST') throw new PackError(`cannot write ${file}`, { cause });
  }
}

/** The release manifest of each framework module package of the workspace at `version`. */
function workspaceManifests(version, root) {
  const out = [];
  for (const module of moduleNames(root)) {
    const file = join(root, 'modules', module, 'ts', 'package.json');
    if (existsSync(file)) out.push(releaseManifest(readPackage(file), { module, version, files: [] }));
  }
  return out;
}

/**
 * Starts the registry. `tarballs` are extra package files (the packed release packages); they win
 * over a store package of the same name and version. The tarball of a store package goes to
 * `cacheDir` under a name from its folder path inside the store, so a later run with the same
 * `cacheDir` reuses it, from any checkout. `signal` ends the tar children. Returns `{ url, close }`: `close` waits for each tar child.
 * The registry also lists each framework module that `tarballs` leave out, at the version of the
 * packed framework packages, with no tarball. npm reads the manifest of every optional peer while
 * it resolves a peer set, and the real registry holds each framework package. A 404 there gives
 * npm a peer with no version, and the install fails with ERESOLVE. An install that downloads an
 * unpacked package fails with a 404 on its tarball.
 * `runtimeOnly` serves store packages without type declarations and source maps. The extra
 * tarballs stay whole. Give such a registry a `cacheDir` that no full registry uses.
 */
export async function startRegistry({ tarballs = [], cacheDir, root = ROOT, signal, runtimeOnly = false }) {
  mkdirSync(cacheDir, { recursive: true });
  const store = join(root, 'node_modules', '.pnpm');
  /** name -> version -> { pkg, dir?, file?, unpacked? } */
  const index = new Map();
  const put = (name, version, entry) => {
    if (!index.has(name)) index.set(name, new Map());
    index.get(name).set(version, entry);
  };
  for (const p of storePackages(root)) if (!index.get(p.name)?.has(p.version)) put(p.name, p.version, { dir: p.dir });
  const releases = new Set();
  for (const file of tarballs) {
    const listed = spawnSync('tar', ['-xzOf', file, 'package/package.json'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: RUN_TIMEOUT_MS, killSignal: 'SIGKILL' });
    if (listed.status !== 0) throw new PackError(`${file} has no package/package.json`);
    const pkg = JSON.parse(listed.stdout);
    put(pkg.name, pkg.version, { file, pkg });
    if (pkg.name.startsWith('@launchwrighthq/')) releases.add(pkg.version);
  }
  for (const version of releases) {
    for (const pkg of workspaceManifests(version, root)) if (!index.get(pkg.name)?.has(version)) put(pkg.name, version, { pkg, unpacked: true });
  }

  const files = new Map();
  const writes = new Set();
  /** Writes the tarball of an entry once and sets its integrity. Two requests share one write. */
  const tarballOf = (name, version) => {
    const entry = index.get(name).get(version);
    if (entry.unpacked) return entry;
    entry.ready ??= (async () => {
      if (!entry.file) {
        entry.file = storeTarball(store, entry.dir, cacheDir);
        await tarFolder(entry.dir, entry.file, { signal, runtimeOnly });
      }
      entry.pkg ??= readPackage(join(entry.dir, 'package.json'));
      entry.integrity = `sha512-${createHash('sha512').update(readFileSync(entry.file)).digest('base64')}`;
      files.set(`${name}/-/${version}.tgz`, entry.file);
      return entry;
    })();
    writes.add(entry.ready);
    return entry.ready;
  };

  let base = '';
  const server = createServer(async (req, res) => {
    try {
      const path = decodeURIComponent((req.url ?? '/').split('?')[0].slice(1));
      const tarball = files.get(path);
      if (tarball) {
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        res.end(readFileSync(tarball));
        return;
      }
      const versions = index.get(path);
      if (!versions) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end('{"error":"not found"}');
        return;
      }
      const doc = { name: path, versions: {}, 'dist-tags': {} };
      let latest;
      const entries = await Promise.all([...versions.keys()].map(async (version) => ({ version, entry: await tarballOf(path, version) })));
      for (const { version, entry } of entries) {
        const v = { name: path, version };
        for (const field of VERSION_FIELDS) if (entry.pkg[field] !== undefined) v[field] = entry.pkg[field];
        v.dist = { tarball: `${base}/${encodeURIComponent(path)}/-/${version}.tgz`, integrity: entry.integrity };
        doc.versions[version] = v;
        if (!version.includes('-') && (latest === undefined || newer(version, latest))) latest = version;
      }
      doc['dist-tags'].latest = latest ?? [...versions.keys()][0];
      // A packument names the port of this registry, which changes each run: npm keeps none.
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(doc));
    } catch (error) {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(String(error?.stack ?? error));
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
  const close = async () => {
    await new Promise((done) => {
      server.close(() => done());
      server.closeAllConnections();
    });
    // A tar that failed or stopped already answered its request with a 500.
    await Promise.allSettled(writes);
  };
  return { url: `${base}/`, close };
}

// The limit of one tar or one npm install of the release packages.
const RUN_TIMEOUT_MS = 900_000;

/**
 * Runs `cmd` without blocking the event loop, so the registry of this process can answer. A run
 * longer than `RUN_TIMEOUT_MS`, or one that `options.signal` stops, gets SIGKILL and fails after
 * the child has exited.
 */
function runAsync(cmd, args, options) {
  const { signal } = options;
  return new Promise((done, fail) => {
    const child = spawn(cmd, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'], timeout: RUN_TIMEOUT_MS, killSignal: 'SIGKILL' });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    // The abort error comes before the child exits: `close` settles that run.
    child.on('error', (cause) => {
      if (!signal?.aborted) fail(new PackError(`cannot run ${cmd}`, { cause }));
    });
    child.on('close', (code) => {
      if (signal?.aborted) fail(new PackError(`${cmd} ${args.join(' ')} was stopped`, { cause: signal.reason }));
      else if (child.killed) fail(new PackError(`${cmd} ${args.join(' ')} ran longer than ${RUN_TIMEOUT_MS} ms and was stopped`));
      else if (code === 0) done(output);
      else fail(new PackError(`${cmd} ${args.join(' ')} failed with code ${code}\n${output.trim().split('\n').slice(-30).join('\n')}`));
    });
  });
}

/**
 * Installs `tarballs` together into the folder `dir` with `npm install`, against a local registry
 * of the pnpm store. npm gets its own user config, so it asks no other registry. The npm cache and
 * the store tarballs go to `cacheDir`, by default a folder in `dir`. A `cacheDir` that outlives
 * `dir` keeps both warm for the next run. `runtimeOnly` installs the third-party packages without
 * type declarations and source maps, from the tarballs that every checkout of a host shares. Use
 * it when the test runs the packages and type checks nothing. `signal` ends npm and the tar children, and
 * the install then fails after each child has exited. Returns the npm output.
 */
export async function installTarballs({ tarballs, dir, root = ROOT, cacheDir = join(dir, '.lw-install'), runtimeOnly = false, signal }) {
  const work = join(dir, '.lw-install');
  mkdirSync(work, { recursive: true });
  if (!existsSync(join(dir, 'package.json'))) writeFileSync(join(dir, 'package.json'), '{ "name": "lw-install-test", "private": true }\n');
  const registry = await startRegistry({ tarballs, cacheDir: runtimeOnly ? HOST_RUNTIME_STORE : join(cacheDir, 'registry'), root, signal, runtimeOnly });
  try {
    const npmrc = join(work, 'npmrc');
    writeFileSync(npmrc, `registry=${registry.url}\n`);
    const env = { ...process.env, npm_config_registry: registry.url, npm_config_userconfig: npmrc };
    for (const key of Object.keys(env)) if (/^npm_config_@/i.test(key)) delete env[key];
    const args = ['install', '--prefer-offline', '--no-audit', '--no-fund', '--ignore-scripts', '--no-update-notifier', '--cache', join(cacheDir, 'cache'), ...tarballs];
    return await runAsync('npm', args, { cwd: dir, env, signal });
  } finally {
    await registry.close();
  }
}
