// Test helpers: a project folder, and a git repository of it on branch main.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';

export interface Repo {
  root: string;
  git: (...args: string[]) => string;
  write: (file: string, text: string) => void;
  read: (file: string) => string;
  /** Writes the files, then commits every change with `message`. */
  commit: (message: string, files?: Record<string, string>) => void;
}

export function writeFiles(root: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
}

/** A project in a new temp folder: `VERSION` and a root `package.json` at `version`, plus `files`. */
export async function project(version = '0.1.0', files: Record<string, string> = {}): Promise<string> {
  const root = await tmpDir();
  writeFiles(root, { VERSION: `${version}\n`, 'package.json': `{\n  "name": "demo",\n  "version": "${version}",\n  "private": true\n}\n`, ...files });
  return root;
}

/** Opens the git repository at `root` with a local identity and no signing. */
export function repoAt(root: string): Repo {
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const write = (file: string, text: string): void => writeFiles(root, { [file]: text });
  const read = (file: string): string => readFileSync(join(root, file), 'utf8');
  const commit = (message: string, files: Record<string, string> = {}): void => {
    writeFiles(root, files);
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', message);
  };
  return { root, git, write, read, commit };
}

/** A git repository of a new project with one commit `chore: start`. */
export async function repo(version = '0.1.0', files: Record<string, string> = {}): Promise<Repo> {
  const root = await project(version, files);
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  const r = repoAt(root);
  for (const [key, value] of [
    ['user.name', 'test'],
    ['user.email', 'test@example.com'],
    ['commit.gpgsign', 'false'],
    ['tag.gpgsign', 'false'],
    ['core.hooksPath', '/dev/null'],
  ]) r.git('config', key as string, value as string);
  r.commit('chore: start');
  return r;
}

/** A bare repository in a new temp folder, set as `origin` of `r`, with branch main pushed. */
export async function bareOrigin(r: Repo): Promise<string> {
  const bare = await tmpDir();
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  r.git('remote', 'add', 'origin', bare);
  r.git('push', '-q', 'origin', 'main');
  return bare;
}

/** The lines a command writes. */
export function sink(): { lines: string[]; write: (line: string) => void } {
  const lines: string[] = [];
  return { lines, write: (line) => lines.push(line) };
}
