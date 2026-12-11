// The process behavior of `lw dev` that differs per platform. Each function is pure and takes the
// platform name, so one host can check Linux, macOS and Windows.
import { posix, win32 } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { shq } from '@launchwrighthq/kernel/text';
import { type Platform, type StopStage, type StopStep, stopStep, toolSpawnOptions } from '@launchwrighthq/tunnel';

/** A program with its arguments. */
export interface Command {
  file: string;
  args: string[];
}

/** The shell call of one command line, with the spawn options that its platform needs. */
export interface ShellCommand extends Command {
  options: { detached: boolean; windowsHide: boolean; windowsVerbatimArguments: boolean };
}

/**
 * The shell of a surface and of a `dev.before` command: `/bin/sh -c <cmd>` on Linux and macOS,
 * and `cmd.exe /d /s /c "<cmd>"` on Windows. With `/s`, `cmd.exe` drops the outer quotes and runs
 * the rest as it is, so the arguments pass verbatim.
 */
export function shellCommand(platform: Platform, cmd: string): ShellCommand {
  if (platform === 'win32') {
    return { file: 'cmd.exe', args: ['/d', '/s', '/c', `"${cmd}"`], options: { ...toolSpawnOptions(platform), windowsVerbatimArguments: true } };
  }
  return { file: '/bin/sh', args: ['-c', cmd], options: { ...toolSpawnOptions(platform), windowsVerbatimArguments: false } };
}

/**
 * One value as one argument of the shell of `shellCommand`: single quotes for `/bin/sh`, and
 * double quotes for `cmd.exe`. `cmd.exe` has no escape for `"` inside quotes and expands `%`, so
 * a Windows value with either is refused.
 */
export function shellArg(platform: Platform, value: string): string {
  if (platform !== 'win32') return shq(value);
  if (/["%\r\n]/.test(value)) {
    throw new LaunchwrightError('dev.surface.path', `The path ${JSON.stringify(value)} holds a character that cmd.exe cannot quote: " % or a line break. Move the project or the temp folder.`);
  }
  return `"${value}"`;
}

/** The command line of a surface with `{port}`, `{envFile}` and `{config}` filled, each path quoted for the shell of `platform`. */
export function surfaceCommand(platform: Platform, cmd: string, values: { port?: number; envFile: string; config?: string }): string {
  return cmd
    .replaceAll('{port}', values.port === undefined ? '' : String(values.port))
    .replaceAll('{envFile}', shellArg(platform, values.envFile))
    .replaceAll('{config}', values.config === undefined ? '' : shellArg(platform, values.config));
}

/** The name of a stop stage in a log line: the signal, or the `taskkill` call. */
export function stopLabel(platform: Platform, stage: StopStage): string {
  if (platform === 'win32') return stage === 'force' ? 'taskkill /F' : 'taskkill';
  return stage === 'force' ? 'SIGKILL' : 'SIGTERM';
}

/**
 * The step after the shell of a surface exited, for a child that the shell left behind in its
 * process group. Windows has none: `taskkill /T` finds no tree below a root that is gone.
 */
export function sweepStep(platform: Platform, pid: number): StopStep | null {
  return platform === 'win32' ? null : stopStep(platform, pid, 'ask');
}

/**
 * True when a surface that is past its stop timeout may get the forced stop. A surface that rents
 * machines never gets it on Linux and macOS: SIGTERM lets it hand over its rentals. On Windows a
 * console program can ignore the stop request, so a renting surface gets the forced stop once the
 * fleet stop hook has ended.
 */
export function forceAllowed(platform: Platform, state: { renting: boolean; fleetStopEnded: boolean }): boolean {
  if (!state.renting) return true;
  return platform === 'win32' && state.fleetStopEnded;
}

/** The line of a drain that waits for renting surfaces. */
export function rentingNote(platform: Platform, names: readonly string[]): string {
  const rule = platform === 'win32' ? 'it gets no taskkill /F before the fleet stop ends' : 'it is never killed';
  return `waiting for ${names.join(', ')}: it rents machines, so ${rule}`;
}

/** One row of the Windows process list. `start` is the creation time in epoch milliseconds. */
export interface ProcessRow {
  pid: number;
  ppid: number;
  start: number | null;
  commandLine: string;
}

const WIN32_FIELDS = "ProcessId,ParentProcessId,@{n='Start';e={([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()}},CommandLine";

/** The PowerShell query of `Win32_Process` as JSON: the row of `pid`, or every row without it. */
export function win32ProcessQuery(pid?: number): Command {
  const filter = pid === undefined ? '' : ` -Filter 'ProcessId=${pid}'`;
  const script = `[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process${filter} | Select-Object ${WIN32_FIELDS} | ConvertTo-Json -Compress`;
  return { file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', script] };
}

/** The rows in the output of `win32ProcessQuery`. `ConvertTo-Json` gives one object for one row and no text for none. */
export function parseProcessRows(out: string): ProcessRow[] {
  const text = out.trim();
  if (text === '') return [];
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (cause) {
    throw new LaunchwrightError('dev.process.check', 'The process query of PowerShell gave no JSON.', { cause });
  }
  const rows: ProcessRow[] = [];
  for (const item of Array.isArray(data) ? data : [data]) {
    const row = (item ?? {}) as Record<string, unknown>;
    if (!Number.isInteger(row.ProcessId)) continue;
    rows.push({
      pid: row.ProcessId as number,
      ppid: Number.isInteger(row.ParentProcessId) ? (row.ParentProcessId as number) : 0,
      start: typeof row.Start === 'number' && Number.isFinite(row.Start) ? row.Start : null,
      commandLine: typeof row.CommandLine === 'string' ? row.CommandLine : '',
    });
  }
  return rows;
}

/**
 * The arguments of a Windows command line, by the rules of the C runtime: a space or a tab ends
 * an argument outside quotes, 2n backslashes before a quote give n backslashes, and 2n+1 give n
 * backslashes and a literal quote.
 */
export function splitCommandLine(text: string): string[] {
  const args: string[] = [];
  let current = '';
  let open = false;
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '\\') {
      let slashes = 1;
      while (text[i + slashes] === '\\') slashes += 1;
      const beforeQuote = text[i + slashes] === '"';
      current += '\\'.repeat(beforeQuote ? Math.floor(slashes / 2) : slashes);
      open = true;
      i += slashes - 1;
      if (beforeQuote && slashes % 2 === 1) {
        current += '"';
        i += 1;
      }
    } else if (ch === '"') {
      quoted = !quoted;
      open = true;
    } else if ((ch === ' ' || ch === '\t') && !quoted) {
      if (open) args.push(current);
      current = '';
      open = false;
    } else {
      current += ch;
      open = true;
    }
  }
  if (open) args.push(current);
  return args;
}

