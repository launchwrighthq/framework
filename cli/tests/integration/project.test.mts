import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findProjectCheckout, findProjectRoot, gitCheckout } from '../../src/project.mts';
import { temp } from '../support/cli.mts';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=lw', '-c', 'user.email=lw@example.test', ...args], { cwd, stdio: 'pipe' });

describe('project root through git', () => {
  it('keys a worktree on the git common dir of the main checkout', async () => {
    const base = await temp('lw-cli-dev-');
    const main = join(base, 'shop');
    await mkdir(main);
    git(main, 'init', '-q');
    await writeFile(join(main, 'launchwright.config.ts'), 'export default {};\n');
    git(main, 'add', '.');
    git(main, 'commit', '-q', '-m', 'init');
    const wt = join(main, '.claude', 'worktrees', 'a');
    git(main, 'worktree', 'add', '-q', wt);

    expect(gitCheckout(join(wt))).toEqual({ toplevel: wt, commonDir: join(main, '.git') });
    expect(findProjectCheckout(wt)).toEqual({ root: wt, commonDir: join(main, '.git') });
    expect(findProjectCheckout(main)).toEqual({ root: main, commonDir: join(main, '.git') });
  });

  it('never walks out of a git checkout into the project that holds it', async () => {
    const base = await temp('lw-cli-dev-');
    await writeFile(join(base, 'launchwright.config.ts'), 'export default {};\n');
    git(base, 'init', '-q');
    const nested = join(base, 'vendor', 'lib');
    await mkdir(nested, { recursive: true });
    git(nested, 'init', '-q');
    expect(findProjectRoot(join(base, 'vendor'))).toBe(base);
    expect(findProjectRoot(nested)).toBeNull();
  });

  it('uses the root as the key outside git', async () => {
    const base = await temp('lw-cli-dev-');
    await writeFile(join(base, 'launchwright.config.ts'), 'export default {};\n');
    expect(gitCheckout(base)).toBeNull();
    expect(findProjectCheckout(join(base))).toEqual({ root: base, commonDir: base });
  });
});
