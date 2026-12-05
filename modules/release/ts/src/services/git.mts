// The git process of the release module. Every call runs `git` with an argument list, never a shell.
import { spawnSync } from 'node:child_process';
import { LaunchwrightError } from '@launchwrighthq/kernel';

export interface GitResult {
  status: number;
  stdout: string;
  stderr: string;
}

/** The budget of one git call: 5 minutes, so a push over a slow link can end. */
const GIT_TIMEOUT_MS = 300_000;

/** Runs git in `cwd`. Throws LaunchwrightError('release.git') only when git cannot start or runs past its budget. */
export function gitRun(cwd: string, args: string[]): GitResult {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: GIT_TIMEOUT_MS });
  if (result.error) {
    throw new LaunchwrightError('release.git', `cannot run git ${args[0] ?? ''}: ${result.error.message}`, { cause: result.error, context: { args } });
  }
  return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
}

/** The trimmed output of git. Throws LaunchwrightError('release.git') on a non-zero exit. */
export function git(cwd: string, args: string[]): string {
  const result = gitRun(cwd, args);
  if (result.status !== 0) {
    const reason = result.stderr.trim() || `exit ${result.status}`;
    throw new LaunchwrightError('release.git', `git ${args.join(' ')} failed: ${reason}`, { context: { args, status: result.status } });
  }
  return result.stdout.trim();
}

/** The paths that `git status --porcelain` lists: changed, staged and untracked files. */
export function dirtyPaths(cwd: string): string[] {
  const result = gitRun(cwd, ['status', '--porcelain']);
  if (result.status !== 0) {
    throw new LaunchwrightError('release.git', `git status --porcelain failed: ${result.stderr.trim() || `exit ${result.status}`}`, { context: { status: result.status } });
  }
  // The output is not trimmed: the first column of a line is a status letter or a space.
  return result.stdout
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.slice(3));
}

/** The top folder of the work tree that holds `cwd`, or null outside a work tree. */
export function workTreeRoot(cwd: string): string | null {
  const result = gitRun(cwd, ['rev-parse', '--show-toplevel']);
  return result.status === 0 ? result.stdout.trim() : null;
}

/** The commit that `ref` names, or null when the ref does not exist. */
export function commitOf(cwd: string, ref: string): string | null {
  const result = gitRun(cwd, ['rev-parse', '-q', '--verify', `${ref}^{commit}`]);
  return result.status === 0 ? result.stdout.trim() : null;
}
