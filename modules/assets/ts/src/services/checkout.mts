// The git facts of a checkout: the main checkout of a worktree, and the tracked files of a folder.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The budget of one git call, in milliseconds. */
const GIT_TIMEOUT_MS = 60_000;

export interface Checkout {
  /** The folder of the current checkout. */
  root: string;
  /** The folder of the main checkout. It is `root` outside a worktree and outside git. */
  main: string;
  /** False when `root` is not in a git work tree. */
  git: boolean;
}

function gitCall(cwd: string, args: string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: GIT_TIMEOUT_MS });
  if (result.error) throw new LaunchwrightError('assets.git', `cannot run git ${args[0] ?? ''}: ${result.error.message}`, { cause: result.error, context: { args } });
  return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
}

function gitLine(cwd: string, args: string[]): string {
  const result = gitCall(cwd, args);
  if (result.status !== 0) throw new LaunchwrightError('assets.git', `git ${args.join(' ')} failed in ${cwd}: ${result.stderr.trim()}`, { context: { cwd, args } });
  return result.stdout.trim();
}

/**
 * The checkout at `root`. The top of the main checkout is the parent of the common git folder. A
 * project in a subfolder of the repository maps to the same subfolder of the main checkout.
 */
export function checkoutOf(root: string): Checkout {
  const inside = gitCall(root, ['rev-parse', '--is-inside-work-tree']);
  if (inside.status !== 0 || inside.stdout.trim() !== 'true') return { root, main: root, git: false };
  const top = gitLine(root, ['rev-parse', '--show-toplevel']);
  const common = resolve(root, gitLine(root, ['rev-parse', '--git-common-dir']));
  if (basename(common) !== '.git') return { root, main: root, git: true };
  return { root, main: join(dirname(common), relative(top, realpathSync(root))), git: true };
}

/** The tracked files under the repository folder `folder`, as repository paths. */
export function trackedFiles(checkout: Checkout, folder: string): string[] {
  if (!checkout.git) return [];
  const result = gitCall(checkout.root, ['ls-files', '-z', '--', folder]);
  if (result.status !== 0) throw new LaunchwrightError('assets.git', `git ls-files ${folder} failed: ${result.stderr.trim()}`, { context: { folder } });
  return result.stdout.split('\0').filter((path) => path !== '');
}
