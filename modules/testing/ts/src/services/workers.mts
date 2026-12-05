import { existsSync, readFileSync } from 'node:fs';
import { availableParallelism, freemem } from 'node:os';
import { dirname, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';

const GIB = 1024 ** 3;
const CAP = 16;
/** Memory in GiB that the formula keeps for the system before it counts workers. */
const RESERVED_GIB = 4;
/** Memory in GiB that one worker needs. */
const GIB_PER_WORKER = 1.5;

/** The worker formula as text, from the numbers that `workerCount` uses. */
export const WORKER_FORMULA = `max(1, min(cpus - 1, floor((min(MemAvailable, cgroup headroom) - ${RESERVED_GIB} GiB) / ${GIB_PER_WORKER} GiB), ${CAP}, LW_TEST_WORKERS, DEVBOX_TOKENS))`;
const MEMINFO = '/proc/meminfo';
const STATUS = '/proc/self/status';
const CGROUP = '/proc/self/cgroup';
const CGROUP_ROOT = '/sys/fs/cgroup';

/** The inputs of the worker formula. `workerCount` reads each missing one from the host. */
export interface WorkerInputs {
  /** CPUs the process may run on: the `Cpus_allowed_list` of `/proc/self/status`, the mask of Python `os.sched_getaffinity(0)`. */
  cpus: number;
  /** `MemAvailable` of `/proc/meminfo` in bytes. */
  memAvailable: number;
  /** The `cpu.max` files of the process cgroup and of each parent cgroup, one per line, or null when there is none. */
  cpuMax: string | null;
  /**
   * One `<memory.high> <memory.max> <memory.current> <inactive_file>` line per cgroup level, the
   * process cgroup first, or null when the process has no cgroup v2 memory files. `inactive_file`
   * comes from `memory.stat`.
   */
  cgroupMemory: string | null;
  /** The variables `LW_TEST_WORKERS` and `DEVBOX_TOKENS` come from here. */
  env: Record<string, string | undefined>;
}

/**
 * The worker count and its inputs, the same fields as the Python side. `cpus` counts the CPUs
 * after the cgroup quota (before the minus one), `memory` is the lower of MemAvailable and the
 * cgroup headroom in bytes, and `env` and `devbox` are the overrides or null.
 */
export interface WorkerReport {
  workers: number;
  cpus: number;
  memory: number;
  cap: 16;
  env: number | null;
  devbox: number | null;
}

function memAvailable(): number {
  if (!existsSync(MEMINFO)) return freemem();
  const line = /^MemAvailable:\s+(\d+) kB$/m.exec(readFileSync(MEMINFO, 'utf8'));
  if (!line?.[1]) throw new LaunchwrightError('testing.host', `${MEMINFO} has no MemAvailable line. Set LW_TEST_WORKERS to choose the worker count.`);
  return Number(line[1]) * 1024;
}

/** The count of a CPU list such as `0-3,8,10-11`: the `Cpus_allowed_list` format of `/proc/<pid>/status`. */
export function cpuListCount(list: string): number {
  let count = 0;
  for (const part of list.trim().split(',')) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!match) throw new LaunchwrightError('testing.host', `"${list}" is not a CPU list. Set LW_TEST_WORKERS to choose the worker count.`);
    count += match[2] === undefined ? 1 : Number(match[2]) - Number(match[1]) + 1;
  }
  return count;
}

/**
 * The CPUs this process may run on. Node has no affinity call, and `availableParallelism()` also
 * applies the cgroup rule of libuv, so the Linux count comes from `Cpus_allowed_list`.
 */
function affinityCpus(): number {
  if (!existsSync(STATUS)) return availableParallelism();
  const line = /^Cpus_allowed_list:\s+(\S+)$/m.exec(readFileSync(STATUS, 'utf8'));
  if (!line?.[1]) throw new LaunchwrightError('testing.host', `${STATUS} has no Cpus_allowed_list line. Set LW_TEST_WORKERS to choose the worker count.`);
  return cpuListCount(line[1]);
}

/** The cgroup v2 folders of this process and of each parent, the process cgroup first. */
function cgroupDirs(): string[] {
  if (!existsSync(CGROUP)) return [];
  const line = /^0::(\S+)$/m.exec(readFileSync(CGROUP, 'utf8'));
  if (!line?.[1]) return [];
  const dirs: string[] = [];
  for (let dir = join(CGROUP_ROOT, line[1]); dir.startsWith(CGROUP_ROOT); dir = dirname(dir)) dirs.push(dir);
  return dirs;
}

