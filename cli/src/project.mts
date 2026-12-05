import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathKindSync } from '@launchwrighthq/kernel/fs';
import { CliError } from './registry.mts';

export const PROJECT_MARKER = 'launchwright.config.ts';
export const FRAMEWORK_MARKER = 'modules/kernel/module.toml';

function walkUp(cwd: string, marker: string): string | null {
  let dir = resolve(cwd);
  for (;;) {
    if (pathKindSync(join(dir, marker)) === 'file') return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Where `dir` sits in git: the top level of its checkout and the common dir that all worktrees share. */
export interface GitCheckout {
  toplevel: string;
  commonDir: string;
}

/**
 * `git rev-parse --show-toplevel --git-common-dir` for `dir`, or null outside a git checkout or
 * without git. In a worktree, `commonDir` is the `.git` folder of the main checkout.
 */
export function gitCheckout(dir: string): GitCheckout | null {
  const result = spawnSync('git', ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'], { cwd: dir, encoding: 'utf8', timeout: 5000 });
  if (result.error) {
    if ((result.error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new CliError(`cannot run git rev-parse in ${dir}`, { cause: result.error, exitCode: 1 });
  }
  if (result.status !== 0) return null;
  const [toplevel, commonDir] = result.stdout.trim().split('\n');
  return toplevel && commonDir ? { toplevel, commonDir } : null;
}

/**
 * Walks up from `cwd` to the first folder that holds `launchwright.config.ts`. The walk stops at the
 * first folder that holds `.git` (a folder in a main checkout, a file in a worktree), which is the
 * top level of the checkout, so a worktree never finds the config of the main checkout that holds
 * it. It reads the file system only: tab completion calls it on every key press.
 */
export function findProjectRoot(cwd: string): string | null {
  let dir = resolve(cwd);
  for (;;) {
    if (pathKindSync(join(dir, PROJECT_MARKER)) === 'file') return dir;
    const parent = dirname(dir);
    if (parent === dir || existsSync(join(dir, '.git'))) return null;
    dir = parent;
  }
}

/**
 * The project root of `cwd` and its git common dir: the key that the worktrees of one project
 * share. Outside git, the key is the root itself.
 */
export function findProjectCheckout(cwd: string): { root: string; commonDir: string } | null {
  const root = findProjectRoot(cwd);
  if (root === null) return null;
  return { root, commonDir: gitCheckout(root)?.commonDir ?? root };
}

/** Walks up from `cwd` to the first folder that holds `modules/kernel/module.toml`. */
export function findFrameworkRoot(cwd: string): string | null {
  return walkUp(cwd, FRAMEWORK_MARKER);
}

export function notFoundMessage(marker: string, cwd: string): string {
  return `no ${marker} found from ${cwd} upward`;
}
