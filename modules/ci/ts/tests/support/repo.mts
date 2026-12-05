// Test helpers: a throwaway git repository and the fixture paths.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'fixtures');

/** A git repository in a new temp folder, on branch main, with one commit of `files`. */
export function tempRepo(files: Record<string, string> = { 'README.md': 'demo\n' }): { root: string; git: (...args: string[]) => string; write: (file: string, text: string) => void } {
  const root = mkdtempSync(join(tmpdir(), 'lw-ci-test-'));
  const git = (...args: string[]): string =>
    execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' }).trim();
  const write = (file: string, text: string): void => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  git('init', '-q', '-b', 'main');
  for (const [file, text] of Object.entries(files)) write(file, text);
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  return { root, git, write };
}

/**
 * A temp folder with copies of the named stubs of `support/bin`, and an env whose PATH finds them
 * first. A copy in a temp folder is no host binary, so the test needs no docker, terraform or gh.
 */
export function stubPath(names: string[], extra: Record<string, string> = {}): { dir: string; env: NodeJS.ProcessEnv } {
  const dir = mkdtempSync(join(tmpdir(), 'lw-ci-bin-'));
  for (const name of names) copyFileSync(join(dirname(fileURLToPath(import.meta.url)), 'bin', name), join(dir, name));
  return { dir, env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}`, ...extra } };
}

/** Collects the lines a command or runner writes. */
export function sink(): { lines: string[]; write: (line: string) => void } {
  const lines: string[] = [];
  return { lines, write: (line) => lines.push(line) };
}
