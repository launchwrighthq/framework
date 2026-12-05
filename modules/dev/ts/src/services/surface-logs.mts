// The log file of each surface: `.lw/run/logs/<env>/<surface>.log`, mode 0600, with one
// older file `<surface>.log.1` after 10 MiB. A line is `<ISO time> <output line>`.
import { closeSync, fchmodSync, fstatSync, openSync, renameSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { type Clock, LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';
import { privateDir } from './files.mts';
import type { GitRunner } from './git-config.mts';

/** The size at which a log file moves to `<surface>.log.1`. */
export const LOG_ROTATE_BYTES = 10 * 1024 * 1024;

/** The log folder of the runs of one env of a checkout. */
export function logsDir(root: string, env: string): string {
  return join(root, '.lw', 'run', 'logs', env);
}

export function logFile(dir: string, surface: string): string {
  return join(dir, `${surface}.log`);
}

/**
 * True when git would track the log folder of `root`: `git check-ignore` finds `.lw/run/logs` not
 * ignored. A folder outside a git checkout, or a machine without git, tracks nothing.
 */
export async function logsTracked(root: string, git: GitRunner): Promise<boolean> {
  let res;
  try {
    res = await git(['check-ignore', '-q', join('.lw', 'run', 'logs')], root);
  } catch (cause) {
    if (cause instanceof LaunchwrightError && cause.code === 'dev.git.missing') return false;
    throw cause;
  }
  if (res.code === 0) return false;
  if (res.code === 1) return true;
  if (/not a git repository/i.test(res.stderr)) return false;
  throw new LaunchwrightError('dev.logs.check', `git check-ignore .lw/run/logs failed: ${res.stderr.trim().split('\n').at(-1) ?? ''}`, { context: { root } });
}

export interface SurfaceLogsOptions {
  clock?: Clock;
  rotateBytes?: number;
  /** One message about a file that cannot be written. */
  log?: (line: string) => void;
}

interface OpenLog {
  fd: number;
  size: number;
}

/** Writes the output lines of each surface to its log file. Each write is synchronous, so the lines keep their order. */
export class SurfaceLogs {
  private readonly files = new Map<string, OpenLog | null>();
  private readonly clock: Clock;
  private readonly rotateBytes: number;

  private constructor(
    readonly dir: string,
    private readonly opts: SurfaceLogsOptions,
  ) {
    this.clock = opts.clock ?? systemClock;
    this.rotateBytes = opts.rotateBytes ?? LOG_ROTATE_BYTES;
  }

  /** Creates the folder with mode 0700. */
  static async open(dir: string, opts: SurfaceLogsOptions = {}): Promise<SurfaceLogs> {
    await privateDir(dir);
    return new SurfaceLogs(dir, opts);
  }

  /**
   * Appends one line. A file that cannot be written is reported once, and its surface then writes
   * to the terminal only: a full disk must not stop the run.
   */
  write(surface: string, line: string): void {
    if (this.files.get(surface) === null) return;
    const text = `${this.clock.date().toISOString()} ${line}\n`;
    const bytes = Buffer.byteLength(text);
    const file = logFile(this.dir, surface);
    try {
      let log = this.files.get(surface) ?? this.openFile(file);
      if (log.size > 0 && log.size + bytes > this.rotateBytes) {
        closeSync(log.fd);
        renameSync(file, `${file}.1`);
        log = this.openFile(file);
      }
      this.files.set(surface, log);
      writeSync(log.fd, text);
      log.size += bytes;
    } catch (cause) {
      this.files.set(surface, null);
      const error = new LaunchwrightError('dev.logs.write', `Cannot write ${file}; ${surface} logs to the terminal only.`, { cause });
      (this.opts.log ?? ((l: string) => process.stderr.write(`${l}\n`)))(`${error.code}: ${error.message} ${messageOf(cause)}`);
    }
  }

  private openFile(file: string): OpenLog {
    const fd = openSync(file, 'a', 0o600);
    fchmodSync(fd, 0o600);
    return { fd, size: fstatSync(fd).size };
  }

  /** Closes every file. */
  close(): void {
    for (const log of this.files.values()) if (log) closeSync(log.fd);
    this.files.clear();
  }
}