/** Where the start time and the command line of a pid come from. */
export type IdentitySource = { kind: 'proc'; stat: string; cmdline: string } | { kind: 'ps'; start: Command; args: Command } | { kind: 'query'; query: Command };

/**
 * The source of the start time and the command line of `pid`: `/proc`, else `ps`, on Linux and
 * macOS, and one PowerShell query of `Win32_Process` on Windows.
 */
export function identitySource(platform: Platform, pid: number, host: { hasProc: boolean }): IdentitySource {
  if (platform === 'win32') return { kind: 'query', query: win32ProcessQuery(pid) };
  if (host.hasProc) return { kind: 'proc', stat: `/proc/${pid}/stat`, cmdline: `/proc/${pid}/cmdline` };
  const ps = (field: string): Command => ({ file: 'ps', args: ['-o', `${field}=`, '-p', String(pid)] });
  return { kind: 'ps', start: ps('lstart'), args: ps('command') };
}

/** What the alive check reads. `signal` sends signal 0 and gives false when no process has the pid, or no group the negative pid. */
export interface AliveProbe {
  signal(pid: number): boolean;
  /** The process list. Only Windows reads it. */
  rows(): readonly ProcessRow[];
}

/**
 * True while the root `root` or one of its child processes is in `rows`. `goneAt` is the epoch
 * millisecond at which the caller saw the root exit: a row with the pid of the root is then
 * another process, and so is a child that started after it.
 */
export function treeAlive(root: number, rows: readonly ProcessRow[], goneAt?: number): boolean {
  if (goneAt === undefined && rows.some((r) => r.pid === root)) return true;
  return rows.some((r) => r.ppid === root && r.pid !== root && (goneAt === undefined || r.start === null || r.start <= goneAt));
}

/**
 * True while a surface with the root `pid` has a process. Linux and macOS send signal 0 to its
 * process group. Windows has no group: the root answers signal 0, or the process list holds the
 * root or one of its child processes. `goneAt` is as for `treeAlive`.
 */
export function surfaceAlive(platform: Platform, pid: number, probe: AliveProbe, goneAt?: number): boolean {
  if (platform !== 'win32') return probe.signal(-pid);
  if (goneAt === undefined && probe.signal(pid)) return true;
  return treeAlive(pid, probe.rows(), goneAt);
}

/**
 * True when the argument `arg` of a command line names `lw` or the entry script `entry`, also as
 * a relative path. Windows compares without case, with either separator, and knows `lw.cmd` and `lw.exe`.
 */
export function namesEntry(platform: Platform, arg: string, entry: string | undefined): boolean {
  if (platform !== 'win32') {
    if (posix.basename(arg) === 'lw') return true;
    if (!entry) return false;
    const rel = arg.replace(/^\.\//, '');
    return arg === entry || (rel.length > 0 && entry.endsWith(`/${rel}`));
  }
  const norm = (path: string): string => win32.normalize(path).toLowerCase();
  const a = norm(arg);
  if (/^lw(\.cmd|\.exe|\.ps1)?$/.test(win32.basename(a))) return true;
  if (!entry) return false;
  const e = norm(entry);
  const rel = a.replace(/^\.\\/, '');
  return a === e || (rel.length > 0 && e.endsWith(`\\${rel}`));
}

/**
 * One line of the run guard that holds the surface or tool `pid`. Linux and macOS hold the
 * process group, and the guard signals it. Windows adds the `taskkill` steps of the process tree.
 */
export function guardLine(platform: Platform, pid: number): string {
  if (platform !== 'win32') return `+${pid}`;
  return `+${pid} ${JSON.stringify({ ask: stopStep(platform, pid, 'ask'), force: stopStep(platform, pid, 'force') })}`;
}
