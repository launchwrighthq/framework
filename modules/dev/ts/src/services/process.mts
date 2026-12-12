// Process checks that never trust a pid number alone: the kernel reuses pids.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Platform } from '@launchwrighthq/tunnel';
import { PS_TIMEOUT_MS } from '../config.mts';
import { hostPlatform } from './host.mts';
import { type Command, identitySource, namesEntry, parseProcessRows, splitCommandLine } from './process-platform.mts';

/** True where `/proc/<pid>/stat` exists (Linux). Elsewhere (macOS) `ps` gives the start time. */
export function hasProc(): boolean {
  return existsSync('/proc/self/stat');
}

/** Runs a query command to its end. Gives its output, or null when it exits with a code other than 0. */
export type QueryRunner = (command: Command, timeoutMs: number) => string | null;

/** Runs the command in the C locale. Past `timeoutMs`, `res.error` is `ETIMEDOUT`. */
export const runQuery: QueryRunner = (command, timeoutMs) => {
  const res = spawnSync(command.file, command.args, { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' }, timeout: timeoutMs, windowsHide: true });
  if (res.error) throw new LaunchwrightError('dev.process.check', `Cannot run ${command.file}.`, { cause: res.error, context: { file: command.file } });
  return res.status === 0 ? res.stdout : null;
};

/** What the identity checks read from the machine. Tests give their own. */
export interface ProcessHost {
  platform: Platform;
  /** True where `/proc/<pid>` gives the start time and the command line. */
  hasProc: boolean;
  run: QueryRunner;
}

let thisHost: ProcessHost | undefined;

/** The facts of this machine, read once. */
export function processHost(): ProcessHost {
  thisHost ??= { platform: hostPlatform(), hasProc: hasProc(), run: runQuery };
  return thisHost;
}

/** True while a process with this pid exists. EPERM counts as alive: the process exists. */
export function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') return false;
    if (code === 'EPERM') return true;
    throw new LaunchwrightError('dev.process.check', `Cannot check pid ${pid}.`, { cause });
  }
}

/** True while at least one process of the process group `pgid` exists. */
export function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') return false;
    if (code === 'EPERM') return true;
    throw new LaunchwrightError('dev.process.check', `Cannot check process group ${pgid}.`, { cause });
  }
}

/** The start time and the command line of a pid. */
export interface ProcessIdentity {
  start: number | null;
  args: string[];
}

/**
 * The identity of `pid` on Windows, or null when the process is gone: one PowerShell query of
 * `Win32_Process` within `psTimeoutMs`. `start` is the creation time in epoch milliseconds.
 */
export function win32Identity(pid: number, psTimeoutMs: number, run: QueryRunner): ProcessIdentity | null {
  const source = identitySource('win32', pid, { hasProc: false });
  if (source.kind !== 'query') return null;
  const row = parseProcessRows(run(source.query, psTimeoutMs) ?? '').find((r) => r.pid === pid);
  return row === undefined ? null : { start: row.start, args: splitCommandLine(row.commandLine) };
}

/** The text of a file under `/proc/<pid>`, or null when the process is gone. */
function procText(path: string, what: string, pid: number): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ESRCH') return null;
    throw new LaunchwrightError('dev.process.check', `Cannot read the ${what} of pid ${pid}.`, { cause });
  }
}

/** The trimmed output of a `ps` call, or null when the process is gone. */
function ps(command: Command, timeoutMs: number, run: QueryRunner): string | null {
  const text = run(command, timeoutMs)?.trim() ?? '';
  return text !== '' ? text : null;
}

/**
 * The start time of `pid`, or null when the process is gone. Where `/proc` exists it is clock ticks
 * since boot (field 22 of `/proc/<pid>/stat`). Elsewhere it is the epoch second of `ps -o lstart=`,
 * and on Windows the creation time in epoch milliseconds. A pid with another start time is another
 * process. `psTimeoutMs` is the budget of the `ps` call or the PowerShell query.
 */
export function processStart(pid: number, psTimeoutMs = PS_TIMEOUT_MS, on: ProcessHost = processHost()): number | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const source = identitySource(on.platform, pid, on);
  if (source.kind === 'query') return win32Identity(pid, psTimeoutMs, on.run)?.start ?? null;
  if (source.kind === 'ps') {
    const lstart = ps(source.start, psTimeoutMs, on.run);
    const ms = lstart === null ? Number.NaN : Date.parse(lstart);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  }
  const text = procText(source.stat, 'start time', pid);
  if (text === null) return null;
  // The command name in field 2 can hold spaces and brackets, so count fields after the last `)`.
  const fields = text.slice(text.lastIndexOf(')') + 2).split(' ');
  const start = Number(fields[19]);
  return Number.isFinite(start) ? start : null;
}

/** The command line of `pid`, or null when the process is gone. Without `/proc`, `ps` splits it on spaces. */
export function processArgs(pid: number, psTimeoutMs = PS_TIMEOUT_MS, on: ProcessHost = processHost()): string[] | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const source = identitySource(on.platform, pid, on);
  if (source.kind === 'query') return win32Identity(pid, psTimeoutMs, on.run)?.args ?? null;
  if (source.kind === 'ps') return ps(source.args, psTimeoutMs, on.run)?.split(/\s+/) ?? null;
  return (
    procText(source.cmdline, 'command line', pid)
      ?.split('\0')
      .filter((a) => a !== '') ?? null
  );
}

/** The entry script of this process. The run registry stores it to recognize the process later. */
export function entryPath(): string {
  return process.argv[1] ?? '';
}

/**
 * True when `pid` is the `lw` process that the run registry recorded: it runs, its start time is
 * known and equals `start`, and its command line holds `lw` or the entry script `entry`. A missing
 * start time is never live. Call this before every signal to a pid from a state file.
 */
export function verifiedProcess(pid: number, start: number | null | undefined, entry: string | undefined, psTimeoutMs = PS_TIMEOUT_MS, on: ProcessHost = processHost()): boolean {
  if (start === null || start === undefined || !processAlive(pid)) return false;
  let args: string[] | null;
  if (on.platform === 'win32') {
    // One query gives both facts.
    const now = win32Identity(pid, psTimeoutMs, on.run);
    if (now === null || now.start !== start) return false;
    args = now.args;
  } else {
    if (processStart(pid, psTimeoutMs, on) !== start) return false;
    args = processArgs(pid, psTimeoutMs, on);
  }
  return args !== null && args.some((arg) => namesEntry(on.platform, arg, entry));
}

/** True when `pid` runs and, where `/proc` exists, started at `start`. */
export function sameProcess(pid: number, start: number | null | undefined, psTimeoutMs = PS_TIMEOUT_MS, on: ProcessHost = processHost()): boolean {
  if (!processAlive(pid)) return false;
  if (start === null || start === undefined) return true;
  const now = processStart(pid, psTimeoutMs, on);
  return now === null || now === start;
}

/** Sends `signal` to `pid`. Returns false when the process is already gone. */
export function signal(pid: number, sig: NodeJS.Signals): boolean {
  try {
    process.kill(pid, sig);
    return true;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw new LaunchwrightError('dev.process.signal', `Cannot send ${sig} to pid ${pid}.`, { cause });
  }
}
