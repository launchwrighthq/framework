import { describe, expect, it } from 'vitest';
import { cgroupHeadroom, cpuListCount, workerCount } from '../../../src/services/workers.mts';

const GIB = 1024 ** 3;

describe('workerCount', () => {
  it('takes the smallest of cpus, memory, cap and overrides', () => {
    expect(workerCount({ cpus: 16, memAvailable: 12 * GIB, cpuMax: null, cgroupMemory: null, env: {} })).toEqual({
      workers: 5,
      cpus: 16,
      memory: 12 * GIB,
      cap: 16,
      env: null,
      devbox: null,
    });
  });

  it('caps the count at the devbox token grant', () => {
    const report = workerCount({ cpus: 16, memAvailable: 12 * GIB, cpuMax: null, cgroupMemory: null, env: { DEVBOX_TOKENS: '4' } });
    expect(report.workers).toBe(4);
    expect(report.devbox).toBe(4);
  });

  it('runs one serial worker when LW_TEST_WORKERS is zero', () => {
    const report = workerCount({ cpus: 16, memAvailable: 12 * GIB, cpuMax: null, cgroupMemory: null, env: { LW_TEST_WORKERS: '0' } });
    expect(report.workers).toBe(1);
    expect(report.env).toBe(0);
  });

  it('limits the cpus to the cgroup cpu.max quota', () => {
    const report = workerCount({ cpus: 16, memAvailable: 64 * GIB, cpuMax: '400000 100000', cgroupMemory: null, env: {} });
    expect(report.workers).toBe(3);
    expect(report.cpus).toBe(4);
  });

  it('rounds a fractional cgroup quota down with a floor of one', () => {
    const report = workerCount({ cpus: 16, memAvailable: 64 * GIB, cpuMax: '250000 100000', cgroupMemory: null, env: {} });
    expect(report.cpus).toBe(2);
    expect(report.workers).toBe(1);
    expect(workerCount({ cpus: 16, memAvailable: 64 * GIB, cpuMax: '50000 100000', cgroupMemory: null, env: {} }).cpus).toBe(1);
  });

  it('limits the cpus to the lowest quota of the parent cgroups, as the Python side does', () => {
    const report = workerCount({ cpus: 16, memAvailable: 64 * GIB, cpuMax: 'max 100000\n400000 100000\n800000 100000\nmax 100000', cgroupMemory: null, env: {} });
    expect(report.cpus).toBe(4);
    expect(report.workers).toBe(3);
  });

  it('ignores a cgroup cpu.max without a quota', () => {
    expect(workerCount({ cpus: 16, memAvailable: 64 * GIB, cpuMax: 'max 100000', cgroupMemory: null, env: {} }).workers).toBe(15);
  });

  it('stops at the cap of 16 workers', () => {
    expect(workerCount({ cpus: 64, memAvailable: 256 * GIB, cpuMax: null, cgroupMemory: null, env: {} }).workers).toBe(16);
  });

  it('gives one worker on a small machine', () => {
    expect(workerCount({ cpus: 2, memAvailable: 3 * GIB, cpuMax: null, cgroupMemory: null, env: {} }).workers).toBe(1);
  });

  it('sizes the memory term by a cgroup headroom below MemAvailable', () => {
    const high = 16 * GIB;
    const current = 4 * GIB;
    const report = workerCount({ cpus: 16, memAvailable: 32 * GIB, cpuMax: null, cgroupMemory: `${high} max ${current} 0`, env: {} });
    expect(report.memory).toBe(high - current);
    expect(report.workers).toBe(Math.floor((high - current - 4 * GIB) / (1.5 * GIB)));
  });

  it('keeps MemAvailable when the process has no cgroup memory limit', () => {
    const memAvailable = 12 * GIB;
    const expected = Math.floor((memAvailable - 4 * GIB) / (1.5 * GIB));
    for (const cgroupMemory of [null, `max max ${GIB} 0`]) {
      const report = workerCount({ cpus: 16, memAvailable, cpuMax: null, cgroupMemory, env: {} });
      expect([report.memory, report.workers]).toEqual([memAvailable, expected]);
    }
  });

  it('refuses a worker override that is not a number', () => {
    expect(() => workerCount({ cpus: 16, memAvailable: 12 * GIB, cpuMax: null, cgroupMemory: null, env: { LW_TEST_WORKERS: 'many' } })).toThrow(
      expect.objectContaining({ code: 'testing.env', message: expect.stringContaining('LW_TEST_WORKERS') }),
    );
  });
});

describe('cgroupHeadroom', () => {
  it('subtracts memory.current from the lower of memory.high and memory.max', () => {
    expect(cgroupHeadroom(`${20 * GIB} ${24 * GIB} ${5 * GIB} 0`)).toBe(15 * GIB);
    expect(cgroupHeadroom(`max ${8 * GIB} ${GIB} 0`)).toBe(7 * GIB);
  });

  it('keeps the headroom of a level whose memory is mostly inactive page cache', () => {
    const high = 16 * GIB;
    const current = 20 * GIB;
    const inactiveFile = 14 * GIB;
    expect(cgroupHeadroom(`${high} max ${current} ${inactiveFile}`)).toBe(high - (current - inactiveFile));
  });

  it('counts no negative use when inactive_file exceeds memory.current', () => {
    expect(cgroupHeadroom(`${10 * GIB} max ${GIB} ${2 * GIB}`)).toBe(10 * GIB);
  });

  it('ignores a level where both limits are max', () => {
    expect(cgroupHeadroom(`max max ${GIB} 0\n${10 * GIB} max ${2 * GIB} 0`)).toBe(8 * GIB);
    expect(cgroupHeadroom(`max max ${GIB} 0`)).toBeNull();
  });

  it('takes a parent limit that is lower than the limit of the child', () => {
    expect(cgroupHeadroom(`${30 * GIB} max ${2 * GIB} 0\n${24 * GIB} max ${20 * GIB} 0`)).toBe(4 * GIB);
  });

  it('gives zero headroom for a cgroup above its memory.high', () => {
    expect(cgroupHeadroom(`${GIB} max ${2 * GIB} 0`)).toBe(0);
  });

  it('gives null when the process has no cgroup', () => {
    expect(cgroupHeadroom(null)).toBeNull();
  });

  it('refuses a line that is not four cgroup values', () => {
    expect(() => cgroupHeadroom(`max max ${GIB}`)).toThrow(expect.objectContaining({ code: 'testing.host' }));
  });
});

describe('cpuListCount', () => {
  it('counts the ranges and single CPUs of a Cpus_allowed_list', () => {
    expect(cpuListCount('0-3,8,10-11\n')).toBe(7);
  });
});
