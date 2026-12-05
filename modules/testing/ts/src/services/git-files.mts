// The file list of a project that git sees, for the project walk of `lw check`.
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** A file list of a large checkout fits; the default of 1 MiB does not. */
const MAX_BUFFER = 256 * 1024 * 1024;

// `git ls-files` of a large checkout takes seconds; a git that waits on a lock stops here.
const GIT_TIMEOUT_MS = 60_000;

/** git's own test: a `.git` file (a worktree or a submodule), or a folder with `HEAD`, `objects/` and `refs/`. */
function isGitEntry(path: string): boolean {
  const entry = statSync(path, { throwIfNoEntry: false });
  if (entry === undefined) return false;
  return entry.isFile() || ['HEAD', 'objects', 'refs'].every((name) => existsSync(join(path, name)));
}

function hasGitAncestor(root: string): boolean {
  for (let dir = root; ; dir = dirname(dir)) {
    if (isGitEntry(join(dir, '.git'))) return true;
    if (dirname(dir) === dir) return false;
  }
}

/**
 * The tracked files and the untracked files that `.gitignore` keeps, under `root`, as paths from
 * `root` with `/` separators, sorted. A tracked file that the work tree lacks is left out. Null
 * when `root` is in no git checkout or git is not on the path. Any other git failure throws.
 */
export function gitFiles(root: string): string[] | null {
  if (!hasGitAncestor(root)) return null;
  let out: string;
  try {
    out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'], timeout: GIT_TIMEOUT_MS, killSignal: 'SIGKILL' });
  } catch (cause) {
    const failure = cause as NodeJS.ErrnoException & { stderr?: string };
    if (failure.code === 'ENOENT' || String(failure.stderr ?? '').includes('not a git repository')) return null;
    throw new LaunchwrightError('testing.anatomy', `git ls-files failed in ${root}: ${String(failure.stderr ?? failure.message).trim()}`, { cause, context: { root } });
  }
  const files = new Set(out.split('\0').filter((f) => f !== '' && statSync(join(root, f), { throwIfNoEntry: false })?.isFile() === true));
  return [...files].sort();
}
