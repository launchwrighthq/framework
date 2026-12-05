// Runs the agent-harness engine (`python3 <agent-harness>/bin/ah <command>`) for one project, and
// removes what the TypeScript installer of an earlier `lw harness sync` wrote.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The lockfile of the TypeScript installer that `ah install` replaces. */
export const LEGACY_LOCK = '.claude/harness.lock.json';

/** The folders the TypeScript installer wrote. A lock entry outside them is never removed. */
const LEGACY_PREFIXES = ['.claude/', '.codex/', '.agents/', '.githooks/'];

export interface EngineRun {
  /** The agent-harness package folder, which holds `bin/ah`. */
  packageDir: string;
  /** The project root. The engine gets it as `AH_ROOT`, so a project in a subfolder of a checkout works. */
  root: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The Python interpreter. Default `python3`. */
  python?: string;
  /** The budget of the engine call. Past it, the call throws `harness.engine.timeout`. Default `ENGINE_TIMEOUT_MS`. */
  timeoutMs?: number;
}

/** The budget of one engine call: 10 minutes, for an install over a large tree. */
export const ENGINE_TIMEOUT_MS = 600_000;

function lines(text: string, to: (line: string) => void): void {
  for (const line of text.split('\n')) if (line !== '') to(line);
}

/** Runs `ah <args>` in the project root and passes its output on. Returns its exit code. */
export function runEngine(run: EngineRun, args: string[]): number {
  const python = run.python ?? 'python3';
  const launcher = join(run.packageDir, 'bin', 'ah');
  const timeoutMs = run.timeoutMs ?? ENGINE_TIMEOUT_MS;
  const done = spawnSync(python, [launcher, ...args], {
    cwd: run.root,
    env: { ...process.env, AH_ROOT: run.root },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: timeoutMs,
  });
  if ((done.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') {
    throw new LaunchwrightError('harness.engine.timeout', `${python} ${launcher} ${args.join(' ')} ran past its ${timeoutMs} ms budget and was stopped`, {
      cause: done.error,
      context: { python, launcher, timeoutMs },
    });
  }
  if (done.error) {
    throw new LaunchwrightError('harness.engine', `cannot run ${python} ${launcher}: ${done.error.message}. Install Python 3.11 or newer.`, {
      cause: done.error,
      context: { python, launcher },
    });
  }
  lines(done.stdout, run.out);
  lines(done.stderr, run.err);
  return done.status ?? 1;
}

/** True when `path` has an entry. A link counts even when its target is gone, so `lstat`, not the kernel `pathKind`. */
function hasEntry(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

/** Removes `dir` and its parents up to `root` while they are empty. */
function pruneEmpty(root: string, dir: string): void {
  let current = dir;
  while (current.startsWith(`${root}/`) && existsSync(current) && readdirSync(current).length === 0) {
    rmdirSync(current);
    current = dirname(current);
  }
}

/**
 * Removes each file and link that the lockfile of the TypeScript installer names, then the
 * lockfile. `ah install` writes its own copies after this. Returns the removed paths.
 */
export function removeLegacyInstall(root: string): string[] {
  const lockPath = join(root, LEGACY_LOCK);
  if (!existsSync(lockPath)) return [];
  let lock: { files?: unknown; links?: unknown };
  try {
    lock = JSON.parse(readFileSync(lockPath, 'utf8')) as typeof lock;
  } catch (cause) {
    throw new LaunchwrightError('harness.legacy.lock', `${LEGACY_LOCK} is not valid JSON; delete it and run lw harness sync`, { cause });
  }
  const paths = [...(Array.isArray(lock.files) ? lock.files : []), ...(Array.isArray(lock.links) ? lock.links : [])].filter(
    (p): p is string =>
      typeof p === 'string' &&
      p !== LEGACY_LOCK &&
      !p.startsWith('/') &&
      !p.split('/').includes('..') &&
      LEGACY_PREFIXES.some((prefix) => p.startsWith(prefix)),
  );
  const realRoot = realpathSync(root);
  const inside = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}${sep}`);
  const present = [...paths, LEGACY_LOCK].filter((path) => hasEntry(join(root, path)));
  // A symlinked parent folder could point outside the project, or from `.claude/` into `src/`.
  // Check every entry before the first removal: each real parent folder must stay inside the real
  // project root and inside the real folder of the prefix that the literal path starts with.
  for (const path of present) {
    const parent = realpathSync(dirname(join(root, path)));
    if (!inside(parent, realRoot)) {
      throw new LaunchwrightError('harness.legacy.path', `${path} resolves outside the project; remove it by hand`, {
        context: { path, parent },
      });
    }
    const prefix = LEGACY_PREFIXES.find((p) => path.startsWith(p)) as string;
    const folder = realpathSync(join(root, prefix));
    if (!inside(parent, folder)) {
      throw new LaunchwrightError('harness.legacy.path', `${path} resolves outside ${prefix}; remove it by hand`, {
        context: { path, parent, folder },
      });
    }
  }
  const removed: string[] = [];
  for (const path of present) {
    const abs = join(root, path);
    unlinkSync(abs);
    pruneEmpty(root, dirname(abs));
    removed.push(path);
  }
  return removed;
}
