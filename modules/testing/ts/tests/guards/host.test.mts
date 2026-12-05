import { readFileSync } from 'node:fs';
import os from 'node:os';
import { describe, expect, it } from 'vitest';

const HOST = expect.objectContaining({ code: 'testing.host' });

describe('host guard', () => {
  it('throws testing.host when a test reads os.cpus', () => {
    expect(() => os.cpus()).toThrow(HOST);
  });

  it('throws testing.host when a test reads the CPU count or the memory size', () => {
    expect(() => os.availableParallelism()).toThrow(HOST);
    expect(() => os.totalmem()).toThrow(HOST);
    expect(() => os.freemem()).toThrow(HOST);
  });

  it('throws testing.host when a test reads the load average', () => {
    expect(() => os.loadavg()).toThrow(HOST);
  });

  it('throws testing.host when a test reads /proc or the cgroup files', () => {
    expect(() => readFileSync('/proc/meminfo', 'utf8')).toThrow(HOST);
    expect(() => readFileSync('/sys/fs/cgroup/cpu.max', 'utf8')).toThrow(HOST);
  });

  it('lets code read the start time of a process', () => {
    expect(readFileSync(`/proc/${process.pid}/stat`, 'utf8')).toContain(String(process.pid));
  });

  it('lets code read the command line of a process', () => {
    expect(readFileSync(`/proc/${process.pid}/cmdline`, 'utf8').split('\0')).toContain(process.execPath);
  });
});
