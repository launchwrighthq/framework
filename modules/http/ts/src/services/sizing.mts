/** The memory that one request of the `default` admission class may hold, for the in-flight cap. */
export const BYTES_PER_REQUEST = 4 * 1024 * 1024;
/** The in-flight cap of the `default` class when no memory limit is known. */
export const UNSIZED_MAX_IN_FLIGHT = 256;
/** The share of the memory of one worker that the V8 heap gets. The rest is for buffers and native memory. */
export const HEAP_SHARE = 0.75;

/**
 * The size of the container and the defaults that come from it.
 * - `workers`: Node processes of `entries.cluster`: the CPU limit rounded down, at least 1.
 * - `heapMb`: `--max-old-space-size` of each worker: 75% of the memory per worker.
 * - `maxInFlight`: the cap of the `default` admission class per process: 4 MiB per request,
 *   from 16 to 1024, or 256 without a memory limit.
 */
export interface Sizing {
  /** Where the limits come from: cgroup v2, cgroup v1, or the host without a cgroup limit. */
  readonly source: 'cgroup2' | 'cgroup1' | 'host';
  /** The CPU limit, which can be a fraction such as 1.5. */
  readonly cpus: number;
  /** The memory limit in bytes, or undefined when none is known. */
  readonly memoryBytes: number | undefined;
  readonly workers: number;
  readonly heapMb: number | undefined;
  readonly maxInFlight: number;
}

/** What `readSizing` reads. Tests pass files of a fake cgroup tree. */
export interface SizingSource {
  /** The text of a file, or undefined when it does not exist. */
  read(path: string): string | undefined;
  /** The CPUs of the host. */
  hostCpus(): number;
  /** The memory of the host in bytes, or undefined when it is not known. */
  hostMemory(): number | undefined;
}

/** Larger values of cgroup v1 `memory.limit_in_bytes` mean no limit. */
const UNLIMITED = 2 ** 60;

/** The `SizingSource` of this process: the file system and `os` of Node, or nothing on an edge runtime. */
export function hostSource(): SizingSource {
  const proc = (globalThis as { process?: NodeJS.Process }).process;
  const load = proc?.getBuiltinModule;
  const fs = typeof load === 'function' ? load('node:fs') : undefined;
  const os = typeof load === 'function' ? load('node:os') : undefined;
  return {
    read(path) {
      if (fs === undefined) return undefined;
      try {
        return fs.readFileSync(path, 'utf8');
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code === 'ENOENT' || code === 'EACCES' || code === 'ENOTDIR') return undefined;
        throw err;
      }
    },
    hostCpus: () => (os === undefined ? 1 : os.availableParallelism()),
    hostMemory: () => os?.totalmem(),
  };
}

function positive(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const n = Number(text.trim());
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** cgroup v2: `cpu.max` is `<quota> <period>` or `max <period>`; `memory.max` is bytes or `max`. */
function cgroup2(src: SizingSource, root: string): { cpus?: number; memory?: number } {
  const [quota, period] = (src.read(`${root}/cpu.max`) ?? '').trim().split(/\s+/);
  const q = positive(quota);
  const p = positive(period);
  return { ...(q !== undefined && p !== undefined ? { cpus: q / p } : {}), ...optional('memory', positive(src.read(`${root}/memory.max`))) };
}

/** cgroup v1: `cpu.cfs_quota_us` is -1 without a limit; `memory.limit_in_bytes` is a huge number without one. */
function cgroup1(src: SizingSource, root: string): { cpus?: number; memory?: number } {
  const q = positive(src.read(`${root}/cpu/cpu.cfs_quota_us`));
  const p = positive(src.read(`${root}/cpu/cpu.cfs_period_us`));
  const m = positive(src.read(`${root}/memory/memory.limit_in_bytes`));
  return { ...(q !== undefined && p !== undefined ? { cpus: q / p } : {}), ...optional('memory', m !== undefined && m < UNLIMITED ? m : undefined) };
}

function optional<K extends string>(key: K, value: number | undefined): Partial<Record<K, number>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, number>);
}

/**
 * Reads the CPU and memory limits of the container from the cgroup files under `root`, and gives
 * the defaults of `Sizing`. A limit above the host value counts as the host value.
 */
export function readSizing(src: SizingSource = hostSource(), root = '/sys/fs/cgroup'): Sizing {
  const v2 = src.read(`${root}/cgroup.controllers`) !== undefined;
  const limits = v2 ? cgroup2(src, root) : cgroup1(src, root);
  const hostCpus = Math.max(1, src.hostCpus());
  const hostMemory = src.hostMemory();
  const cpus = Math.min(limits.cpus ?? hostCpus, hostCpus);
  const memoryBytes = limits.memory === undefined ? hostMemory : Math.min(limits.memory, hostMemory ?? limits.memory);
  const source = limits.cpus !== undefined || limits.memory !== undefined ? (v2 ? 'cgroup2' : 'cgroup1') : 'host';
  const workers = Math.max(1, Math.floor(cpus));
  const perWorker = memoryBytes === undefined ? undefined : memoryBytes / workers;
  return {
    source,
    cpus,
    memoryBytes,
    workers,
    heapMb: perWorker === undefined ? undefined : Math.floor((perWorker * HEAP_SHARE) / (1024 * 1024)),
    maxInFlight: perWorker === undefined ? UNSIZED_MAX_IN_FLIGHT : Math.min(1024, Math.max(16, Math.floor(perWorker / BYTES_PER_REQUEST))),
  };
}