/** The `cpu.max` files of the cgroup v2 of this process and of each parent, one per line, or null when there is none. */
function cgroupCpuMax(): string | null {
  const files = cgroupDirs().map((dir) => join(dir, 'cpu.max')).filter((file) => existsSync(file));
  return files.length === 0 ? null : files.map((file) => readFileSync(file, 'utf8').trim()).join('\n');
}

/** The `cgroupMemory` lines of each cgroup level that has the memory files, or null when no level has them. */
function cgroupMemoryLines(): string | null {
  const lines: string[] = [];
  for (const dir of cgroupDirs()) {
    const files = ['memory.high', 'memory.max', 'memory.current', 'memory.stat'].map((name) => join(dir, name));
    if (!files.every((file) => existsSync(file))) continue;
    const [high, max, current, stat] = files.map((file) => readFileSync(file, 'utf8').trim());
    const inactive = /^inactive_file (\d+)$/m.exec(stat ?? '');
    if (!inactive) throw new LaunchwrightError('testing.host', `${files[3]} has no inactive_file line. Set LW_TEST_WORKERS to choose the worker count.`);
    lines.push(`${high} ${max} ${current} ${inactive[1]}`);
  }
  return lines.length === 0 ? null : lines.join('\n');
}

/**
 * The lowest memory headroom in bytes of the `cgroupMemory` lines: the lower of `memory.high` and
 * `memory.max`, minus the used memory, with a floor of 0. The used memory is `memory.current`
 * minus `inactive_file`, as `docker stats` counts it, because the kernel reclaims inactive page
 * cache before it throttles. Null when no level sets a limit. A parent limit counts too.
 */
export function cgroupHeadroom(cgroupMemory: string | null): number | null {
  if (cgroupMemory === null) return null;
  let lowest: number | null = null;
  for (const text of cgroupMemory.split('\n')) {
    const match = /^(max|\d+) (max|\d+) (\d+) (\d+)$/.exec(text.trim());
    if (!match) throw new LaunchwrightError('testing.host', `"${text}" is not a cgroup memory line. Set LW_TEST_WORKERS to choose the worker count.`);
    const limits = [match[1], match[2]].filter((f) => f !== 'max').map(Number);
    if (limits.length === 0) continue;
    const used = Math.max(0, Number(match[3]) - Number(match[4]));
    const headroom = Math.max(0, Math.min(...limits) - used);
    lowest = Math.min(lowest ?? headroom, headroom);
  }
  return lowest;
}

/**
 * The CPU count that the lowest quota of the `cpu.max` lines allows, rounded down with a floor of 1,
 * or null when no line sets a quota. The quota of a parent cgroup limits the process too.
 */
function quotaCpus(cpuMax: string | null): number | null {
  if (cpuMax === null) return null;
  let lowest: number | null = null;
  for (const text of cpuMax.split('\n')) {
    const [quota, period] = text.trim().split(/\s+/);
    if (quota === undefined || quota === 'max' || period === undefined) continue;
    const cpus = Number(quota) / Number(period);
    if (Number.isFinite(cpus) && cpus > 0) lowest = Math.min(lowest ?? cpus, cpus);
  }
  return lowest === null ? null : Math.max(1, Math.floor(lowest));
}

function override(env: Record<string, string | undefined>, key: string): number | null {
  const raw = env[key];
  if (raw === undefined || raw === '') return null;
  if (!/^\d+$/.test(raw)) {
    throw new LaunchwrightError('testing.env', `${key}=${raw} is not a whole number. Set ${key} to 0 or more, or unset it.`, {
      context: { key },
    });
  }
  return Number(raw);
}

/**
 * The formula of `WORKER_FORMULA`. `LW_TEST_WORKERS=0` gives 1, a serial run.
 */
export function workerCount(input: Partial<WorkerInputs> = {}): WorkerReport {
  const env = input.env ?? process.env;
  const hostCpus = input.cpus ?? affinityCpus();
  const quota = quotaCpus(input.cpuMax !== undefined ? input.cpuMax : cgroupCpuMax());
  const cpus = quota === null ? hostCpus : Math.min(hostCpus, quota);
  const headroom = cgroupHeadroom(input.cgroupMemory !== undefined ? input.cgroupMemory : cgroupMemoryLines());
  const available = input.memAvailable ?? memAvailable();
  const memory = headroom === null ? available : Math.min(available, headroom);
  const envCount = override(env, 'LW_TEST_WORKERS');
  const devbox = override(env, 'DEVBOX_TOKENS');
  const terms = [cpus - 1, Math.floor((memory - RESERVED_GIB * GIB) / (GIB_PER_WORKER * GIB)), CAP, envCount, devbox].filter((n): n is number => n !== null);
  return { workers: Math.max(1, Math.min(...terms)), cpus, memory, cap: CAP, env: envCount, devbox };
}
