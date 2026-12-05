// Git reads of the docs tools: the file list, HEAD and the diff from a commit.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';

// A git read of a large checkout takes seconds. A git that waits on a lock gets SIGKILL here.
export const GIT_TIMEOUT_MS = 60_000;

/** The stdout of `git -C root <args>`. A failure, or a run longer than `timeoutMs`, throws `docs.git`. */
export function git(root: string, args: string[], timeoutMs = GIT_TIMEOUT_MS): string {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, killSignal: 'SIGKILL' });
  } catch (cause) {
    const late = (cause as NodeJS.ErrnoException).code === 'ETIMEDOUT' ? ` after ${timeoutMs} ms` : '';
    throw new LaunchwrightError('docs.git', `docs.git: git ${args.join(' ')} failed in ${root}${late}`, { cause, context: { timeoutMs } });
  }
}

const lines = (text: string): string[] => text.split('\n').filter((line) => line !== '');

// Tracked files and new files that .gitignore does not exclude, so a new page counts before `git add`.
export const LS_FILES_ARGS = ['ls-files', '--cached', '--others', '--exclude-standard'];

// A path that git lists but the disk lacks (a deleted, unstaged file) counts as absent.
export function presentFiles(root: string, paths: string[]): string[] {
  return paths.filter((path) => existsSync(join(root, path)));
}

export function trackedFiles(root: string): string[] {
  return presentFiles(root, lines(git(root, LS_FILES_ARGS)));
}

export function headCommit(root: string): string {
  return git(root, ['rev-parse', '--short', 'HEAD']).trim();
}

export function changedSince(root: string): (commit: string, paths: string[]) => string[] {
  return (commit, paths) => {
    const run = spawnSync('git', ['-C', root, 'diff', '--name-only', commit], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: GIT_TIMEOUT_MS, killSignal: 'SIGKILL' });
    if (run.error !== undefined) throw new LaunchwrightError('docs.git', `docs.git: git diff --name-only ${commit} failed in ${root}`, { cause: run.error });
    if (run.status !== 0) return []; // unknown commit: the caller lists every matched path
    const changed = new Set(lines(run.stdout));
    return paths.filter((path) => changed.has(path));
  };
}
