import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpDir } from '../../../src/testing/index.mts';
import { describe, expect, it } from 'vitest';
import { checkoutCommit } from '../../../src/index.mts';

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=lw', '-c', 'user.email=lw@example.test', ...args], { cwd, encoding: 'utf8' }).trim();
}

async function repoWithCommit(): Promise<string> {
  const root = await tmpDir();
  git(root, 'init', '--quiet', '--initial-branch=main');
  git(root, 'commit', '--quiet', '--allow-empty', '-m', 'one');
  return root;
}

describe('checkoutCommit', () => {
  it('gives the HEAD commit that git rev-parse gives, before and after pack-refs', async () => {
    const root = await repoWithCommit();
    expect(checkoutCommit(root)).toBe(git(root, 'rev-parse', 'HEAD'));
    git(root, 'pack-refs', '--all');
    expect(checkoutCommit(root)).toBe(git(root, 'rev-parse', 'HEAD'));
  });

  it('gives the commit of a linked worktree on another branch', async () => {
    const root = await repoWithCommit();
    const tree = join(await tmpDir(), 'feat');
    git(root, 'worktree', 'add', '--quiet', '-b', 'feat', tree);
    git(tree, 'commit', '--quiet', '--allow-empty', '-m', 'two');
    expect(checkoutCommit(tree)).toBe(git(tree, 'rev-parse', 'HEAD'));
    expect(checkoutCommit(tree)).not.toBe(checkoutCommit(root));
  });
});
