import { describe, expect, it } from 'vitest';
import { processArgs, type ProcessHost, processStart, verifiedProcess, win32Identity } from '../../../src/services/process.mts';
import type { Command } from '../../../src/services/process-platform.mts';

const ENTRY = 'C:\\Work Dir\\shop\\node_modules\\lw\\dist\\main.mjs';
const BUDGET_MS = 1234;

/** A Windows host whose PowerShell answers with `out`. It records each query and its budget. */
function win32(out: string | null) {
  const calls: Array<{ command: Command; timeoutMs: number }> = [];
  const host: ProcessHost = {
    platform: 'win32',
    hasProc: false,
    run(command, timeoutMs) {
      calls.push({ command, timeoutMs });
      return out;
    },
  };
  return { host, calls };
}

const rowOf = (pid: number): string => JSON.stringify({ ProcessId: pid, ParentProcessId: 4, Start: 1765360800123, CommandLine: `"C:\\Program Files\\nodejs\\node.exe" "${ENTRY}" dev` });

describe('win32Identity', () => {
  it('reads the start time and the arguments of a pid from one PowerShell query within the budget', () => {
    const { host, calls } = win32(rowOf(77));
    expect(win32Identity(77, BUDGET_MS, host.run)).toEqual({ start: 1765360800123, args: ['C:\\Program Files\\nodejs\\node.exe', ENTRY, 'dev'] });
    expect(calls.map((c) => [c.command.file, c.timeoutMs])).toEqual([['powershell.exe', BUDGET_MS]]);
    expect(calls[0]!.command.args.at(-1)).toContain("-Filter 'ProcessId=77'");
  });

  it('gives null for a pid that the query does not find', () => {
    expect(win32Identity(77, BUDGET_MS, win32('').host.run)).toBeNull();
    expect(win32Identity(77, BUDGET_MS, win32(null).host.run)).toBeNull();
  });
});

describe('processStart', () => {
  it('reads the epoch second of ps lstart on a host without /proc', () => {
    const calls: Command[] = [];
    const darwin: ProcessHost = {
      platform: 'darwin',
      hasProc: false,
      run(command) {
        calls.push(command);
        return 'Thu Dec 10 10:00:00 2026\n';
      },
    };
    expect(processStart(77, BUDGET_MS, darwin)).toBe(Math.floor(Date.parse('Thu Dec 10 10:00:00 2026') / 1000));
    expect(calls).toEqual([{ file: 'ps', args: ['-o', 'lstart=', '-p', '77'] }]);
  });

  it('reads the creation time on win32', () => {
    expect(processStart(77, BUDGET_MS, win32(rowOf(77)).host)).toBe(1765360800123);
  });
});

describe('processArgs', () => {
  it('splits the ps command on spaces on a host without /proc, and gives null for a pid that is gone', () => {
    const darwin = (out: string | null): ProcessHost => ({ platform: 'darwin', hasProc: false, run: () => out });
    expect(processArgs(77, BUDGET_MS, darwin('node /work/lw/main.mjs dev\n'))).toEqual(['node', '/work/lw/main.mjs', 'dev']);
    expect(processArgs(77, BUDGET_MS, darwin(null))).toBeNull();
  });

  it('splits the command line by the Windows quote rules on win32', () => {
    expect(processArgs(77, BUDGET_MS, win32(rowOf(77)).host)).toEqual(['C:\\Program Files\\nodejs\\node.exe', ENTRY, 'dev']);
  });
});

describe('verifiedProcess', () => {
  // The pid is this test process, so the first check (signal 0) passes on each host.
  it('accepts the recorded lw process on win32 with one query', () => {
    const { host, calls } = win32(rowOf(process.pid));
    expect(verifiedProcess(process.pid, 1765360800123, ENTRY, BUDGET_MS, host)).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('refuses another start time and another command line on win32', () => {
    expect(verifiedProcess(process.pid, 1765360800124, ENTRY, BUDGET_MS, win32(rowOf(process.pid)).host)).toBe(false);
    expect(verifiedProcess(process.pid, 1765360800123, 'C:\\other\\main.mjs', BUDGET_MS, win32(rowOf(process.pid)).host)).toBe(false);
    expect(verifiedProcess(process.pid, 1765360800123, ENTRY, BUDGET_MS, win32('').host)).toBe(false);
  });
});
