// An advisory file lock and JSON state files that a crash cannot leave half written.
import { chmod, mkdir, open, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import { processStart, sameProcess } from './process.mts';

function errno(cause: unknown): string | undefined {
  return (cause as NodeJS.ErrnoException).code;
}

/** Removes `path`. A missing file is not an error. */
export async function removeFile(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch (cause) {
    if (errno(cause) !== 'ENOENT') throw new LaunchwrightError('dev.file.remove', `Cannot remove ${path}.`, { cause });
  }
}

/** Parses the JSON in `path`, or gives `empty` when the file does not exist. */
export async function readJson<T>(path: string, empty: T): Promise<T> {
  const text = await readTextOrNull(path);
  if (text === null || text.trim() === '') return empty;
  try {
    return JSON.parse(text) as T;
  } catch (cause) {
    throw new LaunchwrightError('dev.file.json', `${path} is not valid JSON. Remove it and start again.`, { cause });
  }
}

/**
 * Creates `dir` with mode 0700, or sets 0700 on it. Fails with `dev.dir.unsafe` when another user
 * owns it: the run registry in it decides which pids `lw` may signal.
 */
export async function privateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  let info;
  try {
    info = await stat(dir);
  } catch (cause) {
    throw new LaunchwrightError('dev.dir.unsafe', `Cannot read ${dir}.`, { cause });
  }
  const uid = process.getuid?.();
  if (uid !== undefined && info.uid !== uid) {
    throw new LaunchwrightError('dev.dir.unsafe', `${dir} belongs to another user. Remove it, or set LW_CONFIG_DIR to a folder of your own.`, { context: { dir } });
  }
  if ((info.mode & 0o077) !== 0) await chmod(dir, 0o700);
}

let tmpCount = 0;

/** Writes `path` through a temp file and a rename, so a reader never sees half a file. */
export async function writeAtomic(path: string, text: string, mode = 0o644): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  tmpCount += 1;
  const tmp = `${path}.${process.pid}-${tmpCount}.tmp`;
  try {
    await writeFile(tmp, text, { mode });
    await rename(tmp, path);
  } catch (cause) {
    await removeFile(tmp);
    throw new LaunchwrightError('dev.file.write', `Cannot write ${path}.`, { cause });
  }
}

/**
 * Takes over the stale lock file `path` whose text is `stale`: the pid and start time of a holder
 * that no longer runs. Gives true when this process now holds `path` with the text `stamp`.
 * The takeover runs under the lock `<path>.takeover`, so one waiter at a time does it. The waiter
 * reads `path` again, writes `stamp` to a new file with `O_EXCL` and renames it over `path`. So
 * `path` exists through the takeover, and no other waiter can make the lock in a gap. A lock
 * whose text is no longer `stale` belongs to another waiter and stays.
 */
export async function takeStaleLock(path: string, stale: string, stamp: string, opts: LockOptions = {}): Promise<boolean> {
  return withFileLock(
    `${path}.takeover`,
    async () => {
      if ((await readTextOrNull(path)) !== stale) return false;
      tmpCount += 1;
      const claim = `${path}.${process.pid}-${tmpCount}.claim`;
      try {
        const handle = await open(claim, 'wx', 0o600);
        try {
          await handle.writeFile(stamp);
        } finally {
          await handle.close();
        }
        await rename(claim, path);
      } catch (cause) {
        await removeFile(claim);
        throw new LaunchwrightError('dev.lock.open', `Cannot take over the stale lock file ${path}.`, { cause });
      }
      return true;
    },
    opts,
  );
}

export interface LockOptions {
  /** The time to wait for another holder. Default 5000 ms. */
  timeoutMs?: number;
  /** The time source of the wait. Default: `systemClock`. */
  clock?: Clock;
  /** The budget of one `ps` call that checks the holder where `/proc` is missing (`dev.limits.psTimeoutMs`). */
  psTimeoutMs?: number | undefined;
}

/**
 * Runs `fn` while this process holds the advisory lock file `path`. The file holds the holder's pid
 * and start time. A lock whose holder no longer runs is stale, and the next caller takes it over
 * with `takeStaleLock`. A stale `<path>.takeover` lock is taken over in the same way.
 */
export async function withFileLock<T>(path: string, fn: () => Promise<T>, opts: LockOptions = {}): Promise<T> {
  const clock = opts.clock ?? systemClock;
  const until = clock.now() + (opts.timeoutMs ?? 5000);
  await mkdir(dirname(path), { recursive: true });
  const stamp = `${process.pid} ${processStart(process.pid, opts.psTimeoutMs) ?? ''}\n`;
  for (;;) {
    try {
      const handle = await open(path, 'wx', 0o600);
      try {
        await handle.writeFile(stamp);
      } finally {
        await handle.close();
      }
      break;
    } catch (cause) {
      if (errno(cause) !== 'EEXIST') throw new LaunchwrightError('dev.lock.open', `Cannot create the lock file ${path}.`, { cause });
    }
    const holder = (await readTextOrNull(path)) ?? '';
    const [pid, start] = holder.trim().split(' ');
    const holderPid = Number(pid);
    if (holder.trim() !== '' && !sameProcess(holderPid, start ? Number(start) : null, opts.psTimeoutMs)) {
      if (await takeStaleLock(path, holder, stamp, { ...opts, clock, timeoutMs: Math.max(0, until - clock.now()) })) break;
      continue;
    }
    if (clock.now() > until) {
      throw new LaunchwrightError('dev.lock.timeout', `The lock ${path} is held by pid ${pid ?? 'unknown'}. Try again, or remove the file when that process does not run.`, {
        context: { path },
      });
    }
    await clock.sleep(25);
  }
  try {
    return await fn();
  } finally {
    await removeFile(path);
  }
}
