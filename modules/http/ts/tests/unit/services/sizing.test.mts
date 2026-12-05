import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { hostSource, readSizing, type SizingSource } from '../../../src/index.mts';

const GIB = 1024 ** 3;

function source(files: Record<string, string>, hostCpus = 16, hostMemory = 64 * GIB): SizingSource {
  return { read: (path) => files[path], hostCpus: () => hostCpus, hostMemory: () => hostMemory };
}

describe('readSizing', () => {
  it('reads cgroup v2 cpu.max and memory.max and sets the defaults', () => {
    const s = readSizing(source({ '/cg/cgroup.controllers': 'cpu memory', '/cg/cpu.max': '250000 100000\n', '/cg/memory.max': `${2 * GIB}\n` }), '/cg');
    expect(s).toEqual({ source: 'cgroup2', cpus: 2.5, memoryBytes: 2 * GIB, workers: 2, heapMb: 768, maxInFlight: 256 });
  });

  it('gives at least one worker for a fraction of a CPU, and caps the in-flight count from 16 to 1024', () => {
    const small = readSizing(source({ '/cg/cgroup.controllers': '', '/cg/cpu.max': '50000 100000', '/cg/memory.max': `${32 * 1024 * 1024}` }), '/cg');
    expect(small).toMatchObject({ cpus: 0.5, workers: 1, heapMb: 24, maxInFlight: 16 });
    const big = readSizing(source({ '/cg/cgroup.controllers': '', '/cg/cpu.max': '100000 100000', '/cg/memory.max': `${16 * GIB}` }), '/cg');
    expect(big.maxInFlight).toBe(1024);
  });

  it('reads cgroup v1 quota and limit, and treats -1 and a huge limit as no limit', () => {
    const limited = readSizing(
      source({ '/cg/cpu/cpu.cfs_quota_us': '400000', '/cg/cpu/cpu.cfs_period_us': '100000', '/cg/memory/memory.limit_in_bytes': `${4 * GIB}` }),
      '/cg',
    );
    expect(limited).toMatchObject({ source: 'cgroup1', cpus: 4, memoryBytes: 4 * GIB, workers: 4, heapMb: 768 });
    const open = readSizing(source({ '/cg/cpu/cpu.cfs_quota_us': '-1', '/cg/cpu/cpu.cfs_period_us': '100000', '/cg/memory/memory.limit_in_bytes': '9223372036854771712' }, 8, 8 * GIB), '/cg');
    expect(open).toMatchObject({ source: 'host', cpus: 8, memoryBytes: 8 * GIB, workers: 8 });
  });

  it('uses the host for "max", never goes above the host, and gives 256 without any memory value', () => {
    expect(readSizing(source({ '/cg/cgroup.controllers': '', '/cg/cpu.max': 'max 100000', '/cg/memory.max': 'max' }, 4, 8 * GIB), '/cg')).toMatchObject({
      source: 'host',
      cpus: 4,
      memoryBytes: 8 * GIB,
    });
    expect(readSizing(source({ '/cg/cgroup.controllers': '', '/cg/cpu.max': '3200000 100000' }, 4, 8 * GIB), '/cg').cpus).toBe(4);
    const edge: SizingSource = { read: () => undefined, hostCpus: () => 2, hostMemory: () => undefined };
    expect(readSizing(edge, '/cg')).toEqual({ source: 'host', cpus: 2, memoryBytes: undefined, workers: 2, heapMb: undefined, maxInFlight: 256 });
  });

  it('reads a file through the host source and gives undefined for a missing file', async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, 'cpu.max'), '200000 100000\n');
    expect(hostSource().read(join(dir, 'cpu.max'))).toBe('200000 100000\n');
    expect(hostSource().read(join(dir, 'memory.max'))).toBeUndefined();
  });
});
