import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../../src/main.mts';
import { capture, temp } from '../../support/cli.mts';

afterEach(() => {
  vi.restoreAllMocks();
});

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=lw', '-c', 'user.email=lw@example.test', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

/** A project with VERSION 0.1.0 and the release verify command `git --version`, in a git repository with two commits. */
async function project(): Promise<string> {
  const root = await temp('lw-cli-release-');
  await writeFile(join(root, 'launchwright.config.ts'), "export default { modules: { release: { verify: 'git --version' } } };\n");
  await writeFile(join(root, 'VERSION'), '0.1.0\n');
  // The skeleton ignores .lw/, where lw writes the completion data of the config.
  await writeFile(join(root, '.gitignore'), '.lw/\n');
  await writeFile(join(root, 'package.json'), '{ "name": "shop", "version": "0.1.0" }\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'chore: start');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'feat(api): add a route');
  return root;
}

describe('lw version and lw release', () => {
  it('prints the stamp of the project checkout', async () => {
    const root = await project();
    const io = capture();
    expect(await main(['version', '--json'], { cwd: root })).toBe(0);
    const head = git(root, 'rev-parse', 'HEAD');
    expect(JSON.parse(io.out.join(''))).toMatchObject({ version: '0.1.0', release: `2-${head.slice(0, 7)}`, commit: head });
  });

  it('releases with the release section of the project config', async () => {
    const root = await project();
    const io = capture();
    git(root, 'config', 'user.name', 'lw');
    git(root, 'config', 'user.email', 'lw@example.test');
    git(root, 'config', 'commit.gpgsign', 'false');
    git(root, 'config', 'tag.gpgsign', 'false');
    const code = await main(['release'], { cwd: root });
    expect(io.err.join('')).toBe('');
    expect(code).toBe(0);
    expect(io.out.join('')).toContain('release 0.1.0 -> 0.2.0 (minor: feat ');
    expect(await readFile(join(root, 'VERSION'), 'utf8')).toBe('0.2.0\n');
    expect(git(root, 'describe', '--tags', '--exact-match', 'HEAD')).toBe('v0.2.0');
  });
});
