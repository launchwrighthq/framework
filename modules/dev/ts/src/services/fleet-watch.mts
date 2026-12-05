// The code watch of a run. After 10 s with no further change it hashes the code paths
// and the base paths that the fleet planner names. A code change publishes the overlay of each
// target. A base change only prints the line of the planner.
import { type FSWatcher, watch } from 'node:fs';
import { lstat, readdir, readlink } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import { hashFile, sha256 } from '@launchwrighthq/kernel/fs';

/** The quiet time before a check. */
export const CODE_WATCH_DEBOUNCE_MS = 10_000;

/** Folders and files that never count, as the code walk of the image builder skips them. */
const SKIP = new Set(['__pycache__', '.git', '.venv', 'node_modules', '.mypy_cache', '.pytest_cache', '.ruff_cache']);

/** Calls `onEvent` on each change under `paths`. Gives the call that ends the watch. Tests give a fake. */
export type TreeWatcher = (paths: string[], onEvent: () => void, onError: (cause: unknown) => void) => { stop(): void };

/** The real watcher: one recursive `fs.watch` per path. A path that does not exist gets no watch. */
export const fsTreeWatcher: TreeWatcher = (paths, onEvent, onError) => {
  const watchers: FSWatcher[] = [];
  for (const path of paths) {
    try {
      const w = watch(path, { recursive: true }, onEvent);
      w.on('error', onError);
      watchers.push(w);
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw new LaunchwrightError('dev.watch.start', `Cannot watch ${path} for changes.`, { cause, context: { path } });
    }
  }
  return { stop: () => watchers.forEach((w) => w.close()) };
};

async function walk(root: string, path: string, lines: string[]): Promise<void> {
  let info;
  try {
    info = await lstat(path);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw new LaunchwrightError('dev.fleet.hash', `Cannot read ${path}.`, { cause, context: { path } });
  }
  const rel = relative(root, path);
  if (info.isSymbolicLink()) lines.push(`${rel}\0link\0${await readlink(path)}`);
  else if (info.isDirectory()) {
    for (const name of (await readdir(path)).sort()) if (!SKIP.has(name) && !name.endsWith('.pyc')) await walk(root, join(path, name), lines);
  } else if (info.isFile()) {
    const sum = await hashFile(path);
    lines.push(`${rel}\0${sum}\0${info.mode & 0o111 ? 'x' : '-'}`);
  }
}

/** A hash of the files under `paths`: each path, its bytes and its executable bit. File times do not count. */
export async function treeHash(root: string, paths: string[]): Promise<string> {
  const lines: string[] = [];
  for (const path of [...paths].sort()) await walk(root, path, lines);
  return sha256(lines.join('\n'));
}

/** The paths of a code watch: a change under `code` publishes, a change under `base` only prints. */
export interface WatchPaths {
  code: string[];
  base: string[];
}

export interface CodeWatchOptions {
  root: string;
  paths: WatchPaths;
  targets: string[];
  /** Publishes the overlay of one target. A rejection is logged, and the next change tries again. */
  publish(target: string): Promise<void>;
  /** The line of a base change of one target. */
  baseChanged(target: string): string;
  log(line: string): void;
  clock: Clock;
  watch: TreeWatcher;
  debounceMs?: number;
}

/** The code watch of one run. `start` hashes the tree, then watches it. */
export class CodeWatch {
  private pending?: AbortController;
  private checking: Promise<void> = Promise.resolve();
  private handle?: { stop(): void };
  private lastCode = '';
  private startBase = '';
  private lastBase = '';
  private stopped = false;

  private constructor(private readonly opts: CodeWatchOptions) {}

  static async start(opts: CodeWatchOptions): Promise<CodeWatch> {
    const w = new CodeWatch(opts);
    [w.lastCode, w.startBase] = await Promise.all([treeHash(opts.root, opts.paths.code), treeHash(opts.root, opts.paths.base)]);
    w.lastBase = w.startBase;
    w.handle = opts.watch([...opts.paths.code, ...opts.paths.base], () => w.changed(), (cause) => opts.log(`code watch failed: ${(cause as Error).message}`));
    opts.log(`code watch on ${opts.targets.join(', ')}: a code change publishes the overlay after ${(opts.debounceMs ?? CODE_WATCH_DEBOUNCE_MS) / 1000} s of quiet`);
    return w;
  }

  /** A change: the check runs after the quiet time, and a later change starts the wait again. */
  private changed(): void {
    if (this.stopped) return;
    this.pending?.abort();
    const wait = new AbortController();
    this.pending = wait;
    this.opts.clock.sleep(this.opts.debounceMs ?? CODE_WATCH_DEBOUNCE_MS, wait.signal).then(
      () => {
        if (this.pending === wait) this.pending = undefined;
        this.checking = this.checking.then(() => this.check()).catch((cause: unknown) => this.opts.log(`code watch failed: ${(cause as Error).message}`));
      },
      (cause: unknown) => {
        if (!wait.signal.aborted) this.opts.log(`code watch failed: ${(cause as Error).message}`);
      },
    );
  }

  /** Hashes the tree once and acts on the result. */
  async check(): Promise<void> {
    const [code, base] = await Promise.all([treeHash(this.opts.root, this.opts.paths.code), treeHash(this.opts.root, this.opts.paths.base)]);
    if (base !== this.startBase) {
      if (base !== this.lastBase) for (const t of this.opts.targets) this.opts.log(this.opts.baseChanged(t));
      this.lastBase = base;
      return;
    }
    this.lastBase = base;
    if (code === this.lastCode) return;
    for (const target of this.opts.targets) {
      try {
        await this.opts.publish(target);
      } catch (cause) {
        if (!(cause instanceof LaunchwrightError)) throw cause;
        this.opts.log(`code watch: ${cause.code}: ${cause.message}`);
        return;
      }
    }
    this.lastCode = code;
  }

  /** Ends the watch, drops a check that still waits for quiet, and waits for a check that runs. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.pending?.abort();
    this.handle?.stop();
    await this.checking;
  }
}
