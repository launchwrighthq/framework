// In-memory PGlite instances that start from one fresh cluster per process. A new PGlite runs
// initdb, about 2 s of CPU; a load of the dumped fresh cluster is much faster.
// Each replica builds its own copy, and the copy is never written to. A test worker
// also keeps the cluster on disk, because Vitest gives each test file a new process.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { threadId } from 'node:worker_threads';
import { PGlite, type PGliteOptions } from '@electric-sql/pglite';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The fs write functions that `@launchwrighthq/testing` keeps past its write guard. */
interface CacheWrites {
  writeFileSync: typeof writeFileSync;
  mkdirSync: typeof mkdirSync;
  renameSync: typeof renameSync;
}

/** Where a test worker keeps the fresh cluster: a folder and the writes past the test guard. */
export interface FreshClusterCache {
  dir: string;
  writes: CacheWrites;
}

/** The version of the installed PGlite: a new version builds a new cluster. */
export function installedPgliteVersion(): string {
  let dir = dirname(createRequire(import.meta.url).resolve('@electric-sql/pglite'));
  for (;;) {
    const file = join(dir, 'package.json');
    if (existsSync(file)) {
      const pkg = JSON.parse(readFileSync(file, 'utf8')) as { name?: string; version?: string };
      if (pkg.name === '@electric-sql/pglite' && pkg.version) return pkg.version;
    }
    if (dirname(dir) === dir) throw new LaunchwrightError('db.testing.pglite', 'Cannot find the package.json of @electric-sql/pglite.');
    dir = dirname(dir);
  }
}

/**
 * The cache of a test worker: `@launchwrighthq/testing` sets the cache folder of the checkout and
 * its raw writes as globals. Outside a test worker there is no cache, and each process builds.
 */
function workerCache(): FreshClusterCache | null {
  const g = globalThis as Record<symbol, unknown>;
  const dir = g[Symbol.for('launchwright.testing.cache-dir')];
  const writes = g[Symbol.for('launchwright.testing.raw-fs')] as CacheWrites | undefined;
  return typeof dir === 'string' && writes !== undefined ? { dir: join(dir, 'pglite'), writes } : null;
}

async function buildFreshCluster(): Promise<Blob> {
  const client = new PGlite();
  try {
    // dumpDataDir() before the first query never settles.
    await client.query('select 1');
    return await client.dumpDataDir('none');
  } finally {
    await client.close();
  }
}

/**
 * The fresh cluster from `<cache.dir>/fresh-<version>.tar`, else a new build that is written there.
 * A temp name and a rename keep a reader in another process from seeing half a file.
 */
export async function cachedFreshCluster(cache: FreshClusterCache, version: string = installedPgliteVersion()): Promise<{ cluster: Blob; built: boolean }> {
  const file = join(cache.dir, `fresh-${version}.tar`);
  if (existsSync(file)) return { cluster: new Blob([readFileSync(file)]), built: false };
  const cluster = await buildFreshCluster();
  cache.writes.mkdirSync(cache.dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${threadId}.tmp`;
  cache.writes.writeFileSync(tmp, Buffer.from(await cluster.arrayBuffer()));
  cache.writes.renameSync(tmp, file);
  return { cluster, built: true };
}

let fresh: Promise<Blob> | undefined;

function freshCluster(): Promise<Blob> {
  const cache = workerCache();
  fresh ??= (cache === null ? buildFreshCluster() : cachedFreshCluster(cache).then((r) => r.cluster)).catch((cause: unknown) => {
    fresh = undefined;
    throw cause;
  });
  return fresh;
}

/**
 * The fresh cluster as a `loadDataDir` Blob. PGlite reads it with `arrayBuffer()` during its
 * start, so the constructor stays synchronous while the first instance builds the cluster.
 */
class FreshClusterBlob extends Blob {
  override async arrayBuffer(): Promise<ArrayBuffer> {
    return (await freshCluster()).arrayBuffer();
  }
}

/** A new in-memory PGlite with no table, loaded from the fresh cluster of the process. */
export function memoryPglite(options: Omit<PGliteOptions, 'dataDir' | 'loadDataDir'> = {}): PGlite {
  return new PGlite({ ...options, loadDataDir: new FreshClusterBlob([]) });
}
