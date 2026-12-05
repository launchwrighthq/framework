// Process checks that never trust a pid number alone: the kernel reuses pids.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { PS_TIMEOUT_MS } from '../config.mts';

/** True where `/proc/<pid>/stat` exists (Linux). Elsewhere (macOS) `ps` gives the start time. */
export function hasProc(): boolean {
  return existsSync('/proc/self/stat');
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

/**
 * The start time of `pid`, or null when the process is gone. Where `/proc` exists it is clock ticks
 * since boot (field 22 of `/proc/<pid>/stat`). Elsewhere it is the epoch second of `ps -o lstart=`.
 * A pid with another start time is another process. `psTimeoutMs` is the budget of the `ps` call.
 */
export function processStart(pid: number, psTimeoutMs = PS_TIMEOUT_MS): number | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (!hasProc()) return psStart(pid, psTimeoutMs);
  let text: string;
  try {
    text = readFileSync(`/proc/${pid}/stat`, 'utf8');
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ESRCH') return null;
    throw new LaunchwrightError('dev.process.check', `Cannot read the start time of pid ${pid}.`, { cause });
  }
  // The command name in field 2 can hold spaces and brackets, so count fields after the last `)`.
  const fields = text.slice(text.lastIndexOf(')') + 2).split(' ');
  const start = Number(fields[19]);
  return Number.isFinite(start) ? start : null;
}

/** Runs `ps -o <field>= -p <pid>` in the C locale. Gives null when the process is gone. Past `timeoutMs`, `res.error` is `ETIMEDOUT`. */
function ps(pid: number, field: string, timeoutMs: number): string | null {
  const res = spawnSync('ps', ['-o', `${field}=`, '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' }, timeout: timeoutMs });
  if (res.error) throw new LaunchwrightError('dev.process.check', `Cannot run ps for pid ${pid}.`, { cause: res.error });
  const text = res.stdout.trim();
  return res.status === 0 && text !== '' ? text : null;
}

function psStart(pid: number, timeoutMs: number): number | null {
  const text = ps(pid, 'lstart', timeoutMs);
  if (text === null) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/** The command line of `pid`, or null when the process is gone. Without `/proc`, `ps` splits it on spaces. */
export function processArgs(pid: number, psTimeoutMs = PS_TIMEOUT_MS): string[] | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (!hasProc()) return ps(pid, 'command', psTimeoutMs)?.split(/\s+/) ?? null;
  let text: string;
  try {
    text = readFileSync(`/proc/${pid}/cmdline`, 'utf8');
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ESRCH') return null;
    throw new LaunchwrightError('dev.process.check', `Cannot read the command line of pid ${pid}.`, { cause });
  }
  return text.split('\0').filter((a) => a !== '');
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
export function verifiedProcess(pid: number, start: number | null | undefined, entry: string | undefined, psTimeoutMs = PS_TIMEOUT_MS): boolean {
  if (start === null || start === undefined || !processAlive(pid)) return false;
  if (processStart(pid, psTimeoutMs) !== start) return false;
  const args = processArgs(pid, psTimeoutMs);
  if (args === null) return false;
  return args.some((arg) => {
    if (basename(arg) === 'lw') return true;
    if (!entry) return false;
    const rel = arg.replace(/^\.\//, '');
    return arg === entry || (rel.length > 0 && entry.endsWith(`/${rel}`));
  });
}

/** True when `pid` runs and, where `/proc` exists, started at `start`. */
export function sameProcess(pid: number, start: number | null | undefined, psTimeoutMs = PS_TIMEOUT_MS): boolean {
  if (!processAlive(pid)) return false;
  if (start === null || start === undefined) return true;
  const now = processStart(pid, psTimeoutMs);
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
