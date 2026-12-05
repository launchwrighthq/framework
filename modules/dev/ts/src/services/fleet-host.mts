// The GPU of this machine for the `local-docker` host of a run, and the fleet
// environment `dev-<machine>` of the run.
import { execFile } from 'node:child_process';
import { hostname } from 'node:os';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** What the run reads about the GPU of this machine. Tests give their own. */
export interface GpuProbe {
  /** The host name of the machine. */
  hostname(): string;
  /** The output of `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits`. Rejects when it fails. */
  nvidiaSmi(): Promise<string>;
  /** The runtime names of `docker info`. Rejects when docker does not answer. */
  dockerRuntimes(): Promise<string[]>;
}

/** The `local-docker` host of this machine. `vramGb` is the VRAM of one GPU in GB of 1000 MB. */
export interface LocalGpu {
  name: string;
  vramGb: number;
  gpuCount: number;
  gpuName: string;
}

function run(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 15_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}

export const systemGpuProbe: GpuProbe = {
  hostname,
  nvidiaSmi: () => run('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']),
  dockerRuntimes: async () => Object.keys(JSON.parse(await run('docker', ['info', '--format', '{{json .Runtimes}}'])) as Record<string, unknown>),
};

/** The host name in lower case, with letters, digits and `-` only, 36 characters at most. */
export function machineName(host: string): string {
  const name = host
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 36)
    .replace(/^-+|-+$/g, '');
  return name === '' ? 'machine' : name;
}

/** The fleet environment of a dev run on `host`: `dev-<machine>`. */
export function devEnvironment(host: string): string {
  return `dev-${machineName(host)}`;
}

/** The GPUs of `nvidia-smi` CSV output. The VRAM of the smallest GPU counts. Undefined for no line. */
export function parseNvidiaSmi(text: string, name: string): LocalGpu | undefined {
  const rows = text
    .split('\n')
    .map((l) => l.split(',').map((c) => c.trim()))
    .filter((r) => r.length >= 2 && r[0] !== '' && /^[0-9]+$/.test(r[1]!));
  if (rows.length === 0) return undefined;
  const mib = Math.min(...rows.map((r) => Number(r[1])));
  return { name, vramGb: Math.max(1, Math.floor((mib * 1_048_576) / 1e9)), gpuCount: rows.length, gpuName: rows[0]![0]! };
}

/**
 * The `local-docker` host of this machine, or the check that failed: `nvidia-smi`, a GPU in its
 * output, `docker info`, or the `nvidia` runtime of Docker.
 */
export async function localGpu(probe: GpuProbe): Promise<{ host: LocalGpu } | { failed: string }> {
  let smi: string;
  try {
    smi = await probe.nvidiaSmi();
  } catch (cause) {
    return { failed: `nvidia-smi failed: ${(cause as Error).message}` };
  }
  const host = parseNvidiaSmi(smi, machineName(probe.hostname()));
  if (host === undefined) return { failed: 'nvidia-smi lists no GPU' };
  let runtimes: string[];
  try {
    runtimes = await probe.dockerRuntimes();
  } catch (cause) {
    return { failed: `docker info failed: ${(cause as Error).message}` };
  }
  if (!runtimes.includes('nvidia')) return { failed: `Docker has no nvidia runtime (runtimes: ${runtimes.join(', ') || 'none'}); install the NVIDIA Container Toolkit` };
  return { host };
}

/** The local host of `local` mode. Throws `dev.fleet.gpu` with the check that failed. */
export async function requireLocalGpu(probe: GpuProbe): Promise<LocalGpu> {
  const found = await localGpu(probe);
  if ('host' in found) return found.host;
  throw new LaunchwrightError('dev.fleet.gpu', `Fleet mode local needs an NVIDIA GPU and Docker with the NVIDIA runtime: ${found.failed}.`, { context: { check: found.failed } });
}
