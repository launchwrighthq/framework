// An advisory file lock and JSON state files that a crash cannot leave half written.
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import { type ProcessHost, processStart, sameProcess } from './process.mts';

export { privateDir, writeAtomic } from '@launchwrighthq/tunnel';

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

let tmpCount = 0;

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
  /** Where the start times of this process and of the holder come from. Default: `processHost()`. */
  host?: ProcessHost | undefined;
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
  const stamp = `${process.pid} ${processStart(process.pid, opts.psTimeoutMs, opts.host) ?? ''}\n`;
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
    if (holder.trim() !== '' && !sameProcess(holderPid, start ? Number(start) : null, opts.psTimeoutMs, opts.host)) {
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
