// A watch on one file, such as the env file of a run.
import { type FSWatcher, watch } from 'node:fs';
import { basename, dirname } from 'node:path';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';

export interface WatchFileOptions {
  /** Gets each failure of the watch after the start, as `dev.watch.error`. */
  onError: (error: LaunchwrightError) => void;
  /** Changes inside this time give one call. Default 300 ms. */
  debounceMs?: number;
  clock?: Clock;
}

/**
 * Calls `onChange` once after the file changes, also when an editor replaces the file with a new
 * one: the watch is on the folder and picks the events of the file name. Several events inside
 * `debounceMs` give one call. `stop()` ends the watch and drops a pending call. A watch that
 * cannot start throws `dev.watch.start`.
 */
export function watchFile(path: string, onChange: () => void, opts: WatchFileOptions): { stop(): void } {
  const clock = opts.clock ?? systemClock;
  const debounceMs = opts.debounceMs ?? 300;
  const name = basename(path);
  const failed = (cause: unknown): void => opts.onError(new LaunchwrightError('dev.watch.error', `The watch on ${path} failed.`, { cause, context: { path } }));
  let pending: AbortController | undefined;
  let watcher: FSWatcher;
  try {
    watcher = watch(dirname(path), (_event, file) => {
      if (file !== null && file !== name) return;
      pending?.abort();
      const wait = new AbortController();
      pending = wait;
      clock.sleep(debounceMs, wait.signal).then(
        () => {
          if (pending === wait) pending = undefined;
          onChange();
        },
        (cause: unknown) => {
          if (!wait.signal.aborted) failed(cause);
        },
      );
    });
  } catch (cause) {
    throw new LaunchwrightError('dev.watch.start', `Cannot watch ${path} for changes.`, { cause, context: { path } });
  }
  watcher.on('error', failed);
  return {
    stop() {
      pending?.abort();
      pending = undefined;
      watcher.close();
    },
  };
}
